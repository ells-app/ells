"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { THEME_CHOICES, type ThemeChoice } from "@/lib/theme";
import { ko } from "../copy/ko";

const LABEL: Record<ThemeChoice, string> = { system: ko.themeMenu.system, light: ko.themeMenu.light, dark: ko.themeMenu.dark };

/** The header button: follow the computer, light or dark. The choice is kept in the engine settings. */
export function ThemeMenu() {
  const [choice, setChoice] = useState<ThemeChoice>("system");
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const picked = useRef(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // The engine has the last word: the copy the page dressed from may be older.
    api.getSettings().then((s) => {
      if (picked.current) return;
      setChoice(s.theme ?? "system");
      window.__setTheme?.(s.theme ?? "system");
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      box.current?.querySelector("button")?.focus();
    };
    const outside = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", outside, true);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", outside, true);
    };
  }, [open]);

  const pick = async (next: ThemeChoice) => {
    picked.current = true;
    setChoice(next);
    setOpen(false);
    setFailed(false);
    window.__setTheme?.(next);
    try {
      await api.putSettings({ ...(await api.getSettings()), theme: next });
    } catch {
      setFailed(true);
    }
  };

  return (
    <div ref={box} className="relative shrink-0">
      <button type="button" className="flex size-9 items-center justify-center rounded-full border border-line text-ink hover:border-ink"
        aria-label={ko.themeMenu.button(LABEL[choice])} title={ko.themeMenu.button(LABEL[choice])} aria-haspopup="menu" aria-expanded={open}
        data-testid="theme-button" onClick={() => setOpen((v) => !v)}>
        {/* A disc half filled: light and dark in one mark. */}
        <svg aria-hidden viewBox="0 0 16 16" width="16" height="16">
          <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8 1.75 A6.25 6.25 0 0 1 8 14.25 Z" fill="currentColor" />
        </svg>
      </button>
      {open && (
        <ul role="menu" aria-label={ko.themeMenu.menu} className="card absolute right-0 top-11 z-[1500] w-max min-w-44 p-1.5">
          {THEME_CHOICES.map((c) => (
            <li key={c} role="none">
              <button type="button" role="menuitemradio" aria-checked={choice === c} autoFocus={choice === c} data-testid={`theme-${c}`}
                className="flex min-h-9 w-full items-center gap-2 rounded-field px-3 text-left text-[13.5px] hover:bg-bg aria-checked:font-bold"
                onClick={() => void pick(c)}>
                <span aria-hidden className="w-3">{choice === c ? "✓" : ""}</span>
                {LABEL[c]}
              </button>
            </li>
          ))}
        </ul>
      )}
      {failed && !open && (
        <p role="alert" className="card absolute right-0 top-11 z-[1500] w-64 px-3 py-2 text-[12.5px] leading-relaxed">{ko.themeMenu.notSaved}</p>
      )}
    </div>
  );
}
