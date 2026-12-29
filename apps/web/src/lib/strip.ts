/** The graph as one line, for the position strip and the small run maps: nodes in the order a run reaches them. */
type Node = { id: string };
type Edge = { source: string; target: string; data?: { kind: string } };

/** Forward edges decide (loops are ignored); among equals the order of the graph is kept. */
export function lineOrder<N extends Node>(nodes: N[], edges: Edge[]): N[] {
  const forward = edges.filter((e) => e.data?.kind !== "loop");
  const waiting = new Map(nodes.map((n) => [n.id, forward.filter((e) => e.target === n.id && e.source !== n.id).length]));
  const left = [...nodes];
  const out: N[] = [];
  while (left.length) {
    const i = left.findIndex((n) => waiting.get(n.id) === 0);
    const [next] = left.splice(Math.max(i, 0), 1); // a cycle without a loop edge: take the first one left
    out.push(next);
    for (const e of forward) if (e.source === next.id) waiting.set(e.target, (waiting.get(e.target) ?? 0) - 1);
  }
  return out;
}
