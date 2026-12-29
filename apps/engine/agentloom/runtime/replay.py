"""Starting a run from what an earlier run recorded (RESEARCH L5/L6): nothing before the chosen node is called again."""

from ..graph.schema import GraphBody
from ..storage.runs import RunStore
from .executor import NodeResult, RunExecutor
from .scheduler import descendants
from .state import ExecState


def build_branch_state(graph: GraphBody, runs: RunStore, parent_id: str, node_id: str, new_run_id: str,
                       item_index: int = 0) -> ExecState:
    """State for a run that continues from `node_id`: that node and everything downstream of it start over,
    every other node keeps the latest output the parent recorded.

    Reused outputs are copied into the new run as `reused` node runs (no tokens, no cost), so the new run
    shows and stores everything it used. A node the parent never finished is not reused and simply runs.
    """
    redo = descendants(graph, node_id)
    by_node: dict[str, list] = {}
    for rec in runs.list_node_runs(parent_id, item_index):
        by_node.setdefault(rec.node_id, []).append(rec)

    st = ExecState(item_index=item_index)
    results: dict[str, NodeResult] = {}
    for node in graph.nodes:
        rows = by_node.get(node.id)
        if node.id in redo or not rows:
            continue
        last = rows[-1]
        if last.status in ("completed", "reused"):
            new_id = runs.clone_node_run(last, new_run_id, f"실행 {parent_id} 의 기록을 재사용")
            st.done.add(node.id)
            st.results[node.id] = new_id
            st.executions[node.id] = sum(1 for r in rows if r.status in ("completed", "reused"))
            results[node.id] = NodeResult(last.output_text or "", last.output_json, new_id)
        elif last.status == "skipped":
            st.skipped.add(node.id)
            runs.add_skipped(new_run_id, item_index, node.id, last.iteration, f"실행 {parent_id} 에서 건너뜀")
    for e in graph.edges:
        if e.type != "loop" and e.source in st.done:
            st.edge_active[e.id] = RunExecutor._condition_holds(e, results[e.source])
    return st
