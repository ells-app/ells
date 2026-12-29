/** Lining a dragged station up with the others, and the dashed guides that say so. */
type Point = { x: number; y: number };

export const SNAP_DISTANCE = 10;
export const GRID = 20;

export function snap(at: Point, others: Point[], opts: { align: boolean; grid: boolean }): { position: Point; guide: { x?: number; y?: number } } {
  const position = opts.grid ? { x: Math.round(at.x / GRID) * GRID, y: Math.round(at.y / GRID) * GRID } : { ...at };
  const guide: { x?: number; y?: number } = {};
  if (opts.align) {
    for (const axis of ["x", "y"] as const) {
      let best = SNAP_DISTANCE;
      for (const o of others) {
        const gap = Math.abs(o[axis] - at[axis]);
        if (gap <= best) {
          best = gap;
          position[axis] = o[axis];
          guide[axis] = o[axis];
        }
      }
    }
  }
  return { position, guide };
}
