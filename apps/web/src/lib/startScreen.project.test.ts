import { describe, expect, it } from "vitest";
import { sectioned } from "./graphList";
import { projectExamples } from "./startScreen";
import { TUTORIAL_NAME, tutorialGraph } from "./tutorial";

describe("my project examples", () => {
  const ids = ["quiz-loop", "scicheck-round", "scicheck-eval"];

  it("are offered when the project's folder is there", () => {
    expect(projectExamples(ids.map((id) => ({ id }))).map((e) => e.id)).toEqual(["scicheck-round", "scicheck-eval"]);
  });

  it("are all hidden when the folder is missing, so the group is not drawn", () => {
    expect(projectExamples(ids.map((id) => ({ id, project_missing: id.startsWith("scicheck-") })))).toEqual([]);
  });
});

describe("the tutorial's graph", () => {
  it("is the newest one still in the list, else an archived one", () => {
    const old = { id: "a", name: TUTORIAL_NAME, archived: true };
    expect(tutorialGraph([{ id: "b", name: "x" }, old, { id: "c", name: TUTORIAL_NAME }])?.id).toBe("c");
    expect(tutorialGraph([old])?.id).toBe("a");
    expect(tutorialGraph([{ id: "b", name: "x" }])).toBeUndefined();
  });
});

describe("sections of an old graph", () => {
  const nodes = [{ id: "a", type: "session" as const }, { id: "b", type: "session" as const }];
  const template = { graph: { name: "t", edges: [], nodes: [{ ...nodes[0], group: "g1" }, { ...nodes[1], group: "g2" }] } };

  it("come from the template with the same stations", () => {
    const got = sectioned({ name: "old", nodes, edges: [] } as never, [template as never]);
    expect(got.nodes?.map((n) => n.group)).toEqual(["g1", "g2"]);
  });

  it("stay as they are otherwise", () => {
    const got = sectioned({ name: "old", nodes: [nodes[0]], edges: [] } as never, [template as never]);
    expect(got.nodes?.map((n) => n.group)).toEqual([undefined]);
  });
});
