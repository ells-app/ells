"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { ResourcesOut } from "@/lib/convert";
import { readGauge } from "@/lib/resources";
import { ko } from "../copy/ko";

const BAR = { ok: "bg-ink", warn: "bg-line-2", danger: "bg-ink", muted: "bg-line" } as const;

/** Top-bar gauge of the memory local models use against the budget. Click: the settings screen. */
export function ResourceGauge() {
  const [res, setRes] = useState<ResourcesOut | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api.getResources().then((r) => alive && (setRes(r), setFailed(false))).catch(() => alive && setFailed(true));
    void load();
    const timer = setInterval(() => void load(), 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (failed || !res) return null; // no engine: the rest of the top bar already says so
  const g = readGauge(res);
  return (
    <Link href="/settings" title={g.title} data-testid="vram-gauge" aria-label={g.label}
      className="flex items-center gap-2 whitespace-nowrap rounded-field border border-line px-2.5 py-1 hover:border-ink">
      <span className="h-1.5 w-20 overflow-hidden rounded-full bg-line" aria-hidden>
        <span className={`block h-full ${BAR[g.tone]}`} style={{ width: `${Math.min(100, Math.round((g.ratio ?? 0) * 100))}%` }} data-testid="vram-bar" />
      </span>
      <span className="text-xs text-dim" data-testid="vram-label">{g.label}</span>
      {res.waiting > 0 && <span className="text-xs text-ink" data-testid="vram-waiting">{ko.resourceGauge.resourceGauge(res.waiting)}</span>}
    </Link>
  );
}