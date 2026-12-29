import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { apiToFlow, type GraphBody } from "./convert";
import { badgeText, buildMap, conditionText, stationOf } from "./map";
import { around, crowding, rectsOverlap, roundedPath, segmentHits, simplify } from "./route";

const dir = join(__dirname, "../../../../templates");
const templates = readdirSync(dir)
  .filter((f) => f.endsWith(".json"))
  .map((f) => {
    const json = JSON.parse(readFileSync(join(dir, f), "utf-8"));
    return { name: f, ...apiToFlow((json.graph ?? json) as GraphBody) };
  });

describe("subway map", () => {
  it.each(templates)("$name: lines cross no station and no label", ({ nodes, edges }) => {
    const map = buildMap(nodes, edges);
    const problems: string[] = [];
    for (const e of edges) {
      const points = map.lines.get(e.id)!.points;
      for (let i = 0; i + 1 < points.length; i += 1) {
        const [a, b] = [points[i], points[i + 1]];
        expect(a.x === b.x || a.y === b.y).toBe(true);
        for (const n of nodes) {
          const own = (n.id === e.source && i === 0) || (n.id === e.target && i === points.length - 2);
          if (!own && segmentHits(a, b, around(stationOf(n.position), 14))) problems.push(`${e.id} through station ${n.id}`);
          if (segmentHits(a, b, map.labels.get(n.id)!)) problems.push(`${e.id} through the label of ${n.id}`);
        }
      }
    }
    const labels = [...map.labels];
    for (let i = 0; i < labels.length; i += 1) for (let j = i + 1; j < labels.length; j += 1) if (rectsOverlap(labels[i][1], labels[j][1])) problems.push(`labels ${labels[i][0]} / ${labels[j][0]}`);
    expect(problems).toEqual([]);
  });

  it.each(templates)("$name: no two lines run as one away from a station they share", ({ nodes, edges }) => {
    const map = buildMap(nodes, edges);
    const at = new Map(nodes.map((n) => [n.id, stationOf(n.position)]));
    const problems: string[] = [];
    edges.forEach((a, i) =>
      edges.slice(i + 1).forEach((b) => {
        const ends = [a.source, a.target].filter((id) => id === b.source || id === b.target).map((id) => at.get(id)!);
        const shared = crowding(map.lines.get(a.id)!.points, map.lines.get(b.id)!.points, ends);
        if (shared > 8) problems.push(`${a.id} + ${b.id}: ${Math.round(shared)}`);
      }),
    );
    expect(problems).toEqual([]);
  });

  it.each(templates)("$name: loops keep above the line", ({ nodes, edges }) => {
    const map = buildMap(nodes, edges);
    const at = new Map(nodes.map((n) => [n.id, stationOf(n.position)]));
    for (const e of edges.filter((x) => x.data?.kind === "loop")) {
      const top = Math.min(at.get(e.source)!.y, at.get(e.target)!.y);
      const points = map.lines.get(e.id)!.points;
      expect(Math.min(...points.map((p) => p.y))).toBeLessThan(top - 40);
      expect(Math.max(...points.map((p) => p.y))).toBeLessThanOrEqual(Math.max(at.get(e.source)!.y, at.get(e.target)!.y));
    }
  });

  it("sends a router's other road below", () => {
    const node = (id: string, x: number, kind = "session", config = {}) => ({ id, position: { x, y: 0 }, data: { kind, label: id, config } });
    const map = buildMap(
      [node("r", 0, "router", { rules: [{ edge: "yes" }] }), node("a", 260), node("b", 520)],
      [{ id: "yes", source: "r", target: "a" }, { id: "no", source: "r", target: "b" }],
    );
    const ys = map.lines.get("no")!.points.map((p) => p.y);
    expect(Math.min(...ys)).toBe(stationOf({ x: 0, y: 0 }).y);
    expect(Math.max(...ys)).toBeGreaterThan(stationOf({ x: 0, y: 0 }).y + 40);
  });

  it("sends a loop over the top of the main line, with its condition on a badge", () => {
    const node = (id: string, x: number) => ({ id, position: { x, y: 0 }, data: { kind: "session", label: id, config: {} } });
    const loop = { id: "l", source: "b", target: "a", data: { kind: "loop", config: { condition: "score < 85", max_iterations: 5 } } };
    const map = buildMap([node("a", 0), node("b", 260)], [{ id: "h", source: "a", target: "b" }, loop]);
    const line = map.lines.get("l")!;
    expect(Math.min(...line.points.map((p) => p.y))).toBeLessThan(stationOf({ x: 0, y: 0 }).y - 40);
    expect(line.badge?.text).toBe("85점 미만 시, 최대 5회");
    expect(map.lines.get("h")!.points).toHaveLength(2);
  });

  it("colours lines by group order and leaves ungrouped nodes on the third line", () => {
    const node = (id: string, x: number, group?: string) => ({ id, position: { x, y: 0 }, data: { kind: "session", label: id, config: {}, group } });
    const map = buildMap([node("a", 0, "one"), node("b", 260, "two"), node("c", 520)], []);
    expect(["a", "b", "c"].map((id) => map.stations.get(id)!.color)).toEqual(["var(--color-line-1)", "var(--color-line-2)", "var(--color-line-3)"]);
  });

  it("colours a hand-over after the section it leads into, a loop after the one it leaves", () => {
    const node = (id: string, x: number, group: string) => ({ id, position: { x, y: 0 }, data: { kind: "session", label: id, config: {}, group } });
    const map = buildMap([node("a", 0, "one"), node("b", 260, "two"), node("c", 520, "three")], [
      { id: "ab", source: "a", target: "b" }, { id: "bc", source: "b", target: "c" },
      { id: "back", source: "b", target: "a", data: { kind: "loop", config: {} } },
    ]);
    expect(["ab", "bc", "back"].map((id) => map.lines.get(id)!.color)).toEqual(["var(--color-line-2)", "var(--color-line-3)", "var(--color-line-2)"]);
  });

  it("draws every road of a router but the first as a branch", () => {
    const node = (id: string, x: number, y: number, kind = "session", config = {}) => ({ id, position: { x, y }, data: { kind, label: id, config } });
    const map = buildMap(
      [node("r", 0, 0, "router", { rules: [{ edge: "yes" }] }), node("a", 260, 0), node("b", 260, 200)],
      [{ id: "no", source: "r", target: "b" }, { id: "yes", source: "r", target: "a" }],
    );
    expect([map.lines.get("yes")!.role, map.lines.get("no")!.role]).toEqual(["main", "branch"]);
    expect(map.stations.get("b")!.terminal).toBe(true);
  });

  it("writes conditions as words only when they are plain comparisons", () => {
    expect(conditionText("score >= 85")).toBe("85점 이상 시");
    expect(conditionText("ok == true")).toBe("통과면");
    expect(conditionText("delta.f1_strict >= 0.01")).toBe("f1 0.01 이상 시");
    expect(conditionText("len(a) > b")).toBe("len(a) > b");
    expect(badgeText({ id: "e", source: "a", target: "b", data: { kind: "handoff", config: {} } })).toBe("");
  });

  it("rounds corners without overshooting short runs", () => {
    expect(simplify([{ x: 0, y: 0 }, { x: 5, y: 0 }, { x: 10, y: 0 }])).toHaveLength(2);
    expect(roundedPath([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 100 }])).toBe("M 0,0 L 5,0 Q 10,0 10,5 L 10,100");
  });
});
