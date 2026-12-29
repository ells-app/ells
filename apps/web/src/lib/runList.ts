import { tx } from "../copy";
import { TUTORIAL_NAME } from "./tutorial";

/** Which kind of row a run is in the list, the runs of one experiment as one entry, and the search over names. */
export type RunGroup = "round" | "experiment" | "check" | "tutorial";

export const RUN_GROUPS: { key: RunGroup | "all"; label: string }[] = [
  { key: "all", label: tx.runList.runGroupsLabel },
  { key: "round", label: tx.runList.runGroupsLabel2 },
  { key: "experiment", label: tx.runList.runGroupsLabel3 },
  { key: "check", label: tx.runList.runGroupsLabel4 },
];

/** A round trains a model and decides about it (training and promotion); an experiment's run is one of its units. */
export function runGroup(experimentId: string | null | undefined, kinds: string[], graphName?: string | null): RunGroup {
  if (experimentId) return "experiment";
  if (graphName === TUTORIAL_NAME || graphName === tx.tutorial2.tutorialOldName) return "tutorial"; // practice runs: listed only under "all", at the bottom
  return kinds.includes("promote") && kinds.includes("train") ? "round" : "check";
}

export const EXPERIMENT_KIND: Record<string, string> = { ab: tx.runList.experimentKindAb, aa: tx.runList.experimentKindAa, ablation: tx.runList.experimentKindAblation, tune: tx.runList.experimentKindTune };

/** An experiment row says the question it answers; the term it comes from is `EXPERIMENT_KIND`, shown on hover. */
const SHOWN_KIND: Record<string, string> = { ab: tx.runList.shownKindAb, aa: tx.runList.shownKindAa, ablation: tx.runList.shownKindAblation };

/** What stands where a round has its line. */
export function kindWords(group: RunGroup, kinds: string[], experimentKind?: string): string {
  if (group === "experiment") return SHOWN_KIND[experimentKind ?? ""] ?? EXPERIMENT_KIND[experimentKind ?? ""] ?? tx.runList.runGroupsLabel3;
  if (group === "tutorial") return tx.runList.tutorial;
  return kinds.includes("eval") && !kinds.includes("train") ? tx.runList.kindWords : tx.runList.runGroupsLabel4;
}

/** The list in order, with every experiment's runs gathered where its newest one stands. */
export function gatherRuns<R extends { id: string }>(runs: R[], experimentOf: (run: R) => string | null | undefined): ({ run: R } | { experiment: string; runs: R[] })[] {
  const out: ({ run: R } | { experiment: string; runs: R[] })[] = [];
  const seen = new Map<string, R[]>();
  for (const run of runs) {
    const id = experimentOf(run);
    if (!id) out.push({ run });
    else if (seen.has(id)) seen.get(id)!.push(run);
    else {
      const mine = [run];
      seen.set(id, mine);
      out.push({ experiment: id, runs: mine });
    }
  }
  return out;
}

export const matches = (name: string, query: string) => name.toLowerCase().includes(query.trim().toLowerCase());

type CheckNode = { id: string; data: { kind: string; config: Record<string, unknown> } };

/** Check runs of one day over the same stations are one entry (the graphs may be saved copies under other names). */
export function checkKey(startedAt: string, nodes: CheckNode[]): string {
  const day = new Date(startedAt).toDateString();
  return `check:${day}:${nodes.map((n) => `${n.id}/${n.data.kind}`).sort().join(",")}`;
}

export function checkTitle(graphName: string, nodes: CheckNode[]): string {
  const train = nodes.find((n) => n.data.kind === "train");
  if (!train) return graphName;
  const size = String(train.data.config.model ?? "").match(/\d+(?:\.\d+)?B(?![a-z])/i)?.[0];
  return size ? tx.runList.checkTitle(size) : tx.runList.checkTitle2;
}
