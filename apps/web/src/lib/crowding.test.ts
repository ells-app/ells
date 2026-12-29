import { describe, expect, it } from "vitest";
import { crowdedNames, type NameBox } from "./crowding";

const box = (id: string, left: number, top = 0): NameBox => ({ id, left, right: left + 50, top, bottom: top + 18 });

describe("station names that collide", () => {
  it("leaves out the later of two that overlap, and keeps those that only touch", () => {
    expect([...crowdedNames([box("a", 0), box("b", 30), box("c", 50), box("d", 30, 18)], new Set())]).toEqual(["b"]);
  });

  it("gives way to a name that must stay, wherever it is in the line", () => {
    expect([...crowdedNames([box("a", 0), box("b", 30)], new Set(["b"]))]).toEqual(["a"]);
  });

  it("never leaves out a name that must stay, even when two of them overlap", () => {
    expect(crowdedNames([box("a", 0), box("b", 30)], new Set(["a", "b"])).size).toBe(0);
  });

  it("does not count a hidden name as taking room", () => {
    expect([...crowdedNames([box("a", 0), box("b", 30), box("c", 60)], new Set())]).toEqual(["b"]);
  });
});
