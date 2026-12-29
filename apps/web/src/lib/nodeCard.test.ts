import { describe, expect, it } from "vitest";
import { nodeDetail } from "./catalog";
import { readable } from "./placeholders";
import { lossEnds, outputLine } from "./resultLine";

describe("node cards", () => {
  it("shows settings without the kind, and nothing when they only repeat the title", () => {
    expect(nodeDetail("scicheck", { step: "score" }, "자동 채점")).toBe("");
    expect(nodeDetail("scicheck", { step: "audit", rollout_size: 20 }, "감사")).toBe("Opus 감사, 20문항");
    expect(nodeDetail("eval", { preset: "scicheck-dev", baseline_model: "{best_model}" }, "평가")).toBe("이전 최고 모델과 새 모델 비교");
  });

  it("says what a placeholder stands for", () => {
    expect(readable("{best_adapter}")).toBe("이전 최고 어댑터(자동)");
    expect(readable("ells-scicheck:r{round}")).toBe("ells-scicheck:r(라운드 번호)");
  });

  it("compares the mean of the first and the last tenth of the loss", () => {
    const losses = Array.from({ length: 20 }, (_, i) => i);
    expect(lossEnds(losses)).toEqual([0.5, 18.5]);
    expect(lossEnds([])).toBeNull();
  });

  it("puts the result on one line", () => {
    expect(outputLine("promote", { promote: false, condition: "x" })).toBe("미승격");
    expect(outputLine("train", { loss: [[1, 1.2], [5, 0.4]] })).toBe("loss 1.20에서 0.40");
    expect(outputLine("eval", { baseline_model: "a", model: "b", mean_baseline: 0.5, mean_model: 0.25 })).toBe("정답률 50.0%에서 25.0%");
    expect(outputLine("register", {})).toBeNull();
  });
});
