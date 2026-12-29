/** The engine's terminal command reads the English sentences from a file written from en.ts. Update it with
 *  `$env:UPDATE_ENGINE_EN='1'; npx vitest run src/copy/engineJson.test.ts`. */
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { en } from "./en";

const FILE = new URL("../../../engine/agentloom/messages_en.json", import.meta.url);

describe("messages_en.json", () => {
  it("matches the engine sentences of en.ts", () => {
    const entries = Object.entries(en.engine as Record<string, string | ((...values: string[]) => string)>)
      .map(([code, said]) => [code, typeof said === "string" ? said : said(...Array.from({ length: said.length }, (_, i) => `{${i}}`))]);
    const text = JSON.stringify(Object.fromEntries(entries), null, 1) + "\n";
    if (process.env.UPDATE_ENGINE_EN) writeFileSync(FILE, text);
    expect(readFileSync(FILE, "utf8").replaceAll("\r\n", "\n")).toBe(text);
  });
});
