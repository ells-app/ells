import { describe, expect, it } from "vitest";
import { fillTemplate, foldRecorded, insertAt } from "./preview";
import { lineOrder } from "./strip";

const long = "가".repeat(1240);

describe("prompt preview", () => {
  it("fills the template and folds a long value", () => {
    const inputs = [{ name: "paper", label: "논문 원문", value: long }, { name: "note", label: "티처 채점" }];
    expect(fillTemplate("읽어라: {{inputs.paper}}\n{{ inputs.note }}{{inputs.gone}}", inputs)).toBe("읽어라: [논문 원문, 1,240자]\n[티처 채점의 결과]");
    expect(fillTemplate("", [inputs[1]])).toBe("## note\n[티처 채점의 결과]");
  });

  it("folds what a recorded run sent", () => {
    expect(foldRecorded(`앞 ${long} 뒤`, JSON.stringify({ paper: long }))).toBe("앞 [paper, 1,240자] 뒤");
    expect(foldRecorded("그대로", "not json")).toBe("그대로");
  });

  it("puts a value in at the caret", () => {
    expect(insertAt("ab", "{{inputs.x}}", 1)).toEqual({ text: "a{{inputs.x}}b", caret: 13 });
  });
});

describe("position strip", () => {
  it("orders nodes the way a run reaches them, ignoring loops", () => {
    const edges = [{ source: "b", target: "c" }, { source: "a", target: "b" }, { source: "c", target: "a", data: { kind: "loop" } }];
    expect(lineOrder([{ id: "c" }, { id: "b" }, { id: "a" }], edges).map((n) => n.id)).toEqual(["a", "b", "c"]);
  });
});
