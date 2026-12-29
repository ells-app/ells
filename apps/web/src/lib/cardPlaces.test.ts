import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useGraphStore } from "@/store/graphStore";
import { cardsOverlap, placeCards, toCard } from "./cardPlaces";
import type { GraphBody } from "./convert";
import { autoLayout } from "./layout";

const template = (name: string) => JSON.parse(readFileSync(join(__dirname, `../../../../templates/${name}.json`), "utf-8")) as GraphBody;
const overlaps = (places: { x: number; y: number }[]) => places.flatMap((a, i) => places.slice(i + 1).filter((b) => cardsOverlap(a, b)));

describe("graphs from before cards", () => {
  for (const name of ["scicheck-round", "distill-loop", "distill-train-eval", "distill-parallel", "coding-team"]) {
    it(`arranges ${name} without overlapping cards, and stays saved`, async () => {
      useGraphStore.getState().loadGraph(template(name));
      const { nodes, edges } = useGraphStore.getState();
      useGraphStore.setState({ dirty: false, savedSnapshot: useGraphStore.getState().currentSnapshot });
      const places = placeCards(nodes, await autoLayout(nodes, edges, { width: 1100, height: 640 }));
      expect(Object.keys(places)).toHaveLength(nodes.length);
      expect(overlaps(Object.values(places))).toEqual([]);
      useGraphStore.getState().ensureCards(places);
      expect(useGraphStore.getState().dirty).toBe(false);
      expect(useGraphStore.getState().nodes.map((n) => n.position)).toEqual(nodes.map((n) => n.position));
    });
  }

  it("keeps a pinned station where it was, stretched to card spacing, and saved places as they are", () => {
    const node = (id: string, x: number, y: number, ui = {}) => ({ id, position: { x, y }, data: { ui } });
    const nodes = [node("saved", 0, 0, { card_pos: { x: 40, y: 50 } }), node("pinned", 240, 200, { pinned: true }), node("close", 250, 210, { pinned: true }), node("new", 0, 0)];
    const places = placeCards(nodes, { new: { x: 0, y: 0 } });
    expect(places.saved).toEqual({ x: 40, y: 50 });
    expect(places.pinned).toEqual(toCard({ x: 240, y: 200 }));
    expect(overlaps(Object.values(places))).toEqual([]);
  });
});
