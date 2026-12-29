/** Turns the graph on a canvas into the subway map: line colours, routed paths, badges, label places. View only. */
import { CARD, cardRect, routeCards } from "./cards";
import { NODE_WIDTH, STATION_Y } from "./catalog";
import { inputAliases, plain, portLabels, portName } from "./names";
import { around, badgeSpot, labelSide, rectsOverlap, routeEdges, roundedPath, type Point, type Rect, type Side } from "./route";
import { tx } from "../copy";

export type MapNode = {
  id: string;
  position: Point;
  data: { kind: string; label: string; config: Record<string, unknown>; group?: string };
};
export type MapEdge = { id: string; source: string; target: string; data?: { kind: string; config: Record<string, unknown> } };

export type StationView = { color: string; side: Side; terminal: boolean; card: boolean; receives: string[]; sends: string[]; aliases: Record<string, string> };
export type LineView = {
  points: Point[];
  path: string;
  color: string;
  role: "main" | "loop" | "branch";
  badge: (Point & { text: string }) | null;
};
export type SubwayMap = {
  stations: Map<string, StationView>;
  lines: Map<string, LineView>;
  labels: Map<string, Rect>;
};

/** Line colours go to groups in the order they appear; nodes without a group ride the third line. */
export const LINE_COLORS = [1, 2, 3, 4, 5].map((n) => `var(--color-line-${n})`);
export const NO_GROUP_COLOR = LINE_COLORS[2];
export const BRANCH_COLOR = "var(--color-dim)";

export const stationOf = (position: Point): Point => ({ x: position.x + NODE_WIDTH / 2, y: position.y + STATION_Y });

export function groupColors(nodes: MapNode[]): Map<string, string> {
  const colors = new Map<string, string>();
  for (const n of nodes) {
    const name = n.data.group;
    if (name && !colors.has(name)) colors.set(name, LINE_COLORS[colors.size % LINE_COLORS.length]);
  }
  return colors;
}

/** "score < 85" reads "점수 85 미만이면"; anything less plain is shown as written. */
export function conditionText(condition: string): string {
  const flag = condition.trim().match(/^([\w.]+)\s*==\s*(true|false)$/);
  if (flag) {
    const what = flag[1] === "ok" ? "" : `${portName(flag[1])} `;
    return `${what}${flag[2] === "true" ? tx.map.conditionText : tx.map.conditionText2}`;
  }
  const m = condition.trim().match(/^([\p{L}\p{N}_.]+)\s*(<=|>=|<|>)\s*(-?\d+(?:\.\d+)?)$/u);
  if (!m) return plain(condition.trim());
  const word = { "<": tx.map.conditionText3, "<=": tx.map.conditionText4, ">": tx.map.conditionText5, ">=": tx.map.conditionText6 }[m[2] as "<" | "<=" | ">" | ">="];
  return m[1] === "score" || m[1] === tx.map.conditionText7 ? tx.map.conditionText8(m[3], word) : tx.map.conditionText9(plain(portName(m[1])), m[3], word);
}

export function badgeText(edge: MapEdge): string {
  const config = edge.data?.config ?? {};
  const condition = typeof config.condition === "string" ? conditionText(config.condition) : "";
  if (edge.data?.kind !== "loop") return condition ? tx.map.conditionLabel(condition) : "";
  const name = String((config.mode === "field" ? config.field : config.as) ?? "").trim();
  const carried = name ? portName(name) : "";
  const max = typeof config.max_iterations === "number" ? tx.map.badgeText(config.max_iterations) : tx.map.badgeText2;
  if (!condition && !carried) return tx.map.badgeText3(max);
  return tx.map.loopLabel(condition, carried, max);
}

/** Rough text width: enough to keep labels and lines apart without measuring the DOM. */
export const textWidth = (text: string, size: number) => [...text].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e7f ? size : size * 0.58), 0);
export const LABEL_WIDTH = 168;

export function labelSize(label: string, hasDetail: boolean): { width: number; height: number } {
  const full = textWidth(label || tx.map.labelSize, 13.5);
  const lines = full > LABEL_WIDTH ? 2 : 1;
  return { width: Math.min(LABEL_WIDTH, Math.max(full, hasDetail ? 90 : 0)), height: lines * 18 + (hasDetail ? 17 : 0) };
}

/** The middle of the highest level stretch of a line, or null when something is already there. */
function topRunMiddle(points: Point[], width: number, height: number, taken: Rect[]): Point | null {
  const top = Math.min(...points.map((p) => p.y));
  const i = points.findIndex((p, j) => p.y === top && points[j + 1]?.y === top);
  if (i < 0) return null;
  const mid = { x: (points[i].x + points[i + 1].x) / 2, y: top };
  const box = { x0: mid.x - width / 2, y0: top - height / 2, x1: mid.x + width / 2, y1: top + height / 2 };
  return taken.some((r) => rectsOverlap(r, box)) ? null : mid;
}

