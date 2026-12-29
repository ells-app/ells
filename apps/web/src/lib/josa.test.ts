import { describe, expect, it } from "vitest";
import { josa } from "./josa";

describe("josa", () => {
  it("follows the final consonant of a Korean name", () => {
    expect(josa("학생", "로/으로")).toBe("학생으로");
    expect(josa("검토", "로/으로")).toBe("검토로");
    expect(josa("학생", "이/가")).toBe("학생이");
    expect(josa("검토", "은/는")).toBe("검토는");
    expect(josa("답", "을/를")).toBe("답을");
    expect(josa("피드백", "와/과")).toBe("피드백과");
    expect(josa("점수", "와/과")).toBe("점수와");
  });

  it("takes 로 after ㄹ", () => {
    expect(josa("모델", "로/으로")).toBe("모델로");
    expect(josa("모델", "을/를")).toBe("모델을");
  });

  it("reads English names and digits aloud", () => {
    expect(josa("Claude", "은/는")).toBe("Claude는");
    expect(josa("r05", "로/으로")).toBe("r05로");
    expect(josa("r03", "로/으로")).toBe("r03으로");
    expect(josa("Claude Sonnet", "로/으로")).toBe("Claude Sonnet로");
    expect(josa("model", "로/으로")).toBe("model로");
    expect(josa("team", "이/가")).toBe("team이");
  });

  it("skips a trailing remark and never writes both forms", () => {
    expect(josa("답 (answer)", "이/가")).toBe("답 (answer)이");
    expect(josa("★", "로/으로")).toBe("★로");
  });
});
