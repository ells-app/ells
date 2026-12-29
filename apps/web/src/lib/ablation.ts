/** Display rules of the node-ablation result: which words, which tone, how wide the chart is. Pure. */

import type { AblationRow, PairedOut } from "./convert";
import { fmtSigned } from "./experiment";
import { ko } from "../copy/ko";

/** "95%", "97.5%": the level of an interval that was corrected for several comparisons. */
export function ciLabel(level: number): string {
  const pct = level * 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(1)}%`;
}

export function costText(rel: number | null | undefined): string {
  if (rel == null || !Number.isFinite(rel)) return "-";
  return `${rel >= 0 ? "+" : "−"}${Math.abs(rel * 100).toFixed(0)}%`;
}

export type RowVerdict = { label: string; tone: "ok" | "accent" | "warn" | "muted" | "danger" };

/** What to say about one node, from the numbers on the confirmation items. */
export function rowVerdict(r: AblationRow): RowVerdict {
  if (r.skipped) return { label: ko.ablation.rowVerdictLabel, tone: "muted" };
  if (r.candidate) return { label: ko.ablation.rowVerdictLabel2, tone: "ok" };
  const s = r.confirm;
  if (!s || s.mean_diff == null) return { label: ko.ablation.rowVerdictLabel3, tone: "muted" };
  if (s.verdict === "insufficient") return { label: ko.ablation.rowVerdictLabel4, tone: "warn" };
  if (s.verdict === "different" || s.verdict === "meaningful") {
    return s.mean_diff < 0 ? { label: ko.ablation.rowVerdictLabel5, tone: "danger" } : { label: ko.ablation.rowVerdictLabel6, tone: "accent" };
  }
  return { label: ko.ablation.rowVerdictLabel7, tone: "muted" };
}

/** Half-width of the chart: every row shares it, so bars can be compared. Symmetric around 0 (= "no change"). */
export function chartExtent(rows: AblationRow[], pick: (r: AblationRow) => PairedOut | null | undefined = (r) => r.confirm): number {
  let top = 0;
  for (const r of rows) {
    const s = pick(r);
    if (!s) continue;
    top = Math.max(top, Math.abs(s.mean_diff ?? 0), Math.abs(s.ci_low ?? 0), Math.abs(s.ci_high ?? 0));
  }
  return top > 0 ? top * 1.2 : 1;
}

export function scoreText(s: PairedOut | null | undefined, digits = 1): string {
  if (!s || s.mean_diff == null) return "-";
  const hw = s.ci_low != null && s.ci_high != null ? (s.ci_high - s.ci_low) / 2 : null;
  return `${fmtSigned(s.mean_diff, digits)}${hw != null ? ` ± ${hw.toFixed(digits)}` : ""}`;
}

/** "polish" arm key of an experiment unit -> what to call it in the run list. */
export function armLabel(arm: string): string {
  if (arm === "a") return ko.ablation.armLabel;
  if (arm === "b") return "B";
  if (arm === "base") return ko.ablation.armLabel2;
  if (arm === "final") return ko.ablation.armLabel3;
  if (arm.startsWith("t:")) return ko.ablation.armLabel4(arm.split(":")[1]);
  return arm.startsWith("x:") ? `−${arm.slice(2)}` : arm;
}
/** The one word for a whole ablation, in the words of the A/B screen. */
export function ablationWord(rows: AblationRow[]): string {
  const judged = rows.filter((r) => !r.skipped && r.confirm && r.confirm.mean_diff != null && r.confirm.verdict !== "insufficient");
  if (!judged.length) return ko.ablation.ablationWord;
  if (judged.some((r) => r.confirm!.sample_level === "too_small")) return ko.ablation.ablationWord2;
  if (judged.some((r) => r.confirm!.verdict === "different" || r.confirm!.verdict === "meaningful")) return ko.ablation.ablationWord3;
  return judged.every((r) => r.confirm!.verdict === "equivalent") ? ko.ablation.ablationWord4 : ko.ablation.ablationWord;
}
