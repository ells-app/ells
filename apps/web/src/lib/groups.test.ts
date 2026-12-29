import { describe, expect, it } from "vitest";
import { apiToFlow, flowToApi } from "./convert";
import { borrowLayout, groupBoxes } from "./groups";

describe("stage groups", () => {
  const node = (id: string, x: number, y: number, group?: string) => ({ id, type: "session" as const, label: id, position: { x, y }, config: {}, ...(group ? { group } : {}) });

  it("draws one box around the members of a name", () => {
    const { nodes } = apiToFlow({ nodes: [node("a", 0, 0, "g"), node("b", 300, 0, "g"), node("c", 0, 500)] as never, edges: [] });
    const boxes = groupBoxes(nodes);
    expect(boxes.map((b) => [b.id, b.position, b.width, b.height])).toEqual([["group:g", { x: -16, y: -44 }, 524, 140]]);
  });

  it("keeps the group through a save, and adds none", () => {
    const { nodes, edges } = apiToFlow({ nodes: [node("a", 0, 0, "g"), node("c", 0, 0)] as never, edges: [] });
    const saved = flowToApi("x", nodes, edges).nodes!;
    expect((saved[0] as { group?: string }).group).toBe("g");
    expect("group" in saved[1]).toBe(false);
  });
});

describe("borrowLayout", () => {
  const old = [{ id: "a", position: { x: 9, y: 9 }, data: { kind: "session" } as { kind: string; group?: string } }];
  const template = { graph: { nodes: [{ id: "a", type: "session", group: "g", position: { x: 1, y: 2 } }] } };

  it("takes groups and places from the template with the same nodes", () => {
    expect(borrowLayout(old, [template])).toEqual([{ id: "a", position: { x: 1, y: 2 }, data: { kind: "session", group: "g" } }]);
  });

  it("leaves any other graph as recorded", () => {
    const other = [{ ...old[0], id: "b" }];
    expect(borrowLayout(other, [template])).toBe(other);
  });
});
