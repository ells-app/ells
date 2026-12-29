/** What the home screen says, worked out from the engine's answers. Pure: no React, no network. */
import type { RoundPoint, RunSummary } from "./convert";
import { fmtClock, fmtCost } from "./format";
import type { RunView } from "./runEvents";
import { ko } from "../copy/ko";

const LIVE = ["running", "waiting_quota"];
const PAUSED = ["paused", "paused_budget", "interrupted"];

/** The runs going on now, and the ones that wait for the person (approval first). Newest first, as given. */
export function splitRuns<R extends { status: string }>(runs: R[]): { live: R[]; waiting: R[] } {
  return {
    live: runs.filter((r) => LIVE.includes(r.status)),
    waiting: [...runs.filter((r) => r.status === "waiting_human"), ...runs.filter((r) => PAUSED.includes(r.status))],
  };
}

export const runTitle = (r: RunSummary) => r.name || r.graph_name || r.graph_id;

export function runMeta(run: RunSummary, now: number): string {
  const s = Math.max(0, Math.floor((now - Date.parse(run.started_at)) / 1000));
  const elapsed = s < 60 ? ko.home.seconds(s) : s < 3600 ? ko.home.minutes(Math.floor(s / 60)) : ko.home.hours(Math.floor(s / 3600), Math.floor((s % 3600) / 60));
  return ko.home.meta(elapsed, run.calls ?? 0, (run.cost_usd ?? 0) > 0 ? `, ${fmtCost(run.cost_usd ?? 0)}` : "");
}

/** The step counter a training prints ("41%|███ | 82/200 [1:02:03<58:00, ..."), from the last line the stage reported. */
export function parseSteps(line: string): { step: number; total: number; leftSeconds: number | null } | null {
  const m = line.match(/(\d+)\/(\d+) \[[\d:]+<([\d:?]+)/);
  if (!m || !Number(m[2])) return null;
  const left = m[3].includes("?") ? null : m[3].split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
  return { step: Number(m[1]), total: Number(m[2]), leftSeconds: left };
}

/** One sentence about what the run is doing right now. */
export function progressLine(view: RunView, labels: Record<string, string>): string {
  if (view.status === "waiting_quota") return ko.home.quota(view.resumeAt ? fmtClock(view.resumeAt) : "");
  if (view.status === "waiting_human") return ko.home.atHuman;
  const busy = Object.entries(view.nodes).find(([, n]) => n.status === "running" || n.status === "waiting_resources");
  if (!busy) return ko.home.preparing;
  const [id, node] = busy;
  const items = view.itemCount > 0 && view.itemPos > 0 ? ko.home.itemAt(view.itemPos, view.itemCount) : "";
  const label = labels[id] ?? id;
  const steps = parseSteps(node.note ?? "");
  if (!steps) return items + ko.home.doing(label);
  const left = steps.leftSeconds;
  const rest = left === null ? "" : left < 60 ? ko.home.leftSoon : left < 3300 ? ko.home.leftMinutes(Math.round(left / 60)) : ko.home.leftHours(Math.round(left / 3600));
  return items + ko.home.doingSteps(label, Math.round((steps.step / steps.total) * 100), steps.step, steps.total) + rest;
}

export const roundName = (p: RoundPoint) => (p.round === null || p.round === undefined ? ko.home.roundsBase : `r${String(p.round).padStart(2, "0")}`);
const isRound = (p: RoundPoint) => p.round !== null && p.round !== undefined;

/** The card needs two rounds to show a trend. The best model is the one the rule last promoted, not the highest score. */
export function roundSummary(points: RoundPoint[]): { best: RoundPoint | null; last: RoundPoint } | null {
  const rounds = points.filter(isRound);
  if (rounds.length < 2) return null;
  return { best: [...rounds].reverse().find((p) => p.promoted) ?? null, last: rounds[rounds.length - 1] };
}

export function reasonLine(p: RoundPoint): string {
  if (p.promoted) return ko.home.whyWon;
  if (p.gain_ok === undefined || p.gain_ok === null) return "";
  if (!p.gain_ok && !p.fp_ok) return ko.home.whyBoth;
  if (!p.fp_ok) return ko.home.whyFp;
  return ko.home.whySmall;
}
