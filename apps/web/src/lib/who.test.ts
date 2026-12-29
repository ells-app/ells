import { describe, expect, it } from "vitest";
import { stationLine } from "./who";

describe("a station in one line", () => {
  it("prefers the memo, then the first sentence of the role, then the kind", () => {
    expect(stationLine("session", { role: "논문을 읽는다. 그리고 요약한다." }, "메모")).toBe("메모");
    expect(stationLine("session", { role: "논문을 읽는다. 그리고 요약한다." }, undefined)).toBe("논문을 읽는다.");
    expect(stationLine("session", { role: "{answer} 을 0.5점 단위로 채점한다\n둘째 줄" }, "", { answer: "답" })).toBe("답 을 0.5점 단위로 채점한다");
    expect(stationLine("human", {}, undefined)).toBe("이 정거장은 사람이 확인해야 지나가요.");
  });

  it("cuts at forty characters", () => {
    expect([...stationLine("session", { role: "가".repeat(60) }, undefined)]).toHaveLength(40);
  });
});
