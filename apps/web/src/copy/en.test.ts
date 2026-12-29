import { describe, expect, it } from "vitest";
import { en } from "./en";
import { ko } from "./ko";

const HANGUL = /[가-힣ㄱ-ㅎㅏ-ㅣ]/;
/** The one Korean word an English screen shows: the name of the Korean language in the language list. */
const ALLOWED = new Set([".language.choices.ko"]);

/** Every leaf of a copy object with its path. */
function leaves(value: unknown, path = ""): [string, unknown][] {
  if (value && typeof value === "object" && !(value instanceof RegExp)) return Object.entries(value).flatMap(([k, v]) => leaves(v, `${path}.${k}`));
  return [[path, value]];
}

/** What a sentence function says when every value is a plain number or word. */
const said = (value: unknown, sample: string | number): string =>
  typeof value === "function" ? String((value as (...a: unknown[]) => unknown)(...Array.from({ length: value.length }, () => sample))) : String(value);

describe("the English copy", () => {
  const english = leaves(en);
  const korean = new Map(leaves(ko));

  it("has exactly the keys of the Korean copy", () => {
    expect(english.map(([path]) => path).sort()).toEqual([...korean.keys()].sort());
  });

  it("has sentences that take as many values as the Korean ones", () => {
    const off = english.filter(([path, value]) => {
      const other = korean.get(path);
      return typeof value !== typeof other || (typeof value === "function" && value.length !== (other as () => unknown).length);
    });
    expect(off.map(([path]) => path)).toEqual([]);
  });

  it("says nothing in Korean", () => {
    const found = english
      .filter(([path]) => !ALLOWED.has(path))
      .flatMap(([path, value]) => [1, 2].filter((n) => HANGUL.test(said(value, n))).map(() => path));
    expect(found).toEqual([]);
  });

  it("uses neither dashes nor exclamation marks (COPY_EN.md)", () => {
    const found = english.filter(([, value]) => {
      if (value instanceof RegExp) return false;
      const text = said(value, "x");
      return /—|[A-Za-z]!(\s|$)/.test(text);
    });
    expect(found.map(([path]) => path)).toEqual([]);
  });

  it("words the labels of condition lines", () => {
    const { map, sentence } = en;
    const under = map.conditionText8("85", map.conditionText3);
    expect(under).toBe("Under 85");
    expect(map.conditionText8("85", map.conditionText6)).toBe("85 or more");
    expect(map.conditionText9("f1", "0.01", map.conditionText5)).toBe("f1 over 0.01");
    expect(map.loopLabel(under, "feedback", map.badgeText(3))).toBe("Under 85: back with feedback, up to 3×");
    expect(map.loopLabel(map.conditionText2, "", map.badgeText2)).toBe("On fail: back, no limit");
    expect(map.loopLabel("", "feedback", map.badgeText(3))).toBe("Back with feedback, up to 3×");
    expect(map.badgeText3(map.badgeText(3))).toBe("Repeat up to 3×");
    expect(map.badgeText3(map.badgeText2)).toBe("Repeat, no limit");
    expect(sentence.whenText(under)).toBe("If the score is under 85,");
  });

  it("counts one and many", () => {
    expect(en.records.deleteTitle(1)).toBe("Delete this record?");
    expect(en.records.deleteTitle(2)).toBe("Delete 2 records?");
    expect(en.home.ollamaCell(1)).toBe("On, 1 model");
    expect(en.home.ollamaCell(3)).toBe("On, 3 models");
  });
});
