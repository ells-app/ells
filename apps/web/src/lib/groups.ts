/** The boxes drawn behind nodes that share a `group` name. Derived from the nodes on every change, never saved. */
import { NODE_WIDTH } from "./catalog";

export const GROUP_PREFIX = "group:";
const PAD = 16;
const TITLE = 28;
/** Height assumed for a card React Flow has not measured (a usual tall one: two title lines, detail, status). */
const CARD_HEIGHT = 80;

type Member = { position: { x: number; y: number }; measured?: { height?: number }; data: { group?: string } };

export type GroupBox = {
  id: string;
  type: "group";
  position: { x: number; y: number };
  width: number;
  height: number;
  data: { label: string };
  style: { width: number; height: number; pointerEvents: "none" };
  zIndex: number;
  selectable: false;
  draggable: false;
  connectable: false;
  deletable: false;
  focusable: false;
};

export function groupBoxes(nodes: Member[]): GroupBox[] {
  const bounds = new Map<string, [number, number, number, number]>();
  for (const n of nodes) {
    const name = n.data.group;
    if (!name) continue;
    const { x, y } = n.position;
    const [x0, y0, x1, y1] = bounds.get(name) ?? [Infinity, Infinity, -Infinity, -Infinity];
    bounds.set(name, [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x + NODE_WIDTH), Math.max(y1, y + (n.measured?.height ?? CARD_HEIGHT))]);
  }
  return [...bounds].map(([name, [x0, y0, x1, y1]]) => {
    const width = x1 - x0 + 2 * PAD;
    const height = y1 - y0 + 2 * PAD + TITLE;
    return {
      id: `${GROUP_PREFIX}${name}`,
      type: "group",
      position: { x: x0 - PAD, y: y0 - PAD - TITLE },
      width,
      height,
      data: { label: name },
      style: { width, height, pointerEvents: "none" },
      zIndex: -1,
      selectable: false,
      draggable: false,
      connectable: false,
      deletable: false,
      focusable: false,
    };
  });
}

type Placed = { id: string; position: { x: number; y: number }; data: { kind: string; group?: string } };
type TemplateNode = { id: string; type?: string; group?: string | null; position?: { x: number; y: number } | null };

/**
 * A graph saved before groups existed has none. When it has exactly the nodes (ids and kinds) of a built-in template
 * that now has groups, draw it in that template's groups and places, so an old run reads like the editor. View only:
 * nothing is saved.
 */
export function borrowLayout<N extends Placed>(nodes: N[], templates: { graph: { nodes?: TemplateNode[] } }[]): N[] {
  if (nodes.length === 0 || nodes.some((n) => n.data.group)) return nodes;
  for (const { graph } of templates) {
    const by = new Map((graph.nodes ?? []).map((n) => [n.id, n]));
    if (by.size !== nodes.length || !nodes.every((n) => by.get(n.id)?.type === n.data.kind && by.get(n.id)?.group)) continue;
    return nodes.map((n) => {
      const from = by.get(n.id)!;
      return { ...n, position: { x: from.position?.x ?? 0, y: from.position?.y ?? 0 }, data: { ...n.data, group: from.group! } };
    });
  }
  return nodes;
}
