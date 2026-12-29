/** The engine's records said as a person would say them (DESIGN_SYSTEM.md section 7). Words only: nothing is re-decided. */
import type { RunResult } from "./summary";
import { tx } from "../copy";

/** "ells-scicheck:r05" -> "r05". */
export const shortModel = (model: string) => model.slice(model.lastIndexOf(":") + 1) || model;

/** Whether the word read aloud ends in a consonant (digits as Korean numbers), to pick 은/는 and 을/를. */
function closed(word: string): boolean {
  const last = word.at(-1) ?? "";
  if (/\d/.test(last)) return "013678".includes(last);
  const code = last.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 !== 0;
  return "lmnr".includes(last.toLowerCase()) && !/^r\d/i.test(word);
}
export const topic = (w: string) => w + (closed(w) ? tx.verdict.topic : tx.verdict.topic2);
export const object = (w: string) => w + (closed(w) ? tx.verdict.object : tx.verdict.object2);

export function runVerdict(result: RunResult | null, status: string): { word: string; sentence: string } {
  const v = result?.verdict;
  if (v) {
    const model = shortModel(v.model) || tx.verdict.runVerdict;
    const best = shortModel(v.best);
    const other = best && best !== model ? best : tx.verdict.runVerdict2;
    return v.promote
      ? { word: tx.verdict.runVerdictWord, sentence: tx.verdict.runVerdictSentence(topic(model), model) }
      : { word: tx.verdict.runVerdictWord2, sentence: tx.verdict.runVerdictSentence2(topic(model), object(other), other) };
  }
  if (status === "completed") return { word: tx.verdict.runVerdictWord3, sentence: result ? tx.verdict.runVerdictSentence3 : tx.verdict.runVerdictSentence4 };
  if (status === "failed") return { word: tx.verdict.runVerdictWord4, sentence: tx.verdict.runVerdictSentence5 };
  if (status === "cancelled") return { word: tx.verdict.runVerdictWord5, sentence: tx.verdict.runVerdictSentence6 };
  if (status === "running" || status === "queued") return { word: tx.verdict.runVerdictWord6, sentence: tx.verdict.runVerdictSentence7 };
  return { word: tx.verdict.runVerdictWord7, sentence: tx.verdict.runVerdictSentence8 };
}

export type ExperimentWord = { word: string; sentence: string };

/** The main metric of an A/B comparison in words. `diff` is B − A, already in the metric's shown unit. */
export function abVerdict(o: { label: string; verdict: string; diff: number | null; directionOnly: boolean; lowerIsBetter?: boolean }): ExperimentWord {
  const { label, verdict, diff } = o;
  if (diff === null || verdict === "no_data" || verdict === "insufficient") return { word: tx.verdict.abVerdictWord, sentence: tx.verdict.abVerdictSentence };
  const up = diff > 0;
  const better = o.lowerIsBetter ? !up : up;
  const moved = Math.abs(diff) < 1e-9 ? tx.verdict.abVerdict(label) : tx.verdict.abVerdict4(label, up ? tx.verdict.abVerdict2 : tx.verdict.abVerdict3);
  if (o.directionOnly) return { word: tx.verdict.abVerdictWord2, sentence: tx.verdict.abVerdictSentence2(moved) };
  if (verdict === "different" || verdict === "meaningful") return { word: better ? tx.verdict.abVerdictWord3 : tx.verdict.abVerdictWord4, sentence: tx.verdict.abVerdictSentence3(moved) };
  if (verdict === "equivalent") return { word: tx.verdict.abVerdictWord5, sentence: tx.verdict.abVerdictSentence4(label) };
  return { word: tx.verdict.abVerdictWord, sentence: tx.verdict.abVerdictSentence5(moved) };
}

/** The reason for doubt in two lines; the engine's full sentences stay one click away. */
export function shortWarning(warnings: string[]): string[] {
  const overZero = warnings.some((w) => w.includes(tx.verdict.shortWarning));
  return [tx.verdict.shortWarning2, overZero ? tx.verdict.shortWarning3 : tx.verdict.shortWarning4];
}

/** The two lines under an A/B verdict: what the main metric did, and what it cost. `amount` is |B − A| as shown. */
export function abConclusion(o: { label: string; diff: number | null; amount: string; costRel: number | null | undefined }): string[] {
  if (o.diff === null) return [tx.verdict.abVerdictSentence];
  const main = Math.abs(o.diff) < 1e-9
    ? tx.verdict.abConclusion(topic(o.label))
    : tx.verdict.abConclusion4(o.label, closed(o.label) ? tx.verdict.abConclusion2 : tx.verdict.abConclusion3, o.amount, o.diff > 0 ? tx.verdict.abVerdict2 : tx.verdict.abVerdict3);
  const rel = Math.round((o.costRel ?? 0) * 100);
  if (o.costRel == null) return [main];
  return [main, rel === 0 ? tx.verdict.abConclusion5 : tx.verdict.abConclusion8(Math.abs(rel), rel < 0 ? tx.verdict.abConclusion6 : tx.verdict.abConclusion7)];
}
