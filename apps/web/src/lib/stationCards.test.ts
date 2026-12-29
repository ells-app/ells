import { describe, expect, it } from "vitest";
import { carried, conditionCard, modelChoices, previewParts } from "./stationCards";

describe("previewParts", () => {
  const values = [{ name: "paper", label: "논문", value: "가".repeat(1240) }, { name: "answer", label: "답" }];

  it("marks a value by its length once known and by its name before", () => {
    expect(previewParts("{paper}을 읽고 {{inputs.answer}}", values)).toEqual([
      { mark: "[논문 원문, 1,240자]" }, { text: "을 읽고 " }, { mark: "[답]" },
    ]);
  });

  it("leaves braces that name nothing alone", () => {
    expect(previewParts('{"ok": true}', values)).toEqual([{ text: '{"ok": true}' }]);
    expect(previewParts("{논문}", values)).toEqual([{ text: "{논문}" }]); // not a name of anything here
  });

  it("takes the screen name as well as the input name", () => {
    expect(previewParts("{답} {answer}", values, new Map([["답", "answer"]]))).toEqual([{ mark: "[답]" }, { text: " " }, { mark: "[답]" }]);
  });
});

describe("station cards", () => {
  const loop = { data: { kind: "loop", config: { as: "feedback", condition: "score < 85", max_iterations: 5 } } };

  it("says the condition and what happens", () => {
    expect(conditionCard(loop, "채점·분석", "학생")).toEqual({ title: "점수 85점 미만 시", body: "피드백을 들고 학생으로 돌아감, 최대 5회" });
    expect(conditionCard({ data: { kind: "handoff", config: {} } }, "a", "b")).toBeNull();
  });

  it("names what is handed over", () => {
    expect(carried({ data: { kind: "handoff", config: {} } }, ["score", "feedback"])).toBe("점수, 피드백");
    expect(carried({ data: { kind: "handoff", config: { mode: "field", field: "feedback" } } }, [])).toBe("피드백");
  });
});

describe("modelChoices", () => {
  it("groups by company, then installed local models, and ends with typing", () => {
    const list = modelChoices(["qwen3:14b"]);
    expect([...new Set(list.map((c) => c.group))]).toEqual(["practice", "claude", "openai", "gemini", "local", "manual"]);
    expect(list.filter((c) => c.group === "claude").map((c) => c.value)).toEqual(["claude_code|sonnet", "claude_code|opus", "claude_code|haiku", "api|anthropic/claude-sonnet-5-6"]);
    expect(list.filter((c) => c.group === "openai").map((c) => c.value)).toEqual(["codex|default", "api|openai/gpt-4o", "api|openai/gpt-4o-mini"]);
    expect(list.filter((c) => c.group === "gemini")[0].value).toBe("gemini_cli|default");
    expect(modelChoices([]).some((c) => c.group === "local")).toBe(false);
  });
});
