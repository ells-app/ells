import { tx } from "../copy";

/** Display helpers for the run history screens. */

export function fmtDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = ms / 1000;
  if (s < 60) return tx.format.fmtDuration(s.toFixed(s < 10 ? 2 : 1));
  const m = Math.floor(s / 60);
  return tx.format.fmtDuration2(m, Math.round(s - m * 60));
}

/** A duration in whole seconds or minutes, for a sentence: at least one second. */
export const fmtSeconds = (ms: number): string => (ms < 59_500 ? tx.format.fmtDuration(String(Math.max(1, Math.round(ms / 1000)))) : fmtDuration(ms));

/** Wall-clock time of a run: finished - started, or "until now" while it is still going. */
export function runDurationMs(startedAt: string, finishedAt?: string | null, now = Date.now()): number {
  const end = finishedAt ? Date.parse(finishedAt) : now;
  return Math.max(0, end - Date.parse(startedAt));
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return tx.format.fmtTime(d.getFullYear(), d.getMonth() + 1, d.getDate(), `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`);
}

/** "21:40": the clock time of an instant, in the local time zone (a usage limit that lifts today or tomorrow). */
export function fmtClock(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Memory in MB as "9.3 GB" (or "800 MB" under 1 GB). */
export function fmtMb(mb: number | null | undefined): string {
  if (mb == null) return "-";
  return mb >= 1024 ? `${(mb / 1024).toFixed(mb >= 10240 ? 0 : 1)} GB` : `${Math.round(mb)} MB`;
}

export function fmtCost(usd: number | null | undefined): string {
  if (!usd) return "-";
  return `$${usd.toFixed(usd < 0.01 ? 4 : 2)}`;
}

export function fmtTokens(tokensIn: number, tokensOut: number): string {
  return `${tokensIn.toLocaleString(tx.locale)} / ${tokensOut.toLocaleString(tx.locale)}`;
}

export const RUN_KIND_LABEL: Record<string, string> = {
  run: tx.format.runKindLabelRun,
  node_rerun: tx.format.runKindLabelNodeRerun,
  branch: tx.format.runKindLabelBranch,
  judge: tx.format.runKindLabelJudge,
};

export function fmtDay(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  return tx.format.fmtDay(d.getMonth() + 1, d.getDate());
}
