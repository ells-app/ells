/**
 * Orthogonal routing for the subway map (docs/design/DESIGN_SYSTEM.md section 4). Stations stay where the user put them;
 * only the lines are computed. ELK cannot route with fixed positions, so a few candidate paths are scored per edge and
 * the cheapest one wins: it must not cross a station, should turn little and should not hide under another line.
 */
export type Point = { x: number; y: number };
export type Rect = { x0: number; y0: number; x1: number; y1: number };
export type RouteEdge = {
  id: string;
  source: string;
  target: string;
  loop: boolean;
  /** A router's other road: it keeps below the line. */
  below?: boolean;
  /** A parallel connection: splitting and joining on one trunk is what it should look like. */
  shares?: boolean;
};
type Routed = { edge: RouteEdge; points: Point[] };
export type Side = "below" | "above" | "right" | "left" | "below-right" | "below-left" | "above-right" | "above-left";

/** Half the size of the square around a station that lines keep out of. */
const CLEAR = 20;
/** How far a line runs straight out of a station before it may turn. */
const STUB = 48;
/** Parallel runs closer than this read as one line. */
export const GAP = 18;
/** Around a station two lines both use, they are allowed to run together this far. */
const SHARED_END = 40;

export const around = (p: Point, r = CLEAR): Rect => ({ x0: p.x - r, y0: p.y - r, x1: p.x + r, y1: p.y + r });

/** An axis-parallel segment against a rectangle's inside. */
export function segmentHits(a: Point, b: Point, r: Rect): boolean {
  return Math.max(a.x, b.x) > r.x0 && Math.min(a.x, b.x) < r.x1 && Math.max(a.y, b.y) > r.y0 && Math.min(a.y, b.y) < r.y1;
}

export const rectsOverlap = (a: Rect, b: Rect) => a.x1 > b.x0 && a.x0 < b.x1 && a.y1 > b.y0 && a.y0 < b.y1;

/** Drops repeated points and the middle of three points in one line. */
export function simplify(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const a = out[out.length - 1];
    if (a && a.x === p.x && a.y === p.y) continue;
    const b = out[out.length - 2];
    if (a && b && ((b.x === a.x && a.x === p.x) || (b.y === a.y && a.y === p.y))) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}

/** The stretch over which two segments run side by side closer than the gap, along their own axis. */
function sideBySide(a: Point, b: Point, c: Point, d: Point): { flat: boolean; from: number; to: number; at: number } | null {
  const flat = a.y === b.y;
  if (flat !== (c.y === d.y)) return null;
  if (flat ? Math.abs(a.y - c.y) >= GAP : Math.abs(a.x - c.x) >= GAP) return null;
  const [p, q, r, s] = flat ? [a.x, b.x, c.x, d.x] : [a.y, b.y, c.y, d.y];
  const from = Math.max(Math.min(p, q), Math.min(r, s));
  const to = Math.min(Math.max(p, q), Math.max(r, s));
  return to > from ? { flat, from, to, at: flat ? a.y : a.x } : null;
}

/** How long two lines run as one, not counting the short way out of (or into) a station they both use. */
export function crowding(one: Point[], two: Point[], commonEnds: Point[]): number {
  let total = 0;
  for (let i = 0; i + 1 < one.length; i += 1) {
    for (let j = 0; j + 1 < two.length; j += 1) {
      const run = sideBySide(one[i], one[i + 1], two[j], two[j + 1]);
      if (!run) continue;
      let length = run.to - run.from;
      for (const p of commonEnds) {
        const [along, across] = run.flat ? [p.x, p.y] : [p.y, p.x];
        if (Math.abs(across - run.at) >= GAP) continue;
        length -= Math.max(0, Math.min(run.to, along + SHARED_END) - Math.max(run.from, along - SHARED_END));
      }
      total += Math.max(0, length);
    }
  }
  return total;
}

export function crosses(a: Point, b: Point, c: Point, d: Point): boolean {
  if ((a.y === b.y) === (c.y === d.y)) return false;
  const [h0, h1, v0, v1] = a.y === b.y ? [a, b, c, d] : [c, d, a, b];
  return v0.x > Math.min(h0.x, h1.x) && v0.x < Math.max(h0.x, h1.x) && h0.y > Math.min(v0.y, v1.y) && h0.y < Math.max(v0.y, v1.y);
}

