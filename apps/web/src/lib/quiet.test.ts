import { describe, expect, it } from "vitest";
import { isQuiet, shownIssues, stillFresh } from "./quiet";

describe("when a warning is said", () => {
  it("waits while a just-added station is being worked on", () => {
    expect(isQuiet("warning", "a", ["a"], null)).toBe(true);
    expect(isQuiet("warning", "b", ["a"], null)).toBe(false);
    expect(isQuiet("error", "a", ["a"], null)).toBe(false);
  });

  it("is said once the station is left", () => {
    expect(stillFresh(["a"], new Set(["a"]), null)).toEqual(["a"]);
    expect(stillFresh(["a"], new Set(), "a")).toEqual(["a"]);
    expect(stillFresh(["a"], new Set(["b"]), null)).toEqual([]);
  });

  it("stays unsaid in the tutorial until the run step", () => {
    const issues = [{ level: "warning", node_id: "a" }, { level: "error", node_id: "a" }];
    expect(shownIssues(issues, [], 2)).toEqual([issues[1]]);
    expect(shownIssues(issues, [], 6)).toEqual(issues);
  });
});
