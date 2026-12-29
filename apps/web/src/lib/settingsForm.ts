/** The settings form keeps what was typed as text; this turns it into the engine's `Settings` (or says what is wrong). */

import type { Settings } from "./convert";
import { ko } from "../copy/ko";

export type SettingsDraft = {
  totalGb: string;
  budgetPercent: string;
  maxConcurrent: string;
  quotaRetryMinutes: string;
  claudeModel: string;
  ollamaModel: string;
  helperAi: string;
  backupKeep: string;
};

export const draftOf = (s: Settings): SettingsDraft => ({
  totalGb: String(Math.round((s.vram_total_mb / 1024) * 100) / 100),
  budgetPercent: String(Math.round(s.vram_budget_ratio * 100)),
  maxConcurrent: String(s.max_concurrent),
  quotaRetryMinutes: String(s.quota_retry_minutes),
  claudeModel: s.default_models?.claude_code ?? "",
  ollamaModel: s.default_models?.ollama ?? "",
  helperAi: s.helper_ai ?? "",
  backupKeep: String(s.backup_keep ?? 10),
});

export type Parsed = { ok: true; settings: Settings } | { ok: false; error: string };

/** `base` keeps the fields the form does not show (e.g. a default model of another runner). */
export function parseDraft(d: SettingsDraft, base: Settings): Parsed {
  const gb = Number(d.totalGb);
  if (!d.totalGb.trim() || !Number.isFinite(gb) || gb < 0) return { ok: false, error: ko.settingsForm.parseDraftError };
  const pct = Number(d.budgetPercent);
  if (!Number.isFinite(pct) || pct < 10 || pct > 100) return { ok: false, error: ko.settingsForm.parseDraftError2 };
  const conc = Number(d.maxConcurrent);
  if (!Number.isInteger(conc) || conc < 1 || conc > 16) return { ok: false, error: ko.settingsForm.parseDraftError3 };
  const mins = Number(d.quotaRetryMinutes);
  if (!Number.isInteger(mins) || mins < 1 || mins > 240) return { ok: false, error: ko.settingsForm.parseDraftError4 };
  const keep = Number(d.backupKeep);
  if (!Number.isInteger(keep) || keep < 1 || keep > 200) return { ok: false, error: ko.settingsForm.parseDraftError5 };
  return {
    ok: true,
    settings: {
      ...base,
      vram_total_mb: Math.round(gb * 1024),
      vram_budget_ratio: pct / 100,
      max_concurrent: conc,
      quota_retry_minutes: mins,
      backup_keep: keep,
      helper_ai: d.helperAi as Settings["helper_ai"],
      default_models: { ...base.default_models, claude_code: d.claudeModel.trim(), ollama: d.ollamaModel.trim() },
    },
  };
}