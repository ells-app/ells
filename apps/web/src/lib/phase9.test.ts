import { describe, expect, it } from "vitest";
import { nodeSubtitle } from "./catalog";
import { agreementRows, evalView, f4, promoteView, sciRows, sciTypeRows, sf4 } from "./stage";

// what the engine writes for a scicheck-f1 evaluation: the numbers scicheck-distill recorded for round 0 (CHANGELOG)
const SCI = {
  baseline_model: "qwen3:14b", model: "scicheck:r00", n: 105, mean_baseline: 0.3100, mean_model: 0.3496, mean_diff: 0.0396,
  ci_low: -0.04, ci_high: 0.12, verdict: "no_difference", warnings: ["오류 없는 문단이 52개뿐입니다"],
  metrics: {
    baseline: { precision: 0.2600, recall: 0.3800, f1_strict: 0.3100, f1_lenient: 0.5000, clean_fp_rate: 0.2500, json_valid_rate: 0.9905, recall_by_type: { E1: 0, E3: 0.6667, E6: 0.6 } },
    model: { precision: 0.3200, recall: 0.3800, f1_strict: 0.3496, f1_lenient: 0.5100, clean_fp_rate: 0.3846, json_valid_rate: 1, recall_by_type: { E1: 0, E3: 0, E6: 0.76 } },
  },
};

describe("scicheck evaluation (Phase 9)", () => {
  it("makes a metric table whose differences are rounded and signed", () => {
    const rows = sciRows(SCI)!;
    expect(rows.map((r) => r.key)).toEqual(["f1_strict", "precision", "recall", "clean_fp_rate", "f1_lenient", "json_valid_rate"]);
    const f1 = rows[0];
    expect(f1).toMatchObject({ base: 0.3100, model: 0.3496, delta: 0.0396, better: "up" });
    expect(rows.find((r) => r.key === "clean_fp_rate")).toMatchObject({ delta: 0.1346, better: "down" });
    expect(f4(0.3100)).toBe("0.3100");
    expect(sf4(0.0396)).toBe("+0.0396");
    expect(sf4(-0.1346)).toBe("-0.1346");
    expect(sf4(null)).toBe("-");
  });

  it("is not a scicheck result for an ordinary evaluation", () => {
    expect(sciRows({ baseline_model: "a", model: "b", n: 4, mean_diff: 0.1 })).toBeNull();
    expect(sciRows(null)).toBeNull();
    expect(sciRows({ metrics: { baseline: {}, model: {} } })).toBeNull();
    expect(evalView(SCI)).toMatchObject({ n: 105, diff: 0.0396, ciLow: -0.04 });
  });

  it("lists recall per error type, sorted, keeping a type that only one side has", () => {
    expect(sciTypeRows(SCI)).toEqual([
      { type: "E1", base: 0, model: 0 }, { type: "E3", base: 0.6667, model: 0 }, { type: "E6", base: 0.6, model: 0.76 },
    ]);
    expect(sciTypeRows({ metrics: { baseline: { recall_by_type: { E2: 0.1 } }, model: { recall_by_type: {} } } })).toEqual([{ type: "E2", base: 0.1, model: null }]);
  });

  it("reads the promotion decision with its reasons and the condition it stands for", () => {
    const v = promoteView({ promote: false, model: "scicheck:r00", baseline_model: "qwen3:14b", best_model: "qwen3:14b", relaxed: false,
      reasons: ["f1_strict ...", "clean_fp_rate ...", 3], condition: "delta.f1_strict >= 0.01 and delta.clean_fp_rate <= 0.05" });
    expect(v).toMatchObject({ promote: false, best: "qwen3:14b", reasons: ["f1_strict ...", "clean_fp_rate ..."], relaxed: false });
    expect(v!.condition).toContain("delta.clean_fp_rate <= 0.05");
    expect(promoteView({ nothing: 1 })).toBeNull();
  });

  it("describes the new nodes on the canvas", () => {
    expect(nodeSubtitle("promote", {})).toBe("scicheck 설정의 규칙");
    expect(nodeSubtitle("promote", { preset: "custom", metric: "f1_strict", min_delta: 0.02, fp_slack: 0.1 })).toBe("f1_strict +0.02 이상, 오탐 +0.1 이내");
    expect(nodeSubtitle("scicheck", { step: "audit" })).toBe("Opus 감사");
    expect(nodeSubtitle("eval", { preset: "scicheck-dev", baseline_model: "qwen3:14b", model: "scicheck:r00" })).toBe("scicheck dev, qwen3:14b와 scicheck:r00 비교");
  });
});
describe("repeats and intervals (Phase 10)", () => {
  it("lists only the items whose answers differed", () => {
    const rows = agreementRows({ repeats: { k: 3, agreement: { m: { mean: 0.8333, differing: 1, items: 2, rates: { a: 1, b: 0.6667 } } } } });
    expect(rows).toEqual([{ model: "m", mean: 0.8333, differing: 1, items: 2, unstable: [{ item: "b", rate: 0.6667 }] }]);
    expect(agreementRows({ repeats: undefined })).toEqual([]);
  });

  it("reads the intervals and the warning of a promotion", () => {
    const v = promoteView({ promote: true, condition: "c", ci: { f1_strict: [-0.1, 0.2], clean_fp_rate: null }, warnings: ["표본상 판단 불확실"] });
    expect(v!.intervals).toEqual([{ metric: "f1_strict", low: -0.1, high: 0.2 }]);
    expect(v!.warnings).toEqual(["표본상 판단 불확실"]);
  });
});
