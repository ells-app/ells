import { beforeEach, describe, expect, it } from "vitest";
import { PALETTE, makeNodeId, paletteEntry } from "@/lib/catalog";
import { apiToFlow, flowToApi } from "@/lib/convert";
import { useGraphStore } from "./graphStore";

const get = () => useGraphStore.getState();
const usable = PALETTE.filter((p) => !p.disabledReason);

beforeEach(() => {
  useGraphStore.setState({
    graphId: null, name: "t", version: 0, nodes: [], edges: [], savedSnapshot: "", currentSnapshot: "",
    dirty: false, status: "ready", issues: [], validation: "unchecked", nodeIssues: {}, edgeIssues: {},
  });
});

describe("palette", () => {
  it("offers Claude / Ollama / 모의 실행 / GPT / Gemini plus the control and stage nodes; only auto is still disabled", () => {
    expect(usable.map((p) => p.id)).toEqual(["claude", "ollama", "mock", "gpt", "gemini", "input", "output", "dataset", "human", "checkpoint", "router", "export", "train", "register", "eval", "promote", "scicheck"]);
    const off = PALETTE.filter((p) => p.disabledReason);
    expect(off.map((p) => p.id)).toEqual(["auto"]);
    expect(paletteEntry("auto")).toBeUndefined();
    // GPT and Gemini are api-runner nodes; the palette greys them out when the provider has no key
    expect(paletteEntry("gpt")).toMatchObject({ provider: "openai" });
    expect(paletteEntry("gpt")!.config()).toMatchObject({ runner: "api", model: "openai/gpt-4o" });
    expect(paletteEntry("gemini")!.config()).toMatchObject({ runner: "api", model: "gemini/gemini-2.5-flash" });
    expect(paletteEntry("router")!.config()).toEqual({ rules: [], default_edge: "" });
  });

  it("maps the session entries to the right runners", () => {
    const runner = (id: string) => paletteEntry(id)!.config().runner;
    expect([runner("claude"), runner("ollama"), runner("mock")]).toEqual(["claude_code", "ollama", "mock"]);
  });

  it("makes readable, unique node ids", () => {
    expect(makeNodeId("claude", [])).toBe("claude_1");
    expect(makeNodeId("claude", ["claude_1", "claude_2", "mock_1"])).toBe("claude_3");
  });
});

describe("store <-> schema", () => {
  it("creates every palette node where it was dropped, and the saved form survives a round trip", () => {
    usable.forEach((entry, i) => get().addNode(entry, { x: 100 * i, y: 50 }));
    const { nodes } = get();
    expect(nodes.map((n) => n.data.kind)).toEqual(["session", "session", "session", "session", "session", "input", "output", "dataset", "human", "checkpoint", "router", "export", "train", "register", "eval", "promote", "scicheck"]);
    expect(nodes.map((n) => n.position.x)).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100, 1200, 1300, 1400, 1500, 1600]);
    expect(new Set(nodes.map((n) => n.id)).size).toBe(nodes.length);

    const body = flowToApi("t", get().nodes, get().edges);
    expect(flowToApi("t", ...Object.values(apiToFlow(body)) as [never, never])).toEqual(body);
  });

  it("selects the node that was just dropped (so the inspector opens on it) and marks the graph unsaved", () => {
    const id = get().addNode(paletteEntry("claude")!, { x: 0, y: 0 });
    expect(get().nodes.filter((n) => n.selected).map((n) => n.id)).toEqual([id]);
    expect(get().dirty).toBe(true);
  });

  it("starts every new connection as a handoff, and switching to loop adds an iteration cap", () => {
    get().addNode(paletteEntry("mock")!, { x: 0, y: 0 });
    get().addNode(paletteEntry("mock")!, { x: 300, y: 0 });
    get().onConnect({ source: "mock_1", target: "mock_2", sourceHandle: null, targetHandle: null });
    const edge = get().edges[0];
    expect(edge.data).toEqual({ kind: "handoff", config: {} });
    expect(edge.type).toBe("handoff");

    get().patchEdgeConfig(edge.id, { condition: "score < 85" });
    get().setEdgeKind(edge.id, "loop");
    const loop = get().edges[0];
    expect(loop.type).toBe("loop");
    expect(loop.data).toEqual({ kind: "loop", config: { condition: "score < 85", max_iterations: 3 } });
    expect(flowToApi("t", get().nodes, get().edges).edges![0]).toMatchObject({ type: "loop", config: { max_iterations: 3 } });

    get().setEdgeKind(edge.id, "handoff");
    expect(get().edges[0].data?.config).toEqual({ condition: "score < 85" });
  });

  it("patchNodeConfig merges and removes keys set to undefined", () => {
    const id = get().addNode(paletteEntry("ollama")!, { x: 0, y: 0 });
    get().patchNodeConfig(id, { model: "qwen3:14b", role: "x" });
    expect(get().nodes[0].data.config).toMatchObject({ runner: "ollama", model: "qwen3:14b", role: "x" });
    get().patchNodeConfig(id, { role: undefined });
    expect("role" in get().nodes[0].data.config).toBe(false);
  });

  it("deleteSelected removes the selected node together with its edges", () => {
    get().addNode(paletteEntry("mock")!, { x: 0, y: 0 });
    get().addNode(paletteEntry("mock")!, { x: 300, y: 0 });
    get().onConnect({ source: "mock_1", target: "mock_2", sourceHandle: null, targetHandle: null });
    get().selectItem({ nodeId: "mock_1" });
    get().deleteSelected();
    expect(get().nodes.map((n) => n.id)).toEqual(["mock_2"]);
    expect(get().edges).toEqual([]);
  });

  it("selecting or measuring does not make the graph dirty; editing and undoing it does and undoes", () => {
    const id = get().addNode(paletteEntry("mock")!, { x: 0, y: 0 });
    useGraphStore.setState({ savedSnapshot: get().currentSnapshot, dirty: false });
    get().selectItem({ nodeId: id });
    get().onNodesChange([{ id, type: "dimensions", dimensions: { width: 176, height: 76 } }]);
    expect(get().dirty).toBe(false);
    get().setNodeLabel(id, "다른 이름");
    expect(get().dirty).toBe(true);
    get().setNodeLabel(id, "모의 실행 세션");
    expect(get().dirty).toBe(false);
  });
});
