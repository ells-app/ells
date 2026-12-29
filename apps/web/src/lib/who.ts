/** Plain words for a station's card: who runs it, what it does when it has no role text, and what it still needs. */
import { placeholderParts } from "./names";
import { ko } from "../copy/ko";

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
    if (runner === "claude_code") return `${teaching ? ko.who.whoRuns : ko.who.whoRuns2}, ${claudeName(model)}`;
    if (runner === "codex") return `${teaching ? ko.who.whoRuns : ko.who.whoRuns2}, GPT`;
    if (runner === "gemini_cli") return `${teaching ? ko.who.whoRuns : ko.who.whoRuns2}, Gemini`;
    if (runner === "ollama") return model ? ko.who.whoRuns3(model) : ko.who.whoRuns4;
    if (runner === "mock") return ko.who.whoRuns5;
    return `API, ${model || ko.who.whoRuns6}`;
  }
  if (kind === "human") return ko.who.whoRuns7;
  if (kind === "input") return ko.team.kinds[(text(config, "kind") || "text") as keyof typeof ko.team.kinds] ?? ko.team.input;
  if (kind === "output") return ko.team.subtitleOutput;
  if (kind === "train") return ko.who.whoRuns8;
  if (kind === "register" || kind === "eval") return ko.who.whoRuns4;
  if (kind === "scicheck") {
    const step = text(config, "step");
    if (step === "analyze" || step === "targeted_gen") return ko.who.whoRuns9;
    if (step === "audit") return ko.who.whoRuns10;
    if (step === "rollout") return ko.who.whoRuns4;
  }
  return ko.who.whoRuns11;
}

const STEPS: Record<string, string> = {
  prepare: ko.who.stepsPrepare,
  rollout: ko.who.stepsRollout,
  score: ko.who.stepsScore,
  analyze: ko.who.stepsAnalyze,
  targeted_gen: ko.who.stepsTargetedGen,
  verify_new: ko.who.stepsVerifyNew,
  audit: ko.who.stepsAudit,
  build_data: ko.who.stepsBuildData,
  check_stop: ko.who.stepsCheckStop,
};

const KINDS: Record<string, string> = {
  dataset: ko.who.kindsDataset,
  human: ko.who.kindsHuman,
  checkpoint: ko.who.kindsCheckpoint,
  router: ko.who.kindsRouter,
  export: ko.who.kindsExport,
  train: ko.who.kindsTrain,
  register: ko.who.kindsRegister,
  eval: ko.who.kindsEval,
  promote: ko.who.kindsPromote,
  input: ko.team.about.input,
  output: ko.team.about.output,
};

export const aboutNode = (kind: string, config: Config): string => (kind === "scicheck" ? (STEPS[text(config, "step")] ?? "") : (KINDS[kind] ?? ""));

/** The one setting a station is still missing, in a few words, or null. */
export function needs(kind: string, config: Config): string | null {
  if (kind === "session" && text(config, "runner") !== "mock" && !text(config, "model")) return ko.who.needs;
  if (kind === "eval" && config.preset !== "scicheck-dev" && !text(config, "path")) return ko.who.needs2;
  if (kind === "dataset" && !text(config, "path")) return ko.who.needs3;
  return null;
}

const LINE = 40;

/** One line about a station: its memo, else the first sentence of its role, else what this kind of station does. */
export function stationLine(kind: string, config: Config, memo: string | undefined, aliases: Record<string, string> = {}): string {
  const role = placeholderParts(text(config, "role"), aliases).map((p) => (typeof p === "string" ? p : p.name)).join("");
  const first = (memo?.trim() || role.match(/^[^\n]*?(?:[.!?。](?=\s|$)|$)/m)?.[0] || "").trim();
  if (!first) return kind === "human" ? ko.who.stationLine : kind === "session" ? ko.who.stationLine2 : aboutNode(kind, config);
  return [...first].length > LINE ? `${[...first].slice(0, LINE - 1).join("")}…` : first;
}
