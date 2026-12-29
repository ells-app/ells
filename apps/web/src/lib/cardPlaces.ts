/**
 * Where each card of the editor lies (`ui.card_pos`). Graphs made before cards only have the small station places, so
 * those are arranged once when opened; a pinned station keeps its place, stretched to the spacing of cards.
 */
import { CARD, CARD_GAP } from "./cards";
import type { Positions } from "./layout";

type Point = { x: number; y: number };
type Placed = { id: string; position: Point; data: { ui?: { card_pos?: Point; pinned?: boolean } } };

/** One step of the card grid, and of the station grid it replaces. */
export const CARD_STEP = { x: CARD.width + CARD_GAP.x, y: CARD.height + CARD_GAP.y };
const POINT_STEP = { x: 240, y: 200 };

export const toCard = (p: Point): Point => ({ x: Math.round((p.x * CARD_STEP.x) / POINT_STEP.x), y: Math.round((p.y * CARD_STEP.y) / POINT_STEP.y) });
export const toPoint = (p: Point): Point => ({ x: Math.round((p.x * POINT_STEP.x) / CARD_STEP.x), y: Math.round((p.y * POINT_STEP.y) / CARD_STEP.y) });

/** Two cards closer than this read as one. */
const AIR = 24;
export const cardsOverlap = (a: Point, b: Point): boolean => Math.abs(a.x - b.x) < CARD.width + AIR && Math.abs(a.y - b.y) < CARD.height + AIR;

/** The first place at or below `at` that covers no other card. */
export function clearSpot(at: Point, taken: Point[]): Point {
  const out = { ...at };
  while (taken.some((p) => cardsOverlap(p, out))) out.y += CARD_STEP.y;
  return out;
}

/** A card place for every node: saved ones stay, pinned ones are stretched, the rest take the automatic places. */
export function placeCards(nodes: Placed[], auto: Positions): Positions {
  const out: Positions = {};
  const taken: Point[] = [];
  const put = (id: string, at: Point) => {
    out[id] = at;
    taken.push(at);
  };
  for (const n of nodes) if (n.data.ui?.card_pos) put(n.id, n.data.ui.card_pos);
  for (const n of nodes) if (!out[n.id] && n.data.ui?.pinned) put(n.id, clearSpot(toCard(n.position), taken));
  // The automatic places start at 0,0: move them to where the graph already is.
  const rest = nodes.filter((n) => !out[n.id]);
  const known = [...taken, ...rest.map((n) => toCard(n.position))];
  const places = rest.map((n) => auto[n.id] ?? { x: 0, y: 0 });
  const shift = (axis: "x" | "y") => (rest.length ? Math.min(...known.map((p) => p[axis])) - Math.min(...places.map((p) => p[axis])) : 0);
  const [dx, dy] = [shift("x"), shift("y")];
  rest.forEach((n, i) => put(n.id, clearSpot({ x: places[i].x + dx, y: places[i].y + dy }, taken)));
  return out;
}
