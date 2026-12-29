/** "전체 보기": everything that is drawn (stations, lines, badges) with a margin, not only the stations. */
import { CARD } from "./cards";
import { NODE_HEIGHT, NODE_WIDTH } from "./catalog";
import { textWidth, type LineView } from "./map";

export const FIT_MARGIN = 32;

type Stop = { position: { x: number; y: number }; data: { view: { card: boolean } } };
type Line = { data?: { view?: LineView } };

export function drawnBounds(nodes: Stop[], lines: Line[]): { x: number; y: number; width: number; height: number } | null {
  if (!nodes.length) return null;
  const xs: number[] = [];
  const ys: number[] = [];
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    xs.push(x0, x1);
    ys.push(y0, y1);
  };
  for (const { position: p, data } of nodes) {
    const size = data.view.card ? CARD : { width: NODE_WIDTH, height: NODE_HEIGHT };
    add(p.x, p.y, p.x + size.width, p.y + size.height);
  }
  for (const line of lines) {
    const view = line.data?.view;
    if (!view) continue;
    for (const p of view.points) add(p.x, p.y, p.x, p.y);
    if (view.badge) {
      const half = (textWidth(view.badge.text, 12) + 22) / 2;
      add(view.badge.x - half, view.badge.y - 12, view.badge.x + half, view.badge.y + 12);
    }
  }
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}
