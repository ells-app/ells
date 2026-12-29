/** The engine sends `<field>_msg` (code and values) beside each sentence; the screen words it from ko.ts. */
import { ko } from "../copy/ko";

export type Msg = { code?: string; values?: (string | Msg)[]; parts?: Msg[] };

type Entry = string | ((...values: string[]) => string);

/** null when a code is unknown, so the caller keeps the engine's sentence. */
export function say(msg: Msg): string | null {
  if (msg.parts) {
    const said = msg.parts.map(say);
    return said.includes(null) ? null : said.join("");
  }
  const entry = (ko.engine as unknown as Record<string, Entry>)[msg.code ?? ""];
  if (entry === undefined) return null;
  if (typeof entry === "string") return entry;
  const values = (msg.values ?? []).map((v) => (typeof v === "string" ? v : (say(v) ?? "")));
  return entry(...values);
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
  }
  return body;
}
