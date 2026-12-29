"""Automatic tuning (Phase 7c): find cheaper models for some nodes without losing the target score.

`Tuner` is the interface; `GreedyTuner` is the first search (one node at a time, cheapest candidate model first,
each candidate measured on the exploration items only). A later, smarter explorer can replace it without touching
the experiment service: the service gives a tuner a `TuneContext` (measure a graph on some items, ask whether the
run budget allows more) and gets back what was tried.

Statistics (RESEARCH L9): candidates are chosen on the exploration items; the final graph is compared with the
original on the held-out confirmation items, and every interval is widened for the number of candidates tried.
"""

from dataclasses import dataclass, field
from typing import Protocol, runtime_checkable

from ..graph.schema import GraphBody, SessionNode
from .analysis import DIRECTION_ONLY, direction_only
from .models import ModelChoice,PairedOut, TuneChange, TuneResult, TuneStep, TuneSpec
from .stats import corrected_confidence, paired_stats

Vals = dict[int, dict[str, float | None]]  # item index -> metric key -> value


# ------------------------------------------------------------------------------------------ price order


def model_rank(runner: str, model: str, overrides: dict[tuple[str, str], float] | None = None) -> float:
    """How expensive a model is, only to order candidates (cheapest first). Local models are free (0); the hosted
    ones are ranked by the usual size tiers of their names; `ModelChoice.cost_rank` overrides all of this."""
    if overrides and (runner, model) in overrides:
        return overrides[(runner, model)]
    if runner == "ollama":
        return 0.0
    m = model.lower()
    if any(k in m for k in ("haiku", "mini", "flash", "nano", "lite")):
        return 1.0
    if any(k in m for k in ("opus", "-pro", "o1", "o3")):
        return 3.0
    return 2.0


def model_name(runner: str, model: str) -> str:
    return model or f"{runner} 기본 모델"


def with_model(body: GraphBody, node_id: str, runner: str, model: str) -> GraphBody:
    nodes = [n.model_copy(update={"config": n.config.model_copy(update={"runner": runner, "model": model})}) if n.id == node_id else n
             for n in body.nodes]
    return body.model_copy(update={"nodes": nodes})


# ------------------------------------------------------------------------------------------ what was tried


@dataclass
class Trial:
    node_id: str
    label: str
    from_ref: tuple[str, str]
    to_ref: tuple[str, str] | None = None  # None: the node was not tried
    cur: Vals = field(default_factory=dict)  # the graph so far, on the same items
    cand: Vals = field(default_factory=dict)
    adopted: bool = False
    reason: str = ""


@dataclass
class TuneOutcome:
    base: Vals  # the original graph on the exploration items
    trials: list[Trial]
    final: GraphBody  # the original with the adopted models
    final_vals: Vals  # ... on the exploration items
    stopped: str = ""  # why the search ended early (run budget), if it did


class TuneContext(Protocol):
    base: GraphBody
    spec: TuneSpec
    explore: list[int]
    metric_key: str

    async def measure(self, arm: str, body: GraphBody, indexes: list[int]) -> Vals:
        """Run `body` on those items (every call with the same `arm` name measures the same graph: finished runs are reused)."""

    def can_afford(self, runs: int) -> bool:
        """Whether `runs` more runs fit in the run budget."""

    async def report(self, outcome: TuneOutcome) -> None:
        """Tell the experiment how far the search has come (the screen shows it while it runs)."""


@runtime_checkable
class Tuner(Protocol):
    async def tune(self, ctx: TuneContext) -> TuneOutcome: ...


def _mean(vals: Vals, key: str, idx: list[int]) -> float | None:
    xs = [vals[i][key] for i in idx if i in vals and vals[i].get(key) is not None]
    return sum(xs) / len(xs) if xs else None  # type: ignore[arg-type]


