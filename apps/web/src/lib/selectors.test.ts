import { describe, expect, it } from "vitest";
import { shallow } from "zustand/shallow";
import type { AgentNode } from "./convert";
import { sessionKeys, splitKey } from "./selectors";

const node = (id: string, kind: string, label: string) => ({ id, position: { x: 0, y: 0 }, data: { kind, label, config: {} } }) as unknown as AgentNode;

describe("sessionKeys", () => {
  const nodes = [node("a", "session", "학생"), node("b", "export", "내보내기"), node("c", "session", "")];

  it("is shallow-equal across calls, so the export inspector does not loop", () => {
    expect(shallow(sessionKeys(nodes), sessionKeys(nodes))).toBe(true);
  });

  it("lists session nodes with their label, or the id when there is none", () => {
    expect(sessionKeys(nodes).map(splitKey)).toEqual([{ id: "a", label: "학생" }, { id: "c", label: "c" }]);
  });
});
