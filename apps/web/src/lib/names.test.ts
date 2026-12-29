import { describe, expect, it } from "vitest";
import { fromTokens, inputAliases, placeholderParts, plain, portLabels, templateParts, toTokens } from "./names";

describe("names on screen", () => {
  it("renames the engine's metric names", () => {
    expect(plain("f1_strict, clean_fp_rate 차이; delta.f1_strict >= 0.01")).toBe("f1, 정상 문단 오탐률 차이; f1 >= 0.01");
  });

  it("shows template inputs as words and saves the engine's syntax again", () => {
    const labels = portLabels([{ name: "paper", source: "데이터셋" }, { name: "n2", source: "학생" }, { name: "n3", source: "학생" }]);
    expect([...labels.values()]).toEqual(["논문", "학생", "학생 (n3)"]);
    const stored = "읽어라 {{inputs.paper}} / {{inputs.n3}} {{inputs.gone}}";
    expect(toTokens(stored, labels)).toBe("읽어라 〔논문〕 / 〔학생 (n3)〕 {{inputs.gone}}");
    expect(fromTokens(toTokens(stored, labels), labels)).toBe(stored);
    expect(fromTokens("〔없는 것〕", labels)).toBe("〔없는 것〕");
    expect(templateParts("a {{inputs.paper}}", labels)).toEqual([{ text: "a " }, { chip: "논문", raw: "{{inputs.paper}}" }]);
  });
});

describe("names a connection can be written under", () => {
  it("takes the input name and the screen name, but no screen name two connections share", () => {
    const aliases = inputAliases([{ name: "answer", source: "학생" }, { name: "n2", source: "채점" }, { name: "grade", source: "규칙" }]);
    expect([...aliases]).toEqual([["answer", "answer"], ["n2", "n2"], ["grade", "grade"], ["답", "answer"]]);
  });

  it("finds the placeholders a connection fills and leaves other braces alone", () => {
    expect(placeholderParts("{답}과 {answer}, {other} {{inputs.answer}}", { 답: "답", answer: "답" })).toEqual([{ name: "답" }, "과 ", { name: "답" }, ", ", "{other}", " ", { name: "답" }]);
  });
});
