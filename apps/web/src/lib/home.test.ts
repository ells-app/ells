import { describe, expect, it } from "vitest";
import type { RoundPoint } from "./convert";
import { parseSteps, progressLine, reasonLine, roundSummary, splitRuns } from "./home";
import { startView, type RunView } from "./runEvents";

const point = (round: number | null, promoted: boolean | null, extra: Partial<RoundPoint> = {}): RoundPoint =>
  ({ round, model: "m", f1: 0.5, fp_rate: 0.1, n: 105, promoted, source: "scicheck", ...extra });

describe("home: runs", () => {
  it("separates what is going on from what waits for the person, approvals first", () => {
    const got = splitRuns([{ status: "paused" }, { status: "running" }, { status: "waiting_human" }, { status: "completed" }, { status: "waiting_quota" }]);
    expect(got.live.map((r) => r.status)).toEqual(["running", "waiting_quota"]);
    expect(got.waiting.map((r) => r.status)).toEqual(["waiting_human", "paused"]);
  });

  it("reads the training's step counter and says how long is left", () => {
    const line = " 41%|████      | 82/200 [1:02:03<58:00, 30.00s/it]";
    expect(parseSteps(line)).toEqual({ step: 82, total: 200, leftSeconds: 3480 });
    expect(parseSteps("{'loss': 0.2}")).toBeNull();
    const view: RunView = { ...startView("r"), nodes: { t: { status: "running", iteration: 0, maxAttempts: 0, note: line } } };
    expect(progressLine(view, { t: "학습 14B" })).toBe("학습 14B 진행 중, 41% (스텝 82/200). 끝나려면 1시간쯤 남았어요.");
  });

  it("names the station when there is no counter, and the dataset item", () => {
    const view: RunView = { ...startView("r"), itemCount: 20, itemPos: 3, nodes: { s: { status: "running", iteration: 0, maxAttempts: 0 } } };
    expect(progressLine(view, { s: "학생" })).toBe("문항 3/20, 학생 진행 중이에요.");
    expect(progressLine(startView("r"), {})).toBe("다음 정거장을 준비하고 있어요.");
  });
});

describe("home: rounds", () => {
  it("needs two rounds, and the best is the last promoted one", () => {
    expect(roundSummary([point(null, null), point(0, false)])).toBeNull();
    const got = roundSummary([point(null, null), point(4, true), point(5, false, { gain_ok: false, fp_ok: true })])!;
    expect([got.best?.round, got.last.round]).toEqual([4, 5]);
    expect(reasonLine(got.last)).toBe("f1이 조금 올랐지만 기준만큼은 아니었어요.");
    expect(reasonLine(point(1, false))).toBe("");
  });
});
