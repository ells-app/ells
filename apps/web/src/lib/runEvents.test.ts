import { describe, expect, it } from "vitest";
import { applyRunEvent, attemptLabel, doneCount, isResumable, isTerminal, startView, viewFromDetail, type RunEvent } from "./runEvents";

const ev = (type: string, extra: Record<string, unknown> = {}): RunEvent => ({ type, run_id: "r1", item_index: 0, ...extra });
const fold = (events: RunEvent[]) => events.reduce(applyRunEvent, startView("r1"));

describe("applyRunEvent", () => {
  it("follows a linear run from start to finish", () => {
    let v = fold([ev("run_started", { node_count: 3 }), ev("node_started", { node_id: "a", iteration: 0 })]);
    expect(v.total).toBe(3);
    expect(v.nodes.a.status).toBe("running");
    v = [ev("node_finished", { node_id: "a", iteration: 0 }), ev("node_started", { node_id: "b", iteration: 0 })].reduce(applyRunEvent, v);
    expect(v.nodes.a.status).toBe("completed");
    expect(v.nodes.b.status).toBe("running");
    expect(doneCount(v)).toBe(1);
    v = applyRunEvent(v, ev("run_finished"));
    expect(v.status).toBe("completed");
  });

  it("keeps the objects of nodes an event does not touch", () => {
    const v = fold([ev("node_finished", { node_id: "a" })]);
    const w = applyRunEvent(v, ev("node_started", { node_id: "b" }));
    expect(w.nodes.a).toBe(v.nodes.a);
  });

  it("marks failure with its message, and skipped branches", () => {
    const v = fold([ev("node_skipped", { node_id: "s" }), ev("node_failed", { node_id: "b", error: "boom" }), ev("run_failed", { error: "x" })]);
    expect(v.nodes.s.status).toBe("skipped");
    expect(v.nodes.b).toMatchObject({ status: "failed", error: "boom" });
    expect(v).toMatchObject({ status: "failed", error: "x" });
    expect(doneCount(v)).toBe(1);
  });

  it("shows loop attempts as n/(max_iterations+1)", () => {
    let v = fold([
      ev("node_started", { node_id: "coder", iteration: 0 }),
      ev("node_finished", { node_id: "coder", iteration: 0 }),
      ev("loop_iteration", { source: "reviewer", target: "coder", iteration: 1, max_iterations: 3 }),
      ev("node_started", { node_id: "coder", iteration: 1 }),
    ]);
    expect(attemptLabel(v.nodes.coder)).toBe("시도 2/4");
    v = applyRunEvent(v, ev("node_finished", { node_id: "coder", iteration: 1 }));
    expect(attemptLabel(v.nodes.coder)).toBe("시도 2/4");
  });

  it("shows no attempt label for nodes outside loops or finished on their first pass", () => {
    const v = fold([ev("node_started", { node_id: "a", iteration: 0 })]);
    expect(attemptLabel(v.nodes.a)).toBeNull();
    expect(attemptLabel(undefined)).toBeNull();
    const w = fold([ev("loop_iteration", { source: "b", target: "a", max_iterations: 2 }), ev("node_finished", { node_id: "a", iteration: 0 })]);
    expect(attemptLabel(w.nodes.a)).toBeNull();
  });

  it("handles cancel and budget pause, and ignores other runs", () => {
    expect(fold([ev("run_cancelled")]).status).toBe("cancelled");
    const mid = fold([ev("node_finished", { node_id: "a" }), ev("node_started", { node_id: "b" }), ev("run_cancelled")]);
    expect(mid.nodes.a.status).toBe("completed");
    expect(mid.nodes.b.status).toBe("cancelled");
    const paused = fold([ev("run_paused", { detail: "호출 수 2/2" })]);
    expect(paused).toMatchObject({ status: "paused_budget", pausedDetail: "호출 수 2/2" });
    const v = startView("r1");
    expect(applyRunEvent(v, { type: "run_failed", run_id: "other" })).toBe(v);
  });
});

