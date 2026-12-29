/** The engine's records said as a person would say them (DESIGN_SYSTEM.md section 7). Words only: nothing is re-decided. */
import type { RunResult } from "./summary";
import { ko } from "../copy/ko";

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
export const topic = (w: string) => w + (closed(w) ? ko.verdict.topic : ko.verdict.topic2);
export const object = (w: string) => w + (closed(w) ? ko.verdict.object : ko.verdict.object2);

export function runVerdict(result: RunResult | null, status: string): { word: string; sentence: string } {
  const v = result?.verdict;
  if (v) {
    const model = shortModel(v.model) || ko.verdict.runVerdict;
    const best = shortModel(v.best);
    const other = best && best !== model ? best : ko.verdict.runVerdict2;
    return v.promote
      ? { word: ko.verdict.runVerdictWord, sentence: ko.verdict.runVerdictSentence(topic(model), model) }
      : { word: ko.verdict.runVerdictWord2, sentence: ko.verdict.runVerdictSentence2(topic(model), object(other), other) };
  }
  if (status === "completed") return { word: ko.verdict.runVerdictWord3, sentence: result ? ko.verdict.runVerdictSentence3 : ko.verdict.runVerdictSentence4 };
  if (status === "failed") return { word: ko.verdict.runVerdictWord4, sentence: ko.verdict.runVerdictSentence5 };
  if (status === "cancelled") return { word: ko.verdict.runVerdictWord5, sentence: ko.verdict.runVerdictSentence6 };
  if (status === "running" || status === "queued") return { word: ko.verdict.runVerdictWord6, sentence: ko.verdict.runVerdictSentence7 };
  return { word: ko.verdict.runVerdictWord7, sentence: ko.verdict.runVerdictSentence8 };
}

export type ExperimentWord = { word: string; sentence: string };

/** The main metric of an A/B comparison in words. `diff` is B − A, already in the metric's shown unit. */
export function abVerdict(o: { label: string; verdict: string; diff: number | null; directionOnly: boolean; lowerIsBetter?: boolean }): ExperimentWord {
  const { label, verdict, diff } = o;
  if (diff === null || verdict === "no_data" || verdict === "insufficient") return { word: ko.verdict.abVerdictWord, sentence: ko.verdict.abVerdictSentence };
  const up = diff > 0;
  const better = o.lowerIsBetter ? !up : up;
  const moved = Math.abs(diff) < 1e-9 ? ko.verdict.abVerdict(label) : ko.verdict.abVerdict4(label, up ? ko.verdict.abVerdict2 : ko.verdict.abVerdict3);
  if (o.directionOnly) return { word: ko.verdict.abVerdictWord2, sentence: ko.verdict.abVerdictSentence2(moved) };
  if (verdict === "different" || verdict === "meaningful") return { word: better ? ko.verdict.abVerdictWord3 : ko.verdict.abVerdictWord4, sentence: ko.verdict.abVerdictSentence3(moved) };
  if (verdict === "equivalent") return { word: ko.verdict.abVerdictWord5, sentence: ko.verdict.abVerdictSentence4(label) };
  return { word: ko.verdict.abVerdictWord, sentence: ko.verdict.abVerdictSentence5(moved) };
}

/** The reason for doubt in two lines; the engine's full sentences stay one click away. */
export function shortWarning(warnings: string[]): string[] {
  const overZero = warnings.some((w) => w.includes(ko.verdict.shortWarning));
  return [ko.verdict.shortWarning2, overZero ? ko.verdict.shortWarning3 : ko.verdict.shortWarning4];
}

/** The two lines under an A/B verdict: what the main metric did, and what it cost. `amount` is |B − A| as shown. */
export function abConclusion(o: { label: string; diff: number | null; amount: string; costRel: number | null | undefined }): string[] {
  if (o.diff === null) return [ko.verdict.abVerdictSentence];
  const main = Math.abs(o.diff) < 1e-9
    ? ko.verdict.abConclusion(topic(o.label))
    : ko.verdict.abConclusion4(o.label, closed(o.label) ? ko.verdict.abConclusion2 : ko.verdict.abConclusion3, o.amount, o.diff > 0 ? ko.verdict.abVerdict2 : ko.verdict.abVerdict3);
  const rel = Math.round((o.costRel ?? 0) * 100);
  if (o.costRel == null) return [main];
  return [main, rel === 0 ? ko.verdict.abConclusion5 : ko.verdict.abConclusion8(Math.abs(rel), rel < 0 ? ko.verdict.abConclusion6 : ko.verdict.abConclusion7)];
}
