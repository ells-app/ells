"""Turns the runs of an experiment into per-item numbers and the paired statistics (docs/ARCHITECTURE.md decision log, Phase 5)."""

from collections import defaultdict
from typing import Any

from ..runtime.items import ItemSpec
from ..storage.runs import RunStore
from .models import ExperimentCreate, ExperimentResult, ItemRowOut, MetricResult, NoiseOut, PairedOut
from .stats import half_width, paired_stats

ENDED_ITEM = ("completed", "failed", "rejected")

# key, label, unit, lower is better
METRICS = [
    ("score", "점수", "", False),
    ("pass_rate", "통과율", "", False),
    ("attempts", "평균 시도 횟수", "회", True),
    ("tokens", "토큰", "개", True),
    ("cost", "비용", "$", True),
    ("time", "시간", "초", True),
]

VERDICT_KO = {
    "no_data": "데이터 없음",
    "insufficient": "표본이 너무 적어 판정 불가",
    "different": "차이 있음",
    "no_difference": "차이 없음",
    "equivalent": "동등",
    "meaningful": "의미 있는 차이",
}


DIRECTION_ONLY = "방향만 참고"


def direction_only(s: PairedOut | None) -> bool:
    """Below the sample floor a sentence must not claim "a difference" or "no difference": only which way it went."""
    return s is not None and s.sample_level == "too_small" and s.verdict not in ("no_data", "insufficient")


def _number(v: Any) -> float | None:
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def unit_values(runs: RunStore, run_id: str, item_index: int, metric_node: str | None, metric_field: str) -> dict[str, float | None]:
    """What one run of one item produced. Everything is None for an item that never ended (cancelled, crashed)."""
    out: dict[str, float | None] = {k: None for k, *_ in METRICS}
    item = next((i for i in runs.list_items(run_id) if i.item_index == item_index), None)
    if item is None or item.status not in ENDED_ITEM:
        return out
    rows = runs.list_node_runs(run_id, item_index)
    out["pass_rate"] = 1.0 if item.passed else 0.0
    out["attempts"] = float(item.attempts) if item.attempts > 0 else None
    out["tokens"] = float(sum(n.tokens_in + n.tokens_out for n in rows))
    out["cost"] = float(sum(n.cost_usd or 0.0 for n in rows))
    out["time"] = sum(n.duration_ms for n in rows) / 1000.0
    if metric_node:
        for n in reversed(rows):
            if n.node_id == metric_node and n.status in ("completed", "reused") and n.output_json:
                v = _number(n.output_json.get(metric_field))
                if v is not None:
                    out["score"] = v
                    break
    return out


def _mean(values: list[float | None]) -> float | None:
    real = [v for v in values if v is not None]
    return sum(real) / len(real) if real else None


def build_result(
    runs: RunStore,
    cfg: ExperimentCreate,
    items: list[ItemSpec],
    units: list[tuple[str, int, int, str]],  # (arm, item_index, epoch, run_id)
    *,
    b_name: str = "B",
    noise: NoiseOut | None = None,
) -> ExperimentResult:
    metric_node = cfg.metric.node_id if cfg.metric else None
    metric_field = cfg.metric.field if cfg.metric else "score"
    per: dict[tuple[str, int], list[dict[str, float | None]]] = defaultdict(list)
    for arm, item_index, _epoch, run_id in units:
        per[(arm, item_index)].append(unit_values(runs, run_id, item_index, metric_node, metric_field))

    labels = {s.index: s.label for s in items}
    rows: list[ItemRowOut] = []
    for idx in sorted(labels):
        row = ItemRowOut(item_index=idx, label=labels[idx])
        for arm, target in (("a", row.a), ("b", row.b)):
            vals = per.get((arm, idx), [])
            for key, *_ in METRICS:
                target[key] = _mean([v[key] for v in vals])
        rows.append(row)

    seed = cfg.seed
    metrics: list[MetricResult] = []
    paired_main = 0
    for key, label, unit, lower in METRICS:
        if key == "score" and not cfg.metric:
            continue
        pairs = [(r.a[key], r.b[key]) for r in rows if r.a.get(key) is not None and r.b.get(key) is not None]
        a_vals = [p[0] for p in pairs]  # type: ignore[misc]
        b_vals = [p[1] for p in pairs]  # type: ignore[misc]
        # the "smallest meaningful difference" is given for the main metric (score, or pass rate without a metric node)
        main = key == ("score" if cfg.metric else "pass_rate")
        res = paired_stats(a_vals, b_vals, seed=seed, min_effect=cfg.min_effect if main else None)
        if main:
            paired_main = res.n
        metrics.append(MetricResult(key=key, label=label, unit=unit, lower_is_better=lower, stats=PairedOut(**res.to_dict())))

    result = ExperimentResult(metrics=metrics, rows=rows, items_total=len(rows), items_paired=paired_main, noise=noise)
    result.headline = headline(result, b_name if cfg.kind == "ab" else "A/A")
    return result


def headline(result: ExperimentResult, name: str) -> str:
    """"리뷰어 제거: 점수 -1.2 ± 2.0, 차이 없음 · 비용 -38%" """
    by_key = {m.key: m for m in result.metrics}
    main = by_key.get("score") or by_key.get("pass_rate")
    if main is None or main.stats.mean_diff is None:
        return f"{name}: 비교할 수 있는 항목이 없습니다."
    s = main.stats
    hw = half_width_of(s)
    text = f"{name}: {main.label} {s.mean_diff:+.1f}" + (f" ± {hw:.1f}" if hw is not None else "") + f", {DIRECTION_ONLY if direction_only(s) else VERDICT_KO.get(s.verdict, s.verdict)}"
    cost = by_key.get("cost")
    if cost is not None and cost.stats.rel_diff is not None:
        text += f" · 비용 {cost.stats.rel_diff * 100:+.0f}%"
    return text


def apply_sample_floor(kind: str, result: ExperimentResult, b_name: str) -> None:
    """Rewrites the sentence of a stored result whose numbers are below the sample floor (the database is not touched)."""
    if kind in ("ab", "aa"):
        main = next((m for m in result.metrics if m.key == "score"), None) or next((m for m in result.metrics if m.key == "pass_rate"), None)
        if main is not None and direction_only(main.stats):
            result.headline = headline(result, b_name if kind == "ab" else "A/A")
    elif kind == "ablation" and result.ablation is not None:
        best = next((r for r in result.ablation.rows if r.candidate and r.confirm is not None and r.confirm.mean_diff is not None), None)
        if best is not None and direction_only(best.confirm) and DIRECTION_ONLY not in result.headline:
            result.headline += f" ({DIRECTION_ONLY})"
    elif kind == "tune" and result.tune is not None and direction_only(result.tune.confirm):
        if DIRECTION_ONLY not in result.tune.headline:
            result.tune.headline = result.tune.headline.replace("확정용 항목 기준)", f"확정용 항목 기준, {DIRECTION_ONLY})")
            result.headline = result.tune.headline


def half_width_of(s: PairedOut) -> float | None:
    if s.ci_low is None or s.ci_high is None:
        return None
    return (s.ci_high - s.ci_low) / 2.0


__all__ = ["build_result", "headline", "unit_values", "half_width", "VERDICT_KO", "METRICS"]