function forwardCandidates(s: Point, t: Point, below: boolean): Point[][] {
  const mx = (s.x + t.x) / 2;
  const my = (s.y + t.y) / 2;
  const out: Point[][] = [
    [s, t],
    [s, { x: t.x, y: s.y }, t],
    [s, { x: s.x, y: t.y }, t],
  ];
  for (const m of [mx, s.x + STUB, t.x - STUB, t.x - STUB - 24, s.x + STUB + 24]) out.push([s, { x: m, y: s.y }, { x: m, y: t.y }, t]);
  // Between two rows the middle will do; on one row a lane has to clear the stations properly.
  const lanes = Math.abs(s.y - t.y) > 64 ? [my, my - 32, my + 32] : [];
  for (const lift of [56, 80, 104, 128, 152, 176, 200]) lanes.push(Math.max(s.y, t.y) + lift, Math.min(s.y, t.y) + lift, Math.min(s.y, t.y) - lift);
  for (const m of lanes) {
    out.push([s, { x: s.x, y: m }, { x: t.x, y: m }, t]);
    for (const a of [28, STUB, 72, 96]) {
      out.push([s, { x: s.x + a, y: s.y }, { x: s.x + a, y: m }, { x: t.x, y: m }, t]);
      for (const b of [28, STUB, 72, 96]) out.push([s, { x: s.x + a, y: s.y }, { x: s.x + a, y: m }, { x: t.x - b, y: m }, { x: t.x - b, y: t.y }, t]);
    }
    for (const b of [28, STUB, 72, 96]) out.push([s, { x: s.x, y: m }, { x: t.x - b, y: m }, { x: t.x - b, y: t.y }, t]);
  }
  const top = Math.min(s.y, t.y);
  // Only the straight candidate may be a diagonal; it is valid only when the two are level or one above the other.
  return out.filter((c) => c.every((p, i) => (i === 0 || p.x === c[i - 1].x || p.y === c[i - 1].y) && (!below || p.y >= top)));
}

/** A loop goes back over the top: its own layer above the main line. */
function loopCandidates(s: Point, t: Point, self: boolean): Point[][] {
  const out: Point[][] = [];
  const top = Math.min(s.y, t.y);
  for (const lift of [64, 96, 128, 168, 216]) {
    const y = top - lift;
    if (self) {
      out.push([s, { x: s.x + 32, y: s.y }, { x: s.x + 32, y }, { x: s.x - 32, y }, { x: s.x - 32, y: s.y }, s]);
      continue;
    }
    out.push([s, { x: s.x, y }, { x: t.x, y }, t]);
    for (const dx of [-STUB, STUB]) {
      out.push([s, { x: s.x + dx, y: s.y }, { x: s.x + dx, y }, { x: t.x, y }, t]);
      out.push([s, { x: s.x, y }, { x: t.x + dx, y }, { x: t.x + dx, y: t.y }, t]);
    }
  }
  return out;
}

function cost(path: Point[], edge: RouteEdge, stations: Map<string, Point>, avoid: Rect[], done: Routed[]): number {
  let total = 0;
  let length = 0;
  const last = path.length - 2;
  const s = stations.get(edge.source)!;
  const t = stations.get(edge.target)!;
  for (let i = 0; i <= last; i += 1) {
    const a = path[i];
    const b = path[i + 1];
    length += Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
    for (const [id, p] of stations) {
      // A line starts in its source and ends in its target; anywhere else it must stay out, of those two as well.
      if ((id === edge.source && i === 0) || (id === edge.target && i === last)) continue;
      if (segmentHits(a, b, around(p))) total += 2000;
    }
    for (const r of avoid) if (segmentHits(a, b, r)) total += 150;
    // The layer above the line belongs to the loops.
    if (!edge.loop && a.y === b.y && a.y < Math.min(s.y, t.y) - 8) total += 600;
    for (const other of done) for (let j = 0; j + 1 < other.points.length; j += 1) if (crosses(a, b, other.points[j], other.points[j + 1])) total += 60;
  }
  for (const other of done) {
    const sameFork = edge.source === other.edge.source;
    const sameJoin = edge.target === other.edge.target;
    if (edge.shares && other.edge.shares && (sameFork || sameJoin)) {
      length -= crowding(path, other.points, []) * 0.9;
      continue;
    }
    const ends = [edge.source, edge.target].filter((id) => id === other.edge.source || id === other.edge.target).map((id) => stations.get(id)!);
    const shared = crowding(path, other.points, ends);
    if (shared > 8) total += 400 + shared * 3;
  }
  total += Math.max(0, path.length - 2) * 40 + length * 0.1;
  if (!edge.loop && path.length > 1) {
    // Flows read left to right: leave to the right, arrive from the left.
    const [a, n] = [path[0], path[1]];
    const [m, z] = [path[path.length - 2], path[path.length - 1]];
    total += n.x > a.x ? 0 : n.x < a.x ? 90 : 30;
    total += m.x < z.x ? 0 : m.x > z.x ? 90 : 30;
  }
  return total;
}

