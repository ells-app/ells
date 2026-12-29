import { describe, expect, it } from "vitest";
import type { GraphRecord } from "./convert";
import { cardNames, chanceWords, commentary, headline, versionDiff } from "./versionDiff";
import { ko } from "../copy/ko";

const graph = (labels: Record<string, string>, edges: [string, string][] = []) =>
  ({
    nodes: Object.entries(labels).map(([id, label]) => ({ id, label, type: "session", config: {} })),
    edges: edges.map(([source, target]) => ({ id: `${source}_${target}`, source, target, type: "handoff", config: {} })),
  }) as unknown as GraphRecord;

describe("what sets two versions apart", () => {
  const before = graph({ logic: "논리 검토" }, [["x", "logic"]]);
  const after = graph({ logic: "논리 검토", design: "실험 설계 검토" }, [["x", "logic"]]);

  it("names an added station in the title and on the card", () => {
    const diff = versionDiff(before, after);
    expect(headline(diff, "b")).toBe("실험 설계 칸을 넣은 버전 2가 더 나아요");
    expect(cardNames(diff)).toEqual(["버전 1, 원래", "버전 2, 실험 설계 칸 추가"]);
    expect(headline(diff, "a")).toBe("실험 설계 칸이 없는 버전 1이 더 나아요");
  });

  it("tells removed, edited, rewired and identical apart", () => {
    expect(versionDiff(after, before).kind).toBe("removed");
    expect(versionDiff(before, graph({ logic: "논리" }, [["x", "logic"]])).kind).toBe("edited");
    expect(versionDiff(before, graph({ logic: "논리 검토" })).kind).toBe("rewired");
    expect(versionDiff(before, before).kind).toBe("none");
    expect(headline(versionDiff(before, before), "b")).toBe("버전 2가 더 나아요");
  });

  it("comments on the scores", () => {
    expect(commentary([{ name: "근거", a: 3, b: 4.2 }, { name: "정확", a: 3, b: 3 }])).toBe(`${ko.compare.notes.rose("근거")} ${ko.compare.notes.stayed("정확")}`);
    expect(commentary([{ name: "정확", a: 3, b: 3.1 }])).toBe(ko.compare.notes.allSame);
    expect(commentary([{ name: "길이", a: 4, b: 3 }])).toBe(ko.compare.notes.fell("길이"));
  });

  it("speaks of chance only when zero is inside the interval", () => {
    expect(chanceWords(0.3, 1.1)).toBe(ko.compare.chanceUnlikely);
    expect(chanceWords(-0.2, 0.4)).toBe(ko.compare.chanceMaybe);
  });
});
