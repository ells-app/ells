/**
 * The name a line shows under a station: without a leading "준비:" or a closing explanation in parentheses. The stored
 * name stays as it is (the full one is on hover).
 */
export function shortLabel(label: string): string {
  return label.replace(/^[가-힣]{1,4}:\s*/, "").replace(/(\s*\([^()]*\))+\s*$/, "").trim() || label;
}
