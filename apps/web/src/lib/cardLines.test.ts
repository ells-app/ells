import { describe, expect, it } from "vitest";
import { cardRect } from "./cards";
import { autoLayout } from "./layout";
import { buildMap, type MapEdge, type MapNode } from "./map";
import { segmentHits } from "./route";

const node = (id: string, group: string, kind = "session"): MapNode => ({ id, position: { x: 0, y: 0 }, data: { kind, label: id, config: {}, group } });
const link = (source: string, target: string, kind = "handoff", config = {}): MapEdge => ({ id: `${source}-${target}`, source, target, data: { kind, config } });

/** The graph of the mockups: dataset, student, two graders that join, then checks and a training section. */
const nodes = [
  node("data", "작성", "dataset"), node("student", "작성"), node("teacher", "채점"), node("rule", "채점"), node("merge", "채점"),
  node("check", "검증"), node("human", "검증", "human"), node("export", "검증", "export"), node("train", "학습", "train"),
  node("ollama", "학습", "register"), node("eval", "학습", "eval"), node("stop", "학습", "promote"),
];
const chain = ["merge", "check", "human", "export", "train", "ollama", "eval", "stop"];
const edges = [
  link("data", "student"), link("student", "teacher", "parallel"), link("student", "rule", "parallel"), link("teacher", "merge"), link("rule", "merge"),
  ...chain.slice(1).map((to, i) => link(chain[i], to)),
  link("merge", "student", "loop", { condition: "score < 85", max_iterations: 5 }),
];

describe("card view lines never pass behind a card", () => {
  for (const screen of [{ width: 1440, height: 750 }, { width: 1280, height: 650 }, { width: 3000, height: 900 }]) {
    it(`${screen.width}x${screen.height}`, async () => {
      const places = await autoLayout(nodes, edges, screen);
      const map = buildMap(nodes.map((n) => ({ ...n, position: places[n.id] })), edges, true);
      for (const [id, line] of map.lines) {
        line.points.slice(1).forEach((b, i) => {
          for (const n of nodes) expect(segmentHits(line.points[i], b, cardRect(places[n.id])), `${id} over ${n.id}`).toBe(false);
        });
      }
      const top = Math.min(...Object.values(places).map((p) => p.y));
      const loop = map.lines.get("merge-student")!;
      expect(Math.min(...loop.points.map((p) => p.y))).toBe(top - 40);
      expect(loop.badge?.y).toBe(top - 40);
    });
  }
});
