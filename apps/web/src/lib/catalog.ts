import type { NodeKind } from "./convert";
import { defaultModel } from "./defaults";
import { readable } from "./placeholders";
import { ko } from "../copy/ko";

/** What the palette offers and how a freshly dropped node looks. */
export type PaletteEntry = {
  id: string;
  group: "session" | "control" | "stage";
  kind: NodeKind;
  title: string;
  idPrefix: string;
  color: string;
  /** Set for entries that exist in the palette but cannot be used yet. */
  disabledReason?: string;
  /** Set for entries that need an API key of this provider (`.env`): the palette greys them out without one. */
  provider?: "openai" | "gemini";
  label: string;
  config: () => Record<string, unknown>;
};

const sessionConfig = (runner: string, model: string): Record<string, unknown> => ({
  runner,
  model,
  role: "",
  input_template: "",
  output_format: "text",
  params: {},
  workdir: "shared",
  allowed_tools: [],
});

export const RUNNER_COLORS: Record<string, string> = {
  claude_code: "var(--color-dim)",
  codex: "var(--color-dim)",
  gemini_cli: "var(--color-dim)",
  ollama: "var(--color-dim)",
  api: "var(--color-dim)",
  mock: "var(--color-dim)",
};
/** Colour of an api node by the provider in its model name (`openai/gpt-4o`). */
export const PROVIDER_COLORS: Record<string, string> = { openai: "var(--color-dim)", gemini: "var(--color-dim)", anthropic: "var(--color-dim)" };
export const RUNNER_NAMES: Record<string, string> = {
  claude_code: "Claude Code",
  codex: "Codex CLI",
  gemini_cli: "Gemini CLI",
  ollama: "Ollama",
  api: "API (GPT, Gemini, Claude)",
  mock: ko.catalog.mockName,
};
export const KIND_COLORS: Record<string, string> = {
  session: "var(--color-dim)",
  dataset: "var(--color-dim)",
  human: "var(--color-dim)",
  checkpoint: "var(--color-dim)",
  export: "var(--color-dim)",
  router: "var(--color-dim)",
  train: "var(--color-dim)",
  register: "var(--color-dim)",
  eval: "var(--color-dim)",
  promote: "var(--color-dim)",
  scicheck: "var(--color-dim)",
  input: "var(--color-dim)",
  output: "var(--color-dim)",
};
export const KIND_NAMES: Record<string, string> = {
  session: ko.catalog.kindNamesSession,
  dataset: ko.catalog.kindNamesDataset,
  human: ko.catalog.kindNamesHuman,
  checkpoint: ko.catalog.kindNamesCheckpoint,
  export: ko.catalog.kindNamesExport,
  router: ko.catalog.kindNamesRouter,
  train: ko.catalog.kindNamesTrain,
  register: ko.catalog.kindNamesRegister,
  eval: ko.catalog.kindNamesEval,
  promote: ko.catalog.kindNamesPromote,
  scicheck: ko.catalog.kindNamesScicheck,
  input: ko.team.input,
  output: ko.team.output,
};

export const SCICHECK_STEPS: { value: string; label: string }[] = [
  { value: "prepare", label: ko.catalog.scicheckStepsLabel },
  { value: "rollout", label: ko.catalog.scicheckStepsLabel2 },
  { value: "score", label: ko.catalog.scicheckStepsLabel3 },
  { value: "analyze", label: ko.catalog.scicheckStepsLabel4 },
  { value: "targeted_gen", label: ko.catalog.scicheckStepsLabel5 },
  { value: "verify_new", label: ko.catalog.scicheckStepsLabel6 },
  { value: "audit", label: ko.catalog.scicheckStepsLabel7 },
  { value: "build_data", label: ko.catalog.scicheckStepsLabel8 },
  { value: "check_stop", label: ko.catalog.scicheckStepsLabel9 },
];

