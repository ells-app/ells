import { describe, expect, it } from "vitest";
import { nodeColor, nodeSubtitle, PROVIDER_COLORS } from "./catalog";
import { apiToFlow, edgeView, flowToApi, PARALLEL_COLOR } from "./convert";

describe("parallel edges and routers", () => {
  it("draws a parallel edge with its own type and colour, and saves it as `parallel`", () => {
    expect(edgeView("parallel")).toMatchObject({ type: "parallel", markerEnd: { color: PARALLEL_COLOR } });
    expect(edgeView("handoff").type).toBe("handoff");
    const body = {
      name: "g",
      nodes: [
        { id: "a", type: "session", label: "a", position: { x: 0, y: 0 }, config: {} },
        { id: "b", type: "session", label: "b", position: { x: 1, y: 0 }, config: {} },
        { id: "r", type: "router", label: "r", position: { x: 2, y: 0 }, config: { rules: [{ condition: "score >= 90", edge: "e2", label: "" }], default_edge: "e2" } },
      ],
      edges: [
        { id: "e1", source: "a", target: "b", type: "parallel", config: {} },
        { id: "e2", source: "r", target: "b", type: "handoff", config: {} },
      ],
    } as Parameters<typeof apiToFlow>[0] & { name: string };
    const { nodes, edges } = apiToFlow(body);
    expect(edges.map((e) => e.type)).toEqual(["parallel", "handoff"]);
    expect(flowToApi("g", nodes, edges)).toEqual(body);
  });

  it("no longer colours nodes by provider and describes a router by its rule count", () => {
    expect(nodeColor("session", { runner: "api", model: "openai/gpt-4o" })).toBe(PROVIDER_COLORS.openai);
    expect(nodeColor("session", { runner: "api", model: "gemini/gemini-2.5-flash" })).toBe(PROVIDER_COLORS.gemini);
    expect(nodeColor("session", { runner: "api", model: "typo" })).toBe(PROVIDER_COLORS.openai); // line colours mean groups, not providers
    expect(nodeSubtitle("router", { rules: [{}, {}] })).toBe("규칙 2개");
    expect(nodeSubtitle("router", {})).toBe("규칙 없음");
  });
});