class GreedyTuner:
    """For each node in the order given: try the candidate models that are cheaper than its current one, cheapest first,
    and keep the first that holds the target score and lowers the cost. The graph so far is the baseline of the next trial."""

    async def tune(self, ctx: TuneContext) -> TuneOutcome:
        spec, idx = ctx.spec, ctx.explore
        overrides = {(m.runner, m.model): m.cost_rank for m in spec.models if m.cost_rank is not None}
        nodes = {n.id: n for n in ctx.base.nodes}
        cur_body = ctx.base
        cur_vals = await ctx.measure("base", cur_body, idx)
        out = TuneOutcome(base=cur_vals, trials=[], final=cur_body, final_vals=cur_vals)

        for node_id in spec.nodes:
            node = nodes.get(node_id)
            label = (node.label.strip() or node_id) if node else node_id
            if not isinstance(node, SessionNode):
                out.trials.append(Trial(node_id, label, ("", ""), reason="세션 노드가 아니라 모델을 바꿀 수 없습니다."))
                continue
            here = (node.config.runner, node.config.model)
            rank = model_rank(*here, overrides)
            cands = sorted((m for m in spec.models if (m.runner, m.model) != here and model_rank(m.runner, m.model, overrides) < rank),
                           key=lambda m: model_rank(m.runner, m.model, overrides))
            if not cands:
                out.trials.append(Trial(node_id, label, here, reason=f"{model_name(*here)} 보다 싼 후보 모델이 없습니다."))
                continue
            for m in cands:
                if not ctx.can_afford(len(idx)):
                    out.stopped = "실행 횟수 예산이 다 되어 탐색을 멈췄습니다. 아직 시도하지 못한 후보가 남아 있습니다."
                    break
                body = with_model(cur_body, node_id, m.runner, m.model)
                cand_vals = await ctx.measure(f"t:{len(out.trials)}:{node_id}:{m.runner}/{m.model}", body, idx)
                ok, why = judge(cur_vals, cand_vals, idx, ctx.metric_key, spec.target_min)
                out.trials.append(Trial(node_id, label, here, (m.runner, m.model), cur_vals, cand_vals, ok, why))
                if ok:
                    cur_body, cur_vals = body, cand_vals
                    out.final, out.final_vals = cur_body, cur_vals
                await ctx.report(out)
                if ok:
                    break
            if out.stopped:
                break
        return out


def judge(cur: Vals, cand: Vals, idx: list[int], key: str, target_min: float) -> tuple[bool, str]:
    """Adopt a candidate when it keeps the target score and is cheaper than the graph so far."""
    if any(cand.get(i, {}).get(key) is None for i in idx):
        return False, "점수를 읽지 못한 항목이 있어 판단할 수 없습니다."
    score = _mean(cand, key, idx)
    if score is None or score < target_min:
        return False, f"점수 평균 {score:.1f}점이 목표 {target_min:g} 에 못 미칩니다." if score is not None else "점수가 없습니다."
    cost, before = _mean(cand, "cost", idx), _mean(cur, "cost", idx)
    if cost is None or before is None or cost >= before:
        return False, "목표는 지켰지만 비용이 줄지 않았습니다."
    return True, f"점수 평균 {score:.1f} (목표 {target_min:g} 이상) 이고 비용이 줄었습니다."


# ------------------------------------------------------------------------------------------ result


def _paired(a: Vals, b: Vals, idx: list[int], key: str, *, seed: int, confidence: float, min_effect: float | None = None) -> PairedOut:
    pairs = [(a[i][key], b[i][key]) for i in idx if i in a and i in b and a[i].get(key) is not None and b[i].get(key) is not None]
    res = paired_stats([p[0] for p in pairs], [p[1] for p in pairs], seed=seed, min_effect=min_effect, confidence=confidence)  # type: ignore[misc]
    return PairedOut(**res.to_dict())


def _signed(v: float, digits: int = 1) -> str:
    return f"{'+' if v >= 0 else '−'}{abs(v):.{digits}f}"


def _summary(label: str, frm: str, to: str, score: PairedOut, cost_rel: float | None) -> str:
    text = f"{label}: {frm} → {to}"
    if score.mean_diff is not None:
        hw = (score.ci_high - score.ci_low) / 2.0 if score.ci_low is not None and score.ci_high is not None else None
        text += f", 점수 {_signed(score.mean_diff)}" + (f" ± {hw:.1f}" if hw is not None else "")
    if cost_rel is not None:
        text += f", 비용 {'+' if cost_rel >= 0 else '−'}{abs(cost_rel) * 100:.0f}%"
    return text


