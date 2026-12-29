"""Node ablation (Phase 7b): take one node out of the graph, run the result against the full graph, see what it was worth.

`ablate` builds the variant (the node's incoming and outgoing edges are joined so the rest of the graph still gets
its input) or says why that is not possible. `build_ablation_result` turns the runs into the per-node answer
"what does removing it do to the score and to the cost", with the statistics rules of RESEARCH L9: the nodes are
ranked on the exploration items, the numbers to believe come from the held-out confirmation items, and the
intervals are widened for the number of nodes compared.
"""

from collections import defaultdict

from ..graph.josa import josa
from ..graph.schema import (
    CheckpointNode,
    DatasetNode,
    Edge,
    EdgeConfig,
    ExportNode,
    GraphBody,
    HandoffEdge,
    HumanNode,
    Node,
    ParallelEdge,
    SessionNode,
)
from ..graph.validate import validate_graph
from ..runtime.items import ItemSpec
from ..storage.runs import RunStore
from .analysis import DIRECTION_ONLY, METRICS, _mean, direction_only, unit_values
from .models import AblationResult, AblationRow, ExperimentCreate, ExperimentResult, PairedOut, Variant
from .stats import corrected_confidence, paired_stats, split_items

REMOVABLE_TYPES = (SessionNode, HumanNode, CheckpointNode)
SAVES_COST = 0.15  # a node is only worth pointing out when taking it out saves at least this share of the cost


def _name(node: Node) -> str:
    return node.label.strip() or node.id


def ablate(graph: GraphBody, node_id: str, *, protect: set[str] | None = None) -> tuple[GraphBody | None, str]:
    """(graph without `node_id`, "") or (None, why the node cannot be taken out)."""
    nodes = {n.id: n for n in graph.nodes}
    node = nodes.get(node_id)
    if node is None:
        return None, "그 정거장이 그래프에 없습니다."
    name = _name(node)
    if isinstance(node, DatasetNode):
        return None, f"{josa(name, '은/는')} 데이터셋 정거장이라 항목을 만들어 주므로 뺄 수 없습니다."
    if not isinstance(node, REMOVABLE_TYPES):
        return None, f"'{name}' ({node.type}) 노드는 절제 대상이 아닙니다 (세션·사람 승인·체크포인트만 뺄 수 있습니다)."
    if node_id in (protect or set()):
        return None, f"{josa(name, '은/는')} 비교하는 지표를 내는 정거장이라 뺄 수 없습니다."
    for n in graph.nodes:
        if isinstance(n, ExportNode) and node_id in (n.config.source_node, n.config.score_node):
            return None, f"내보내기 노드 '{_name(n)}' 가 {josa(name, '을/를')} 참조하므로 뺄 수 없습니다."
    if any(e.type == "loop" and node_id in (e.source, e.target) for e in graph.edges):
        return None, f"{josa(name, '은/는')} 되돌아가는 선의 끝이라 우회할 수 없습니다."

    ins = [e for e in graph.edges if e.type != "loop" and e.target == node_id]
    outs = [e for e in graph.edges if e.type != "loop" and e.source == node_id]
    if not ins and outs:
        return None, f"{josa(name, '은/는')} 입력이 없는 시작 정거장이라 빼면 뒤 정거장들이 입력을 잃습니다."
    if len(ins) > 1 and len(outs) > 1:
        return None, f"{josa(name, '은/는')} 들어오는 선 {len(ins)}개와 나가는 연결 {len(outs)}개가 모두 여러 개인 분기·합류 지점이라 우회 방법이 하나로 정해지지 않습니다."
    for o in outs:
        if o.config.condition and o.config.condition.strip():
            return None, f"'{name}' 에서 나가는 연결에 조건이 있어(그 노드의 출력을 읽음) 빼면 판정할 수 없습니다."
        if o.config.mode != "full":
            return None, f"'{name}' 에서 나가는 연결이 출력의 일부(필드·파일)만 전달해 우회할 수 없습니다."

    kept_nodes = [n for n in graph.nodes if n.id != node_id]
    kept_edges: list[Edge] = [e for e in graph.edges if e.source != node_id and e.target != node_id]
    taken = {e.id for e in kept_edges}

    def fresh(base: str) -> str:
        cand, n = base, 1
        while cand in taken:
            n += 1
            cand = f"{base}__{n}"
        taken.add(cand)
        return cand

    for i in ins:
        for k, o in enumerate(outs):
            kind = ParallelEdge if i.type == "parallel" else HandoffEdge
            as_name = (i.config.as_ or i.source) if len(ins) > 1 else (o.config.as_ or node_id)
            cfg = EdgeConfig(as_=as_name, mode=i.config.mode, field=i.config.field,
                             condition=i.config.condition, required=i.config.required)
            kept_edges.append(kind(id=fresh(i.id if k == 0 else f"{i.id}__{o.id}"), source=i.source, target=o.target, config=cfg))

    variant = GraphBody(name=graph.name, nodes=kept_nodes, edges=kept_edges)
    errors = [x for x in validate_graph(variant) if x.level == "error"]
    if errors:
        return None, f"{josa(name, '을/를')} 빼면 그래프에 오류가 생깁니다: {errors[0].message}"
    return variant, ""


# --------------------------------------------------------------------------------------------- result


