import { describe, expect, it } from "vitest";
import { apiToFlow, type EditPreview } from "./convert";
import { diffSummary, previewElements } from "./editPreview";

const api = (nodes: string[], edges: [string, string, string][]) => ({
  name: "g",
  nodes: nodes.map((id) => ({ id, type: "session", label: id, position: { x: 0, y: 0 }, config: {} })),
  edges: edges.map(([id, source, target]) => ({ id, source, target, type: "handoff", config: {} })),
}) as never;

describe("natural-language edit preview", () => {
  const current = apiToFlow(api(["a", "b"], [["e1", "a", "b"]]));
  const preview = {
    ok: true,
    graph: api(["a", "c"], [["e1", "a", "c"]]),
    diff: { added_nodes: ["c"], removed_nodes: ["b"], updated_nodes: ["a"], added_edges: ["e2"], removed_edges: ["e1"] },
  } as unknown as EditPreview;

  it("draws additions dashed, removals faded and changes ringed on top of the real graph", () => {
    const shown = previewElements(current.nodes, current.edges, { ...preview, graph: api(["a", "c"], [["e2", "a", "c"]]) });
    const ghost = Object.fromEntries(shown.nodes.map((n) => [n.id, n.data.ghost]));
    expect(ghost).toEqual({ a: "updated", b: "removed", c: "added" });
    expect(Object.fromEntries(shown.edges.map((e) => [e.id, e.data?.ghost]))).toEqual({ e1: "removed", e2: "added" });
  });

  it("does not change the graph it was given", () => {
    previewElements(current.nodes, current.edges, preview);
    expect(current.nodes.every((n) => n.data.ghost === undefined)).toBe(true);
    expect(current.nodes).toHaveLength(2);
  });

  it("summarises the diff in words and says when nothing changes", () => {
    expect(diffSummary(preview.diff)).toBe("정거장 추가 1, 정거장 삭제 1, 정거장 설정 변경 1, 선 추가 1, 선 삭제 1");
    expect(diffSummary({ added_nodes: [], removed_nodes: [], updated_nodes: [], added_edges: [], removed_edges: [] })).toBe("변경 없음");
  });
});