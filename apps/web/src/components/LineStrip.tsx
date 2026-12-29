"use client";

import { shortLabel } from "@/lib/labels";
import type { StationState } from "@/canvas/Station";

export type StripStop = { id: string; label: string; kind: string; color: string; state: StationState; note?: string };

/**
 * A run or a graph as one straight line. A segment is painted as far as the run got (both ends reached); `compact` is
 * the small version for list rows, without names.
 */
export function LineStrip({ stops, current, onPick, compact, testId, quiet, through }: { stops: StripStop[]; current?: string; onPick?: (id: string) => void; compact?: boolean; testId?: string; quiet?: boolean; through?: boolean }) {
  const reached = (s: StripStop) => s.state !== "ahead" && s.state !== "skipped";
  const size = compact ? 9 : 18;
  return (
    <ol className="flex w-full items-start" data-testid={testId}>
      {stops.map((s, i) => {
        const before = stops[i - 1];
        const here = current === s.id;
        // Quiet (the station editor) paints around each reached station, so a section of one station still shows.
        // `through` keeps the line unbroken past a skipped station.
        const painted = (other: StripStop | undefined) => other && (through || (reached(s) && (quiet || reached(other))));
        // As on the map, a stretch wears the colour of the station it leads into.
        const half = (other: StripStop | undefined, into: StripStop | undefined) => ({ background: other ? (painted(other) ? into!.color : "var(--color-outer)") : "transparent" });
        const dot = (
          <span aria-hidden data-state={s.state} className="relative shrink-0"
            style={{
              width: here ? size + 8 : size,
              height: here ? size + 8 : size,
              borderRadius: s.kind === "human" ? 3 : size,
              background: s.state === "running" || here ? "var(--color-ink)" : "var(--color-surface)",
              border: `${compact ? 2.5 : 4}px ${s.state === "skipped" ? "dotted" : "solid"} ${s.state === "failed" || here ? "var(--color-ink)" : reached(s) ? s.color : "var(--color-outer)"}`,
            }} />
        );
        return (
          <li key={s.id} className="flex min-w-0 flex-1 flex-col items-center" title={s.note ? `${s.label}: ${s.note}` : s.label}>
            <div className="flex w-full items-center" style={{ height: compact ? 14 : 28 }}>
              <span aria-hidden className="h-1.5 flex-1" style={{ ...half(before, s), height: compact ? 3 : 6 }} />
              {onPick ? (
                <button type="button" className="flex items-center justify-center" aria-label={s.label} aria-current={here ? "step" : undefined} onClick={() => onPick(s.id)}>{dot}</button>
              ) : dot}
              <span aria-hidden className="h-1.5 flex-1" style={{ ...half(stops[i + 1], stops[i + 1]), height: compact ? 3 : 6 }} />
            </div>
            {!compact && (
              <>
                <span className={`line-clamp-2 break-keep px-1 text-center text-xs leading-4 [overflow-wrap:anywhere] ${here ? "font-black" : quiet ? "text-dim" : "font-bold"} ${s.state === "skipped" ? "line-through" : ""}`}>{shortLabel(s.label)}</span>
                {s.note && <span className="break-keep px-1 text-center text-xs leading-4 text-dim">{s.note}</span>}
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}
