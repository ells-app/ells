import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../../../..");

describe("the old name", () => {
  // CHANGELOG.md keeps the record of the rename and is not checked.
  it.each(["apps/web/src/copy/ko.ts", "README.md", "README.ko.md"])("is gone from %s", (file) => {
    expect(readFileSync(path.join(root, file), "utf-8")).not.toMatch(/AgentLoom|\.agentloom\.json/);
  });
});
