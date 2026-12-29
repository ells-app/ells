import { describe, expect, it } from "vitest";
import type { HomeRounds, RunSummary } from "./convert";
import { bundleRecord, fmtSize, headerState, manageBody, promotedAmong, runRecord, toggleAll, graphQuestion } from "./records";

const run = (id: string, status = "completed") => ({ id, status }) as RunSummary;

describe("tidying up the run history", () => {
  it("handles an experiment only as a whole", () => {
    const bundle = bundleRecord("x_1", "비교", [run("r_a"), run("r_b")], { status: "completed" });
    expect(manageBody([bundle, runRecord(run("r_c"), "점검")])).toEqual({ runs: ["r_c"], experiments: ["x_1"] });
    const checks = bundleRecord("check:1", "점검", [run("r_d"), run("r_e")]);
    expect(manageBody([checks])).toEqual({ runs: ["r_d", "r_e"], experiments: [] });
  });

  it("leaves anything still working alone", () => {
    expect(runRecord(run("r", "waiting_human"), "").working).toBe(true);
    expect(runRecord(run("r", "paused"), "").working).toBe(false);
    expect(bundleRecord("x", "", [run("r")], { status: "running" }).working).toBe(true);
  });

  it("ticks only the lines shown, and says when only some are", () => {
    const hidden = new Set(["x"]);
    expect(headerState(["a", "b"], new Set(["a"]))).toBe("some");
    const all = toggleAll(["a", "b"], hidden);
    expect([headerState(["a", "b"], all), [...all].sort()]).toEqual(["all", ["a", "b", "x"]]);
    expect([...toggleAll(["a", "b"], all)]).toEqual(["x"]);
    expect(headerState([], all)).toBe("none");
    expect([fmtSize(10), fmtSize(5 * 1024 ** 2), fmtSize(1.8 * 1024 ** 3)]).toEqual(["1KB", "5MB", "1.8GB"]);
  });

  it("finds the rounds whose deletion would change the home screen", () => {
    const rounds = { points: [{ run_id: "r_a", promoted: true }, { run_id: "r_b", promoted: false }] } as unknown as HomeRounds;
    const records = [runRecord(run("r_a"), "1"), runRecord(run("r_b"), "2")];
    expect(promotedAmong(records, rounds).map((r) => r.name)).toEqual(["1"]);
    expect(promotedAmong(records, null)).toEqual([]);
  });
});

it("a graph deletion asks by what it would touch", () => {
  expect(graphQuestion({ run_ids: [], working: false })).toBe("plain");
  expect(graphQuestion({ run_ids: ["r_1"], working: false })).toBe("runs");
  expect(graphQuestion({ run_ids: ["r_1"], working: true })).toBe("working");
});
