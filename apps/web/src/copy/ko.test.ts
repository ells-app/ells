import { describe, expect, it } from "vitest";
import { ko } from "./ko";

/** docs/design/COPY_KO.md §3 and §4, as patterns. */
const FORBIDDEN: [string, RegExp][] = [
  ["설명문체 ~다.", /(?<![바보])다\.(?=$|\s|['")])/],
  ["합쇼체", /습니다|[됩합입]니다|하십시오|하세요/],
  ["줄표", /[—–]/],
  ["화살표", /[→←]/],
  ["가운뎃점", /·/],
  ["곡선따옴표", /[“”‘’]/],
  ["느낌표", /!/],
  ["영어 섞기", /\b(best|export(?!\/)|live|[Mm]ock|run)\b/],
  ["과장", /성공적으로|손쉽게|강력한|다양한|완벽하게|스마트한/],
  ["내부 이름", /노드/],
];

/** Commands, operators and quoted role-text examples are written as they are. */
const ALLOWED = [/npm run dev/g, /'[^']*다\.'/g, /'!'/g, /!=/g];

/** Instructions sent to a model, not screen copy: they stay in 반말. */
const skipped = (key: string) => key.startsWith("roles.") || key === "tutorial.doStepRole";

/** Every entry, with functions called with `word` in each slot. */
function entries(word: (slot: number) => string): [string, string][] {
  return Object.entries(ko).flatMap(([group, values]) =>
    Object.entries(values as Record<string, unknown>).map(([key, value]): [string, string] => {
      const text =
        typeof value === "function"
          ? String(value(...Array.from({ length: value.length }, (_, i) => word(i))))
          : String(value);
      return [`${group}.${key}`, text];
    }),
  );
}

describe("screen copy", () => {
  it("follows COPY_KO.md", () => {
    const broken = entries((i) => `값${i}`)
      .filter(([key]) => !skipped(key))
      .flatMap(([key, text]) => {
        const rest = ALLOWED.reduce((t, allowed) => t.replace(allowed, ""), text);
        return FORBIDDEN.filter(([, pattern]) => pattern.test(rest)).map(([rule]) => `${key} [${rule}] ${text}`);
      });
    expect(broken).toEqual([]);
  });

  it("picks every particle by the value", () => {
    const left = entries(() => "학생").filter(([, text]) => /\((이\/가|은\/는|을\/를|와\/과|로\/으로|으)\)/.test(text));
    expect(left).toEqual([]);
  });
});
