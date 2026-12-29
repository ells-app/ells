import { beforeEach, describe, expect, it, vi } from "vitest";
import { useGraphStore } from "@/store/graphStore";
import { freeSpot, searchStations } from "./addStation";
import { paletteEntry } from "./catalog";

describe("add-station list", () => {
  it("finds by name and by group, ignoring case", () => {
    expect(searchStations("OLLAMA").map((p) => p.id)).toEqual(["ollama", "register"]);
    expect(searchStations("흐름").map((p) => p.id)).toContain("human");
    expect(searchStations("학습 평가").map((p) => p.id)).toEqual(["eval"]);
    expect(searchStations("없는것")).toEqual([]);
  });

  it("finds an empty card place right of the station the line came from", () => {
    const places = [{ id: "a", position: { x: 0, y: 0 } }, { id: "b", position: { x: 370, y: 0 } }];
    expect(freeSpot(places, "a")).toEqual({ x: 370, y: 258 });
    expect(freeSpot(places)).toEqual({ x: 0, y: 258 });
    expect(freeSpot([])).toEqual({ x: 0, y: 0 });
  });
});

// The three ways of adding (toolbar, double-click, dragged-out line) all end in this one action.
describe("addStation", () => {
  beforeEach(() => {
    vi.useFakeTimers(); // validation is debounced; never reach the engine
    useGraphStore.setState({ nodes: [], edges: [] });
  });

  it("puts the card at the point, selected, with a station place for the read-only maps", () => {
    const id = useGraphStore.getState().addStation(paletteEntry("mock")!, { x: 370, y: 258 });
    const [node] = useGraphStore.getState().nodes;
    expect(node).toMatchObject({ id, position: { x: 240, y: 200 }, selected: true });
    expect(node.data.ui?.card_pos).toEqual({ x: 370, y: 258 });
    expect(useGraphStore.getState().edges).toEqual([]);
  });

  it("connects it when it was added from a station, and a line back becomes a loop", () => {
    const { addStation } = useGraphStore.getState();
    const from = addStation(paletteEntry("mock")!, { x: 0, y: 0 });
    const to = addStation(paletteEntry("mock")!, { x: 370, y: 0 }, from);
    expect(useGraphStore.getState().edges).toMatchObject([{ source: from, target: to, data: { kind: "handoff" } }]);
    useGraphStore.getState().onConnect({ source: to, target: from, sourceHandle: null, targetHandle: null });
    const { edges } = useGraphStore.getState();
    expect(edges[1]).toMatchObject({ data: { kind: "loop", config: { max_iterations: 3 } }, selected: true });
  });
});
