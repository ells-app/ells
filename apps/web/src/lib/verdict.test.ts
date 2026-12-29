import { describe, expect, it } from "vitest";
import { abVerdict, runVerdict, shortModel } from "./verdict";

describe("verdict sentences", () => {
  it("says a rejected model plainly", () => {
    const got = runVerdict({ verdict: { promote: false, model: "ells-scicheck:r05", best: "scicheck:r04" }, metrics: [], warnings: [] }, "completed");
    expect(got).toEqual({ word: "미승격", sentence: "r05는 r04를 넘지 못했어요. 최고 모델은 r04 그대로예요." });
    expect(shortModel("plain")).toBe("plain");
  });

  it("does not claim a winner from a few items or an interval over zero", () => {
    expect(abVerdict({ label: "점수", verdict: "different", diff: 3, directionOnly: true }).word).toBe("방향만 참고");
    expect(abVerdict({ label: "점수", verdict: "no_difference", diff: 3, directionOnly: false }).word).toBe("판단 불가");
    expect(abVerdict({ label: "비용", verdict: "different", diff: -1, directionOnly: false, lowerIsBetter: true }).word).toBe("B가 낫다");
  });
});
