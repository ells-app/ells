import { beforeEach, describe, expect, it } from "vitest";
import { paletteEntry } from "@/lib/catalog";
import { useGraphStore } from "./graphStore";
import { link, stationAt, unlinkedCount, useLinkStore } from "./linkStore";

const lines = () => useGraphStore.getState().edges.map((e) => [e.source, e.target]);

describe("joining two cards", () => {
  let a: string;
  let b: string;
  beforeEach(() => {
    useGraphStore.setState({ nodes: [], edges: [] });
    useLinkStore.getState().cancel();
    a = useGraphStore.getState().addNode(paletteEntry("mock")!, { x: 0, y: 0 });
    b = useGraphStore.getState().addNode(paletteEntry("mock")!, { x: 400, y: 0 });
  });

  it("a line dragged from the outgoing dot and dropped in the middle of a card joins them", () => {
    // what the canvas does at the end of a drag: find the card under the pointer, then draw
    const card = { closest: (selector: string) => (selector === ".react-flow__node" ? { getAttribute: () => b } : null) } as unknown as Element;
    link(a, stationAt(card)!);
    expect(lines()).toEqual([[a, b]]);
  });

  it("dropping on the empty canvas or on the card it came from draws nothing", () => {
    expect(stationAt({ closest: () => null } as unknown as Element)).toBeNull();
    link(a, a);
    expect(lines()).toEqual([]);
  });

  it("press the dot, then press a card", () => {
    useLinkStore.getState().start(a, { x: 1, y: 2 });
    useLinkStore.getState().finish(b);
    expect(lines()).toEqual([[a, b]]);
    expect(useLinkStore.getState().linking).toBeNull();
  });

  it("cancel leaves the graph alone, and so does pressing the same card again", () => {
    useLinkStore.getState().start(a, { x: 0, y: 0 });
    useLinkStore.getState().cancel();
    useLinkStore.getState().finish(b);
    useLinkStore.getState().start(a, { x: 0, y: 0 });
    useLinkStore.getState().finish(a);
    expect(lines()).toEqual([]);
    expect(useLinkStore.getState().linking).toBeNull();
  });

  it("the help line counts stations no line touches", () => {
    expect(unlinkedCount(useGraphStore.getState().nodes, useGraphStore.getState().edges)).toBe(2);
    link(a, b);
    expect(unlinkedCount(useGraphStore.getState().nodes, useGraphStore.getState().edges)).toBe(0);
  });
});
