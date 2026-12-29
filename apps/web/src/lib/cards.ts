/**
 * The card view of the canvas (docs/design/mockups/zoom-canvas.html): a display mode with its own places and lines, not
 * a magnified map. Cards are CARD sized at zoom 1, so text keeps its normal size. Lines leave a card on its right side
 * and arrive on its left side; loops go over the top.
 */
import { crosses, crowding, simplify, type Point, type Rect, type RouteEdge } from "./route";

export const CARD = { width: 270, height: 168 };
export const CARD_GAP = { x: 100, y: 90 };
/**
 * How much a card says at a zoom. It is always the same box; zoomed out it says less, in words kept at their size on
 * screen, so nothing is ever read under 12px (canvas/Station.tsx).
 */
export type CardLevel = "full" | "brief" | "name";
export const cardLevel = (zoom: number): CardLevel => (zoom >= 0.999 ? "full" : zoom >= 0.7 ? "brief" : "name");

export const cardRect = (at: Point): Rect => ({ x0: at.x, y0: at.y, x1: at.x + CARD.width, y1: at.y + CARD.height });
const outPort = (at: Point): Point => ({ x: at.x + CARD.width, y: at.y + CARD.height / 2 });
const inPort = (at: Point): Point => ({ x: at.x, y: at.y + CARD.height / 2 });
const topPort = (at: Point): Point => ({ x: at.x + CARD.width / 2, y: at.y });

/** Lines keep this far from a card they neither start nor end at. */
const MARGIN = 10;
const STUBS = [24, 44, 64, 92];

function hits(a: Point, b: Point, r: Rect, margin: number): boolean {
  return Math.max(a.x, b.x) > r.x0 - margin && Math.min(a.x, b.x) < r.x1 + margin && Math.max(a.y, b.y) > r.y0 - margin && Math.min(a.y, b.y) < r.y1 + margin;
}

function forward(s: Point, t: Point, lanes: number[]): Point[][] {
  const out: Point[][] = [];
  if (s.y === t.y && t.x > s.x) out.push([s, t]);
  for (const x of [(s.x + t.x) / 2, ...STUBS.flatMap((d) => [s.x + d, t.x - d])]) {
    if (x > s.x && x < t.x) out.push([s, { x, y: s.y }, { x, y: t.y }, t]);
  }
  for (const y of lanes) {
    for (const a of STUBS) {
      for (const b of STUBS) out.push([s, { x: s.x + a, y: s.y }, { x: s.x + a, y }, { x: t.x - b, y }, { x: t.x - b, y: t.y }, t]);
    }
  }
  return out;
}

/** Loops run in lanes above every card: the first 40px over the highest one. */
function loops(s: Point, t: Point, self: boolean, gaps: number[], ceiling: number): Point[][] {
  const out: Point[][] = [];
  const from = self ? { x: s.x + 60, y: s.y } : s;
  const to = self ? { x: t.x - 60, y: t.y } : t;
  // Straight up from the card's top, or, when a card sits above, over to a gap between columns and up there.
  const climbs = (p: Point) => [[p], ...gaps.map((x) => [p, { x: p.x, y: p.y - 28 }, { x, y: p.y - 28 }])];
  for (const lift of [40, 68, 96, 124]) {
    const y = ceiling - lift;
    const lane = (side: Point[]) => [...side, { x: side[side.length - 1].x, y }];
    for (const up of climbs(from)) for (const down of climbs(to)) out.push([...lane(up), ...lane(down).reverse()]);
  }
  return out;
}

