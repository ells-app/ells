import { ablationWord } from "./ablation";
import type { AblationRow } from "./convert";
import { experimentTitle } from "./experiment";
import { describe, expect, it } from "vitest";
import { shortLabel } from "./labels";
import { checkKey, checkTitle, gatherRuns, kindWords, runGroup } from "./runList";

describe("run list", () => {
  it("gathers the runs of one experiment where the newest one stands", () => {
    const of: Record<string, string> = { b: "x", d: "x" };
    const got = gatherRuns([{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }], (r) => of[r.id]);
    expect(got.map((e) => ("run" in e ? e.run.id : `${e.experiment}:${e.runs.map((r) => r.id).join("")}`))).toEqual(["a", "x:bd", "c"]);
  });

  it("counts only a run that trains and decides as a round", () => {
    expect(runGroup(null, ["train", "eval", "promote"])).toBe("round");
    expect(runGroup(null, ["eval", "promote"])).toBe("check");
    expect(runGroup("x", ["train", "promote"])).toBe("experiment");
  });

  it("says what kind a run without a line is", () => {
    expect(kindWords("check", ["dataset", "eval"])).toBe("평가만");
    expect(kindWords("check", ["train", "eval"])).toBe("점검");
    expect(kindWords("experiment", ["session"], "ab")).toBe("비교");
    expect(kindWords("experiment", [], "aa")).toBe("흔들림 재기");
    expect(kindWords("experiment", [], "ablation")).toBe("정거장 빼 보기");
    expect(runGroup(null, ["session"], "튜토리얼: 작은 증류 루프")).toBe("tutorial");
    expect(kindWords("tutorial", ["session"])).toBe("튜토리얼");
  });

  it("shortens a station name for the line only", () => {
    expect(shortLabel("준비: 데이터 복사")).toBe("데이터 복사");
    expect(shortLabel("평가 (이전 best 에서)")).toBe("평가");
    expect(shortLabel("승격 규칙 (scicheck 설정)")).toBe("승격 규칙");
    expect(shortLabel("(이름만)")).toBe("(이름만)");
  });
});

describe("checks and experiments as one row", () => {
  const train = { id: "t", data: { kind: "train", config: { model: "unsloth/Qwen3-0.6B-bnb-4bit" } } };
  const data = { id: "d", data: { kind: "dataset", config: {} } };

  it("keys check runs by day and stations, and names the training check after its model", () => {
    expect(checkKey("2026-12-22T02:00:00Z", [train, data])).toBe(checkKey("2026-12-22T02:30:00Z", [data, train]));
    expect(checkKey("2026-12-22T02:00:00Z", [train])).not.toBe(checkKey("2026-12-22T02:00:00Z", [data]));
    expect(checkTitle("phase8-smoke-full", [data, train])).toBe("학습 파이프라인 점검 (0.6B)");
    expect(checkTitle("demo", [data])).toBe("demo");
  });

  it("leaves 'live' off experiment names", () => {
    const named = (name: string) => experimentTitle({ kind: "ab", name, a_name: "a", b_name: "b" });
    expect(["증류 루프 절제 live", "A/A (잡음 측정, live)", "노드 제거 (live)"].map(named)).toEqual(["증류 루프 절제 실험", "A/A (잡음 측정)", "노드 제거"]);
  });

  it("says one word for an ablation", () => {
    const row = (verdict: string, sample_level: string) => ({ node_id: "n", label: "n", skipped: "", candidate: false, confirm: { mean_diff: -1, verdict, sample_level } }) as unknown as AblationRow;
    expect(ablationWord([row("different", "too_small")])).toBe("방향만 참고");
    expect(ablationWord([row("different", "ok"), row("no_difference", "ok")])).toBe("차이 있음");
    expect(ablationWord([])).toBe("판단 불가");
  });
});