export function routeEdges(stations: Map<string, Point>, edges: RouteEdge[], avoid: Rect[] = []): Map<string, Point[]> {
  const done: Routed[] = [];
  const reach = (e: RouteEdge) => {
    const [s, t] = [stations.get(e.source), stations.get(e.target)];
    return s && t ? Math.abs(t.x - s.x) + Math.abs(t.y - s.y) : 0;
  };
  // Short connections take the direct way first, longer ones go round them; loops come last, on top.
  for (const edge of [...edges].sort((a, b) => Number(a.loop) - Number(b.loop) || reach(a) - reach(b))) {
    const s = stations.get(edge.source);
    const t = stations.get(edge.target);
    if (!s || !t) continue;
    let best: Point[] = [s, t];
    let low = Infinity;
    for (const candidate of edge.loop ? loopCandidates(s, t, edge.source === edge.target) : forwardCandidates(s, t, Boolean(edge.below))) {
      const points = simplify(candidate);
      const c = cost(points, edge, stations, avoid, done);
      if (c < low) [best, low] = [points, c];
    }
    done.push({ edge, points: best });
  }
  return new Map(done.map((d) => [d.edge.id, d.points]));
}

/** The path with corners of one radius (16 by the design system). */
export function roundedPath(points: Point[], radius = 16): string {
  if (points.length < 2) return "";
  let d = `M ${points[0].x},${points[0].y}`;
  for (let i = 1; i + 1 < points.length; i += 1) {
    const [a, p, b] = [points[i - 1], points[i], points[i + 1]];
    const inLen = Math.hypot(p.x - a.x, p.y - a.y);
    const outLen = Math.hypot(b.x - p.x, b.y - p.y);
    const r = Math.min(radius, inLen / 2, outLen / 2);
    const from = { x: p.x - ((p.x - a.x) / inLen) * r, y: p.y - ((p.y - a.y) / inLen) * r };
    const to = { x: p.x + ((b.x - p.x) / outLen) * r, y: p.y + ((b.y - p.y) / outLen) * r };
    d += ` L ${from.x},${from.y} Q ${p.x},${p.y} ${to.x},${to.y}`;
  }
  const end = points[points.length - 1];
  return `${d} L ${end.x},${end.y}`;
}

/** Where on the path a badge of this size sits: on a long horizontal run, clear of stations and of other badges. */
export function badgeSpot(points: Point[], width: number, height: number, taken: Rect[]): Point {
  const runs = points
    .slice(1)
    .map((b, i) => [points[i], b] as const)
    .sort(([a, b], [c, d]) => Number(c.y === d.y) - Number(a.y === b.y) || Math.hypot(d.x - c.x, d.y - c.y) - Math.hypot(b.x - a.x, b.y - a.y));
  for (const [a, b] of runs) {
    for (const t of [0.5, 0.35, 0.65, 0.2, 0.8]) {
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      const r = { x0: p.x - width / 2, y0: p.y - height / 2, x1: p.x + width / 2, y1: p.y + height / 2 };
      if (!taken.some((o) => rectsOverlap(r, o))) return p;
    }
  }
  const [a, b] = runs[0] ?? [points[0], points[0]];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function labelRect(at: Point, side: Side, width: number, height: number): Rect {
  const [vertical, lean] = side.split("-");
  if (lean) {
    const x0 = lean === "right" ? at.x + 6 : at.x - 6 - width;
    const y0 = vertical === "below" ? at.y + 18 : at.y - 18 - height;
    return { x0, y0, x1: x0 + width, y1: y0 + height };
  }
  if (side === "below") return { x0: at.x - width / 2, y0: at.y + 18, x1: at.x + width / 2, y1: at.y + 18 + height };
  if (side === "above") return { x0: at.x - width / 2, y0: at.y - 18 - height, x1: at.x + width / 2, y1: at.y - 18 };
  if (side === "right") return { x0: at.x + 22, y0: at.y - height / 2, x1: at.x + 22 + width, y1: at.y + height / 2 };
  return { x0: at.x - 22 - width, y0: at.y - height / 2, x1: at.x - 22, y1: at.y + height / 2 };
}

/** The first place (below, above, beside, then the corners) that lines, stations, badges and earlier labels leave free. */
export function labelSide(at: Point, width: number, height: number, lines: Point[][], taken: Rect[]): { side: Side; rect: Rect; clear: boolean } {
  let best: { side: Side; rect: Rect; hits: number } | null = null;
  for (const side of ["below", "above", "right", "left", "below-right", "below-left", "above-right", "above-left"] as const) {
    const rect = labelRect(at, side, width, height);
    let hits = taken.filter((o) => rectsOverlap(rect, o)).length * 3;
    for (const line of lines) for (let i = 0; i + 1 < line.length; i += 1) if (segmentHits(line[i], line[i + 1], rect)) hits += 2;
    if (!best || hits < best.hits) best = { side, rect, hits };
    if (hits === 0) break;
  }
  return { side: best!.side, rect: best!.rect, clear: best!.hits === 0 };
}