def _stats(a: dict[int, float | None], b: dict[int, float | None], idx: list[int], *, seed: int, min_effect: float | None,
           confidence: float) -> PairedOut:
    pairs = [(a[i], b[i]) for i in idx if a.get(i) is not None and b.get(i) is not None]
    res = paired_stats([p[0] for p in pairs], [p[1] for p in pairs], seed=seed, min_effect=min_effect, confidence=confidence)  # type: ignore[misc]
    return PairedOut(**res.to_dict())


def _half(s: PairedOut) -> float | None:
    return None if s.ci_low is None or s.ci_high is None else (s.ci_high - s.ci_low) / 2.0


def build_ablation_result(runs: RunStore, cfg: ExperimentCreate, items: list[ItemSpec],
                          units: list[tuple[str, int, int, str]]) -> ExperimentResult:
    metric_node = cfg.metric.node_id if cfg.metric else None
    metric_field = cfg.metric.field if cfg.metric else "score"
    key = "score" if cfg.metric else "pass_rate"
    label = next(m[1] for m in METRICS if m[0] == key)

    vals: dict[str, dict[int, dict[str, list[float | None]]]] = defaultdict(lambda: defaultdict(lambda: defaultdict(list)))
    for arm, item_index, _epoch, run_id in units:
        for k, v in unit_values(runs, run_id, item_index, metric_node, metric_field).items():
            vals[arm][item_index][k].append(v)

    def per_item(arm: str, k: str) -> dict[int, float | None]:
        return {i: _mean(vs[k]) for i, vs in vals.get(arm, {}).items()}

    indexes = sorted(s.index for s in items)
    explore, confirm, split = split_items(indexes, cfg.holdout_ratio, cfg.seed)
    runnable = [v for v in cfg.variants if v.graph_id]
    k = len(runnable)
    conf = corrected_confidence(k)
    base_main, base_cost = per_item("a", key), per_item("a", "cost")

    rows: list[AblationRow] = []
    for v in cfg.variants:
        if not v.graph_id:
            rows.append(AblationRow(node_id=v.node_id, label=v.label or v.node_id, skipped=v.skipped))
            continue
        arm = f"x:{v.node_id}"
        main, cost = per_item(arm, key), per_item(arm, "cost")
        ex = _stats(base_main, main, explore, seed=cfg.seed, min_effect=cfg.min_effect, confidence=conf)
        co = _stats(base_main, main, confirm, seed=cfg.seed, min_effect=cfg.min_effect, confidence=conf) if split else ex
        cs = _stats(base_cost, cost, indexes, seed=cfg.seed, min_effect=None, confidence=conf)
        # "Does not matter much": on the exploration items the interval does not rule out "no loss" ...
        harmless = ex.ci_low is not None and ex.ci_high is not None and ex.ci_high >= 0 and (cfg.min_effect is None or ex.ci_low > -cfg.min_effect)
        saves = cs.rel_diff is not None and cs.rel_diff <= -SAVES_COST  # ... and taking the node out saves real money
        rows.append(AblationRow(node_id=v.node_id, label=v.label or v.node_id, explore=ex, confirm=co, cost=cs,
                                cost_rel=cs.rel_diff, candidate=bool(harmless and saves)))
    rows.sort(key=lambda r: (bool(r.skipped), not r.candidate, r.cost_rel if r.cost_rel is not None else 0.0))

    warnings: list[str] = []
    if not split:
        warnings.append("항목이 적어 탐색용/확정용으로 나누지 못했습니다(각각 2개 이상 필요). 아래 수치는 후보를 고른 항목과 같은 항목에서 나온 것이라 낙관적일 수 있습니다.")
    if k > 1:
        warnings.append(f"노드 {k}개를 비교한 뒤 고른 결과입니다 (비교 {k}회 중 선택됨). 신뢰구간은 {conf * 100:.1f}% 로 넓혀 보정했습니다 (Bonferroni).")
    shown = next((r.confirm for r in rows if r.confirm is not None), None)
    if shown is not None and shown.sample_note:
        warnings.append(shown.sample_note)

    result = ExperimentResult(items_total=len(indexes), items_paired=shown.n if shown else 0)
    result.ablation = AblationResult(metric_label=label, rows=rows, split=split, explore_items=explore, confirm_items=confirm,
                                     comparisons=k, ci_level=conf, warnings=warnings)
    # (while the experiment is still running some arms have no numbers yet: the headline waits for the confirmation numbers)
    best = next((r for r in rows if r.candidate and r.confirm is not None and r.confirm.mean_diff is not None), None)
    if best is not None and best.confirm is not None and best.confirm.mean_diff is not None:
        hw = _half(best.confirm)
        result.headline = (f"{best.label} 제거: {label} {best.confirm.mean_diff:+.1f}" + (f" ± {hw:.1f}" if hw is not None else "")
                           + (f", 비용 {best.cost_rel * 100:+.0f}%" if best.cost_rel is not None else "") + " — 제거 후보"
                           + (f" ({DIRECTION_ONLY})" if direction_only(best.confirm) else ""))
    elif k:
        result.headline = "빼도 점수가 떨어지지 않으면서 비용이 15% 이상 줄어드는 노드를 찾지 못했습니다."
    else:
        result.headline = "실험할 수 있는 노드가 없었습니다."
    return result


__all__ = ["ablate", "build_ablation_result", "Variant"]
