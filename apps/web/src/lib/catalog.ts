import type { NodeKind } from "./convert";
import { defaultModel } from "./defaults";
import { readable } from "./placeholders";
import { tx } from "../copy";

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
  mock: tx.catalog.mockName,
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
  session: tx.catalog.kindNamesSession,
  dataset: tx.catalog.kindNamesDataset,
  human: tx.catalog.kindNamesHuman,
  checkpoint: tx.catalog.kindNamesCheckpoint,
  export: tx.catalog.kindNamesExport,
  router: tx.catalog.kindNamesRouter,
  train: tx.catalog.kindNamesTrain,
  register: tx.catalog.kindNamesRegister,
  eval: tx.catalog.kindNamesEval,
  promote: tx.catalog.kindNamesPromote,
  scicheck: tx.catalog.kindNamesScicheck,
  input: tx.team.input,
  output: tx.team.output,
};

export const SCICHECK_STEPS: { value: string; label: string }[] = [
  { value: "prepare", label: tx.catalog.scicheckStepsLabel },
  { value: "rollout", label: tx.catalog.scicheckStepsLabel2 },
  { value: "score", label: tx.catalog.scicheckStepsLabel3 },
  { value: "analyze", label: tx.catalog.scicheckStepsLabel4 },
  { value: "targeted_gen", label: tx.catalog.scicheckStepsLabel5 },
  { value: "verify_new", label: tx.catalog.scicheckStepsLabel6 },
  { value: "audit", label: tx.catalog.scicheckStepsLabel7 },
  { value: "build_data", label: tx.catalog.scicheckStepsLabel8 },
  { value: "check_stop", label: tx.catalog.scicheckStepsLabel9 },
];

