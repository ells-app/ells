/** Which company's models can be used on this PC, and what an example graph runs on when Claude is not one of them. */
import type { GraphBody, Helper, RunnerStatus } from "./convert";
import { ko } from "../copy/ko";

export const COMPANIES = ["claude", "openai", "gemini"] as const;
export type Company = (typeof COMPANIES)[number];

/** Each company has two ways in: a CLI signed in with a subscription, and an API key. */
export const WAYS: Record<Company, { cli: "claude_code" | "codex" | "gemini_cli"; provider: "anthropic" | "openai" | "gemini" }> = {
  claude: { cli: "claude_code", provider: "anthropic" },
  openai: { cli: "codex", provider: "openai" },
  gemini: { cli: "gemini_cli", provider: "gemini" },
};

/** Whether a station with this runner and model could be run now. */
export function usable(runners: RunnerStatus[], runner: string, model: string): boolean {
  const found = runners.find((r) => r.name === runner);
  if (!found?.available) return false;
  return runner !== "api" || Boolean(found.providers?.[model.split("/")[0]]);
}

export const companyReady = (runners: RunnerStatus[], company: Company): boolean =>
  usable(runners, WAYS[company].cli, "") || usable(runners, "api", `${WAYS[company].provider}/`);

/** The connected way that is named first: in the header and on the home screen. */
export function connectedAi(runners: RunnerStatus[]): string | null {
  const cli = COMPANIES.map((c) => WAYS[c].cli).find((name) => usable(runners, name, ""));
  if (cli) return ko.ai.runnerNames[cli];
  return COMPANIES.some((c) => usable(runners, "api", `${WAYS[c].provider}/`)) ? ko.ai.runnerNames.api : null;
}

export const helperName = (helper: Pick<Helper, "runner" | "provider">): string =>
  helper.runner === "api" && helper.provider
    ? ko.ai.apiOf(ko.connections.providers[helper.provider as keyof typeof ko.connections.providers])
    : (ko.ai.runnerNames[helper.runner as keyof typeof ko.ai.runnerNames] ?? "");

/** What can stand in for a Claude Code station, best first: Claude by key, then GPT, then Gemini. */
const STAND_INS: [Company, string, string][] = [
  ["claude", "api", "anthropic/claude-sonnet-5-6"],
  ["openai", "codex", "default"],
  ["openai", "api", "openai/gpt-4o"],
  ["gemini", "gemini_cli", "default"],
  ["gemini", "api", "gemini/gemini-2.5-flash"],
];

/** "티처 Claude" (or "Opus 검토") names the company that no longer runs the station. */
const rename = (text: string, to: Company) => (to === "claude" ? text : text.replace(/Claude(?: (?:Sonnet|Opus|Haiku))?|Sonnet|Opus|Haiku/g, ko.ai.companies[to]));

/**
 * An example (or a draft) written for Claude, opened on a PC without Claude Code: its Claude stations run on what is
 * connected, and the company in their names and in the graph's name changes with them. `swapped` names the company used,
 * or is null when nothing was changed. A station whose id starts with "other_" is meant to be a second opinion: it goes
 * to another connected company when there is one.
 */
export function adaptModels(graph: GraphBody, runners: RunnerStatus[] | null): { graph: GraphBody; swapped: Company | null } {
  const same = { graph, swapped: null };
  if (!runners) return same;
  const native = usable(runners, "claude_code", "");
  const ways: [Company, string, string][] = native ? [["claude", "claude_code", ""], ...STAND_INS] : STAND_INS;
  const to = ways.find(([, runner, model]) => usable(runners, runner, model));
  if (!to) return same;
  const other = ways.find(([company, runner, model]) => company !== to[0] && usable(runners, runner, model));
  let changed = false;
  let moved = false;
  const nodes = (graph.nodes ?? []).map((n) => {
    const config = (n.config ?? {}) as Record<string, unknown>;
    if (n.type !== "session" || (config.runner ?? "claude_code") !== "claude_code") return n;
    const target = n.id.startsWith("other_") && other ? other : to;
    const [company, runner, model] = target;
    if (native && target === to) return n;
    changed = true;
    if (!native) moved = true;
    const label = n.label ? rename(n.label, company) : n.label;
    return { ...n, label, config: { ...config, runner, model } } as typeof n;
  });
  if (!changed) return same;
  return moved ? { graph: { ...graph, name: rename(graph.name, to[0]), nodes }, swapped: to[0] } : { graph: { ...graph, nodes }, swapped: null };
}