describe("pause, resume and restore", () => {
  it("tells a user pause from a budget pause, and resumes", () => {
    const user = fold([ev("run_paused", { reason: "user", detail: "x" })]);
    const budget = fold([ev("run_paused", { reason: "budget", detail: "y" })]);
    expect(user.status).toBe("paused");
    expect(budget.status).toBe("paused_budget");
    expect([user.status, budget.status].every(isResumable)).toBe(true);
    const again = applyRunEvent(user, ev("run_resumed", { node_count: 5 }));
    expect(again).toMatchObject({ status: "running", total: 5, pausedDetail: undefined });
  });

  it("builds the canvas state from recorded node runs: the latest record of every node wins", () => {
    const v = viewFromDetail(
      {
        id: "r1",
        status: "interrupted",
        paused_reason: "엔진 재시작",
        node_runs: [
          { node_id: "a", status: "completed", iteration: 0 },
          { node_id: "b", status: "completed", iteration: 0 },
          { node_id: "b", status: "interrupted", iteration: 1, error: "중단" },
        ],
      },
      4,
    );
    expect(v).toMatchObject({ runId: "r1", status: "interrupted", total: 4, pausedDetail: "엔진 재시작" });
    expect(v.nodes.a.status).toBe("completed");
    expect(v.nodes.b).toMatchObject({ status: "interrupted", iteration: 1, error: "중단" });
    expect(isResumable(v.status)).toBe(true);
  });

  it("continues from a restored view when events arrive afterwards", () => {
    const base = viewFromDetail({ id: "r1", status: "interrupted", node_runs: [{ node_id: "a", status: "completed", iteration: 0 }] }, 3);
    const v = [ev("run_resumed", { node_count: 3 }), ev("node_started", { node_id: "b", iteration: 0 }), ev("node_finished", { node_id: "b", iteration: 0 })].reduce(applyRunEvent, base);
    expect(v.status).toBe("running");
    expect(doneCount(v)).toBe(2);
  });
});

describe("dataset runs and human approval", () => {
  it("tracks item progress and clears the nodes when the next item starts", () => {
    let v = fold([ev("run_started", { node_count: 3, item_count: 3 }), ev("item_started", { position: 1, item_count: 3, label: "a.md" }), ev("node_finished", { node_id: "x" })]);
    expect(v).toMatchObject({ itemCount: 3, itemPos: 1, itemLabel: "a.md" });
    v = applyRunEvent(v, ev("item_finished", { position: 1 }));
    expect(v.itemsDone).toBe(1);
    v = applyRunEvent(v, ev("item_started", { position: 2, item_count: 3, label: "b.md" }));
    expect(v.nodes).toEqual({});
    expect(v.itemPos).toBe(2);
  });

  it("waits for a person and goes on once the decision is made", () => {
    let v = fold([ev("waiting_human", { node_id: "h", iteration: 0, label: "승인", message: "확인", input: "text" })]);
    expect(v.status).toBe("waiting_human");
    expect(v.nodes.h.status).toBe("waiting_human");
    expect(v.pending).toMatchObject({ nodeId: "h", message: "확인", input: "text" });
    v = applyRunEvent(v, ev("human_decided", { node_id: "h", decision: "approve" }));
    expect(v.status).toBe("running");
    expect(v.pending).toBeUndefined();
  });

  it("shows a rejected node and counts a waiting run as not over", () => {
    const v = fold([ev("node_rejected", { node_id: "h", error: "no" })]);
    expect(v.nodes.h).toMatchObject({ status: "rejected", error: "no" });
    expect(isTerminal("waiting_human")).toBe(false);
  });

  it("restores items and the pending question from the engine's record", () => {
    const v = viewFromDetail(
      {
        id: "r1",
        status: "waiting_human",
        node_runs: [{ node_id: "a", item_index: 1, status: "completed", iteration: 0 }],
        items: [{ status: "completed" }, { status: "running" }, { status: "pending" }],
        pending_human: { node_id: "h", item_index: 1, label: "승인", message: "m", input_text: "in" },
      },
      5,
    );
    expect(v).toMatchObject({ itemCount: 3, itemPos: 2, itemsDone: 1 });
    expect(v.pending).toMatchObject({ nodeId: "h", input: "in" });
  });
});