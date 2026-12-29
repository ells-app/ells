import { ko } from "../copy/ko";

/** What the train / register / eval nodes recorded (the `output_json` of their node run), made ready to show. Pure. */

export type LossPoint = { step: number; loss: number };

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The training curve: `loss` is [[step, loss], ...]. Anything else is skipped. */
export function lossPoints(output: unknown): LossPoint[] {
  const raw = obj(output).loss;
  if (!Array.isArray(raw)) return [];
  const out: LossPoint[] = [];
  for (const p of raw) {
    if (Array.isArray(p) && num(p[0]) !== null && num(p[1]) !== null) out.push({ step: p[0] as number, loss: p[1] as number });
  }
  return out;
}

/** SVG path of the curve inside a w×h box (y grows downward; a flat curve is drawn in the middle). */
export function lossPath(points: LossPoint[], w: number, h: number, pad = 6): string {
  if (points.length === 0) return "";
  const xs = points.map((p) => p.step);
  const ys = points.map((p) => p.loss);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const fx = (x: number) => (x1 === x0 ? w / 2 : pad + ((x - x0) / (x1 - x0)) * (w - 2 * pad));
  const fy = (y: number) => (y1 === y0 ? h / 2 : h - pad - ((y - y0) / (y1 - y0)) * (h - 2 * pad));
  return points.map((p, i) => `${i === 0 ? "M" : "L"}${fx(p.step).toFixed(1)} ${fy(p.loss).toFixed(1)}`).join(" ");
}

export type EvalView = {
  baseline: string;
  model: string;
  n: number;
  meanBaseline: number | null;
  meanModel: number | null;
  diff: number | null;
  ciLow: number | null;
  ciHigh: number | null;
  verdict: string;
  warnings: string[];
};

export function evalView(output: unknown): EvalView | null {
  const o = obj(output);
  if (typeof o.baseline_model !== "string" || typeof o.model !== "string") return null;
  return {
    baseline: o.baseline_model,
    model: o.model,
    n: num(o.n) ?? 0,
    meanBaseline: num(o.mean_baseline),
    meanModel: num(o.mean_model),
    diff: num(o.mean_diff),
    ciLow: num(o.ci_low),
    ciHigh: num(o.ci_high),
    verdict: typeof o.verdict === "string" ? o.verdict : "",
    warnings: Array.isArray(o.warnings) ? o.warnings.filter((w): w is string => typeof w === "string") : [],
  };
}

export const pct = (v: number | null): string => (v === null ? "-" : `${(v * 100).toFixed(1)}%`);
/** A difference of two rates in percentage points: "+12.5p". */
export const pp = (v: number | null): string => (v === null ? "-" : `${v >= 0 ? "+" : ""}${(v * 100).toFixed(1)}p`);

export const VERDICT_TEXT: Record<string, string> = {
  different: ko.stage.verdictTextDifferent,
  no_difference: ko.stage.verdictTextNoDifference,
  equivalent: ko.stage.verdictTextEquivalent,
  meaningful: ko.stage.verdictTextMeaningful,
  insufficient: ko.stage.verdictTextInsufficient,
  no_data: ko.stage.verdictTextNoData,
};

/** The one sentence under the numbers: which way it went, and whether to believe it. */
export function evalHeadline(v: EvalView): string {
  if (v.diff === null) return ko.stage.evalHeadline;
  const word = v.diff > 0 ? ko.stage.evalHeadline2 : v.diff < 0 ? ko.stage.evalHeadline3 : ko.stage.evalHeadline4;
  const sure = v.verdict === "different" || v.verdict === "meaningful" ? "" : ko.stage.evalHeadline5;
  return ko.stage.evalHeadline6(v.diff === 0 ? ko.stage.evalHeadline4 : `${pp(Math.abs(v.diff)).replace("+", "")} ${word}`, sure);
}

// ---- scicheck-f1 (Phase 9): the metrics of scicheck-distill, and the promotion rule's decision

export type SciRow = {
  key: string;
  label: string;
  base: number | null;
  model: number | null;
  /** model - base. */
  delta: number | null;
  /** Which way is better: more (up) or less (down). */
  better: "up" | "down";
};

