import { describe, expect, it } from "vitest";
import { fmtCost, fmtDuration, fmtTokens, runDurationMs } from "./format";

describe("format", () => {
  it("formats durations", () => {
    expect(fmtDuration(420)).toBe("420ms");
    expect(fmtDuration(1230)).toBe("1.23초");
    expect(fmtDuration(65000)).toBe("1분 5초");
  });
  it("measures a run from start to finish, or to now while it goes", () => {
    expect(runDurationMs("2026-01-01T00:00:00Z", "2026-01-01T00:00:03Z")).toBe(3000);
    expect(runDurationMs("2026-01-01T00:00:00Z", null, Date.parse("2026-01-01T00:00:10Z"))).toBe(10000);
  });
  it("formats cost and tokens", () => {
    expect(fmtCost(0)).toBe("-");
    expect(fmtCost(0.0133)).toBe("$0.01");
    expect(fmtCost(0.004)).toBe("$0.0040");
    expect(fmtTokens(66496, 5)).toMatch(/66.496 \/ 5/);
  });
});