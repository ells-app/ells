import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useGraphStore } from "@/store/graphStore";
import { useViewStore } from "@/store/viewStore";
import { paletteEntry } from "./catalog";
import { connectError } from "./connect";
import type { GraphBody } from "./convert";
import { backTargets, readBelow, saveLoopBack } from "./loopBack";
import { inputAliases } from "./names";
import { BLANK, roleConfig, ROLES } from "./roles";
import { chosenModel, outputFields } from "./stationCards";
import { draftInstruction, draftName, installedStudents, picture, withMemos } from "./startScreen";

const graph = () => useGraphStore.getState();
const add = (label: string, from?: string) => {
  const id = graph().addStation(paletteEntry("mock")!, { x: graph().nodes.length * 370, y: 0 }, from);
  graph().setNodeLabel(id, label);
  return id;
};
const connect = (source: string, target: string) => graph().onConnect({ source, target, sourceHandle: null, targetHandle: null });

describe("building without dragging", () => {
  beforeEach(() => {
    vi.useFakeTimers(); // validation is debounced; never reach the engine
    useGraphStore.setState({ nodes: [], edges: [] });
  });

  it("makes four joined stations with \"+\" and the next-station list, and a loop from the sentence form", () => {
    const writer = add("학생");
    const grader = add("채점", writer); // "+" on the card
    const reviewer = add("검토", grader);
    const summary = add("요약");
    connect(reviewer, summary); // "다음으로 보낼 곳"
    expect(graph().edges.map((e) => [e.source, e.target])).toEqual([[writer, grader], [grader, reviewer], [reviewer, summary]]);

    expect(backTargets(graph().nodes, graph().edges, grader).map((n) => n.id)).toEqual([writer]);
    saveLoopBack(grader, { to: writer, field: "score", below: 85, max: 3 });
    const loop = graph().edges.at(-1)!;
    expect(loop).toMatchObject({ source: grader, target: writer, data: { kind: "loop", config: { condition: "score < 85", max_iterations: 3, as: "feedback", mode: "field", field: "feedback" } } });
    expect(outputFields(graph().nodes.find((n) => n.id === grader)!.data.config)).toEqual(["score", "feedback"]);
    expect(readBelow(loop.data!.config.condition)).toEqual({ field: "score", below: 85 });

    saveLoopBack(grader, { to: writer, field: "score", below: 90, max: 2 }); // saving again changes the same line
    expect(graph().edges).toHaveLength(4);
    expect(graph().edges.at(-1)!.data!.config).toMatchObject({ condition: "score < 90", max_iterations: 2 });
  });

  it("says why a line cannot be drawn, and does not draw it", () => {
    const writer = add("학생");
    const grader = add("채점", writer);
    const train = graph().addNode(paletteEntry("train")!, { x: 0, y: 0 });
    graph().setNodeLabel(train, "학습");
    const why = (a: string, b: string) => connectError(graph().nodes, graph().edges, a, b);
    expect(why(writer, writer)).toBe("자기 자신에게는 이을 수 없어요.");
    expect(why(writer, grader)).toContain("이미 있어요");
    expect(why(train, grader)).toBe("채점은 텍스트를 받는데 학습 정거장은 모델 파일을 내보내요.");
    expect(why(grader, train)).toContain("내보내기나 앞 학습 단계");
    connect(train, grader);
    expect(graph().edges).toHaveLength(1);
    expect(useViewStore.getState().notice).toContain("모델 파일");
  });
});

describe("role help", () => {
  it("has seven roles, each with blanks and answer fields", () => {
    expect(ROLES).toHaveLength(7);
    for (const role of ROLES) {
      const config = roleConfig(role, ["답"]);
      expect(config.role).toContain(BLANK);
      expect(outputFields(config).length).toBeGreaterThan(0);
    }
    expect(roleConfig(ROLES[1], ["답"]).role).toContain("{답}을 채점하는");
    expect(outputFields(roleConfig(ROLES[1], []))).toEqual(["score", "feedback"]);
    expect(inputAliases([{ name: "answer", source: "학생" }]).get("답")).toBe("answer");
  });

  it("says the chosen model in one line", () => {
    expect(chosenModel("claude_code", "sonnet", [])).toBe("티처: Claude Sonnet");
    expect(chosenModel("ollama", "qwen3:14b", ["qwen3:14b"])).toBe("학생: qwen3:14b");
    expect(chosenModel("ollama", "gone", [])).toBe("학생: gone (설치 안 됨)");
    expect(chosenModel("mock", "", null)).toBe("모의 실행 (0원)");
  });
});

describe("start screen", () => {
  it("gives every station of a draft a memo, and draws a small line of an example", () => {
    const template = JSON.parse(readFileSync(join(__dirname, "../../../../templates/quiz-loop.json"), "utf-8")) as GraphBody;
    const bare = { ...template, nodes: template.nodes!.map((n) => ({ ...n, ui: undefined })) };
    expect(withMemos(bare).nodes!.every((n) => n.ui?.memo)).toBe(true);
    expect(withMemos(template).nodes![0].ui!.memo).toBe(template.nodes![0].ui!.memo);
    expect(picture(template)).toHaveLength(4);
    const round = JSON.parse(readFileSync(join(__dirname, "../../../../templates/scicheck-round.json"), "utf-8")) as GraphBody;
    expect(picture(round).length).toBeLessThanOrEqual(12);
    expect(new Set(picture(round)).size).toBeGreaterThan(1); // painted by section
  });

  it("asks a draft for Korean names and installed students only", () => {
    expect(draftInstruction("요약", ["qwen3:4b"])).toContain("qwen3:4b");
    expect(draftInstruction("요약")).toContain("runner mock");
    const graph = { name: "g", nodes: [{ id: "a", type: "session", config: { runner: "ollama", model: "qwen3:14b" } }] } as unknown as GraphBody;
    expect(installedStudents(graph, ["qwen3:4b"]).nodes![0].config).toMatchObject({ runner: "ollama", model: "qwen3:4b" });
    expect(installedStudents(graph, []).nodes![0].config).toMatchObject({ runner: "mock", model: "" });
  });

  it("names a draft in 20 letters at most", () => {
    expect(draftName("논문 요약 루프", "긴 문장")).toBe("논문 요약 루프");
    expect([...draftName(undefined, "논문 요약을 로컬 모델이 쓰고 Claude가 채점해서 다시 쓰게 해 줘")].length).toBeLessThanOrEqual(20);
  });
});
