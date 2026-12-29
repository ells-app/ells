"""Scheduling helpers: topological order over the non-loop edges, and which nodes a loop re-runs."""

from ..graph.schema import Edge, GraphBody


def topological_order(graph: GraphBody) -> list[str]:
    """Kahn's algorithm over the non-loop edges. Ties keep the order the nodes have in the graph file."""
    ids = [n.id for n in graph.nodes]
    indeg = {i: 0 for i in ids}
    out: dict[str, list[str]] = {i: [] for i in ids}
    for e in graph.edges:
        if e.type != "loop":
            out[e.source].append(e.target)
            indeg[e.target] += 1
    order: list[str] = []
    ready = [i for i in ids if indeg[i] == 0]
    while ready:
        cur = ready.pop(0)
        order.append(cur)
        for nxt in out[cur]:
            indeg[nxt] -= 1
            if indeg[nxt] == 0:
                ready.append(nxt)
                ready.sort(key=ids.index)
    if len(order) != len(ids):
        raise ValueError("그래프에 loop 가 아닌 연결로 만든 순환이 있습니다.")
    return order


def _reach(adj: dict[str, list[str]], start: str) -> set[str]:
    seen = {start}
    stack = [start]
    while stack:
        for nxt in adj.get(stack.pop(), []):
            if nxt not in seen:
                seen.add(nxt)
                stack.append(nxt)
    return seen


def descendants(graph: GraphBody, node_id: str) -> set[str]:
    """`node_id` and everything reachable from it over the non-loop edges."""
    fwd: dict[str, list[str]] = {}
    for e in graph.edges:
        if e.type != "loop":
            fwd.setdefault(e.source, []).append(e.target)
    return _reach(fwd, node_id)


def loop_body(graph: GraphBody, loop_edge: Edge) -> set[str]:
    """Nodes that run again when `loop_edge` fires: those reachable from its target that can still reach its source.

    That is the stretch of the graph between "where we jump back to" and "where we jumped from", both included.
    """
    fwd: dict[str, list[str]] = {}
    back: dict[str, list[str]] = {}
    for e in graph.edges:
        if e.type != "loop":
            fwd.setdefault(e.source, []).append(e.target)
            back.setdefault(e.target, []).append(e.source)
    body = _reach(fwd, loop_edge.target) & _reach(back, loop_edge.source)
    body |= {loop_edge.target, loop_edge.source}
    return body
