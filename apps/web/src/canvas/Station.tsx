"use client";

import { Handle, Position } from "@xyflow/react";
import type { CSSProperties, ReactNode } from "react";
import { NODE_HEIGHT, NODE_WIDTH, STATION_Y } from "@/lib/catalog";
import { LABEL_WIDTH } from "@/lib/map";
import { CARD, type CardLevel } from "@/lib/cards";
import type { Side } from "@/lib/route";
import type { NodeStatus } from "@/lib/runEvents";
import type { ZoomLevel } from "@/lib/zoom";

import { shortLabel } from "@/lib/labels";
import { portName } from "@/lib/names";
import { ko } from "../copy/ko";
/** How a station is drawn for a run state (design system section 4): shape and words, never a status colour. */
export type StationState = "plain" | "ahead" | "done" | "running" | "waiting" | "skipped" | "failed";

export function stationState(status: NodeStatus, hasRun: boolean): StationState {
  if (!hasRun) return "plain";
  if (status === "completed" || status === "reused") return "done";
  if (status === "running") return "running";
  if (status === "skipped") return "skipped";
  if (status === "failed" || status === "rejected") return "failed";
  return status === "pending" ? "ahead" : "waiting";
}

type Props = {
  kind: string;
  label: string;
  color: string;
  side: Side;
  terminal: boolean;
  state: StationState;
  selected: boolean;
  connectable: boolean;
  hasInput: boolean;
  ghost?: "added" | "removed" | "updated";
  mark?: ReactNode;
  level?: ZoomLevel;
  pinned?: boolean;
  /** Set in the editor: the station is a card of fixed size that says more or less with the zoom. */
  card?: { level: CardLevel; onAdd?: () => void; who: string; memo?: string; about: ReactNode; receives: string[]; sends: string[]; progress?: string | null; running?: boolean; warning?: ReactNode; need?: string; onLink?: (at: { x: number; y: number }) => void; droppable?: boolean };
  /** The lines under the name. */
  children?: ReactNode;
};

function shape(kind: string, color: string, state: StationState): CSSProperties {
  if (state === "running") return { width: 36, height: 36, borderRadius: 18, background: "var(--color-ink)", border: "4px solid var(--color-surface)" };
  const size = kind === "human" ? 26 : 27;
  const border = state === "ahead" ? "var(--color-outer)" : state === "failed" || state === "waiting" ? "var(--color-ink)" : color;
  return {
    width: size,
    height: size,
    borderRadius: kind === "human" ? 4 : size / 2,
    background: "var(--color-surface)",
    border: `5px ${state === "skipped" ? "dotted" : "solid"} ${border}`,
  };
}

const PLACE: Record<Side, CSSProperties> = {
  below: { top: STATION_Y + 18, left: (NODE_WIDTH - LABEL_WIDTH) / 2, width: LABEL_WIDTH, textAlign: "center", transformOrigin: "50% 0" },
  above: { bottom: NODE_HEIGHT - STATION_Y + 18, left: (NODE_WIDTH - LABEL_WIDTH) / 2, width: LABEL_WIDTH, textAlign: "center", transformOrigin: "50% 100%" },
  right: { top: STATION_Y - 18, left: NODE_WIDTH / 2 + 22, width: LABEL_WIDTH, textAlign: "left", transformOrigin: "0 18px" },
  left: { top: STATION_Y - 18, right: NODE_WIDTH / 2 + 22, width: LABEL_WIDTH, textAlign: "right", transformOrigin: "100% 18px" },
  "below-right": { top: STATION_Y + 18, left: NODE_WIDTH / 2 + 6, width: LABEL_WIDTH, textAlign: "left", transformOrigin: "0 0" },
  "below-left": { top: STATION_Y + 18, right: NODE_WIDTH / 2 + 6, width: LABEL_WIDTH, textAlign: "right", transformOrigin: "100% 0" },
  "above-right": { bottom: NODE_HEIGHT - STATION_Y + 18, left: NODE_WIDTH / 2 + 6, width: LABEL_WIDTH, textAlign: "left", transformOrigin: "0 100%" },
  "above-left": { bottom: NODE_HEIGHT - STATION_Y + 18, right: NODE_WIDTH / 2 + 6, width: LABEL_WIDTH, textAlign: "right", transformOrigin: "100% 100%" },
};

