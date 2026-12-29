import { describe, expect, it } from "vitest";
import { inlineParts, markdownBlocks, withoutTitle } from "./markdown";

describe("result documents", () => {
  it("reads headings, lists, tables and code", () => {
    const blocks = markdownBlocks("# Title\n\nfirst\nsecond\n- a\n- b\n\n1. x\n| h | i |\n|---|---|\n| 1 | 2 |\n```\n# not a heading\n```");
    expect(blocks.map((b) => b.kind)).toEqual(["heading", "paragraph", "list", "list", "table", "code"]);
    expect(blocks[4]).toEqual({ kind: "table", rows: [["h", "i"], ["1", "2"]] });
  });

  it("shows the card's title once", () => {
    const blocks = markdownBlocks("## Report\n\nbody\n\n## Report");
    expect(withoutTitle(blocks, "Report").map((b) => b.kind)).toEqual(["paragraph", "heading"]);
    expect(withoutTitle(blocks, "Other")).toHaveLength(3);
  });

  it("keeps markup inside text as text", () => {
    expect(inlineParts("a **b** `c` <script>")).toEqual([
      { kind: "text", text: "a " }, { kind: "bold", text: "b" }, { kind: "text", text: " " }, { kind: "code", text: "c" }, { kind: "text", text: " <script>" },
    ]);
  });
});
