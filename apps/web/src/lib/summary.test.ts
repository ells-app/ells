import { describe, expect, it } from "vitest";
import type { NodeRunOut } from "./convert";
import { activeMs, runResult } from "./summary";

const run = (node_id: string, start: string, duration_ms: number, extra: Partial<NodeRunOut> = {}) =>
  ({ node_id, status: "completed", started_at: `2026-12-24T${start}Z`, duration_ms, output_json: null, ...extra }) as NodeRunOut;

describe("activeMs", () => {
  it("leaves out gaps and counts overlapping nodes once", () => {
    const runs = [run("a", "00:00:00", 10_000), run("b", "00:00:05", 10_000), run("c", "09:00:00", 1_000)];
    expect(activeMs(runs)).toBe(16_000);
  });

  it("leaves out waiting for a person, reused records and attempts without a duration", () => {
    const runs = [run("ask", "00:00:00", 60_000), run("a", "01:00:00", 1_000, { status: "reused" }), run("t", "02:00:00", 0, { status: "interrupted" })];
    expect(activeMs(runs, new Set(["ask"]))).toBe(0);
  });
});

describe("runResult", () => {
  const kind = (id: string) => id;

  it("is null without an eval or promote record", () => {
    expect(runResult([run("session", "00:00:00", 1)], kind)).toBeNull();
  });

  it("reads the decision, both scicheck metrics with their intervals, and the warnings", () => {
    const evalOut = { baseline_model: "a", model: "b", metrics: { baseline: { f1_strict: 0.5000, clean_fp_rate: 0.1000 }, model: { f1_strict: 0.5084, clean_fp_rate: 0.1384 } }, ci: { f1_strict: [-0.07, 0.09], clean_fp_rate: [-0.07, 0.15] }, warnings: ["few"] };
    const promoteOut = { promote: false, condition: "x", model: "b", best_model: "a", warnings: ["unsure"] };
    const r = runResult([run("eval", "00:00:00", 1, { output_json: evalOut }), run("promote", "00:00:01", 1, { output_json: promoteOut })], kind);
    expect(r?.verdict).toEqual({ promote: false, model: "b", best: "a" });
    expect(r?.metrics.map((m) => [m.label, m.before, m.after, m.ci])).toEqual([["f1", 0.5000, 0.5084, [-0.07, 0.09]], ["정상 문단 오탐률", 0.1000, 0.1384, [-0.07, 0.15]]]);
    expect(r?.warnings).toEqual(["unsure", "few"]);
  });
});
