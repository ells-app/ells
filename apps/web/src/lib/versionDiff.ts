/** What sets the second version of a team apart from the first, in the words the result screen uses. */
import type { CompareDetail, GraphRecord } from "./convert";
import { ko } from "../copy/ko";

export type Diff = { kind: "added" | "removed" | "edited" | "swapped" | "rewired" | "none"; what: string };

type Node = NonNullable<GraphRecord["nodes"]>[number];

/** A station's name as the line picture shows it: "논리 검토" is "논리". */
export const shortName = (n: Pick<Node, "id" | "label">): string => {
  const full = n.label || n.id;
  return full.replace(ko.compare.diff.suffix, "") || full;
};

// Where a station sits on the canvas is not a change; what goes in is chosen for the comparison itself.
const settings = (n: Node) => (n.type === "input" ? "" : JSON.stringify([n.type, n.label, n.config]));
const links = (g: GraphRecord) =>
  (g.edges ?? []).map((e) => JSON.stringify([e.source, e.target, e.type, e.config])).sort().join();

export function versionDiff(a: GraphRecord, b: GraphRecord): Diff {
  const before = new Map((a.nodes ?? []).map((n) => [n.id, n]));
  const after = new Map((b.nodes ?? []).map((n) => [n.id, n]));
  const added = [...after.values()].filter((n) => !before.has(n.id));
  const removed = [...before.values()].filter((n) => !after.has(n.id));
  const edited = [...after.values()].filter((n) => before.has(n.id) && settings(n) !== settings(before.get(n.id)!));
  const named = (nodes: Node[]) => ko.compare.diff.stations(shortName(nodes[0]), nodes.length - 1);
  if (added.length && removed.length) return { kind: "swapped", what: "" };
  if (added.length) return { kind: "added", what: named(added) };
  if (removed.length) return { kind: "removed", what: named(removed) };
  if (edited.length) return { kind: "edited", what: named(edited) };
  return { kind: links(a) === links(b) ? "none" : "rewired", what: "" };
}

export const cardNames = (diff: Diff): [string, string] => [
  ko.compare.diff.card(1, ko.compare.diff.original),
  ko.compare.diff.card(2, ko.compare.diff.change[diff.kind](diff.what)),
];

export const headline = (diff: Diff, winner: CompareDetail["winner"]): string =>
  ko.compare.diff[winner === "b" ? "second" : winner === "a" ? "first" : "even"][diff.kind](diff.what);

export const MOVED = 0.25; // of 5 points: less than this is "about the same"

/** One line made from the scores: the criterion that rose most and the one that stayed. */
export function commentary(criteria: { name: string; a: number; b: number }[]): string {
  if (!criteria.length) return "";
  const t = ko.compare.notes;
  const by = criteria.map((c) => ({ name: c.name, change: c.b - c.a }));
  const flat = by.filter((c) => Math.abs(c.change) < MOVED).sort((x, y) => Math.abs(x.change) - Math.abs(y.change));
  if (flat.length === by.length) return t.allSame;
  const top = [...by].sort((x, y) => y.change - x.change)[0];
  const bottom = [...by].sort((x, y) => x.change - y.change)[0];
  const moved = top.change >= MOVED ? t.rose(top.name) : t.fell(bottom.name);
  return flat.length ? `${moved} ${t.stayed(flat[0].name)}` : moved;
}

/** Whether the interval of the score difference leaves "no difference" out. */
export const chanceWords = (low: number, high: number): string => (low > 0 || high < 0 ? ko.compare.chanceUnlikely : ko.compare.chanceMaybe);
