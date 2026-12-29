/** Pure helpers of the tuning screens: reading the candidate model list and naming a proposal's state. */

import type { ModelChoice, TuneStep } from "./convert";
import { tx } from "../copy";

const RUNNERS = ["claude_code", "codex", "gemini_cli", "ollama", "api", "mock"] as const;
type Runner = (typeof RUNNERS)[number];

/** One candidate per line, `runner:model` (the model may itself contain colons: `ollama:qwen3:14b`). */
export function parseModels(text: string): { models: ModelChoice[]; errors: string[] } {
  const models: ModelChoice[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const at = line.indexOf(":");
    const runner = (at < 0 ? line : line.slice(0, at)).trim();
    const model = at < 0 ? "" : line.slice(at + 1).trim();
    if (!(RUNNERS as readonly string[]).includes(runner)) {
      errors.push(tx.tune.parseModels(line, RUNNERS.join(" / ")));
      continue;
    }
    if (seen.has(`${runner}:${model}`)) continue;
    seen.add(`${runner}:${model}`);
    models.push({ runner: runner as Runner, model });
  }
  return { models, errors };
}

export type StepState = { label: string; tone: "ok" | "danger" | "muted" };

export function stepState(s: TuneStep): StepState {
  if (!s.tried) return { label: tx.tune.stepStateLabel, tone: "muted" };
  return s.adopted ? { label: tx.tune.stepStateLabel2, tone: "ok" } : { label: tx.tune.stepStateLabel3, tone: "danger" };
}

/** What the "적용" button is allowed to do. */
export function applyState(adopted: number, applied: { version: number } | null | undefined): { can: boolean; note: string } {
  if (applied) return { can: false, note: tx.tune.applyStateNote(applied.version) };
  if (adopted === 0) return { can: false, note: tx.tune.applyStateNote2 };
  return { can: true, note: "" };
}