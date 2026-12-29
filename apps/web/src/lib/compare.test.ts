import { describe, expect, it } from "vitest";
import { connectedJudges, verdictLines } from "./compare";
import type { CompareDetail } from "./convert";
import { ko } from "../copy/ko";

const detail = (over: Partial<CompareDetail>) => ({ winner: "b", better: 8, items: Array.from({ length: 10 }, (_, index) => ({ index })), picks: 0, agreed: 0, ...over }) as CompareDetail;

describe("measuring", () => {
  it("says when nobody checked the judge", () => {
    expect(verdictLines(detail({})).mine).toBe(ko.compare.notChecked);
    expect(verdictLines(detail({})).differs).toBe(false);
  });

  it("warns below 60% agreement only", () => {
    expect(verdictLines(detail({ picks: 5, agreed: 2 })).differs).toBe(true);
    expect(verdictLines(detail({ picks: 5, agreed: 3 })).differs).toBe(false);
  });

  it("offers the helper AI first and each way once", () => {
    const runners = [{ name: "claude_code", available: true, message: "" }, { name: "codex", available: true, message: "" }];
    const judges = connectedJudges({ ready: true, runner: "codex", model: "default" }, runners);
    expect(judges.map((j) => j.runner)).toEqual(["codex", "claude_code"]);
  });
});
