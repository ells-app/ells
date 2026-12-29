"use client";

import { AboutSection } from "./AboutSection";
import { AppHeader } from "./AppHeader";
import { useEffect, useState } from "react";
import { useRunStore } from "@/store/runStore";
import { api } from "@/lib/api";
import type { OllamaModels, ResourcesOut, Settings } from "@/lib/convert";
import { setDefaultModels } from "@/lib/defaults";
import { fmtMb } from "@/lib/format";
import { draftOf, parseDraft, type SettingsDraft } from "@/lib/settingsForm";
import { ko } from "../copy/ko";

const field = "rounded-field border border-line bg-bg px-2 py-1.5 text-sm outline-none focus:border-ink";

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-xs font-semibold text-dim">{label}</span>
      {children}
      {hint && <span className="text-xs text-dim">{hint}</span>}
    </label>
  );
}

const PROBE_LABEL: Record<string, string> = { nvidia_smi: "nvidia-smi", ollama_ps: "Ollama /api/ps", manual: ko.settingsScreen.probeLabelManual };

const HELPERS = ["claude_code", "codex", "gemini_cli", "api"] as const;

export function SettingsScreen() {
  const runners = useRunStore((s) => s.runners);
  const refreshRunners = useRunStore((s) => s.refreshRunners);
  useEffect(() => void refreshRunners(), [refreshRunners]);
  const [base, setBase] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<SettingsDraft | null>(null);
  const [res, setRes] = useState<ResourcesOut | null>(null);
  const [ollama, setOllama] = useState<OllamaModels | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    api.getSettings().then((s) => (setBase(s), setDraft(draftOf(s)))).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    api.ollamaModels().then(setOllama).catch(() => setOllama(null));
  }, []);
  useEffect(() => {
    let alive = true;
    const load = () => api.getResources().then((r) => alive && setRes(r)).catch(() => undefined);
    void load();
    const t = setInterval(() => void load(), 4000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const set = (patch: Partial<SettingsDraft>) => {
    setDraft((d) => (d ? { ...d, ...patch } : d));
    setSaved(false);
  };

  const save = async () => {
    if (!base || !draft) return;
    const parsed = parseDraft(draft, base);
    if (!parsed.ok) return setError(parsed.error);
    try {
      // The header menu may have changed the theme since this form was filled.
      const s = await api.putSettings({ ...parsed.settings, theme: (await api.getSettings()).theme });
      setBase(s);
      setDraft(draftOf(s));
      setDefaultModels(s.default_models);
      setError(null);
      setSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const installed = ollama?.models ?? [];
  return (
    <div className="flex h-full flex-col">
      <AppHeader>
        <span className="text-[13.5px] font-bold">{ko.settingsScreen.settingsScreen}</span>
      </AppHeader>
      <main className="min-h-0 flex-1 overflow-auto p-6">
        <div className="mx-auto flex max-w-3xl flex-col gap-6">
          {error && <p role="alert" className="rounded-field border border-ink bg-tint-out px-3 py-2 text-sm text-on-tint-out" data-testid="settings-error">{error}</p>}
          {!draft && !error && <p className="text-dim">{ko.settingsScreen.settingsScreen2}</p>}
          {draft && (
            <>
              <fieldset className="grid grid-cols-2 gap-4 rounded-card border border-line p-4">
                <legend className="px-1 text-xs font-semibold text-dim">{ko.settingsScreen.settingsScreen3}</legend>
                <Field label={ko.settingsScreen.settingsScreenLabel} hint={ko.settingsScreen.settingsScreenHint}>
                  <input value={draft.totalGb} onChange={(e) => set({ totalGb: e.target.value.replace(/[^\d.]/g, "") })} data-testid="total-gb" className={field} />
                </Field>
                <Field label={ko.settingsScreen.settingsScreenLabel2} hint={ko.settingsScreen.settingsScreenHint2}>
                  <input value={draft.budgetPercent} onChange={(e) => set({ budgetPercent: e.target.value.replace(/\D/g, "") })} data-testid="budget-percent" className={field} />
                </Field>
                <p className="col-span-2 text-xs text-ink" data-testid="shared-note">{ko.settingsScreen.settingsScreen4}</p>
              </fieldset>

              <fieldset className="grid grid-cols-2 gap-4 rounded-card border border-line p-4">
                <legend className="px-1 text-xs font-semibold text-dim">{ko.settingsScreen.settingsScreen5}</legend>
                <Field label={ko.settingsScreen.settingsScreenLabel3} hint={ko.settingsScreen.settingsScreenHint3}>
                  <input value={draft.maxConcurrent} onChange={(e) => set({ maxConcurrent: e.target.value.replace(/\D/g, "") })} data-testid="max-concurrent" className={field} />
                </Field>
                <Field label={ko.settingsScreen.settingsScreenLabel4} hint={ko.settingsScreen.settingsScreenHint4}>
                  <input value={draft.quotaRetryMinutes} onChange={(e) => set({ quotaRetryMinutes: e.target.value.replace(/\D/g, "") })} data-testid="quota-minutes" className={field} />
                </Field>
              </fieldset>

              <fieldset className="grid grid-cols-2 gap-4 rounded-card border border-line p-4">
                <legend className="px-1 text-xs font-semibold text-dim">{ko.settingsScreen.settingsScreen6}</legend>
                <Field label="Claude Code">
                  <input value={draft.claudeModel} onChange={(e) => set({ claudeModel: e.target.value })} list="settings-claude" data-testid="model-claude" className={field} />
                  <datalist id="settings-claude">{["sonnet", "opus", "haiku"].map((m) => <option key={m} value={m} />)}</datalist>
                </Field>
                <Field label="Ollama" hint={ollama && !ollama.available ? ko.settingsScreen.settingsScreenHint5 : undefined}>
                  <input value={draft.ollamaModel} onChange={(e) => set({ ollamaModel: e.target.value })} list="settings-ollama" placeholder={ko.settingsScreen.settingsScreenPlaceholder} data-testid="model-ollama" className={field} />
                  <datalist id="settings-ollama">{installed.map((m) => <option key={m} value={m} />)}</datalist>
                </Field>
              </fieldset>

              <fieldset className="grid grid-cols-2 gap-4 rounded-card border border-line p-4">
                <legend className="px-1 text-xs font-semibold text-dim">{ko.ai.helperTitle}</legend>
                <Field label={ko.ai.helperTitle} hint={ko.ai.helperHint}>
                  <select value={draft.helperAi} onChange={(e) => set({ helperAi: e.target.value })} data-testid="helper-ai" className={field}>
                    <option value="">{ko.ai.helperAuto}</option>
                    {HELPERS.map((name) => {
                      const on = !runners || runners.some((r) => r.name === name && r.available);
                      return <option key={name} value={name} disabled={!on}>{on ? ko.ai.runnerNames[name] : ko.ai.helperOff(ko.ai.runnerNames[name])}</option>;
                    })}
                  </select>
                </Field>
              </fieldset>

              <fieldset className="grid grid-cols-2 gap-4 rounded-card border border-line p-4">
                <legend className="px-1 text-xs font-semibold text-dim">{ko.settingsScreen.backupTitle}</legend>
                <Field label={ko.settingsScreen.backupLabel} hint={ko.settingsScreen.backupHint}>
                  <input value={draft.backupKeep} onChange={(e) => set({ backupKeep: e.target.value.replace(/\D/g, "") })} data-testid="backup-keep" className={field} />
                </Field>
              </fieldset>

              <div className="flex items-center gap-4">
                <button type="button" onClick={() => void save()} data-testid="save-settings" className="rounded-field bg-ink px-4 py-2 text-sm font-medium text-on-ink">{ko.settingsScreen.settingsScreen7}</button>
                {saved && <span className="text-sm text-ink" data-testid="settings-saved">{ko.settingsScreen.settingsScreen8}</span>}
              </div>
            </>
          )}

          <section className="rounded-card border border-line p-4" data-testid="resource-panel">
            <h2 className="mb-2 text-xs font-semibold text-dim">{ko.settingsScreen.settingsScreen9}</h2>
            {!res && <p className="text-sm text-dim">{ko.settingsScreen.settingsScreen10}</p>}
            {res && (
              <div className="flex flex-col gap-2 text-sm">
                <p>{ko.settingsScreen.settingsScreen11}{" "}<span className="">{fmtMb(res.total_mb)}</span>{ko.settingsScreen.settingsScreen12}{" "}<span className="">{fmtMb(res.budget_mb)}</span>{ko.settingsScreen.settingsScreen13}{" "}
                  <span className="">{res.used_mb == null ? ko.settingsScreen.settingsScreen14 : fmtMb(res.used_mb)}</span>{ko.settingsScreen.settingsScreen15}{" "}
                  <span className="">{(res.active ?? []).length}/{res.max_concurrent}</span>{res.waiting > 0 && <span className="text-ink">{ko.settingsScreen.settingsScreen16(res.waiting)}</span>}
                </p>
                <ul className="flex flex-col gap-1 text-xs">
                  {(res.probes ?? []).map((p) => (
                    <li key={p.name} className="flex gap-2" data-testid={`probe-${p.name}`}>
                      <span className={p.available ? "text-ink" : "text-dim"}>{p.available ? "●" : "○"}</span>
                      <span className="w-32 ">{PROBE_LABEL[p.name] ?? p.name}</span>
                      <span className="text-dim">{p.message}</span>
                    </li>
                  ))}
                </ul>
                {(res.loaded ?? []).length > 0 && (
                  <p className="text-xs text-dim">{ko.settingsScreen.settingsScreen17((res.loaded ?? []).map((m) => `${m.name} (${fmtMb(m.size_mb)})`).join(", "))}</p>
                )}
              </div>
            )}
          </section>

          <AboutSection />
        </div>
      </main>
    </div>
  );
}