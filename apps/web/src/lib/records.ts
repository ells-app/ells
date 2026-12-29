/** What can be done with a line of the run history, and what a deletion has to say first. */
import type { HomeRounds, RunSummary } from "./convert";

/** A run in one of these is not being worked on; any other one is left alone until it stops (the engine's STOPPED). */
const STOPPED = ["completed", "failed", "cancelled", "paused", "paused_budget", "interrupted"];
export const isStopped = (status: string) => STOPPED.includes(status);

/** One line the person can tick: a run, or a whole experiment (its runs are never handled one by one). */
export type Record_ = {
  key: string;
  name: string;
  runs: string[]; // run ids handled by themselves
  experiment?: string; // handled with all its runs
  working: boolean; // still running somewhere inside: nothing can be done yet
  unitIds: string[]; // every run that goes with it, for the warning about rounds
};

export const runRecord = (run: RunSummary, name: string): Record_ =>
  ({ key: run.id, name, runs: [run.id], working: !isStopped(run.status), unitIds: [run.id] });

export function bundleRecord(id: string, name: string, runs: RunSummary[], experiment?: { status: string }): Record_ {
  const working = runs.some((r) => !isStopped(r.status)) || experiment?.status === "running" || experiment?.status === "queued";
  const ids = runs.map((r) => r.id);
  return experiment
    ? { key: id, name, runs: [], experiment: id, working, unitIds: ids }
    : { key: id, name, runs: ids, working, unitIds: ids };
}

export const manageBody = (records: Record_[]) => ({
  runs: [...new Set(records.flatMap((r) => r.runs))],
  experiments: records.flatMap((r) => (r.experiment ? [r.experiment] : [])),
});

/** The records whose deletion would take a promoted round off the home screen (its trend and promotion record). */
export function promotedAmong(records: Record_[], rounds: HomeRounds | null): Record_[] {
  const promoted = new Set((rounds?.points ?? []).filter((p) => p.promoted && p.run_id).map((p) => p.run_id));
  return records.filter((r) => r.unitIds.some((id) => promoted.has(id)));
}

/** What the box in the list's header shows for the lines that can be ticked now. */
export function headerState(keys: string[], ticked: Set<string>): "none" | "some" | "all" {
  const on = keys.filter((k) => ticked.has(k)).length;
  return on === 0 ? "none" : on === keys.length ? "all" : "some";
}

/** Ticks all of `keys`, or unticks them when they all are; lines hidden by a filter stay as they were. */
export function toggleAll(keys: string[], ticked: Set<string>): Set<string> {
  const next = new Set(ticked);
  const off = headerState(keys, ticked) === "all";
  for (const k of keys) if (off) next.delete(k); else next.add(k);
  return next;
}

/** Which question a graph deletion asks: not while a run is working, and a plain yes only without run records. */
export const graphQuestion = (usage: { run_ids: string[]; working: boolean }): "working" | "runs" | "plain" =>
  usage.working ? "working" : usage.run_ids.length ? "runs" : "plain";

export const fmtSize = (bytes: number): string =>
  bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)}GB` : bytes >= 1024 ** 2 ? `${Math.round(bytes / 1024 ** 2)}MB` : `${Math.max(1, Math.round(bytes / 1024))}KB`;
