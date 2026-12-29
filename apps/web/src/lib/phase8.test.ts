import { describe, expect, it } from "vitest";
import { nodeSubtitle, PALETTE } from "./catalog";
import { NODE_KINDS, STAGE_KINDS } from "./convert";
import { applyRunEvent, startView } from "./runEvents";
import { evalHeadline, evalView, lossPath, lossPoints, pct, pp } from "./stage";

describe("stage nodes (Phase 8)", () => {
  it("knows the three stage kinds and offers them in the palette as a group of their own", () => {
    expect(STAGE_KINDS).toEqual(["train", "register", "eval", "promote", "scicheck"]);
    for (const k of STAGE_KINDS) expect(NODE_KINDS).toContain(k);
    expect(PALETTE.filter((p) => p.group === "stage").map((p) => p.kind)).toEqual(["train", "register", "eval", "promote", "scicheck"]);
    expect(PALETTE.filter((p) => p.group === "stage").every((p) => !p.disabledReason)).toBe(true);
  });

  it("writes a readable second line for each stage node", () => {
    expect(nodeSubtitle("train", { preset: "scicheck-qlora", max_steps: 5 })).toBe("scicheck-qlora, 5스텝");
    expect(nodeSubtitle("train", { preset: "custom" })).toBe("직접 지정");
    expect(nodeSubtitle("register", { model_name: "m:v1" })).toBe("m:v1");
    expect(nodeSubtitle("register", {})).toBe("모델 이름 미지정");
    expect(nodeSubtitle("eval", { baseline_model: "qwen3:14b" })).toBe("qwen3:14b와 등록한 모델 비교");
    expect(nodeSubtitle("eval", { baseline_model: "a", model: "b" })).toBe("a와 b 비교");
  });

  it("reads the loss curve and ignores malformed points", () => {
    const pts = lossPoints({ loss: [[1, 2.5], [2, 1.75], ["x", 1], [3], null] });
    expect(pts).toEqual([{ step: 1, loss: 2.5 }, { step: 2, loss: 1.75 }]);
    expect(lossPoints(null)).toEqual([]);
    expect(lossPoints({ loss: "no" })).toEqual([]);
  });

  it("draws the curve downhill for a falling loss and flat in the middle for one point", () => {
    const d = lossPath([{ step: 1, loss: 3 }, { step: 2, loss: 1 }], 100, 50, 5);
    expect(d).toBe("M5.0 5.0 L95.0 45.0"); // high loss at the top, low loss at the bottom
    expect(lossPath([{ step: 4, loss: 2 }], 100, 50)).toBe("M50.0 25.0");
    expect(lossPath([], 100, 50)).toBe("");
  });

  it("shows the before/after evaluation and says when the difference may be chance", () => {
    const v = evalView({ baseline_model: "base", model: "tuned", n: 20, mean_baseline: 0.5, mean_model: 0.75, mean_diff: 0.25,
      ci_low: 0.05, ci_high: 0.45, verdict: "different", warnings: ["표본 부족", 3] });
    expect(v).toMatchObject({ baseline: "base", model: "tuned", n: 20, diff: 0.25, warnings: ["표본 부족"] });
    expect(pct(0.5)).toBe("50.0%");
    expect(pp(0.25)).toBe("+25.0p");
    expect(pp(-0.1)).toBe("-10.0p");
    expect(evalHeadline(v!)).toBe("학습 후 점수가 25.0p 높아졌어요.");
    const unsure = evalView({ baseline_model: "a", model: "b", n: 4, mean_diff: -0.1, verdict: "no_difference" });
    expect(evalHeadline(unsure!)).toContain("낮아졌어요");
    expect(evalHeadline(unsure!)).toContain("우연일 수 있어요");
    expect(evalView({ nothing: 1 })).toBeNull();
  });

  it("puts the last training log line on the node while it runs and clears it when it finishes", () => {
    let v = startView("r1");
    v = applyRunEvent(v, { type: "node_started", run_id: "r1", node_id: "train", iteration: 0 });
    v = applyRunEvent(v, { type: "stage_progress", run_id: "r1", node_id: "train", line: "3/5 [00:20<00:13, 6.5s/it]" });
    expect(v.nodes.train).toMatchObject({ status: "running", note: "3/5 [00:20<00:13, 6.5s/it]" });
    v = applyRunEvent(v, { type: "node_finished", run_id: "r1", node_id: "train", iteration: 0 });
    expect(v.nodes.train.status).toBe("completed");
    expect(v.nodes.train.note).toBeUndefined();
  });
});