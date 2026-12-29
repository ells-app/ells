"use client";

import { useGraphStore } from "@/store/graphStore";
import { useRunStore } from "@/store/runStore";
import { useViewStore } from "@/store/viewStore";
import { ConnectionCard } from "./ConnectionCard";
import { MapHelp } from "./MapHelp";
import { RunSummaryPanel } from "./RunSummaryPanel";
import { StationCard } from "./StationCard";
import { useStartScreen } from "./useStartScreen";
import { ko } from "../copy/ko";

const card = "shrink-0 rounded-panel bg-surface px-[22px] py-5";

/** 실행 요약 of the run on the canvas (only for runs that have items or export files). */
function CurrentRunSummary() {
  const items = useRunStore((s) => s.items);
  const exports = useRunStore((s) => s.exports);
  const info = useRunStore((s) => s.info);
  if (!info || (!items.length && !exports.length)) return null;
  return (
    <div className={card}>
      <RunSummaryPanel items={items} exports={exports}
        totals={{ calls: info.calls, tokensIn: info.tokens_in ?? 0, tokensOut: info.tokens_out ?? 0, costUsd: info.cost_usd ?? 0 }} />
    </div>
  );
}

/** How lines are drawn (there is one way) and how a dragged station lands; the map's key folds under it. */
function LineOptions() {
  const align = useViewStore((s) => s.align);
  const grid = useViewStore((s) => s.grid);
  const set = useViewStore((s) => s.set);
  const row = "flex min-h-10 cursor-pointer items-center gap-2.5";
  return (
    <div className={card}>
      <h2 className="panel-title mb-1.5">{ko.inspector.lineOptions}</h2>
      <label className={row}><input type="radio" className="size-[18px] accent-ink" checked readOnly />{ko.inspector.lineOptions2}</label>
      <label className={row}><input type="checkbox" className="size-[18px] accent-ink" checked={align} data-testid="opt-align" onChange={(e) => set({ align: e.target.checked })} />{ko.inspector.lineOptions3}</label>
      <label className={row}><input type="checkbox" className="size-[18px] accent-ink" checked={grid} data-testid="opt-grid" onChange={(e) => set({ grid: e.target.checked })} />{ko.inspector.lineOptions4}</label>
      <div className="mt-2">
        <MapHelp />
      </div>
    </div>
  );
}

/** The right column: a few floating cards about whatever is selected. Everything else is in the station editor. */
export function Inspector() {
  // Each selector returns an existing object (or undefined), so typing in a card
  // re-renders only this column and the node being edited.
  const node = useGraphStore((s) => {
    const picked = s.nodes.filter((n) => n.selected);
    return picked.length === 1 && !s.edges.some((e) => e.selected) ? picked[0] : undefined;
  });
  const edge = useGraphStore((s) => {
    const picked = s.edges.filter((e) => e.selected);
    return picked.length === 1 && !s.nodes.some((n) => n.selected) ? picked[0] : undefined;
  });

  const wide = useViewStore((s) => s.editing !== null);
  const looking = useViewStore((s) => s.view === "map");
  // No station yet, nothing to set here.
  const starting = useStartScreen();
  if (starting) return null;
  if (wide) return <aside className="w-80 shrink-0" aria-hidden />;

  return (
    <aside className="flex w-80 shrink-0 flex-col gap-4 overflow-y-auto bg-bg p-4 text-sm" data-testid="side-cards">
      {!looking && node && <StationCard key={node.id} node={node} />}
      {!looking && edge && <ConnectionCard key={edge.id} edge={edge} />}
      {(looking || (!node && !edge)) && <CurrentRunSummary />}
      {looking ? <div className={card}><MapHelp /></div> : <LineOptions />}
      <p className="shrink-0 rounded-panel bg-tint-pass text-on-tint-pass px-[22px] py-[18px] text-[13px] leading-relaxed">
        {looking ? ko.inspector.inspector : ko.inspector.inspector2}
      </p>
    </aside>
  );
}
