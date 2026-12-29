import { describe, expect, it } from "vitest";
import { apiToFlow, flowToApi, snapshotOf, type GraphBody } from "./convert";

// Every node type and both edge types the engine schema knows, with realistic configs.
const body = {
  name: "g",
  nodes: [
    {
      id: "s", type: "session", label: "학생", position: { x: 10.5, y: 20 },
      config: {
        runner: "ollama", model: "qwen3:8b", role: "요약", input_template: "{{inputs.dataset}}",
        output_format: "json",
        output_schema: { type: "object", properties: { score: { type: "number" }, tags: { type: "array", items: { type: "string" } } }, required: ["score"] },
        params: { temperature: 0.7, seed: 42 }, workdir: "shared", allowed_tools: ["Read"],
      },
    },
    { id: "d", type: "dataset", label: "데이터", position: { x: 0, y: 0 }, config: { source: "folder", path: "data/x", glob: "*.md", limit: 3 } },
    { id: "h", type: "human", label: "승인", position: { x: 300, y: -40 }, config: { once_per_run: false, message: "확인" } },
    { id: "c", type: "checkpoint", label: "저장", position: { x: 1, y: 2 }, config: {} },
    { id: "r", type: "router", label: "라우터", position: { x: 3, y: 4 }, config: { rules: [{ if: "x" }] } },
    { id: "t", type: "train", label: "학습", position: { x: 5, y: 6 }, config: {} },
    { id: "v", type: "eval", label: "평가", position: { x: 7, y: 8 }, config: {} },
  ],
  edges: [
    { id: "e1", source: "d", target: "s", type: "handoff", config: { as: "dataset", mode: "full" } },
    { id: "e2", source: "s", target: "h", type: "handoff", config: { as: "x", mode: "field", field: "score", condition: "score >= 85" } },
    { id: "e3", source: "h", target: "s", type: "loop", config: { as: "fb", condition: "approved == false", max_iterations: 5 } },
    { id: "e4", source: "s", target: "c", type: "handoff", config: {} },
  ],
} as GraphBody;

describe("graph <-> flow conversion", () => {
  it("round-trips every node type and edge type without loss", () => {
    const { nodes, edges } = apiToFlow(body);
    expect(nodes.map((n) => n.data.kind)).toEqual(["session", "dataset", "human", "checkpoint", "router", "train", "eval"]);
    expect(edges.map((e) => e.data?.kind)).toEqual(["handoff", "handoff", "loop", "handoff"]);
    expect(flowToApi("g", nodes, edges)).toEqual(body);
  });

  it("round-trips in the other direction too (flow -> api -> flow)", () => {
    const first = apiToFlow(body);
    const second = apiToFlow(flowToApi("g", first.nodes, first.edges));
    expect(second).toEqual(first);
  });

  it("keeps the engine node/edge type in data.kind, and picks the React Flow edge component from it", () => {
    const { nodes, edges } = apiToFlow(body);
    expect(nodes[2].type).toBe("agent");
    expect(nodes[2].data.kind).toBe("human");
    expect(edges.map((e) => e.type)).toEqual(["handoff", "handoff", "loop", "handoff"]);
  });

  it("does not leak view state (selected, dragging, measured, markers) into saved JSON", () => {
    const { nodes, edges } = apiToFlow(body);
    const noisy = nodes.map((n) => ({ ...n, selected: true, dragging: true, measured: { width: 100, height: 40 } }));
    const noisyEdges = edges.map((e) => ({ ...e, selected: true, animated: true }));
    expect(flowToApi("g", noisy, noisyEdges)).toEqual(body);
    expect(snapshotOf("g", noisy, noisyEdges)).toBe(snapshotOf("g", nodes, edges));
  });

  it("snapshot changes when a node moves, a config changes, or an edge is added", () => {
    const { nodes, edges } = apiToFlow(body);
    const base = snapshotOf("g", nodes, edges);
    const moved = nodes.map((n, i) => (i === 0 ? { ...n, position: { x: 11, y: 20 } } : n));
    expect(snapshotOf("g", moved, edges)).not.toBe(base);
    const edited = nodes.map((n, i) => (i === 0 ? { ...n, data: { ...n.data, config: { ...n.data.config, model: "other" } } } : n));
    expect(snapshotOf("g", edited, edges)).not.toBe(base);
    expect(snapshotOf("g", nodes, edges.slice(1))).not.toBe(base);
  });

  it("fills defaults for missing optional fields", () => {
    const { nodes, edges } = apiToFlow({
      nodes: [{ id: "x", type: "session", label: "", position: { x: 0, y: 0 }, config: {} }],
      edges: [{ id: "e", source: "x", target: "x", type: "handoff", config: {} }],
    } as GraphBody);
    expect(nodes[0].data.config).toEqual({});
    expect(edges[0].data?.kind).toBe("handoff");
  });
});
