import { describe, expect, it } from "vitest";
import type { MetricResult } from "./convert";
import { chartExtent, direction, fmtMetricValue, fmtSigned, halfWidth, rowVerdict, VERDICT_LABEL } from "./experiment";

const metric = (over: Partial<MetricResult["stats"]> = {}, extra: Partial<MetricResult> = {}): MetricResult => ({
  key: "score", label: "점수", unit: "", lower_is_better: false,
  stats: { n: 10, mean_a: 70, mean_b: 75, mean_diff: 5, ci_low: 3, ci_high: 7, cohens_d: 1, verdict: "different",
    sample_level: "weak", sample_note: "", rel_diff: 0.07, ci_level: 0.95, ...over },
  ...extra,
});

describe("experiment display rules", () => {
  it("shows a signed difference with a real minus sign and the half width of the interval", () => {
    expect(fmtSigned(5)).toBe("+5.0");
    expect(fmtSigned(-1.234, 2)).toBe("−1.23");
    expect(fmtSigned(null)).toBe("-");
    expect(halfWidth(metric())).toBe(2);
    expect(halfWidth(metric({ ci_low: null, ci_high: null }))).toBeNull();
  });

  it("calls a clear change good or bad by the direction the metric should move, and no change neutral", () => {
    expect(direction(metric())).toBe("better");
    expect(direction(metric({ mean_diff: -5, ci_low: -7, ci_high: -3 }))).toBe("worse");
    expect(direction(metric({}, { key: "cost", lower_is_better: true }))).toBe("worse"); // cost went up
    expect(direction(metric({ mean_diff: -5, ci_low: -7, ci_high: -3 }, { key: "cost", lower_is_better: true }))).toBe("better");
    expect(direction(metric({ verdict: "no_difference", ci_low: -2, ci_high: 12 }))).toBeNull();
  });

  it("scales the chart around zero so that the interval, the mean and the noise band all fit", () => {
    expect(chartExtent(metric(), null)).toBeCloseTo(7 * 1.25);
    expect(chartExtent(metric(), 20)).toBeCloseTo(25);
    expect(chartExtent(metric({ mean_diff: 0, ci_low: 0, ci_high: 0 }), null)).toBe(1);
  });

  it("formats each metric the way it is read", () => {
    expect(fmtMetricValue(metric({}, { key: "pass_rate" }), 0.667)).toBe("67%");
    expect(fmtMetricValue(metric({}, { key: "cost" }), 0.1234)).toBe("$0.123");
    expect(fmtMetricValue(metric({}, { key: "tokens" }), 12345)).toMatch(/12,?345/);
    expect(fmtMetricValue(metric(), null)).toBe("-");
  });

  it("has a word for every verdict the engine can give", () => {
    for (const v of ["no_data", "insufficient", "different", "no_difference", "equivalent", "meaningful"]) expect(VERDICT_LABEL[v]).toBeTruthy();
  });
});
describe("rowVerdict", () => {
  it("only gives a direction while the sample is below the floor", () => {
    expect(rowVerdict({ verdict: "different", sample_level: "too_small" }).text).toBe("방향만 참고");
    expect(rowVerdict({ verdict: "no_difference", sample_level: "too_small" }).text).toBe("방향만 참고");
    expect(rowVerdict({ verdict: "insufficient", sample_level: "too_small" }).text).toBe(VERDICT_LABEL.insufficient);
    expect(rowVerdict({ verdict: "different", sample_level: "weak" }).text).toBe(VERDICT_LABEL.different);
  });
});
