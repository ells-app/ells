"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { ResourcesOut } from "@/lib/convert";
import { connectedAi } from "@/lib/ai";
import { fmtClock, fmtMb } from "@/lib/format";
import { readGauge } from "@/lib/resources";
import { useRunStore } from "@/store/runStore";
import { Dot } from "./HeaderStatus";
import { Modal } from "./Modal";
import { ko } from "../copy/ko";

export type Check = { key: "ollama" | "claude" | "gpu" | "disk"; name: string; ok: boolean; value: string; how: string; help: string };

const LOW_DISK_GB = 20;

/** What this PC has for a run: each with what is wrong and how to fix it. Read on open and every 30 seconds. */
export function useChecks(tick: number, quotaUntil: string | null | undefined, first: boolean): Check[] {
  const runners = useRunStore((s) => s.runners);
  const [res, setRes] = useState<ResourcesOut | null>(null);
  const [disk, setDisk] = useState<number | null>(null);
  useEffect(() => {
    api.getResources().then(setRes).catch(() => undefined);
    api.homePc().then((p) => setDisk(p.disk_free_gb)).catch(() => undefined);
  }, [tick]);

  const out: Check[] = [];
  const ai = runners ? connectedAi(runners) : null;
  const ollama = runners?.find((r) => r.name === "ollama");
  const claudeCheck: Check | null = runners ? {
    key: "claude", name: ko.home.aiCheck, ok: Boolean(ai) && quotaUntil === undefined,
    value: !ai ? ko.ai.none : quotaUntil !== undefined ? ko.home.quotaCell(quotaUntil ? fmtClock(quotaUntil) : "") : ko.ai.connected(ai),
    how: ai ? "" : ko.home.howAi, help: ko.home.helpAi,
  } : null;
  const ollamaCheck: Check | null = ollama ? {
    key: "ollama", name: "Ollama", ok: ollama.available,
    value: ollama.available ? ko.home.ollamaCell(ollama.models?.length ?? 0) : ko.home.off,
    how: ollama.available ? "" : ko.home.howOllama, help: ko.home.helpOllama,
  } : null;
  out.push(...(first ? [claudeCheck, ollamaCheck] : [ollamaCheck, claudeCheck]).filter((c) => c !== null));
  if (res) {
    const g = readGauge(res);
    const known = g.budgetMb !== null;
    out.push({
      key: "gpu", name: ko.home.gpu, ok: known && (g.ratio ?? 0) <= 0.8,
      value: !known ? ko.home.gpuUnknown : first ? ko.home.gpuFree(fmtMb(Math.max(0, g.budgetMb! - g.usedMb))) : ko.home.gpuUsed(fmtMb(g.budgetMb!), fmtMb(g.usedMb)),
      how: known ? "" : ko.home.howGpu, help: ko.home.helpGpu,
    });
  }
  if (disk !== null && !first) {
    out.push({ key: "disk", name: ko.home.disk, ok: disk >= LOW_DISK_GB, value: ko.home.diskFree(Math.round(disk)), how: disk >= LOW_DISK_GB ? "" : ko.home.howDisk, help: ko.home.helpDisk });
  }
  return out;
}

export function useHelp() {
  const [help, setHelp] = useState<Check | null>(null);
  const dialog = help && (
    <Modal title={help.help} onClose={() => setHelp(null)} testId="help-dialog">
      {help.key === "claude" && <Link href="/connections" className="btn-secondary">{ko.connections.connect}</Link>}
      {help.key === "gpu" && <Link href="/settings" className="btn-secondary">{ko.home.helpSettings}</Link>}
      <button type="button" className="btn-primary" onClick={() => setHelp(null)}>{ko.home.helpClose}</button>
    </Modal>
  );
  return { show: setHelp, dialog };
}

export function PcStatus({ checks }: { checks: Check[] }) {
  const help = useHelp();
  return (
    <section id="pc" className="card relative grid grid-cols-[150px_repeat(4,minmax(0,1fr))] items-center px-1.5 pb-4 pt-7" data-testid="home-pc">
      <h2 className="pl-5 text-[15px] font-bold">{ko.home.pcTitle}</h2>
      {checks.map((c) => (
        <div key={c.key} className="flex flex-col gap-1 border-l border-line px-5" data-testid={`pc-${c.key}`} data-ok={String(c.ok)}>
          <span className="flex items-center gap-2 text-[13px] text-dim">{(c.key !== "disk" || !c.ok) && <Dot ok={c.ok} />}{c.name}</span>
          <span className="text-[14.5px] font-medium">{c.value}</span>
          {c.how && <button type="button" className="self-start text-[13px] underline" data-testid={`how-${c.key}`} onClick={() => help.show(c)}>{c.how}</button>}
        </div>
      ))}
      <Link href="/connections" className="absolute right-4 top-2 text-[13px] underline" data-testid="manage-connections">{ko.connections.manage}</Link>
      {help.dialog}
    </section>
  );
}
