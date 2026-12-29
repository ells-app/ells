import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");
/** Where the tokens are defined. */
const TOKENS = "app/globals.css";

const NAMED = "white|black|red|green|blue|gr[ae]y|silver|yellow|orange|purple|pink|brown|navy|teal|olive|maroon|lime|aqua|cyan|magenta|fuchsia";
const PALETTE = "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const RULES: RegExp[] = [
  /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/i,
  /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/i,
  // A colour name given to a colour property (style objects, SVG attributes, CSS).
  new RegExp(`(?:color|fill|stroke|background|border|outline|shadow)[\\w-]*\\s*[:=]\\s*\\{?\\s*["'\`]?[^;,}]*?(?<![\\w-])(?:${NAMED})(?![\\w-])`, "i"),
  // Tailwind's own palette instead of a token.
  new RegExp(`(?<![\\w-])(?:bg|text|border|ring|fill|stroke|from|via|to|outline|divide|accent|caret|decoration|shadow|placeholder)(?:-[trblxy])?-(?:white|black|(?:${PALETTE})-\\d{2,3})(?![\\w-])`),
];

export const writtenColour = (line: string) => RULES.some((r) => r.test(line));

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return sources(path);
    return /\.(tsx?|css)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
}

describe("colours", () => {
  it("are recognised however they are written", () => {
    for (const line of ['color="#d3d7db"', "fill: #fff;", "rgba(27,31,36,0.22)", 'stroke="red"', 'background: ok ? "green" : x',
      "border: 1px solid black;", 'className="bg-black/55"', 'className="text-red-600"']) expect(writtenColour(line), line).toBe(true);
    for (const line of ['fill="none"', 'background: "transparent"', 'color: "var(--color-line-1)"', 'className="text-on-ink bg-tint-out"',
      "border-radius: 50%;", 'href="#"']) expect(writtenColour(line), line).toBe(false);
  });

  it("keep text at 4.5:1 and lines at 3:1 in both sets", () => {
    const css = readFileSync(join(SRC, TOKENS), "utf8");
    const tokens = (from: string) =>
      Object.fromEntries([...css.split(from)[1].split("}")[0].matchAll(/--color-([\w-]+): (#[0-9a-f]{6})/g)].map((m) => [m[1], m[2]]));
    const light = tokens("@theme static {");
    const lum = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: string, b: string) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
    const pairs: [string[], string[], number][] = [
      [["ink", "dim", "alert"], ["bg", "surface"], 4.5],
      [["on-ink"], ["ink", "dim", "alert"], 4.5],
      [["on-tint-pass", "ink", "dim"], ["tint-pass"], 4.5],
      [["on-tint-out", "ink", "dim"], ["tint-out"], 4.5],
      [["line-1", "line-2", "line-3", "line-4", "line-5"], ["bg", "surface"], 3],
      // The dashed outer loop and the stops a run has not reached.
      [["outer"], ["bg", "surface"], 3],
    ];
    for (const set of [light, { ...light, ...tokens(':root[data-theme="dark"] {') }]) {
      for (const [marks, grounds, need] of pairs) {
        for (const f of marks) for (const b of grounds) expect(ratio(set[f], set[b]), `${f} ${set[f]} on ${b} ${set[b]}`).toBeGreaterThanOrEqual(need);
      }
    }
  });

  it("are written only where the tokens are defined", () => {
    const found = sources(SRC)
      .filter((path) => relative(SRC, path).replaceAll("\\", "/") !== TOKENS)
      .flatMap((path) =>
        readFileSync(path, "utf8").split("\n").flatMap((line, i) => (writtenColour(line) ? [`${relative(SRC, path)}:${i + 1} ${line.trim()}`] : [])));
    expect(found).toEqual([]);
  });
});