export const PALETTE: PaletteEntry[] = [
  { id: "claude", group: "session", kind: "session", title: "Claude", idPrefix: "claude", color: RUNNER_COLORS.claude_code,
    label: ko.catalog.paletteLabel, config: () => sessionConfig("claude_code", defaultModel("claude_code")) },
  { id: "ollama", group: "session", kind: "session", title: "Ollama", idPrefix: "ollama", color: RUNNER_COLORS.ollama,
    label: ko.catalog.paletteLabel2, config: () => sessionConfig("ollama", defaultModel("ollama")) },
  { id: "mock", group: "session", kind: "session", title: ko.catalog.mockName, idPrefix: "mock", color: RUNNER_COLORS.mock,
    label: ko.catalog.paletteLabel3, config: () => sessionConfig("mock", "") },
  { id: "gpt", group: "session", kind: "session", title: "GPT", idPrefix: "gpt", color: PROVIDER_COLORS.openai, provider: "openai",
    label: ko.catalog.paletteLabel4, config: () => sessionConfig("api", "openai/gpt-4o") },
  { id: "gemini", group: "session", kind: "session", title: "Gemini", idPrefix: "gemini", color: PROVIDER_COLORS.gemini, provider: "gemini",
    label: ko.catalog.paletteLabel5, config: () => sessionConfig("api", "gemini/gemini-2.5-flash") },
  { id: "auto", group: "session", kind: "session", title: "auto", idPrefix: "auto", color: "var(--color-dim)",
    disabledReason: ko.catalog.paletteDisabledReason, label: "", config: () => ({}) },
  { id: "input", group: "control", kind: "input", title: ko.team.input, idPrefix: "input", color: KIND_COLORS.input,
    label: ko.team.input, config: () => ({ kind: "text", text: "", files: [], folder: "", csv: false }) },
  { id: "output", group: "control", kind: "output", title: ko.team.output, idPrefix: "output", color: KIND_COLORS.output,
    label: ko.team.output, config: () => ({ title: "" }) },
  { id: "dataset", group: "control", kind: "dataset", title: ko.catalog.kindNamesDataset, idPrefix: "dataset", color: KIND_COLORS.dataset,
    label: ko.catalog.kindNamesDataset, config: () => ({ source: "folder", path: "", glob: "*.md" }) },
  { id: "human", group: "control", kind: "human", title: ko.catalog.kindNamesHuman, idPrefix: "human", color: KIND_COLORS.human,
    label: ko.catalog.kindNamesHuman, config: () => ({ once_per_run: true, message: "" }) },
  { id: "checkpoint", group: "control", kind: "checkpoint", title: ko.catalog.kindNamesCheckpoint, idPrefix: "ckpt", color: KIND_COLORS.checkpoint,
    label: ko.catalog.kindNamesCheckpoint, config: () => ({}) },
  { id: "router", group: "control", kind: "router", title: ko.catalog.kindNamesRouter, idPrefix: "router", color: KIND_COLORS.router,
    label: ko.catalog.kindNamesRouter, config: () => ({ rules: [], default_edge: "" }) },
  { id: "export", group: "control", kind: "export", title: ko.catalog.kindNamesExport, idPrefix: "export", color: KIND_COLORS.export,
    label: ko.catalog.scicheckStepsLabel8, config: () => ({ name: "export", format: "chat", source_node: "", input_of: "first", score_node: "", condition: "" }) },
  { id: "train", group: "stage", kind: "train", title: ko.catalog.paletteTitle, idPrefix: "train", color: KIND_COLORS.train,
    label: ko.catalog.kindNamesTrain, config: () => ({ preset: "scicheck-qlora", convert: true }) },
  { id: "register", group: "stage", kind: "register", title: ko.catalog.kindNamesRegister, idPrefix: "register", color: KIND_COLORS.register,
    label: ko.catalog.kindNamesRegister, config: () => ({ model_name: "", base_model: "", adapter: "" }) },
  { id: "eval", group: "stage", kind: "eval", title: ko.catalog.paletteTitle2, idPrefix: "eval", color: KIND_COLORS.eval,
    label: ko.catalog.kindNamesEval, config: () => ({ baseline_model: "", model: "", path: "", scorer: "json_field", field: "" }) },
  { id: "promote", group: "stage", kind: "promote", title: ko.catalog.paletteTitle3, idPrefix: "promote", color: KIND_COLORS.promote,
    label: ko.catalog.kindNamesPromote, config: () => ({ preset: "scicheck" }) },
  { id: "scicheck", group: "stage", kind: "scicheck", title: ko.catalog.paletteTitle4, idPrefix: "scicheck", color: KIND_COLORS.scicheck,
    label: ko.catalog.kindNamesScicheck, config: () => ({ step: "prepare" }) },
];

export function paletteEntry(id: string): PaletteEntry | undefined {
  return PALETTE.find((p) => p.id === id && !p.disabledReason);
}