/** Edges leaving a router that are not the first rule's way: the other roads. */
function branches(nodes: MapNode[], edges: MapEdge[]): Set<string> {
  const out = new Set<string>();
  for (const node of nodes) {
    if (node.data.kind !== "router") continue;
    const leaving = edges.filter((e) => e.source === node.id);
    const rules = Array.isArray(node.data.config.rules) ? (node.data.config.rules as { edge?: string }[]) : [];
    const main = leaving.find((e) => e.id === rules[0]?.edge) ?? leaving[0];
    for (const e of leaving) if (e !== main) out.add(e.id);
  }
  return out;
}

/** What comes in, by the word the screen uses: the hand-over name, or the sending station when that has no Korean word. */
const received = (edges: MapEdge[], byId: Map<string, MapNode>) =>
  [...portLabels(edges.flatMap((e) => {
    const name = String(e.data?.config.as ?? "").trim();
    return name ? [{ name, source: byId.get(e.source)?.data.label || name }] : [];
  })).values()];

/** The names the connections hand things over under (`as`), without repeats. */
const names = (edges: MapEdge[]) => [...new Set(edges.map((e) => String(e.data?.config.as ?? "").trim()).filter(Boolean))];

/** The fields a session answers with, when it answers in JSON. */
function outputs(node: MapNode): string[] | null {
  const schema = node.data.config.output_schema as { properties?: Record<string, unknown> } | undefined;
  const fields = node.data.config.output_format === "json" ? Object.keys(schema?.properties ?? {}) : [];
  return fields.length ? fields : null;
}

/** With `cards`, node positions are card corners and lines run between card sides. */
export function buildMap(nodes: MapNode[], edges: MapEdge[], cards = false): SubwayMap {
  const colors = groupColors(nodes);
  const colorOf = (n: MapNode | undefined) => (n?.data.group ? colors.get(n.data.group)! : NO_GROUP_COLOR);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const at = new Map(nodes.map((n) => [n.id, stationOf(n.position)]));

  const other = branches(nodes, edges);
  const wanted = edges.map((e) => ({ id: e.id, source: e.source, target: e.target, loop: e.data?.kind === "loop", below: other.has(e.id), shares: e.data?.kind === "parallel" }));
  const routed = cards ? routeCards(new Map(nodes.map((n) => [n.id, n.position])), wanted) : routeEdges(at, wanted, []);
  const taken: Rect[] = [...(cards ? nodes.map((n) => cardRect(n.position)) : [...at.values()].map((p) => around(p, 16)))];

  const lines = new Map<string, LineView>();
  for (const e of edges) {
    const points = routed.get(e.id);
    if (!points) continue;
    const text = badgeText(e);
    let badge: LineView["badge"] = null;
    if (text) {
      const width = textWidth(text, 12) + 22;
      // Among the cards a loop's condition sits in the middle of its top run, when that place is free.
      const p = (cards && e.data?.kind === "loop" && topRunMiddle(points, width, 24, taken)) || badgeSpot(points, width, 24, taken);
      taken.push({ x0: p.x - width / 2, y0: p.y - 12, x1: p.x + width / 2, y1: p.y + 12 });
      badge = { ...p, text };
    }
    const role = e.data?.kind === "loop" ? "loop" : other.has(e.id) ? "branch" : "main";
    // Line grammar: a hand-over wears the colour of the section it leads into, a loop that of the section it leaves.
    const color = role === "branch" ? BRANCH_COLOR : colorOf(byId.get(role === "loop" ? e.source : e.target));
    lines.set(e.id, { points, path: roundedPath(points), color, role, badge });
  }

  const from = new Set(edges.map((e) => e.source));
  const into = new Set(edges.map((e) => e.target));
  const paths = [...routed.values()];
  const stations = new Map<string, StationView>();
  const labels = new Map<string, Rect>();
  for (const n of nodes) {
    const terminal = into.has(n.id) && !from.has(n.id);
    const p = at.get(n.id)!;
    if (terminal) taken.push({ x0: p.x + 16, y0: p.y - 14, x1: p.x + 30, y1: p.y + 14 });
    const size = labelSize(n.data.label, true);
    const { side, rect } = cards
      ? { side: "below" as const, rect: { x0: n.position.x, y0: n.position.y, x1: n.position.x + CARD.width, y1: n.position.y + CARD.height } }
      : labelSide(p, size.width, size.height, paths, taken);
    taken.push(rect);
    labels.set(n.id, rect);
    stations.set(n.id, {
      color: colorOf(n),
      side,
      terminal,
      card: cards,
      receives: received(edges.filter((e) => e.target === n.id), byId),
      sends: outputs(n) ?? names(edges.filter((e) => e.source === n.id)),
      aliases: Object.fromEntries(
        [...inputAliases(edges.filter((e) => e.target === n.id).map((e) => {
          const name = String(e.data?.config.as ?? "").trim() || e.source;
          return { name, source: byId.get(e.source)?.data.label ?? e.source };
        }))].map(([alias, name]) => [alias, portName(name, byId.get(name)?.data.label ?? alias)]),
      ),
    });
  }
  return { stations, lines, labels };
}
