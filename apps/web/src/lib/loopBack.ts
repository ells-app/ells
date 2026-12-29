/** "결과가 부족하면 되돌리기": the sentence form of a loop, and what it changes in the graph. */
import { useGraphStore } from "@/store/graphStore";
import { reaches } from "./connect";
import { outputFields } from "./stationCards";

export type LoopBack = { to: string; field: string; below: number; max: number };

/** Stations a line from here can go back to: those that lead here. */
export function backTargets<N extends { id: string }>(nodes: N[], edges: { source: string; target: string; data?: { kind: string } }[], from: string): N[] {
  return nodes.filter((n) => n.id !== from && reaches(edges, n.id, from));
}

/** "score < 85" -> ["score", 85]; null for anything longer. */
export function readBelow(condition: unknown): { field: string; below: number } | null {
  const m = typeof condition === "string" ? condition.match(/^\s*([\p{L}_][\p{L}\p{N}_.]*)\s*<\s*(\d+(?:\.\d+)?)\s*$/u) : null;
  return m ? { field: m[1], below: Number(m[2]) } : null;
}

export function saveLoopBack(from: string, { to, field, below, max }: LoopBack): void {
  const graph = () => useGraphStore.getState();
  const node = graph().nodes.find((n) => n.id === from);
  if (!node) return;
  // The condition reads a field of this station's answer: make sure it answers with one, and with something to hand back.
  if (node.data.kind === "session") {
    const has = outputFields(node.data.config);
    if (!has.includes(field)) {
      const schema = has.length ? (node.data.config.output_schema as { properties: Record<string, unknown>; required?: string[] }) : { properties: {}, required: [] };
      const properties = { ...schema.properties, [field]: { type: "number" }, ...(has.includes("feedback") ? {} : { feedback: { type: "string" } }) };
      graph().patchNodeConfig(from, { output_format: "json", output_schema: { type: "object", properties, required: Object.keys(properties) } });
    }
  }
  const find = () => graph().edges.find((e) => e.source === from && e.target === to);
  if (!find()) graph().onConnect({ source: from, target: to, sourceHandle: null, targetHandle: null });
  const edge = find();
  if (!edge) return;
  graph().setEdgeKind(edge.id, "loop");
  const fields = outputFields(graph().nodes.find((n) => n.id === from)!.data.config);
  graph().patchEdgeConfig(edge.id, {
    condition: `${field} < ${below}`,
    max_iterations: max,
    ...(!edge.data?.config.as && fields.includes("feedback") ? { as: "feedback", mode: "field", field: "feedback" } : {}),
  });
}