export function nodeColor(kind: string, config: Record<string, unknown>): string {
  if (kind === "session") {
    if (config.runner === "api") return PROVIDER_COLORS[String(config.model ?? "").split("/")[0]] ?? RUNNER_COLORS.api;
    return RUNNER_COLORS[String(config.runner)] ?? KIND_COLORS.session;
  }
  return KIND_COLORS[kind] ?? "var(--color-dim)";
}

/** Second line of a node card: the model for sessions, the path for datasets ... */
export function nodeSubtitle(kind: string, config: Record<string, unknown>): string {
  switch (kind) {
    case "session": {
      if (config.runner === "mock") return ko.catalog.mockName;
      const model = String(config.model ?? "").trim();
      return model || ko.catalog.nodeSubtitle;
    }
    case "dataset":
      return String(config.path ?? "").trim() || ko.catalog.nodeSubtitle2;
    case "human":
      return config.once_per_run === false ? ko.catalog.nodeSubtitle3 : ko.catalog.nodeSubtitle4;
    case "checkpoint":
      return ko.catalog.nodeSubtitle5;
    case "router": {
      const n = Array.isArray(config.rules) ? config.rules.length : 0;
      return n ? ko.catalog.nodeSubtitle6(n) : ko.catalog.nodeSubtitle7;
    }
    case "export": {
      const name = String(config.name ?? "").trim() || "export";
      return `${config.format === "pair" ? ko.catalog.nodeSubtitle8 : ko.catalog.nodeSubtitle9}, ${name}.jsonl`;
    }
    case "train": {
      const preset = config.preset === "custom" ? ko.catalog.nodeSubtitle10 : "scicheck-qlora";
      return `${preset}${config.max_steps ? ko.catalog.nodeSubtitle11(String(config.max_steps)) : ""}`;
    }
    case "register":
      return String(config.model_name ?? "").trim() || ko.catalog.nodeSubtitle12;
    case "promote": {
      if (config.preset !== "custom") return ko.catalog.nodeSubtitle13;
      return ko.catalog.nodeSubtitle14(String(config.metric ?? "?"), String(config.min_delta ?? "?"), String(config.fp_slack ?? "?"));
    }
    case "scicheck":
      return SCICHECK_STEPS.find((s) => s.value === (config.step ?? "prepare"))?.label ?? String(config.step);
    case "eval": {
      if (config.preset === "scicheck-dev") return `scicheck dev, ${ko.catalog.compare(String(config.baseline_model ?? "").trim() || "?", String(config.model ?? "").trim() || ko.catalog.nodeSubtitle15)}`;
      const a = String(config.baseline_model ?? "").trim();
      const b = String(config.model ?? "").trim();
      return a ? ko.catalog.compare(a, b || ko.catalog.nodeSubtitle15) : ko.catalog.nodeSubtitle16;
    }
    case "input":
      return ko.team.kinds[(config.kind ?? "text") as keyof typeof ko.team.kinds] ?? "";
    case "output":
      return String(config.title ?? "").trim() || ko.team.subtitleOutput;
    default:
      return "";
  }
}

/** First free id like "claude_1", "claude_2" ... so ids stay readable in exported JSON. */
export function makeNodeId(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  let n = 1;
  while (used.has(`${prefix}_${n}`)) n += 1;
  return `${prefix}_${n}`;
}

/** Size used to centre a dropped node on the cursor and to draw the dashed drop preview. */
export const NODE_WIDTH = 192;
export const NODE_HEIGHT = 80;
/** Where the station mark sits inside a node's box. */
export const STATION_Y = 32;

/**
 * The line under a node card's title: the settings that tell this node apart. The kind is not repeated (the colour and
 * the title say it), and a setting that only repeats the title is left out.
 */
export function nodeDetail(kind: string, config: Record<string, unknown>, label: string): string {
  let text: string;
  if (kind === "eval" && config.preset === "scicheck-dev") {
    const base = String(config.baseline_model ?? "").trim();
    text = base === "{best_model}" ? ko.catalog.nodeDetail : ko.catalog.compare(readable(base) || "?", String(config.model ?? "").trim() || ko.catalog.nodeDetail2);
  } else if (kind === "promote" && config.preset !== "custom") {
    text = ko.catalog.nodeDetail3;
  } else {
    text = readable(nodeSubtitle(kind, config));
  }
  if (kind === "scicheck" && config.rollout_size) text += ko.catalog.nodeDetail4(String(config.rollout_size));
  return label.includes(text) ? "" : text;
}
