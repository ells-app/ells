/** What a run ended with, read from its node records. Pure: nothing here changes what the engine recorded. */
import type { NodeRunOut } from "./convert";
import { evalView, promoteView, sciRows } from "./stage";
import { ko } from "../copy/ko";

/**
 * Time in which a node was actually working: the union of [start, start + duration] of the node runs, so parallel
 * nodes count once and the gaps (pause, interruption, sleep) do not count at all. Waiting for a person is left out,
 * and so are records reused from an earlier run. An interrupted attempt has no duration on record and adds nothing.
 */
export function activeMs(runs: NodeRunOut[], waitingNodes: ReadonlySet<string> = new Set()): number {
  const spans = runs
    .filter((r) => r.status !== "reused" && !waitingNodes.has(r.node_id) && (r.duration_ms ?? 0) > 0 && r.started_at)
    .map((r) => [Date.parse(r.started_at as string), Date.parse(r.started_at as string) + (r.duration_ms ?? 0)])
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let end = -Infinity;
  for (const [from, to] of spans) {
    if (to <= end) continue;
    total += to - Math.max(from, end);
    end = to;
  }
  return total;
}

export type MetricLine = {
  key: string;
  label: string;
  before: number | null;
  after: number | null;
  ci: [number, number] | null;
  /** Shown as a percentage (rates of a plain scorer) instead of four decimals. */
  percent: boolean;
  better: "up" | "down";
  /** The difference the promotion rule asks for (at least this when up is better, at most when down is); null without a rule. */
  limit: number | null;
};

export type RunResult = {
  verdict: { promote: boolean; model: string; best: string } | null;
  metrics: MetricLine[];
  warnings: string[];
};

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const interval = (v: unknown): [number, number] | null =>
  Array.isArray(v) && typeof v[0] === "number" && typeof v[1] === "number" ? [v[0], v[1]] : null;

/** The last finished eval and promote records of the run, or null when it has neither. */
export function runResult(runs: NodeRunOut[], kindOf: (nodeId: string) => string | undefined): RunResult | null {
  const last = (kind: string) =>
    runs.filter((r) => kindOf(r.node_id) === kind && (r.status === "completed" || r.status === "reused")).at(-1)?.output_json;
  const promoteOut = last("promote");
  const evalOut = last("eval");
  const decided = promoteView(promoteOut);
  const scored = evalView(evalOut);
  if (!decided && !scored) return null;

  const rule = obj(obj(promoteOut).rule);
  const slack = obj(promoteOut).fp_slack_used;
  const limitOf = (key: string): number | null => {
    if (key === rule.metric && typeof rule.min_delta === "number") return rule.min_delta;
    return key === rule.fp_metric && typeof slack === "number" ? slack : null;
  };
  let metrics: MetricLine[] = [];
  const sci = sciRows(evalOut);
  if (sci) {
    const ci = obj(obj(evalOut).ci);
    metrics = sci
      .filter((r) => r.key === "f1_strict" || r.key === "clean_fp_rate")
      .map((r) => ({ key: r.key, label: r.key === "f1_strict" ? "f1" : ko.summary.runResultLabel, before: r.base, after: r.model, ci: interval(ci[r.key]), percent: false, better: r.better, limit: limitOf(r.key) }));
  } else if (scored) {
    const ci = scored.ciLow !== null && scored.ciHigh !== null ? ([scored.ciLow, scored.ciHigh] as [number, number]) : null;
    metrics = [{ key: "score", label: ko.summary.runResultLabel2, before: scored.meanBaseline, after: scored.meanModel, ci, percent: true, better: "up", limit: limitOf("score") }];
  }
  return {
    verdict: decided ? { promote: decided.promote, model: decided.model, best: decided.best } : null,
    metrics,
    // The rule's own warning first; it is the one about trusting the decision.
    warnings: [...new Set([...(decided?.warnings ?? []), ...(scored?.warnings ?? [])])],
  };
}
