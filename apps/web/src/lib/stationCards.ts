/** Words and choices of the station editor (docs/design/mockups/station-editor.html). */
import { whenText, object, toward } from "./sentence";
import { portName } from "./names";
import { COMPANIES, type Company } from "./ai";
import { tx } from "../copy";

export type PreviewValue = { name: string; label: string; value?: string };

const REF = /\{\{\s*inputs\.([^{}]+?)\s*\}\}|\{([^{}\n]+)\}/gu;

/** A template or role text cut into plain text and marks: "[논문]" while unknown, "[논문 원문, 1,240자]" once known. */
export function previewParts(template: string, values: PreviewValue[], aliases: Map<string, string> = new Map()): ({ text: string } | { mark: string })[] {
  const out: ({ text: string } | { mark: string })[] = [];
  let at = 0;
  for (const m of template.matchAll(REF)) {
    // `{{inputs.x}}` in the sent content, `{x}` in the role: the input name or its screen name (runtime/render.py).
    const written = m[1] ?? m[2];
    const value = values.find((v) => v.name === (aliases.get(written) ?? written));
    if (!value && m[1] === undefined) continue; // braces that name nothing are ordinary text
    if (m.index > at) out.push({ text: template.slice(at, m.index) });
    if (value) {
      const known = value.value === undefined ? value.label : tx.stationCards.previewParts(value.label, value.value.length.toLocaleString(tx.locale));
      out.push({ mark: `[${known}]` });
    }
    at = m.index + m[0].length;
  }
  if (at < template.length) out.push({ text: template.slice(at) });
  return out;
}

type Edge = { data?: { kind: string; config: Record<string, unknown> } };

/** The fields a JSON answer has, or nothing for a plain text one. */
export function outputFields(config: Record<string, unknown>): string[] {
  const schema = config.output_schema as { properties?: Record<string, unknown> } | undefined;
  return config.output_format === "json" ? Object.keys(schema?.properties ?? {}) : [];
}

/** The second line of an "outgoing" card: what is handed over. */
export function carried(edge: Edge, fields: string[]): string {
  const config = edge.data?.config ?? {};
  if (config.mode === "field") return portName(String(config.field ?? ""));
  if (config.mode === "file") return tx.stationCards.carried;
  return fields.length ? fields.map((f) => portName(f)).join(", ") : tx.stationCards.carried2;
}

/** The "condition" card of a connection, or null when it is always taken. */
export function conditionCard(edge: Edge, sourceName: string, targetName: string): { title: string; body: string } | null {
  const config = edge.data?.config ?? {};
  const condition = typeof config.condition === "string" ? config.condition.trim() : "";
  const loop = edge.data?.kind === "loop";
  if (!condition && !loop) return null;
  const name = String((config.mode === "field" ? config.field : config.as) ?? "");
  const what = name ? portName(name, tx.stationCards.conditionCard(sourceName)) : tx.stationCards.conditionCard2;
  const title = condition ? whenText(condition).replace(/이?면$|,$/, "") : tx.stationCards.conditionCard3;
  const max = !loop ? "" : typeof config.max_iterations === "number" ? tx.stationCards.conditionCard4(config.max_iterations) : tx.stationCards.conditionCard5;
  return { title, body: tx.stationCards.conditionCardBody3(object(what), toward(targetName), loop ? tx.stationCards.conditionCardBody : tx.stationCards.conditionCardBody2, max) };
}

const CLAUDE = [["sonnet", "Claude Sonnet"], ["opus", "Claude Opus"], ["haiku", "Claude Haiku"]];
/** API models under their company: model name, shown name. */
const API: Record<Company, [string, string][]> = {
  claude: [["anthropic/claude-sonnet-5-6", "Claude Sonnet"]],
  openai: [["openai/gpt-4o", "GPT-4o"], ["openai/gpt-4o-mini", "GPT-4o mini"]],
  gemini: [["gemini/gemini-2.5-flash", "Gemini 2.5 Flash"], ["gemini/gemini-2.5-pro", "Gemini 2.5 Pro"]],
};
export const MANUAL = "manual";

export const GROUPS = {
  practice: tx.stationCards.groupsPractice,
  claude: tx.stationCards.groupsClaude,
  openai: tx.stationCards.groupsOpenai,
  gemini: tx.stationCards.groupsGemini,
  local: tx.stationCards.groupsLocal,
  manual: "",
} as const;
export type Group = keyof typeof GROUPS;
export type ModelChoice = { value: string; label: string; group: Group };

export const PRETEND = tx.stationCards.pretend;

/**
 * The model drop-down, grouped by company: choosing a model also chooses what runs it. Values read "runner|model".
 * `installed`: what Ollama has on this PC; a local model is only offered from that list.
 */
export function modelChoices(installed: string[]): ModelChoice[] {
  const cli: Record<Company, ModelChoice[]> = {
    claude: CLAUDE.map(([m, label]) => ({ value: `claude_code|${m}`, label, group: "claude" })),
    openai: [{ value: "codex|default", label: tx.ai.viaCli("GPT", tx.ai.runnerNames.codex), group: "openai" }],
    gemini: [{ value: "gemini_cli|default", label: tx.ai.viaCli("Gemini", tx.ai.runnerNames.gemini_cli), group: "gemini" }],
  };
  return [
    { value: "mock|", label: PRETEND, group: "practice" },
    ...COMPANIES.flatMap((c) => [...cli[c], ...API[c].map(([m, label]): ModelChoice => ({ value: `api|${m}`, label: tx.ai.viaKey(label), group: c }))]),
    ...installed.map((m): ModelChoice => ({ value: `ollama|${m}`, label: m, group: "local" })),
    { value: MANUAL, label: tx.stationCards.modelChoicesLabel, group: "manual" },
  ];
}

/** The chosen model in one line: "티처: Claude Sonnet". `installed` is null while Ollama has not answered. */
export function chosenModel(runner: string, model: string, installed: string[] | null): string {
  if (runner === "mock") return PRETEND;
  if (!model) return tx.stationCards.chosenModel;
  if (runner === "claude_code") return tx.stationCards.chosenModel2(CLAUDE.find(([m]) => m === model)?.[1] ?? model);
  const name = model === "default" ? tx.stationCards.cliDefault : model;
  if (runner === "codex") return tx.stationCards.chosenCodex(name);
  if (runner === "gemini_cli") return tx.stationCards.chosenGemini(name);
  if (runner === "ollama") return installed && !installed.includes(model) ? tx.stationCards.chosenModel3(model) : tx.stationCards.chosenModel4(model);
  return `API: ${model}`;
}

export const RUN_MODES = [
  { value: "claude_code", label: tx.stationCards.runModesLabel },
  { value: "codex", label: tx.stationCards.runModesCodex },
  { value: "gemini_cli", label: tx.stationCards.runModesGemini },
  { value: "ollama", label: tx.stationCards.runModesLabel2 },
  { value: "api", label: "API (GPT, Gemini, Claude)" },
  { value: "mock", label: tx.stationCards.runModesLabel3 },
];
