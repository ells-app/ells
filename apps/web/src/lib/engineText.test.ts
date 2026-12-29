import { describe, expect, it } from "vitest";
import { ko } from "../copy/ko";
import { say, worded } from "./engineText";

const codeOf = (sentence: string): string => Object.entries(ko.engine).find(([, v]) => (v as unknown) === sentence)![0];

describe("engine messages", () => {
  it("words a sentence from its code, and keeps the engine's sentence for an unknown one", () => {
    const code = codeOf("같은 선이 두 번 들어 있어요.");
    expect(say({ code })).toBe("같은 선이 두 번 들어 있어요.");
    expect(worded({ issues: [{ message: "old", message_msg: { code: "nope_000000" } }] }).issues[0].message).toBe("old");
    expect(worded({ errors: ["x", "y"], errors_msg: [{ code }, null] }).errors).toEqual(["같은 선이 두 번 들어 있어요.", "y"]);
  });
});
