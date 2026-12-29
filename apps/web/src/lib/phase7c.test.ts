import { describe, expect, it } from "vitest";
import { armLabel } from "./ablation";
import type { TuneStep } from "./convert";
import { applyState, parseModels, stepState } from "./tune";

const step = (over: Partial<TuneStep> = {}): TuneStep => ({ node_id: "n", label: "n", from_model: "opus", to_model: "sonnet", runner: "claude_code", model: "sonnet", tried: true, adopted: false, reason: "", summary: "", ...over }) as TuneStep;

describe("candidate model list", () => {
  it("reads runner:model per line, keeping colons inside the model name", () => {
    const { models, errors } = parseModels("claude_code:haiku\n\n ollama:qwen3:14b \nclaude_code:haiku\napi:openai/gpt-4o-mini");
    expect(errors).toEqual([]);
    expect(models).toEqual([
      { runner: "claude_code", model: "haiku" },
      { runner: "ollama", model: "qwen3:14b" },
      { runner: "api", model: "openai/gpt-4o-mini" },
    ]);
  });

  it("explains a line that does not start with a runner", () => {
    const { models, errors } = parseModels("haiku\nmock:x");
    expect(models).toEqual([{ runner: "mock", model: "x" }]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("claude_code");
  });
});

describe("proposal states", () => {
  it("names adopted, rejected and skipped nodes", () => {
    expect(stepState(step({ adopted: true })).label).toBe("채택");
    expect(stepState(step()).label).toBe("기각");
    expect(stepState(step({ tried: false })).tone).toBe("muted");
  });

  it("lets the apply button work only for a finished proposal that was not applied yet", () => {
    expect(applyState(2, null).can).toBe(true);
    expect(applyState(0, null)).toMatchObject({ can: false });
    expect(applyState(2, { version: 3 })).toEqual({ can: false, note: "v3으로 저장했어요." });
  });

  it("labels the arms of a tuning run", () => {
    expect(armLabel("base")).toBe("원본");
    expect(armLabel("final")).toBe("튜닝본");
    expect(armLabel("t:2:draft:claude_code/haiku")).toBe("시도2");
  });
});