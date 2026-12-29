import { describe, expect, it } from "vitest";
import { edgeSentence } from "./sentence";

const edge = (kind: string, config: Record<string, unknown>) => ({ data: { kind, config } });

describe("edgeSentence", () => {
  it("says when, what and where", () => {
    expect(edgeSentence(edge("loop", { as: "feedback", condition: "score < 85", max_iterations: 5 }), "채점·분석", "학생"))
      .toBe("점수 85점 미만 시 피드백을 들고 학생으로, 최대 5회");
    expect(edgeSentence(edge("handoff", { as: "answer" }), "학생", "중간 검증")).toBe("답을 들고 중간 검증으로");
    expect(edgeSentence(edge("handoff", { condition: "ok == true" }), "중간 검증", "사람 승인")).toBe("통과하면 결과를 들고 사람 승인으로");
    expect(edgeSentence(edge("handoff", { as: "paper" }), "데이터셋", "채점·분석")).toBe("논문을 들고 채점·분석으로");
  });
});
