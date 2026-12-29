import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { useGraphStore } from "@/store/graphStore";
import { apiToFlow, flowToApi, type GraphBody } from "./convert";
import { autoLayout, ROW_LENGTH } from "./layout";
import { snap } from "./snap";
import { zoomLevel } from "./zoom";

const template = (name: string) => {
  const json = JSON.parse(readFileSync(join(__dirname, `../../../../templates/${name}.json`), "utf-8"));
  return (json.graph ?? json) as GraphBody;
};

describe("old graphs and display fields", () => {
  it("opens a graph without them and saves it back without adding any", () => {
    const body = template("distill-loop");
    const { nodes, edges } = apiToFlow(body);
    expect(nodes[0].position).toEqual(body.nodes![0].position);
    expect(flowToApi("x", nodes, edges).nodes!.some((n) => "ui" in n)).toBe(false);
  });

  it("keeps memo, pin and map place through a save, and prefers the saved free place", () => {
    const ui = { free_pos: { x: 40, y: 60 }, map_pos: { x: 240, y: 0 }, pinned: true, memo: "첫 단계" };
    const { nodes, edges } = apiToFlow({ name: "x", nodes: [{ id: "a", type: "session", position: { x: 1, y: 2 }, config: {}, ui }], edges: [] } as never);
    expect(nodes[0].position).toEqual({ x: 40, y: 60 });
    expect((flowToApi("x", nodes, edges).nodes![0] as { ui?: unknown }).ui).toEqual(ui);
  });
});

describe("tidy up", () => {
  beforeEach(() => useGraphStore.getState().loadGraph(template("scicheck-round")));

  it("moves every card but the pinned one", async () => {
    const store = useGraphStore.getState();
    const [first, second] = store.nodes;
    store.ensureCards(Object.fromEntries(store.nodes.map((n, i) => [n.id, { x: i * 400, y: 0 }])));
    store.patchNodeUi(first.id, { pinned: true });
    useGraphStore.getState().arrange(Object.fromEntries(store.nodes.map((n) => [n.id, { x: 7, y: 7 }])));
    const after = useGraphStore.getState().nodes;
    expect(after[0].data.ui?.card_pos).toEqual({ x: 0, y: 0 });
    expect(after[1].data.ui?.card_pos).toEqual({ x: 7, y: 7 });
    expect(after[1].position).toEqual(second.position); // the station place is kept as it was
  });

  it("puts the station that splits and the one that joins halfway between the parallel ones", async () => {
    const node = (id: string) => ({ id, type: "session", position: { x: 0, y: 0 }, config: {} });
    const edge = (source: string, target: string) => ({ id: `${source}-${target}`, source, target, type: "handoff", config: {} });
    const { nodes, edges } = apiToFlow({
      name: "x",
      nodes: ["student", "teacher", "rule", "merge", "done", "reject"].map(node),
      edges: [edge("student", "teacher"), edge("student", "rule"), edge("teacher", "merge"), edge("rule", "merge"), edge("merge", "done"), edge("merge", "reject"), edge("done", "student")].map((e) =>
        e.id === "done-student" ? { ...e, type: "loop" } : e),
    } as never);
    const places = await autoLayout(nodes, edges);
    const middle = (places.teacher.y + places.rule.y) / 2;
    expect(places.teacher.y).not.toBe(places.rule.y);
    expect(places.student.y).toBe(middle);
    expect(places.merge.y).toBe(middle);
  });

  it("lays a long chain out in rows no longer than the limit, one group per row", async () => {
    const { nodes, edges } = useGraphStore.getState();
    const places = await autoLayout(nodes, edges);
    const rows = new Map<number, string[]>();
    for (const n of nodes) rows.set(places[n.id].y, [...(rows.get(places[n.id].y) ?? []), n.data.group ?? ""]);
    for (const groups of rows.values()) {
      expect(groups.length).toBeLessThanOrEqual(ROW_LENGTH);
      expect(new Set(groups).size).toBe(1);
    }
    expect(new Set(Object.values(places).map((p) => `${p.x},${p.y}`)).size).toBe(nodes.length);
  });
});

describe("dragging", () => {
  it("lines up with a near station and says where", () => {
    expect(snap({ x: 205, y: 96 }, [{ x: 0, y: 100 }], { align: true, grid: false })).toEqual({ position: { x: 205, y: 100 }, guide: { y: 100 } });
  });

  it("can be turned off, or snap to the grid instead", () => {
    expect(snap({ x: 205, y: 96 }, [{ x: 0, y: 100 }], { align: false, grid: false }).position).toEqual({ x: 205, y: 96 });
    expect(snap({ x: 209, y: 91 }, [], { align: true, grid: true }).position).toEqual({ x: 200, y: 100 });
  });
});

describe("map zoom", () => {
  it("adds the memo line at 0.8", () => {
    expect([0.5, 0.79, 0.8, 1.5].map(zoomLevel)).toEqual(["far", "far", "mid", "mid"]);
  });
});