const SCI_METRICS: { key: string; label: string; better: "up" | "down" }[] = [
  { key: "f1_strict", label: ko.stage.sciMetricsLabel, better: "up" },
  { key: "precision", label: ko.stage.sciMetricsLabel2, better: "up" },
  { key: "recall", label: ko.stage.sciMetricsLabel3, better: "up" },
  { key: "clean_fp_rate", label: ko.stage.sciMetricsLabel4, better: "down" },
  { key: "f1_lenient", label: ko.stage.sciMetricsLabel5, better: "up" },
  { key: "json_valid_rate", label: ko.stage.sciMetricsLabel6, better: "up" },
];

/** The metric table of a scicheck-f1 evaluation (`metrics.baseline` / `metrics.model`), or null for any other result. */
export function sciRows(output: unknown): SciRow[] | null {
  const m = obj(obj(output).metrics);
  const a = obj(m.baseline);
  const b = obj(m.model);
  if (Object.keys(a).length === 0 || Object.keys(b).length === 0) return null;
  return SCI_METRICS.map(({ key, label, better }) => {
    const x = num(a[key]);
    const y = num(b[key]);
    return { key, label, base: x, model: y, delta: x === null || y === null ? null : Math.round((y - x) * 10000) / 10000, better };
  });
}

/** Recall per error type (E1..E7) before and after; a type that has no item in either is left out. */
export function sciTypeRows(output: unknown): { type: string; base: number | null; model: number | null }[] {
  const m = obj(obj(output).metrics);
  const a = obj(obj(m.baseline).recall_by_type);
  const b = obj(obj(m.model).recall_by_type);
  const types = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  return types.map((type) => ({ type, base: num(a[type]), model: num(b[type]) }));
}

/** 0.3100 → "0.3100", a difference with its sign "+0.0396". */
export const f4 = (v: number | null): string => (v === null ? "-" : v.toFixed(4));
export const sf4 = (v: number | null): string => (v === null ? "-" : `${v >= 0 ? "+" : ""}${v.toFixed(4)}`);

export type PromoteView = {
  promote: boolean;
  model: string;
  baseline: string;
  best: string;
  reasons: string[];
  condition: string;
  relaxed: boolean;
  /** 95% intervals of the differences the rule looked at. */
  intervals: { metric: string; low: number; high: number }[];
  warnings: string[];
};

export function promoteView(output: unknown): PromoteView | null {
  const o = obj(output);
  if (typeof o.promote !== "boolean" || typeof o.condition !== "string") return null;
  return {
    promote: o.promote,
    model: typeof o.model === "string" ? o.model : "",
    baseline: typeof o.baseline_model === "string" ? o.baseline_model : "",
    best: typeof o.best_model === "string" ? o.best_model : "",
    reasons: Array.isArray(o.reasons) ? o.reasons.filter((r): r is string => typeof r === "string") : [],
    condition: o.condition,
    relaxed: o.relaxed === true,
    intervals: Object.entries(obj(o.ci)).flatMap(([metric, v]) =>
      Array.isArray(v) && typeof v[0] === "number" && typeof v[1] === "number" ? [{ metric, low: v[0], high: v[1] }] : []),
    warnings: Array.isArray(o.warnings) ? o.warnings.filter((w): w is string => typeof w === "string") : [],
  };
}

export type AgreementRow = { model: string; mean: number; differing: number; items: number; unstable: { item: string; rate: number }[] };

/** How often each item got the same answer over the k repeats of an eval node (empty when k = 1). */
export function agreementRows(output: unknown): AgreementRow[] {
  const a = obj(obj(obj(output).repeats).agreement);
  return Object.entries(a).flatMap(([model, v]) => {
    const o = obj(v);
    const mean = num(o.mean);
    if (mean === null) return [];
    const unstable = Object.entries(obj(o.rates)).flatMap(([item, r]) => (typeof r === "number" && r < 1 ? [{ item, rate: r }] : []));
    return [{ model, mean, differing: num(o.differing) ?? unstable.length, items: num(o.items) ?? 0, unstable: unstable.sort((x, y) => x.rate - y.rate) }];
  });
}