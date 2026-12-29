"use client";

import Link from "next/link";
import { useEffect } from "react";
import { connectedAi } from "@/lib/ai";
import { useRunStore } from "@/store/runStore";
import { tx } from "../copy";

export const Dot = ({ ok }: { ok: boolean }) => <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: ok ? "var(--color-line-1)" : "var(--color-line-2)" }} />;

/** The two things a run needs from this PC, on every screen. A click goes to the connections screen. */
export function HeaderStatus() {
  const runners = useRunStore((s) => s.runners);
  const refresh = useRunStore((s) => s.refreshRunners);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(timer);
  }, [refresh]);
  if (!runners) return null;
  const on = (name: string) => runners.some((r) => r.name === name && r.available);
  const ai = connectedAi(runners);
  return (
    <Link href="/connections" className="flex shrink-0 items-center gap-3 whitespace-nowrap text-[13px] text-dim hover:text-ink" data-testid="header-status">
      <span className="flex items-center gap-1.5"><Dot ok={on("ollama")} />{on("ollama") ? tx.home.ollamaOn : tx.home.ollamaOff}</span>
      <span className="flex items-center gap-1.5"><Dot ok={Boolean(ai)} />{ai ? tx.ai.connected(ai) : tx.ai.none}</span>
    </Link>
  );
}
