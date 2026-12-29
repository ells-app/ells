/** Plain words for a station's card: who runs it, what it does when it has no role text, and what it still needs. */
import { placeholderParts } from "./names";
import { tx } from "../copy";

type Config = Record<string, unknown>;

const text = (config: Config, key: string) => String(config[key] ?? "").trim();
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const claudeName = (model: string) => (model ? `Claude ${capital(model)}` : "Claude");

/**
 * The second line of a station or card: its role and what runs it. `teaching`: the graph also has a local student, so a
 * Claude session is its teacher.
 */
export function whoRuns(kind: string, config: Config, teaching = false): string {
  const model = text(config, "model");
  if (kind === "session") {
    const runner = text(config, "runner") || "claude_code";
    if (runner === "claude_code") return `${teaching ? tx.who.whoRuns : tx.who.whoRuns2}, ${claudeName(model)}`;
    if (runner === "codex") return `${teaching ? tx.who.whoRuns : tx.who.whoRuns2}, GPT`;
    if (runner === "gemini_cli") return `${teaching ? tx.who.whoRuns : tx.who.whoRuns2}, Gemini`;
    if (runner === "ollama") return model ? tx.who.whoRuns3(model) : tx.who.whoRuns4;
    if (runner === "mock") return tx.who.whoRuns5;
    return `API, ${model || tx.who.whoRuns6}`;
  }
  if (kind === "human") return tx.who.whoRuns7;
  if (kind === "input") return tx.team.kinds[(text(config, "kind") || "text") as keyof typeof tx.team.kinds] ?? tx.team.input;
  if (kind === "output") return tx.team.subtitleOutput;
  if (kind === "train") return tx.who.whoRuns8;
  if (kind === "register" || kind === "eval") return tx.who.whoRuns4;
  if (kind === "scicheck") {
    const step = text(config, "step");
    if (step === "analyze" || step === "targeted_gen") return tx.who.whoRuns9;
    if (step === "audit") return tx.who.whoRuns10;
    if (step === "rollout") return tx.who.whoRuns4;
  }
  return tx.who.whoRuns11;
}

const STEPS: Record<string, string> = {
  prepare: tx.who.stepsPrepare,
  rollout: tx.who.stepsRollout,
  score: tx.who.stepsScore,
  analyze: tx.who.stepsAnalyze,
  targeted_gen: tx.who.stepsTargetedGen,
  verify_new: tx.who.stepsVerifyNew,
  audit: tx.who.stepsAudit,
  build_data: tx.who.stepsBuildData,
  check_stop: tx.who.stepsCheckStop,
};

const KINDS: Record<string, string> = {
  dataset: tx.who.kindsDataset,
  human: tx.who.kindsHuman,
  checkpoint: tx.who.kindsCheckpoint,
  router: tx.who.kindsRouter,
  export: tx.who.kindsExport,
  train: tx.who.kindsTrain,
  register: tx.who.kindsRegister,
  eval: tx.who.kindsEval,
  promote: tx.who.kindsPromote,
  input: tx.team.about.input,
  output: tx.team.about.output,
};

export const aboutNode = (kind: string, config: Config): string => (kind === "scicheck" ? (STEPS[text(config, "step")] ?? "") : (KINDS[kind] ?? ""));

/** The one setting a station is still missing, in a few words, or null. */
export function needs(kind: string, config: Config): string | null {
  if (kind === "session" && text(config, "runner") !== "mock" && !text(config, "model")) return tx.who.needs;
  if (kind === "eval" && config.preset !== "scicheck-dev" && !text(config, "path")) return tx.who.needs2;
  if (kind === "dataset" && !text(config, "path")) return tx.who.needs3;
  return null;
}

const LINE = 40;

/** One line about a station: its memo, else the first sentence of its role, else what this kind of station does. */
export function stationLine(kind: string, config: Config, memo: string | undefined, aliases: Record<string, string> = {}): string {
  const role = placeholderParts(text(config, "role"), aliases).map((p) => (typeof p === "string" ? p : p.name)).join("");
  const first = (memo?.trim() || role.match(/^[^\n]*?(?:[.!?。](?=\s|$)|$)/m)?.[0] || "").trim();
  if (!first) return kind === "human" ? tx.who.stationLine : kind === "session" ? tx.who.stationLine2 : aboutNode(kind, config);
  return [...first].length > LINE ? `${[...first].slice(0, LINE - 1).join("")}…` : first;
}