export const PALETTE: PaletteEntry[] = [
  { id: "claude", group: "session", kind: "session", title: "Claude", idPrefix: "claude", color: RUNNER_COLORS.claude_code,
    label: tx.catalog.paletteLabel, config: () => sessionConfig("claude_code", defaultModel("claude_code")) },
  { id: "ollama", group: "session", kind: "session", title: "Ollama", idPrefix: "ollama", color: RUNNER_COLORS.ollama,
    label: tx.catalog.paletteLabel2, config: () => sessionConfig("ollama", defaultModel("ollama")) },
  { id: "mock", group: "session", kind: "session", title: tx.catalog.mockName, idPrefix: "mock", color: RUNNER_COLORS.mock,
    label: tx.catalog.paletteLabel3, config: () => sessionConfig("mock", "") },
  { id: "gpt", group: "session", kind: "session", title: "GPT", idPrefix: "gpt", color: PROVIDER_COLORS.openai, provider: "openai",
    label: tx.catalog.paletteLabel4, config: () => sessionConfig("api", "openai/gpt-4o") },
  { id: "gemini", group: "session", kind: "session", title: "Gemini", idPrefix: "gemini", color: PROVIDER_COLORS.gemini, provider: "gemini",
    label: tx.catalog.paletteLabel5, config: () => sessionConfig("api", "gemini/gemini-2.5-flash") },
  { id: "auto", group: "session", kind: "session", title: "auto", idPrefix: "auto", color: "var(--color-dim)",
    disabledReason: tx.catalog.paletteDisabledReason, label: "", config: () => ({}) },
  { id: "input", group: "control", kind: "input", title: tx.team.input, idPrefix: "input", color: KIND_COLORS.input,
    label: tx.team.input, config: () => ({ kind: "text", text: "", files: [], folder: "", csv: false }) },
  { id: "output", group: "control", kind: "output", title: tx.team.output, idPrefix: "output", color: KIND_COLORS.output,
    label: tx.team.output, config: () => ({ title: "" }) },
  { id: "dataset", group: "control", kind: "dataset", title: tx.catalog.kindNamesDataset, idPrefix: "dataset", color: KIND_COLORS.dataset,
    label: tx.catalog.kindNamesDataset, config: () => ({ source: "folder", path: "", glob: "*.md" }) },
  { id: "human", group: "control", kind: "human", title: tx.catalog.kindNamesHuman, idPrefix: "human", color: KIND_COLORS.human,
    label: tx.catalog.kindNamesHuman, config: () => ({ once_per_run: true, message: "" }) },
  { id: "checkpoint", group: "control", kind: "checkpoint", title: tx.catalog.kindNamesCheckpoint, idPrefix: "ckpt", color: KIND_COLORS.checkpoint,
    label: tx.catalog.kindNamesCheckpoint, config: () => ({}) },
  { id: "router", group: "control", kind: "router", title: tx.catalog.kindNamesRouter, idPrefix: "router", color: KIND_COLORS.router,
    label: tx.catalog.kindNamesRouter, config: () => ({ rules: [], default_edge: "" }) },
  { id: "export", group: "control", kind: "export", title: tx.catalog.kindNamesExport, idPrefix: "export", color: KIND_COLORS.export,
    label: tx.catalog.scicheckStepsLabel8, config: () => ({ name: "export", format: "chat", source_node: "", input_of: "first", score_node: "", condition: "" }) },
  { id: "train", group: "stage", kind: "train", title: tx.catalog.paletteTitle, idPrefix: "train", color: KIND_COLORS.train,
    label: tx.catalog.kindNamesTrain, config: () => ({ preset: "scicheck-qlora", convert: true }) },
  { id: "register", group: "stage", kind: "register", title: tx.catalog.kindNamesRegister, idPrefix: "register", color: KIND_COLORS.register,
    label: tx.catalog.kindNamesRegister, config: () => ({ model_name: "", base_model: "", adapter: "" }) },
  { id: "eval", group: "stage", kind: "eval", title: tx.catalog.paletteTitle2, idPrefix: "eval", color: KIND_COLORS.eval,
    label: tx.catalog.kindNamesEval, config: () => ({ baseline_model: "", model: "", path: "", scorer: "json_field", field: "" }) },
  { id: "promote", group: "stage", kind: "promote", title: tx.catalog.paletteTitle3, idPrefix: "promote", color: KIND_COLORS.promote,
    label: tx.catalog.kindNamesPromote, config: () => ({ preset: "scicheck" }) },
  { id: "scicheck", group: "stage", kind: "scicheck", title: tx.catalog.paletteTitle4, idPrefix: "scicheck", color: KIND_COLORS.scicheck,
    label: tx.catalog.kindNamesScicheck, config: () => ({ step: "prepare" }) },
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
      if (config.runner === "mock") return tx.catalog.mockName;
      const model = String(config.model ?? "").trim();
      return model || tx.catalog.nodeSubtitle;
    }
    case "dataset":
      return String(config.path ?? "").trim() || tx.catalog.nodeSubtitle2;
    case "human":
      return config.once_per_run === false ? tx.catalog.nodeSubtitle3 : tx.catalog.nodeSubtitle4;
    case "checkpoint":
      return tx.catalog.nodeSubtitle5;
    case "router": {
      const n = Array.isArray(config.rules) ? config.rules.length : 0;
      return n ? tx.catalog.nodeSubtitle6(n) : tx.catalog.nodeSubtitle7;
    }
    case "export": {
      const name = String(config.name ?? "").trim() || "export";
      return `${config.format === "pair" ? tx.catalog.nodeSubtitle8 : tx.catalog.nodeSubtitle9}, ${name}.jsonl`;
    }
    case "train": {
      const preset = config.preset === "custom" ? tx.catalog.nodeSubtitle10 : "scicheck-qlora";
      return `${preset}${config.max_steps ? tx.catalog.nodeSubtitle11(String(config.max_steps)) : ""}`;
    }
    case "register":
      return String(config.model_name ?? "").trim() || tx.catalog.nodeSubtitle12;
    case "promote": {
      if (config.preset !== "custom") return tx.catalog.nodeSubtitle13;
      return tx.catalog.nodeSubtitle14(String(config.metric ?? "?"), String(config.min_delta ?? "?"), String(config.fp_slack ?? "?"));
    }
    case "scicheck":
      return SCICHECK_STEPS.find((s) => s.value === (config.step ?? "prepare"))?.label ?? String(config.step);
    case "eval": {
      if (config.preset === "scicheck-dev") return `scicheck dev, ${tx.catalog.compare(String(config.baseline_model ?? "").trim() || "?", String(config.model ?? "").trim() || tx.catalog.nodeSubtitle15)}`;
      const a = String(config.baseline_model ?? "").trim();
      const b = String(config.model ?? "").trim();
      return a ? tx.catalog.compare(a, b || tx.catalog.nodeSubtitle15) : tx.catalog.nodeSubtitle16;
    }
    case "input":
      return tx.team.kinds[(config.kind ?? "text") as keyof typeof tx.team.kinds] ?? "";
    case "output":
      return String(config.title ?? "").trim() || tx.team.subtitleOutput;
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
    text = base === "{best_model}" ? tx.catalog.nodeDetail : tx.catalog.compare(readable(base) || "?", String(config.model ?? "").trim() || tx.catalog.nodeDetail2);
  } else if (kind === "promote" && config.preset !== "custom") {
    text = tx.catalog.nodeDetail3;
  } else {
    text = readable(nodeSubtitle(kind, config));
  }
  if (kind === "scicheck" && config.rollout_size) text += tx.catalog.nodeDetail4(String(config.rollout_size));
  return label.includes(text) ? "" : text;
}
