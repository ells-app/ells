import { describe, expect, it } from "vitest";
import type { GraphBody } from "./convert";
import { pickRows } from "./layout";
import type { MapEdge } from "./map";
import { withoutInventedPaths } from "./startScreen";

describe("drafts", () => {
  it("leaves a data path the sentence did not give for the person to set", () => {
    const graph = { name: "g", nodes: [{ id: "d", type: "dataset" as const, label: "문제", config: { path: "data/made_up.jsonl" } }], edges: [] } as unknown as GraphBody;
    expect(withoutInventedPaths(graph, "문제를 풀어 줘").nodes?.[0].config).toEqual({ path: "" });
    expect(withoutInventedPaths(graph, "data/made_up.jsonl 을 풀어 줘").nodes?.[0].config).toEqual({ path: "data/made_up.jsonl" });
  });

  it("does not fold a row when that sends a line backwards and one row is still readable", () => {
    const edges = [{ id: "1", source: "a", target: "b" }, { id: "2", source: "b", target: "c" }] as MapEdge[];
    const folded = { a: { x: 0, y: 0 }, b: { x: 370, y: 0 }, c: { x: 0, y: 258 } };
    const row = { a: { x: 0, y: 0 }, b: { x: 370, y: 0 }, c: { x: 740, y: 0 } };
    expect(pickRows([{ places: folded, zoom: 1 }, { places: row, zoom: 0.85 }], edges)).toBe(row);
    expect(pickRows([{ places: folded, zoom: 1 }, { places: row, zoom: 0.5 }], edges)).toBe(folded);
  });
});
