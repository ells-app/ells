/** The one line a finished eval, promote or train node shows on its card. */
import type { NodeRunOut } from "./convert";
import { evalView, lossPoints, pct, promoteView, sciRows } from "./stage";
import { ko } from "../copy/ko";

/** Mean loss over the first and over the last tenth of the logged steps: single steps jump too much to compare. */
export function lossEnds(losses: number[]): [number, number] | null {
  if (losses.length === 0) return null;
  const n = Math.max(1, Math.round(losses.length / 10));
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return [mean(losses.slice(0, n)), mean(losses.slice(-n))];
}

export function outputLine(kind: string, output: unknown): string | null {
  if (kind === "promote") {
    const v = promoteView(output);
    return v ? (v.promote ? ko.resultLine.outputLine : ko.resultLine.outputLine2) : null;
  }
  if (kind === "train") {
    const ends = lossEnds(lossPoints(output).map((p) => p.loss));
    return ends ? `loss ${ko.catalog.fromTo(ends[0].toFixed(2), ends[1].toFixed(2))}` : null;
  }
  if (kind === "eval") {
    const f1 = sciRows(output)?.find((r) => r.key === "f1_strict");
    if (f1 && f1.base !== null && f1.model !== null) return `f1 ${ko.catalog.fromTo(f1.base.toFixed(3), f1.model.toFixed(3))}`;
    const v = evalView(output);
    return v && v.meanBaseline !== null && v.meanModel !== null ? ko.resultLine.outputLine3(pct(v.meanBaseline), pct(v.meanModel)) : null;
  }
  return null;
}

/** From the node's last finished record; null while it has none. */
export function resultLine(kind: string, runs: NodeRunOut[], nodeId: string): string | null {
  const last = runs.filter((r) => r.node_id === nodeId && (r.status === "completed" || r.status === "reused")).at(-1);
  return last ? outputLine(kind, last.output_json) : null;
}
