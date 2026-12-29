/** The engine sends `<field>_msg` (code and values) beside each sentence; the screen words it from tx.ts. */
import { tx } from "../copy";

export type Msg = { code?: string; values?: (string | Msg)[]; parts?: Msg[]; text?: string };

type Entry = string | ((...values: string[]) => string);

/** null when a code is unknown, so the caller keeps the engine's sentence. */
export function say(msg: Msg): string | null {
  if (msg.text !== undefined) return msg.text; // a station's name before the sentence
  if (msg.parts) {
    const said = msg.parts.map(say);
    return said.includes(null) ? null : said.join("");
  }
  const entry = (tx.engine as unknown as Record<string, Entry>)[msg.code ?? ""];
  if (entry === undefined) return null;
  if (typeof entry === "string") return entry;
  const values = (msg.values ?? []).map((v) => (typeof v === "string" ? v : (say(v) ?? "")));
  return entry(...values);
}

/** "[other] " and friends are for the records; the sentence after them says what happened. */
const KIND = /\[(?:unavailable|rate_limited|timeout|bad_output|other)\] /g;
const ERROR_KEYS = new Set(["error", "errors", "detail", "message", "reason", "paused_detail"]);

function plain(value: unknown): unknown {
  if (typeof value === "string") return value.replace(KIND, "");
  return Array.isArray(value) ? value.map(plain) : value;
}

/** Replace every sentence that came with a message by the screen's own wording (in place). */
export function worded<T>(body: T): T {
  if (Array.isArray(body)) body.forEach(worded);
  else if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    for (const [key, value] of Object.entries(record)) {
      if (!key.endsWith("_msg")) {
        worded(value);
        continue;
      }
      const field = key.slice(0, -4);
      const at = record[field];
      if (Array.isArray(at)) record[field] = at.map((sentence, i) => ((value as (Msg | null)[])[i] && say((value as Msg[])[i])) ?? sentence);
      else record[field] = say(value as Msg) ?? at;
    }
    for (const key of Object.keys(record)) if (ERROR_KEYS.has(key)) record[key] = plain(record[key]);
  }
  return body;
}
