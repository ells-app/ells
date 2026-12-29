/** What a connection card says, worked out from the engine's answer. Pure: no React, no network. */
import type { Connection } from "./convert";
import { fmtMb } from "./format";
import { ko } from "../copy/ko";

export const CONNECTION_IDS = ["claude_code", "codex", "gemini_cli", "api_keys", "ollama", "training", "project", "gpu"] as const;
export type ConnectionId = (typeof CONNECTION_IDS)[number];

/** The screen has one card per company (each with a CLI line and an API key line), then one per other thing. */
export const CARDS = ["claude", "openai", "gemini", "ollama", "training", "project", "gpu"] as const;
export const isCli = (id: string): id is "claude_code" | "codex" | "gemini_cli" => id === "claude_code" || id === "codex" || id === "gemini_cli";

export type Provider = "anthropic" | "openai" | "gemini";
/** What the helper panel can be opened for: a check, or one provider's API key. */
export type HelperId = Exclude<ConnectionId, "api_keys"> | `key:${Provider}`;

/** `?open=` of the address: a check, a company (its CLI), one key, or the keys in general. */
export function helperFor(wanted: string | null): HelperId | null {
  const alias: Record<string, HelperId> = { claude: "claude_code", openai: "codex", gemini: "gemini_cli", api_keys: "key:anthropic" };
  if (!wanted) return null;
  if (alias[wanted]) return alias[wanted];
  if (["key:anthropic", "key:openai", "key:gemini"].includes(wanted)) return wanted as HelperId;
  return (CONNECTION_IDS as readonly string[]).includes(wanted) ? (wanted as HelperId) : null;
}

export function statusLabel(id: ConnectionId, c: Connection | undefined): string {
  if (!c) return ko.connections.checking;
  if (id === "gpu") return ko.connections.infoOnly;
  if (c.status === "missing" && id === "project") return ko.connections.noFolder;
  if (c.status === "missing" && id === "training") return ko.connections.noTraining;
  return ko.connections.status[c.status];
}

export function detailLine(id: ConnectionId, c: Connection): string {
  const t = ko.connections;
  const parts: string[] = [];
  if (isCli(id)) {
    if (c.version) parts.push(t.version(c.version));
    if (c.api_login) parts.push(t.apiLogin);
    else if (c.status === "ok") parts.push(c.logged_in ? t.loggedIn : t.loginUnknown);
  } else if (id === "ollama") {
    if (c.version) parts.push(t.version(c.version));
    if (c.models?.length) parts.push(t.models(c.models.length, c.models.reduce((sum, m) => sum + m.size_gb, 0).toFixed(1)));
  } else if (id === "api_keys") {
    const set = (c.keys ?? []).filter((k) => k.set);
    parts.push(...(set.length ? set.map((k) => t.keyHave(t.providers[k.provider as keyof typeof t.providers], k.last4 ?? "")) : [t.keyNone]));
  } else if (id === "training") {
    if (c.version) parts.push(t.torch(c.version));
    if (c.version) parts.push(c.xpu === true ? t.xpuYes : c.xpu === false ? t.xpuNo : t.xpuChecking);
  } else if (id === "gpu") {
    if (c.name) parts.push(c.name);
    if (c.memory_mb) parts.push(t.gpuMemory(fmtMb(c.memory_mb)));
  }
  if (c.missing?.length) parts.push(t.missingList(c.missing.join(", ")));
  if (c.path && (id === "training" || id === "project" || isCli(id))) parts.push(c.path);
  return parts.join(", ");
}

/** Whether the card offers [연결하기] (else [다시 확인] and the menu). */
export const needsConnecting = (id: ConnectionId, c: Connection) => id !== "gpu" && c.status !== "ok";