export function routeCards(places: Map<string, Point>, edges: RouteEdge[]): Map<string, Point[]> {
  const cards = [...places].map(([id, at]) => ({ id, rect: cardRect(at) }));
  const rows = [...new Set([...places.values()].map((p) => p.y))];
  const lanes = rows.flatMap((y) => [y - 30, y - 60, y + CARD.height + 30, y + CARD.height + 60]);
  const gaps = [...new Set([...places.values()].flatMap((p) => [p.x - 40, p.x + CARD.width + 40]))];
  const ceiling = Math.min(...[...places.values()].map((p) => p.y));
  const done: { edge: RouteEdge; points: Point[] }[] = [];
  const reach = (e: RouteEdge) => {
    const [s, t] = [places.get(e.source), places.get(e.target)];
    return s && t ? Math.abs(t.x - s.x) + Math.abs(t.y - s.y) : 0;
  };

  for (const edge of [...edges].sort((a, b) => Number(a.loop) - Number(b.loop) || reach(a) - reach(b))) {
    const source = places.get(edge.source);
    const target = places.get(edge.target);
    if (!source || !target) continue;
    const s = edge.loop ? topPort(source) : outPort(source);
    const t = edge.loop ? topPort(target) : inPort(target);
    const candidates = edge.loop ? loops(s, t, edge.source === edge.target, gaps, ceiling) : forward(s, t, lanes);
    let best: Point[] = [s, t];
    let low = Infinity;
    for (const candidate of candidates) {
      const path = simplify(candidate);
      let cost = 0;
      let length = 0;
      for (let i = 0; i + 1 < path.length; i += 1) {
        const [a, b] = [path[i], path[i + 1]];
        length += Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
        for (const card of cards) {
          const own = (card.id === edge.source && i === 0) || (card.id === edge.target && i + 2 === path.length);
          if (!own && hits(a, b, card.rect, MARGIN)) cost += 2000;
        }
        // The layer above the cards belongs to the loops.
        if (!edge.loop && a.y === b.y && a.y < Math.min(source.y, target.y)) cost += 300;
        for (const other of done) for (let j = 0; j + 1 < other.points.length; j += 1) if (crosses(a, b, other.points[j], other.points[j + 1])) cost += 60;
      }
      for (const other of done) {
        const sameFork = edge.source === other.edge.source;
        const sameJoin = edge.target === other.edge.target;
        if (edge.shares && other.edge.shares && (sameFork || sameJoin)) {
          length -= crowding(path, other.points, []) * 0.9;
          continue;
        }
        const ends = [...(sameFork ? [path[0]] : []), ...(sameJoin ? [path[path.length - 1]] : [])];
        const shared = crowding(path, other.points, ends);
        if (shared > 8) cost += 400 + shared * 3;
      }
      cost += Math.max(0, path.length - 2) * 40 + length * 0.1;
      if (cost < low) [best, low] = [path, cost];
    }
    done.push({ edge, points: best });
  }
  return new Map(done.map((d) => [d.edge.id, d.points]));
}

export type Size = { width: number; height: number };

/** Room around the cards for loop lines and their badges above, and lines that wrap below. */
const ABOVE = 84;
const BELOW = 40;
const SIDE = 40;
/** The view toggle at the top, the zoom control at the bottom, the small map at the bottom right. */
const TOOLBAR = 68;
const MINIMAP = { width: 200, height: 144 };

function bounds(places: Iterable<Point>): Rect {
  const all = [...places];
  return {
    x0: Math.min(...all.map((p) => p.x)) - SIDE,
    y0: Math.min(...all.map((p) => p.y)) - ABOVE,
    x1: Math.max(...all.map((p) => p.x)) + CARD.width + SIDE,
    y1: Math.max(...all.map((p) => p.y)) + CARD.height + BELOW,
  };
}

/**
 * How large every card could be drawn at once, clear of the controls; the layout uses it to choose where to fold its rows.
 * The small map takes either a strip at the bottom or one at the right, whichever leaves the cards bigger.
 */
export function fitCards(view: Size, places: Map<string, Point>): { x: number; y: number; zoom: number } {
  if (!places.size) return { x: 0, y: 0, zoom: 1 };
  const box = bounds(places.values());
  const [w, h] = [box.x1 - box.x0, box.y1 - box.y0];
  const areas = [
    { width: view.width, height: view.height - TOOLBAR - MINIMAP.height },
    { width: view.width - MINIMAP.width, height: view.height - TOOLBAR * 2 },
  ].map((a) => ({ ...a, zoom: Math.min(1, a.width / w, a.height / h) }));
  const best = areas[0].zoom >= areas[1].zoom ? areas[0] : areas[1];
  const zoom = Math.max(0.2, best.zoom);
  return { x: (best.width - w * zoom) / 2 - box.x0 * zoom, y: TOOLBAR + (best.height - h * zoom) / 2 - box.y0 * zoom, zoom };
}
