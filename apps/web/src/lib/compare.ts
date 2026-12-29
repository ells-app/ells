/** Who can judge, and what the judge and the person say together. */
import { helperName, usable } from "./ai";
import type { CompareDetail, Helper, RunnerStatus } from "./convert";
import { defaultModel } from "./defaults";
import { ko } from "../copy/ko";

export type Judge = { runner: string; model: string; label: string };

/** The helper AI first (the default), then every other connected way. */
export function connectedJudges(helper: Helper | null, runners: RunnerStatus[]): Judge[] {
  const judges: Judge[] = [];
  if (helper?.ready && helper.runner) judges.push({ runner: helper.runner, model: helper.model, label: helperName(helper) });
  const others: [string, string][] = [
    ["claude_code", defaultModel("claude_code")],
    ["codex", "default"],
    ["gemini_cli", "default"],
    ["api", "anthropic/claude-sonnet-5-6"],
    ["api", "openai/gpt-4o"],
    ["api", "gemini/gemini-2.5-flash"],
  ];
  for (const [runner, model] of others) {
    if (!usable(runners, runner, model) || (runner !== "api" && judges.some((j) => j.runner === runner))) continue;
    if (judges.some((j) => j.runner === runner && j.model === model)) continue;
    const name = ko.ai.runnerNames[runner as keyof typeof ko.ai.runnerNames];
    judges.push({ runner, model, label: runner === "api" ? `${name}, ${model}` : name });
  }
  return judges;
}

export const MIN_AGREEMENT = 0.6;

export function verdictLines(d: CompareDetail): { headline: string; detail: string; judge: string; mine: string; differs: boolean } {
  const t = ko.compare;
  const total = d.items?.length ?? 0;
  const winner = d.winner === "a" ? 1 : d.winner === "b" ? 2 : null;
  const headline = winner ? t.better(winner) : t.same;
  const picks = d.picks ?? 0;
  return {
    headline,
    detail: winner ? t.betterCount(total, d.better ?? 0) : t.sameCount(total),
    judge: t.judgeLine(headline, total, d.better ?? 0),
    mine: picks ? t.mineLine(picks, d.agreed ?? 0) : t.notChecked,
    differs: picks > 0 && (d.agreed ?? 0) / picks < MIN_AGREEMENT,
  };
}
