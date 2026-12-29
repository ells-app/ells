import { describe, expect, it } from "vitest";
import { STEPS, type TutorialState } from "./tutorial";

const session = (id: string, label: string, role = "") => ({ id, data: { kind: "session", label, config: { role } } });
const edge = (source: string, target: string, kind = "handoff", config = {}) => ({ source, target, data: { kind, config } });
const state = (patch: Partial<TutorialState>): TutorialState => ({ nodes: [], edges: [], editing: null, runStatus: null, ...patch });
const two = [session("a", "글쓰기"), session("b", "비평")];
const done = (patch: Partial<TutorialState>) => STEPS.map((s) => s.done(state(patch)));

describe("tutorial steps", () => {
  it("has seven, and counts each only when it is really done", () => {
    expect(STEPS).toHaveLength(7);
    expect(done({})).toEqual([false, false, false, false, false, false, false]);
    expect(done({ nodes: [session("a", "Mock 세션")] })[1]).toBe(false);
    expect(done({ nodes: two })).toEqual([false, true, false, false, false, false, false]);
    const unnamed = [two[0], session("b", "Mock 세션")];
    expect(done({ nodes: unnamed, edges: [edge("a", "b")] }).slice(2, 4)).toEqual([true, false]);
    expect(done({ nodes: two, edges: [edge("a", "b")] }).slice(2, 4)).toEqual([true, true]);
    expect(done({ nodes: two, edges: [edge("b", "a", "loop", { max_iterations: 3 })] })[4]).toBe(false);
    expect(done({ nodes: two, edges: [edge("b", "a", "loop", { condition: "score < 85", max_iterations: 3 })] })[4]).toBe(true);
    const written = [session("a", "글쓰기", "요약한다"), two[1]];
    expect(done({ nodes: written, editing: "a" })[5]).toBe(false);
    expect(done({ nodes: written })[5]).toBe(true);
    expect(done({ runStatus: "running" })[6]).toBe(false);
    expect(done({ runStatus: "completed" })[6]).toBe(true);
  });
});