def build_tune_result(
    spec: TuneSpec,
    outcome: TuneOutcome,
    *,
    seed: int,
    explore: list[int],
    confirm: list[int],
    split: bool,
    confirm_base: Vals | None,
    confirm_final: Vals | None,
    metric_label: str,
    runs_used: int,
    extra_warnings: list[str] | None = None,
) -> TuneResult:
    key = "score"
    tried = [t for t in outcome.trials if t.to_ref is not None]
    k = len(tried)
    conf = corrected_confidence(max(k, 1))
    steps: list[TuneStep] = []
    for t in outcome.trials:
        frm = model_name(*t.from_ref) if t.from_ref[0] else ""
        if t.to_ref is None:
            steps.append(TuneStep(node_id=t.node_id, label=t.label, from_model=frm, tried=False, reason=t.reason, summary=f"{t.label}: {t.reason}"))
            continue
        to = model_name(*t.to_ref)
        score = _paired(t.cur, t.cand, explore, key, seed=seed, confidence=conf)
        cost = _paired(t.cur, t.cand, explore, "cost", seed=seed, confidence=conf)
        steps.append(TuneStep(node_id=t.node_id, label=t.label, from_model=frm, to_model=to, runner=t.to_ref[0], model=t.to_ref[1], tried=True,
                              adopted=t.adopted, reason=t.reason, explore=score, cost_rel=cost.rel_diff,
                              summary=_summary(t.label, frm, to, score, cost.rel_diff)))

    adopted = [t for t in tried if t.adopted]
    warnings = list(extra_warnings or [])
    base_score = _mean(outcome.base, key, explore)
    if base_score is not None and base_score < spec.target_min:
        warnings.append(f"원래 그래프의 점수 평균({base_score:.1f})이 이미 목표({spec.target_min:g}) 미만이라 어떤 후보도 채택되지 않습니다. 목표를 낮추거나 항목을 늘려 보세요.")
    if not split:
        warnings.append("항목이 적어 탐색용/확정용으로 나누지 못했습니다(각각 2개 이상 필요). 최종 수치는 후보를 고른 항목과 같은 항목에서 나온 것이라 낙관적일 수 있습니다.")
    if k > 1:
        warnings.append(f"후보 {k}개를 시험해 고른 결과입니다 (비교 {k}회 중 선택됨). 신뢰구간은 {conf * 100:.1f}% 로 넓혀 보정했습니다 (Bonferroni).")
    if explore and len(explore) < 10:
        warnings.append(f"탐색 항목이 {len(explore)}개뿐이라 후보마다 판단이 흔들릴 수 있습니다. 최종 수치(확정용 항목)로 다시 확인하세요.")

    confirm_score = confirm_cost = None
    if adopted:
        if split and confirm_base is not None and confirm_final is not None:
            confirm_score = _paired(confirm_base, confirm_final, confirm, key, seed=seed, confidence=conf)
            confirm_cost = _paired(confirm_base, confirm_final, confirm, "cost", seed=seed, confidence=conf)
        elif not split:
            confirm_score = _paired(outcome.base, outcome.final_vals, explore, key, seed=seed, confidence=conf)
            confirm_cost = _paired(outcome.base, outcome.final_vals, explore, "cost", seed=seed, confidence=conf)
        else:
            warnings.append("확정용 항목을 돌릴 실행 예산이 남지 않아 최종 수치를 내지 못했습니다.")
        if confirm_score is not None and confirm_score.mean_b is not None and confirm_score.mean_b < spec.target_min:
            warnings.append(f"확정용 항목에서는 점수 평균이 {confirm_score.mean_b:.1f} 로 목표({spec.target_min:g}) 아래입니다. 탐색 항목에서만 목표를 넘겼을 수 있으니 적용 전에 확인하세요.")

    res = TuneResult(
        metric_label=metric_label, target_min=spec.target_min, base_score=base_score, final_score=_mean(outcome.final_vals, key, explore),
        steps=steps, trials=k, adopted=len(adopted), ci_level=conf, split=split, explore_items=explore, confirm_items=confirm,
        confirm=confirm_score, confirm_cost=confirm_cost, cost_rel=confirm_cost.rel_diff if confirm_cost else None,
        changes=[TuneChange(node_id=t.node_id, runner=t.to_ref[0], model=t.to_ref[1], label=t.label) for t in adopted if t.to_ref],  # type: ignore[misc]
        runs_used=runs_used, stopped=outcome.stopped, warnings=warnings,
    )
    if adopted and confirm_score is not None and confirm_score.mean_diff is not None:
        res.headline = (f"{len(adopted)}개 노드의 모델을 바꾸면 점수 {_signed(confirm_score.mean_diff)}"
                        + (f", 비용 {'+' if (res.cost_rel or 0) >= 0 else '−'}{abs(res.cost_rel or 0) * 100:.0f}%" if res.cost_rel is not None else "")
                        + " (확정용 항목 기준" + (f", {DIRECTION_ONLY}" if direction_only(confirm_score) else "") + ")")
    elif adopted:
        res.headline = f"{len(adopted)}개 노드의 모델을 더 싼 것으로 바꿀 수 있어 보입니다."
    elif k:
        res.headline = "목표 점수를 지키면서 더 싼 모델로 바꿀 수 있는 노드를 찾지 못했습니다."
    else:
        res.headline = "시험해 볼 후보가 없었습니다."
    return res


__all__ = ["GreedyTuner", "Tuner", "TuneContext", "TuneOutcome", "Trial", "build_tune_result", "model_rank", "with_model", "ModelChoice"]
