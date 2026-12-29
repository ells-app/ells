import { describe, expect, it } from "vitest";
import { drawnBounds } from "./fit";
import { shownNames, storedNames, templateParts } from "./names";

describe("names on screen", () => {
  it("reads stored names and conditions in Korean and stores them back", () => {
    expect(shownNames("score < 85 and verdict != 'score'")).toBe("점수 < 85 and 검증 결과 != 'score'");
    expect(storedNames("점수 < 85 and 검증 결과 != '점수'")).toBe("score < 85 and verdict != '점수'");
    expect(storedNames("학생 답")).toBe("student");
    expect(storedNames("내 필드")).toBe("내 필드");
    expect(shownNames("score_total")).toBe("score_total");
  });

  it("draws an input whose name has a space", () => {
    expect(templateParts("{{inputs.학생 답}}", new Map([["학생 답", "학생 답"]]))).toEqual([{ chip: "학생 답", raw: "{{inputs.학생 답}}" }]);
  });
});

describe("fit to screen", () => {
  it("takes in lines and badges that run outside the stations", () => {
    const node = { position: { x: 0, y: 0 }, data: { view: { card: true } } };
    const line = { data: { view: { points: [{ x: 0, y: 0 }, { x: 100, y: 400 }], path: "", color: "", role: "loop" as const, badge: { x: 100, y: 420, text: "최대 3회" } } } };
    const bounds = drawnBounds([node], [line])!;
    expect(bounds.y + bounds.height).toBe(432);
    expect(bounds.x).toBeLessThanOrEqual(0);
  });
});
