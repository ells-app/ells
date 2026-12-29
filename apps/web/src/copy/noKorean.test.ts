import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");

/** Prompts sent to a model, by the name of the declaration that holds them. */
const PROMPTS = new Set(["NAMES_RULE", "draftInstruction", "writeRole"]);
/** Particle pairs handed to josa(), and the file that implements them. */
const PAIR = /^(이\/가|은\/는|을\/를|와\/과|로\/으로)$/;
const SKIPPED_FILES = new Set(["lib/josa.ts"]);

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const path = join(dir, e.name);
    if (e.isDirectory()) return e.name === "copy" ? [] : sources(path);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [path] : [];
  });
}

/** Korean in string literals, template parts and JSX text. Comments and regular expressions are not screen copy. */
function korean(path: string): string[] {
  const file = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    const name =
      (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) && node.name ? node.name.getText(file) : "";
    if (PROMPTS.has(name)) return;
    const text =
      ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)
        ? node.text
        : "";
    if (/[가-힣]/.test(text) && !PAIR.test(text)) found.push(`${relative(SRC, path)}: ${text.trim()}`);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe("components", () => {
  it("keep their words in copy/ko.ts", () => {
    const found = sources(SRC)
      .filter((path) => !SKIPPED_FILES.has(relative(SRC, path).replaceAll("\\", "/")))
      .flatMap(korean);
    expect(found).toEqual([]);
  });
});
