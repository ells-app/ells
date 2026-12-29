/** Display rules for experiment results: one place for the verdict words, the number formats and the chart scale. */

import type { ExperimentSummary, MetricResult } from "./convert";
import { tx } from "../copy";

export const VERDICT_LABEL: Record<string, string> = {
  no_data: tx.experiment.verdictLabelNoData,
  insufficient: tx.experiment.verdictLabelInsufficient,
  different: tx.experiment.verdictLabelDifferent,
  no_difference: tx.experiment.verdictLabelNoDifference,
  equivalent: tx.experiment.verdictLabelEquivalent,
  meaningful: tx.experiment.verdictLabelMeaningful,
};

export const SAMPLE_LABEL: Record<string, string> = {
  too_small: tx.experiment.sampleLabelTooSmall,
  weak: tx.experiment.sampleLabelWeak,
  fair: tx.experiment.sampleLabelFair,
  good: tx.experiment.sampleLabelGood,
};

export const EXPERIMENT_STATUS_LABEL: Record<string, string> = {
  queued: tx.experiment.experimentStatusLabelQueued,
  running: tx.experiment.experimentStatusLabelRunning,
  completed: tx.experiment.experimentStatusLabelCompleted,
  failed: tx.experiment.experimentStatusLabelFailed,
  cancelled: tx.experiment.experimentStatusLabelCancelled,
  paused_budget: tx.experiment.experimentStatusLabelPausedBudget,
  interrupted: tx.experiment.experimentStatusLabelInterrupted,
};

export const EXPERIMENT_STATUS_TONE: Record<string, string> = {
  queued: "text-ink",
  running: "text-ink",
  completed: "text-ink",
  failed: "text-ink",
  cancelled: "text-dim",
  paused_budget: "text-ink",
  interrupted: "text-ink",
};

export const isGoing = (status: string) => status === "queued" || status === "running";

export function fmtNum(v: number | null | undefined, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return "-";
  return v.toFixed(digits);
}

export function fmtSigned(v: number | null | undefined, digits = 1): string {
  if (v == null || !Number.isFinite(v)) return "-";
  return `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(digits)}`;
}

/** Digits that suit the metric: cost needs more decimals than a score. */
export function digitsOf(key: string): number {
  if (key === "cost") return 3;
  if (key === "pass_rate") return 2;
  return key === "tokens" ? 0 : 1;
}

export function fmtMetricValue(m: MetricResult, v: number | null | undefined): string {
  if (v == null) return "-";
  if (m.key === "pass_rate") return `${(v * 100).toFixed(0)}%`;
  if (m.key === "tokens") return Math.round(v).toLocaleString(tx.locale);
  if (m.key === "cost") return `$${v.toFixed(3)}`;
  return `${v.toFixed(digitsOf(m.key))}${m.unit && m.key !== "cost" ? m.unit : ""}`;
}

/** The "± x" next to a difference: half the width of the interval. */
export function halfWidth(m: MetricResult): number | null {
  const s = m.stats;
  return s.ci_low == null || s.ci_high == null ? null : (s.ci_high - s.ci_low) / 2;
}

/** Whether the change moved the metric the good way (null = no clear difference). */
export function direction(m: MetricResult): "better" | "worse" | null {
  const s = m.stats;
  if (!["different", "meaningful"].includes(s.verdict) || s.mean_diff == null || s.mean_diff === 0) return null;
  const up = s.mean_diff > 0;
  return up !== m.lower_is_better ? "better" : "worse";
}

/** Chart extent of one metric row: symmetric around 0 so "no difference" is always the middle line. */
export function chartExtent(m: MetricResult, noise: number | null): number {
  const s = m.stats;
  const vals = [Math.abs(s.ci_low ?? 0), Math.abs(s.ci_high ?? 0), Math.abs(s.mean_diff ?? 0), noise ?? 0];
  const top = Math.max(...vals);
  return top > 0 ? top * 1.25 : 1;
}

export function experimentTitle(e: Pick<ExperimentSummary, "kind" | "name" | "a_name" | "b_name">): string {
  // "live" only says that real models ran: it is left off the screen (the stored name is unchanged).
  const name = e.name.trim().replace(/\s*\(live\)$/, "").replace(/,\s*live\)$/, ")").replace(/ live$/, tx.experiment.experimentTitle);
  if (name) return name;
  if (e.kind === "tune") return tx.experiment.experimentTitle2(e.a_name);
  if (e.kind === "ablation") return tx.experiment.experimentTitle3(e.a_name);
  return e.kind === "aa" ? `A/A: ${e.a_name}` : tx.catalog.compare(e.a_name, e.b_name);
}

/** The word in a result row. Below the sample floor the engine itself says to read only the direction, so the row does too. */
export function rowVerdict(stats: { verdict: string; sample_level: string }): { text: string; directionOnly: boolean } {
  const judged = stats.verdict !== "no_data" && stats.verdict !== "insufficient";
  if (judged && stats.sample_level === "too_small") return { text: tx.experiment.rowVerdictText, directionOnly: true };
  return { text: VERDICT_LABEL[stats.verdict] ?? stats.verdict, directionOnly: false };
}