/** A stop on the map: the mark, its name and up to a couple of short lines, on the side lines leave free. */
export function Station({ kind, label, color, side, terminal, state, selected, connectable, hasInput, ghost, mark, level = "mid", pinned, card, children }: Props) {
  const spot = { left: NODE_WIDTH / 2, top: STATION_Y };
  if (card) {
    // The card view: the station sits on the card's left edge, where the line comes in.
    return (
      <div className={`relative ${ghost === "removed" ? "opacity-35" : ""}`} style={CARD}>
        <div data-testid="station-card" data-level={card.level} className={`h-full overflow-hidden rounded-[14px] bg-surface ${selected || state === "running" || card.droppable ? "border-2 border-ink" : "border border-line"}`}>
          {card.level === "full" ? (
            <div className="flex h-full flex-col pb-3 pl-[22px] pr-4 pt-3.5">
              <div className="flex items-baseline gap-2">
                <div className={`min-w-0 flex-1 truncate text-base font-black ${state === "skipped" ? "line-through" : ""}`} title={label}>{label || ko.station.station}{mark}</div>
                {card.progress && <span className={`max-w-[55%] shrink-0 truncate text-xs ${card.running ? "font-bold" : "text-dim"}`} title={card.progress} data-testid="card-state">{card.progress}</span>}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-dim">
                <span className="min-w-0 truncate">{card.who}</span>
                {card.warning}
              </div>
              {/* A memo (why this station is here) takes the first line; what it is told to do keeps the second. */}
              {card.memo && <p className="mt-2 truncate text-[13px] font-bold leading-[20px]" title={card.memo} data-testid="card-memo">{card.memo}</p>}
              {(!card.memo || card.about !== card.memo) && (
                <p className={`text-[13px] leading-[20px] [overflow-wrap:anywhere] ${card.memo ? "line-clamp-1 text-dim" : "mt-2 line-clamp-2"}`}>{card.about}</p>
              )}
              <div className="mt-2.5 flex max-h-[46px] flex-wrap items-center gap-1 overflow-hidden text-xs text-dim">
                {card.receives.length > 0 && <span>{ko.station.station2}</span>}
                {card.receives.map((n) => <span key={n} className="chip-in" title={n}>{portName(n)}</span>)}
                {card.sends.length > 0 && <span className={card.receives.length ? "ml-1.5" : ""}>{ko.station.station3}</span>}
                {card.sends.map((n) => <span key={n} className="chip-out" title={n}>{portName(n)}</span>)}
              </div>
            </div>
          ) : (
            // Drawn at the screen's size, not the canvas's: the box shrinks, the words do not.
            <div className="flex flex-col justify-center overflow-hidden px-2 leading-[17px]"
              style={{ width: "calc(100% / var(--label-scale, 1))", height: "calc(100% / var(--label-scale, 1))", scale: "var(--label-scale, 1)", transformOrigin: "0 0" }}>
              <div className={`truncate text-[13px] ${state === "running" ? "font-black" : "font-bold"} ${state === "skipped" ? "line-through" : ""} ${card.level === "name" ? "text-center" : "pl-2"}`} title={label}>
                {card.warning && card.level === "name" ? "△ " : ""}{label || ko.station.station}
              </div>
              {card.level === "brief" && (
                <div className={`truncate pl-2 text-xs ${card.running ? "font-bold" : "text-dim"}`} data-testid="card-state">
                  {card.warning ? "△ " : ""}{card.progress ?? card.need ?? card.who}
                </div>
              )}
            </div>
          )}
        </div>
        {card.onAdd && (
          // Outside the card, with no gap, so the pointer can travel to it; kept at its size on screen.
          <div className={`station-add nodrag nopan absolute left-full top-1/2 flex h-10 w-9 -translate-y-1/2 items-center justify-end ${selected ? "" : "opacity-0"}`}
            style={{ scale: "var(--label-scale, 1)", transformOrigin: "0 50%" }}>
            <button type="button" data-testid="card-add" aria-label={ko.station.stationAriaLabel2(label || ko.station.stationAriaLabel)} title={ko.station.stationTitle}
              className="flex size-6 items-center justify-center rounded-full border-2 border-ink bg-surface text-base font-black leading-none hover:bg-ink hover:text-on-ink"
              onClick={(e) => { e.stopPropagation(); card.onAdd!(); }} onDoubleClick={(e) => e.stopPropagation()}>
              +
            </button>
          </div>
        )}
        <span aria-hidden data-state={state} data-shape={kind === "human" ? "square" : "circle"} className="absolute -translate-x-1/2 -translate-y-1/2"
          style={{ left: 0, top: "50%", ...shape(kind, color, state), ...(selected || state === "running" ? { background: "var(--color-ink)", border: "4px solid var(--color-surface)", boxShadow: "0 0 0 2px var(--color-ink)" } : {}) }} />
        {pinned && <span className="absolute -top-1.5 right-2 size-3 rounded-full bg-ink" data-testid="pin-mark" title={ko.station.stationTitle2} />}
        {hasInput && <Handle type="target" position={Position.Left} isConnectable={connectable} className="station-handle" style={{ left: -16, top: "50%" }} />}
        {/* The outgoing dot is always there: drag it onto a card, or press it and then press a card. "+" sits just outside it. */}
        <Handle type="source" position={Position.Right} isConnectable={connectable} data-testid="card-out" className={connectable ? "station-handle card-out nodrag" : "station-handle"}
          style={{ left: CARD.width, right: "auto", top: "50%", transform: "translate(-50%, -50%)", borderColor: color }}
          onClick={(e) => { e.stopPropagation(); card.onLink?.({ x: e.clientX, y: e.clientY }); }} />
      </div>
    );
  }
  return (
    <div className={`relative ${ghost === "removed" ? "opacity-35" : ""}`} style={{ width: NODE_WIDTH, height: NODE_HEIGHT }}>
        <>
      {(selected || ghost === "added" || ghost === "updated") && (
            <span aria-hidden className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 ${selected ? "border-ink" : "border-dashed border-ink"}`}
              style={{ ...spot, width: 46, height: 46 }} />
          )}
          {terminal && <span aria-hidden className="absolute -translate-y-1/2 rounded-full" style={{ left: NODE_WIDTH / 2 + 18, top: STATION_Y, width: 6, height: 26, background: color }} />}
          <span aria-hidden data-shape={kind === "human" ? "square" : "circle"} data-state={state} className="absolute -translate-x-1/2 -translate-y-1/2"
            style={{ ...spot, ...shape(kind, color, state), scale: selected ? "1.2" : undefined }} />
          <div data-keep={selected || state === "running" || undefined} className={`station-label absolute leading-[18px] ${level === "far" ? "station-far" : ""}`} style={{ ...PLACE[side], scale: "var(--label-scale, 1)" }}>
            <div className={`line-clamp-2 break-keep text-[13px] [overflow-wrap:anywhere] ${state === "running" ? "font-black" : "font-bold"} ${state === "skipped" ? "line-through" : ""}`} title={label}>
              {/* Read-only maps (run record, previews) use the short name; the full one is on hover. */}
              {(connectable ? label : shortLabel(label)) || ko.station.station}
              {mark}
            </div>
            {children}
          </div>
        </>
      {pinned && (
        <svg width="14" height="18" viewBox="0 0 14 18" role="img" aria-label={ko.station.stationTitle2} data-testid="pin-mark" className="absolute"
          style={{ left: NODE_WIDTH / 2 - 26, top: STATION_Y - 28 }}>
          <circle cx="7" cy="7" r="6" fill="var(--color-ink)" />
          <line x1="7" y1="12" x2="7" y2="18" stroke="var(--color-ink)" strokeWidth="2" />
        </svg>
      )}
      {hasInput && <Handle type="target" position={Position.Left} isConnectable={connectable} className="station-handle" style={{ left: NODE_WIDTH / 2 - 16, top: STATION_Y }} />}
      <Handle type="source" position={Position.Right} isConnectable={connectable} className="station-handle" style={{ left: NODE_WIDTH / 2 + 16, right: "auto", top: STATION_Y }} />
    </div>
  );
}
