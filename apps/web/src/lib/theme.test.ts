import { describe, expect, it } from "vitest";
import { themeScript, THEME_KEY } from "./theme";

/** Runs the head script against a stand-in browser. */
function load({ kept, saved, systemDark = false }: { kept?: string; saved?: string; systemDark?: boolean }) {
  const store = new Map(kept ? [[THEME_KEY, kept]] : []);
  const root = { dataset: {} as Record<string, string> };
  const listeners: (() => void)[] = [];
  const system = { matches: systemDark, addEventListener: (_: string, f: () => void) => listeners.push(f) };
  const window: { matchMedia: () => typeof system; __setTheme?: (c: string) => void } = { matchMedia: () => system };
  let asked = 0;
  class Request {
    status = 0;
    responseText = "";
    open() {}
    send() {
      asked++;
      if (saved === undefined) throw new Error("engine off");
      this.status = 200;
      this.responseText = JSON.stringify({ theme: saved });
    }
  }
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  new Function("window", "document", "localStorage", "XMLHttpRequest", themeScript("http://engine"))(
    window, { documentElement: root }, storage, Request);
  return {
    theme: () => root.dataset.theme,
    asked: () => asked,
    kept: () => store.get(THEME_KEY),
    choose: (c: string) => window.__setTheme!(c),
    systemTurns: (dark: boolean) => {
      system.matches = dark;
      listeners.forEach((f) => f());
    },
  };
}

describe("themeScript", () => {
  it("wears the kept choice without asking the engine", () => {
    const page = load({ kept: "dark", saved: "light" });
    expect(page.theme()).toBe("dark");
    expect(page.asked()).toBe(0);
  });

  it("asks the engine when the browser has no copy", () => {
    const page = load({ saved: "dark" });
    expect(page.theme()).toBe("dark");
    expect(page.kept()).toBe("dark");
  });

  it("follows the computer when nothing was chosen or the engine is off, and keeps following it", () => {
    for (const page of [load({ systemDark: true, saved: "system" }), load({ systemDark: true })]) {
      expect(page.theme()).toBe("dark");
      page.systemTurns(false);
      expect(page.theme()).toBe("light");
    }
  });

  it("holds a chosen theme whatever the computer does", () => {
    const page = load({ saved: "system" });
    page.choose("dark");
    page.systemTurns(false);
    expect(page.theme()).toBe("dark");
    expect(page.kept()).toBe("dark");
  });
});
