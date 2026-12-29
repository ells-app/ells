/** The canvas while a natural-language edit is being looked at: the graph as it is, plus what the patch would add
 *  (dashed), remove (faded) or change (ringed). Pure: nothing here touches the saved graph. */

import { NODE_HEIGHT, NODE_WIDTH } from "./catalog";
import { apiToFlow, type AgentEdge, type AgentNode, type EditPreview } from "./convert";
import { ko } from "../copy/ko";

export function previewElements(
  nodes: AgentNode[],
  edges: AgentEdge[],
  preview: Pick<EditPreview, "graph" | "diff">,
  measured: Record<string, { width: number; height: number }> = {},
): { nodes: AgentNode[]; edges: AgentEdge[] } {
  const d = preview.diff;
  const removedN = new Set(d?.removed_nodes ?? []);
  const updatedN = new Set(d?.updated_nodes ?? []);
  const removedE = new Set(d?.removed_edges ?? []);
  const addedN = new Set(d?.added_nodes ?? []);
  const addedE = new Set(d?.added_edges ?? []);
  const result = preview.graph ? apiToFlow(preview.graph) : { nodes: [], edges: [] };

  const outNodes: AgentNode[] = nodes.map((n) =>
    removedN.has(n.id) ? { ...n, data: { ...n.data, ghost: "removed" as const } }
      : updatedN.has(n.id) ? { ...n, data: { ...n.data, ghost: "updated" as const } }
      : n);
  for (const n of result.nodes) if (addedN.has(n.id)) // The store never hears about preview nodes, so nobody would measure them: give them their size up front (else they stay hidden).
    outNodes.push({ ...n, ...(measured[n.id] ? { measured: measured[n.id] } : {}), initialWidth: NODE_WIDTH, initialHeight: NODE_HEIGHT, data: { ...n.data, ghost: "added" as const } });

  const outEdges: AgentEdge[] = edges.map((e) =>
    removedE.has(e.id) ? { ...e, data: { kind: e.data?.kind ?? "handoff", config: e.data?.config ?? {}, ghost: "removed" as const } } : e);
  for (const e of result.edges) {
    if (addedE.has(e.id)) outEdges.push({ ...e, data: { kind: e.data?.kind ?? "handoff", config: e.data?.config ?? {}, ghost: "added" as const } });
  }
  return { nodes: outNodes, edges: outEdges };
}

export function diffSummary(diff: EditPreview["diff"]): string {
  const parts: [string, number][] = [
    [ko.editPreview.diffSummary, diff?.added_nodes?.length ?? 0],
    [ko.editPreview.diffSummary2, diff?.removed_nodes?.length ?? 0],
    [ko.editPreview.diffSummary3, diff?.updated_nodes?.length ?? 0],
    [ko.editPreview.diffSummary4, diff?.added_edges?.length ?? 0],
    [ko.editPreview.diffSummary5, diff?.removed_edges?.length ?? 0],
  ];
  const shown = parts.filter(([, n]) => n > 0).map(([t, n]) => `${t} ${n}`);
  return shown.length ? shown.join(", ") : ko.editPreview.diffSummary6;
}