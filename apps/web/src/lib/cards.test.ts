import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CARD, cardLevel, cardRect, fitCards, routeCards } from "./cards";
import { segmentHits } from "./route";
import { labelScale, MIN_ZOOM } from "./zoom";

const places = new Map([["a", { x: 0, y: 0 }], ["b", { x: 400, y: 0 }], ["c", { x: 800, y: 0 }]]);
const edge = (id: string, source: string, target: string, loop = false) => ({ id, source, target, loop });

describe("card view lines", () => {
  const lines = routeCards(places, [edge("ab", "a", "b"), edge("bc", "b", "c"), edge("ac", "a", "c"), edge("cb", "c", "a", true)]);

  it("leave a card on its right side and arrive on its left side", () => {
    for (const id of ["ab", "bc", "ac"]) {
      const points = lines.get(id)!;
      expect(points[1].x).toBeGreaterThan(points[0].x);
      expect(points.at(-1)!.x).toBeGreaterThan(points.at(-2)!.x);
    }
  });

  it("go round a card in between", () => {
    const middle = cardRect(places.get("b")!);
    const points = lines.get("ac")!;
    points.slice(1).forEach((b, i) => expect(segmentHits(points[i], b, middle)).toBe(false));
  });

  it("take loops over the top", () => {
    expect(Math.min(...lines.get("cb")!.map((p) => p.y))).toBeLessThan(0);
  });
});

describe("card layout fit", () => {
  it("measures every card whole and clear of the controls, at most at its normal size", () => {
    for (const screen of [{ width: 1440, height: 750 }, { width: 900, height: 650 }]) {
      const view = fitCards(screen, places);
      expect(view.zoom).toBeLessThanOrEqual(1);
      for (const p of places.values()) {
        expect(p.x * view.zoom + view.x).toBeGreaterThanOrEqual(0);
        expect((p.x + CARD.width) * view.zoom + view.x).toBeLessThanOrEqual(screen.width);
        expect(p.y * view.zoom + view.y).toBeGreaterThanOrEqual(68);
        expect((p.y + CARD.height) * view.zoom + view.y).toBeLessThanOrEqual(screen.height);
      }
    }
  });
});

describe("card text on screen", () => {
  const station = readFileSync(new URL("../canvas/Station.tsx", import.meta.url), "utf-8");
  const from = station.indexOf("if (card) {");
  const split = station.indexOf("// Drawn at the screen's size", from);
  const full = station.slice(from, split);
  const small = station.slice(split, station.indexOf("<span aria-hidden data-state", split));
  const named: Record<string, number> = { xs: 12, sm: 14, base: 16, lg: 18 };
  const smallest = (part: string) => Math.min(...[...part.matchAll(/\btext-(?:\[([\d.]+)px\]|(xs|sm|base|lg)\b)/g)].map((m) => (m[1] ? Number(m[1]) : named[m[2]])));

  it("says less as the canvas is zoomed out, in the same box", () => {
    expect([2, 1, 0.99, 0.7, 0.69, MIN_ZOOM].map(cardLevel)).toEqual(["full", "full", "brief", "brief", "name", "name"]);
  });

  it("is never under 12px at any zoom", () => {
    const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf-8");
    expect(css).toMatch(/\.chip, \.chip-in, \.chip-out \{ @apply [^}]*\btext-xs\b/);
    expect(split).toBeGreaterThan(from);
    expect(small).toContain('scale: "var(--label-scale, 1)"');
    for (let zoom = MIN_ZOOM; zoom <= 2; zoom += 0.01) {
      // The full card grows with the canvas; the shorter ones are drawn at screen size.
      const drawn = cardLevel(zoom) === "full" ? smallest(full) * zoom : smallest(small) * labelScale(zoom) * zoom;
      expect(drawn).toBeGreaterThanOrEqual(11.98); // zoom 0.999 counts as 1
    }
  });
});

describe("station words on the map", () => {
  it("keep 13px for a name and 12px for a memo on screen at any zoom", () => {
    const station = readFileSync(new URL("../canvas/Station.tsx", import.meta.url), "utf-8");
    expect(station).toContain('scale: "var(--label-scale, 1)"');
    expect(station).toContain("break-keep text-[13px] ");
    const memo = readFileSync(new URL("../canvas/AgentNode.tsx", import.meta.url), "utf-8");
    expect(memo).toContain('node-detail truncate text-xs text-dim" title={memo}'); // text-xs is 12px
    for (const zoom of [0.25, 0.7, 1, 1.19]) expect([13, 12].map((px) => Math.round(px * labelScale(zoom) * zoom))).toEqual([13, 12]);
  });
});
