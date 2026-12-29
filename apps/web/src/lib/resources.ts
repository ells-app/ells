/** How the memory gauge reads the engine's `/resources` answer. Pure: no React, no network. */

import type { ResourcesOut } from "./convert";
import { fmtMb } from "./format";
import { tx } from "../copy";

export type Gauge = {
  /** Memory counted against the budget: what is loaded now, or what the running calls will need if that is more. */
  usedMb: number;
  budgetMb: number | null;
  /** 0..1+ of the budget (above 1: over budget). null when there is no budget to compare with. */
  ratio: number | null;
  tone: "ok" | "warn" | "danger" | "muted";
  label: string;
  title: string;
};

const SOURCE_LABEL: Record<string, string> = {
  nvidia_smi: tx.resources.sourceLabelNvidia,
  ollama_ps: tx.resources.sourceLabelOllamaPs,
  manual: tx.resources.sourceLabelManual,
};

export function readGauge(raw: ResourcesOut): Gauge {
  const r = { ...raw, loaded: raw.loaded ?? [], active: raw.active ?? [] };
  const used = Math.max(r.used_mb ?? 0, r.scheduled_mb ?? 0);
  const budget = r.budget_mb ?? null;
  const ratio = budget && budget > 0 ? used / budget : null;
  const tone: Gauge["tone"] = ratio === null ? "muted" : ratio > 1 ? "danger" : ratio > 0.8 ? "warn" : "ok";
  const label = budget === null ? `VRAM ${fmtMb(used)}` : `VRAM ${fmtMb(used)} / ${fmtMb(budget)}`;
  const lines = [
    r.total_mb != null ? tx.resources.readGauge(fmtMb(r.total_mb), SOURCE_LABEL[r.total_source] ?? r.total_source, Math.round(r.budget_ratio * 100), fmtMb(budget)) : tx.resources.readGauge2,
    r.used_source ? tx.resources.readGauge3(fmtMb(used), SOURCE_LABEL[r.used_source] ?? r.used_source) : tx.resources.readGauge4,
    r.loaded.length ? tx.resources.readGauge5(r.loaded.map((m) => `${m.name} ${fmtMb(m.size_mb)}`).join(", ")) : tx.resources.readGauge6,
    tx.resources.readGauge8(r.active.length, r.max_concurrent, r.waiting ? tx.resources.readGauge7(r.waiting) : ""),
    r.note,
  ];
  return { usedMb: used, budgetMb: budget, ratio, tone, label, title: lines.join("\n") };
}