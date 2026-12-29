/**
 * Automatic placement with ELK (layered, left to right), used by "정리하기" and the map view. Only positions are taken from
 * ELK; the lines are routed by lib/route.ts, the same way as on the free canvas.
 */
import { CARD, CARD_GAP, fitCards, type Size } from "./cards";
import { NODE_HEIGHT, NODE_WIDTH } from "./catalog";
import type { MapEdge, MapNode } from "./map";

export type Positions = Record<string, { x: number; y: number }>;

/** A row longer than this wraps to the next one, so a long chain stays readable on a 1280 px screen. */
export const ROW_LENGTH = 4;
const COLUMN = 240;
const ROW = 200;

/** `cards` lays the graph out for the card view: card-sized nodes with room for lines between them. */
export async function autoLayout(nodes: MapNode[], edges: MapEdge[], screen?: Size): Promise<Positions> {
  const cards = Boolean(screen);
  const size = cards ? CARD : { width: NODE_WIDTH, height: NODE_HEIGHT };
  const column = cards ? CARD.width + CARD_GAP.x : COLUMN;
  const row = cards ? CARD.height + CARD_GAP.y : ROW;
  if (!nodes.length) return {};
  const { default: ELK } = await import("elkjs/lib/elk.bundled.js");
  const known = new Set(nodes.map((n) => n.id));
  const result = await new ELK().layout({
    id: "graph",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": "RIGHT",
      "elk.layered.spacing.nodeNodeBetweenLayers": String(column - size.width),
      "elk.spacing.nodeNode": String(row - size.height),
      "elk.separateConnectedComponents": "false",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
    },
    children: nodes.map((n) => ({ id: n.id, ...size })),
    // Loops go back against the reading direction: they must not push stations around.
    edges: edges
      .filter((e) => e.data?.kind !== "loop" && known.has(e.source) && known.has(e.target))
      .map((e) => ({ id: e.id, sources: [e.source], targets: [e.target] })),
  });
  const placed = (result.children ?? []).map((c) => ({ id: c.id, x: c.x ?? 0, y: c.y ?? 0 }));
  const ahead = new Set(edges.filter((e) => e.data?.kind !== "loop").map((e) => e.source));
  if (!screen) return wrap(placed, nodes, column, row, ROW_LENGTH, ahead);
  const flat = nodes.map((n) => ({ ...n, data: { ...n.data, group: undefined } }));
  const options = [2, 3, 4, 5, 6, 7].map((length) => wrap(placed, flat, column, row, length, ahead));
  const zoom = (p: Positions) => fitCards(screen, new Map(Object.entries(p))).zoom;
  return pickRows(options.map((p) => ({ places: p, zoom: zoom(p) })), edges);
}

/** Cards can still be read (the "brief" level of lib/cards.ts) down to this zoom. */
const READABLE = 0.7;

/**
 * Which way to fold the rows. A fold makes a line run back to the left and tangle with the others, so among the ways that
 * stay readable the one with the fewest such lines wins, then the larger cards, then the longer row.
 */
export function pickRows(options: { places: Positions; zoom: number }[], edges: MapEdge[]): Positions {
  const back = (p: Positions) => edges.filter((e) => e.data?.kind !== "loop" && p[e.source] && p[e.target] && p[e.target].x <= p[e.source].x).length;
  const readable = options.filter((o) => o.zoom >= READABLE);
  const scored = (readable.length ? readable : options).map((o) => ({ ...o, back: readable.length ? back(o.places) : 0 }));
  return scored.reduce((best, o) => (o.back < best.back || (o.back === best.back && o.zoom >= best.zoom) ? o : best)).places;
}

/**
 * ELK's columns and lanes, folded into rows: each group starts its own row (a section of the line), and a row holds at
 * most ROW_LENGTH columns. Without groups only the length folds. Within a row every column is centred on one height, so
 * a station that splits or joins sits halfway between the parallel ones. `ahead` = stations with a line going on: a
 * side branch that ends hangs below and does not push the others off that height.
 */
export function wrap(placed: { id: string; x: number; y: number }[], nodes: MapNode[], columnWidth = COLUMN, rowHeight = ROW, rowLength = ROW_LENGTH, ahead?: Set<string>): Positions {
  const groupOf = new Map(nodes.map((n) => [n.id, n.data.group ?? ""]));
  const columns = [...new Set(placed.map((p) => Math.round(p.x)))].sort((a, b) => a - b);
  const byColumn = columns.map((x) => placed.filter((p) => Math.round(p.x) === x).sort((a, b) => a.y - b.y));
  const rows: (typeof byColumn)[] = [];
  let group: string | null = null;
  for (const members of byColumn) {
    const here = groupOf.get(members[0].id)!;
    const row = rows.at(-1);
    if (!row || row.length >= rowLength || (here !== group && here !== "")) rows.push([members]);
    else row.push(members);
    group = here;
  }
  const out: Positions = {};
  let top = 0;
  for (const row of rows) {
    const split = row.map((members) => {
      const on = members.filter((p) => !ahead || ahead.has(p.id));
      return on.length ? { on, ends: members.filter((p) => !on.includes(p)) } : { on: members, ends: [] };
    });
    const height = Math.max(...split.map((c) => c.on.length));
    let bottom = height;
    split.forEach(({ on, ends }, column) => {
      const first = (height - on.length) / 2;
      [...on, ...ends].forEach((p, i) => (out[p.id] = { x: column * columnWidth, y: top + (first + i) * rowHeight }));
      bottom = Math.max(bottom, first + on.length + ends.length);
    });
    top += bottom * rowHeight;
  }
  return out;
}
