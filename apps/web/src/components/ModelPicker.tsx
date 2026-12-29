"use client";

import Link from "next/link";
import { Fragment, useState } from "react";
import { COMPANIES, companyReady, usable, type Company } from "@/lib/ai";
import { useRunStore } from "@/store/runStore";
import type { OllamaModels } from "@/lib/convert";
import { chosenModel, GROUPS, MANUAL, modelChoices, type Group } from "@/lib/stationCards";
import { ko } from "../copy/ko";

/** Model names under what they are for; the chosen one reads in one line. */
export function ModelPicker({ runner, model, ollama, testId, manual, onChange }: {
  runner: string; model: string; ollama: OllamaModels | null; testId: string; manual?: boolean; onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const runners = useRunStore((s) => s.runners);
  const offCompany = (g: Group) => Boolean(runners) && (COMPANIES as readonly string[]).includes(g) && !companyReady(runners!, g as Company);
  const offChoice = (value: string) => {
    const [to, model = ""] = value.split("|");
    return Boolean(runners) && ["claude_code", "codex", "gemini_cli", "api"].includes(to) && !usable(runners!, to, model);
  };
  const current = runner === "mock" ? "mock|" : `${runner}|${model}`;
  const installed = ollama?.available ? (ollama.models ?? []) : null;
  const choices = modelChoices(installed ?? []).filter((c) => manual || c.value !== MANUAL);
  // The local group says why it is empty.
  const missing = !ollama ? null : !ollama.available ? ko.modelPicker.modelPicker : installed?.length ? null : ko.modelPicker.modelPicker2;
  const groups = (Object.keys(GROUPS) as Group[]).filter((g) => choices.some((c) => c.group === g) || (g === "local" && missing));
  return (
    <div onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <button type="button" className="field flex items-center justify-between gap-2 text-left" aria-haspopup="listbox" aria-expanded={open} data-testid={testId}
        onClick={() => setOpen(!open)}>
        <span className="min-w-0 truncate text-[13.5px]">{chosenModel(runner, model, installed)}</span>
        <span aria-hidden className="text-dim">▾</span>
      </button>
      {open && (
        <ul role="listbox" className="mt-1 max-h-72 overflow-y-auto rounded-field border border-line bg-surface p-1">
          {groups.map((g) => (
            <Fragment key={g}>
              {GROUPS[g] && (
                <li role="presentation" className="flex items-baseline justify-between gap-2 px-2.5 pb-0.5 pt-1.5 text-xs text-dim" data-testid={`${testId}-group-${g}`} data-off={offCompany(g) || undefined}>
                  <span>{GROUPS[g]}</span>
                  {offCompany(g) && <Link href={`/connections?open=${g}`} target="_blank" className="font-bold text-ink underline">{ko.connections.connect}</Link>}
                </li>
              )}
              {g === "local" && missing && <li role="presentation" className="px-2.5 py-1 text-[13px]" data-testid={`${testId}-no-student`}>{missing}</li>}
              {choices.filter((c) => c.group === g).map((c) => (
                <li key={c.value}>
                  <button type="button" role="option" aria-selected={c.value === current} data-testid={`${testId}-option-${c.value}`}
                    className={`w-full rounded-field px-2.5 py-1.5 text-left text-[13.5px] hover:bg-bg ${c.value === current ? "bg-bg font-bold" : ""} ${offChoice(c.value) ? "text-dim" : ""}`}
                    onClick={() => {
                      setOpen(false);
                      onChange(c.value);
                    }}>
                    {c.label}
                  </button>
                </li>
              ))}
            </Fragment>
          ))}
        </ul>
      )}
    </div>
  );
}
