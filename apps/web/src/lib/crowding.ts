/** Station names that would run into each other on the map: which of them to leave out. All boxes in screen px. */
export type NameBox = { id: string; left: number; right: number; top: number; bottom: number };

const meet = (a: NameBox, b: NameBox): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * Names in `keep` always stay, even against each other. The rest take what room is left in the order given (the order of
 * the line), and one that would touch a name already placed is left out.
 */
export function crowdedNames(boxes: NameBox[], keep: ReadonlySet<string>): Set<string> {
  const placed = boxes.filter((b) => keep.has(b.id));
  const hidden = new Set<string>();
  for (const box of boxes) {
    if (keep.has(box.id)) continue;
    if (placed.some((other) => meet(box, other))) hidden.add(box.id);
    else placed.push(box);
  }
  return hidden;
}
