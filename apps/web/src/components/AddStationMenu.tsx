"use client";

import { useState } from "react";
import { STAGE_KINDS } from "@/lib/convert";
import { useGraphStore } from "@/store/graphStore";
import { searchStations, STATION_GROUPS } from "@/lib/addStation";
import { PALETTE, type PaletteEntry } from "@/lib/catalog";
import { useRunStore } from "@/store/runStore";
import { ko } from "../copy/ko";

/** Entry -> engine runner name (only these have a health state). */
const RUNNER_OF: Record<string, string> = { claude: "claude_code", ollama: "ollama", mock: "mock", gpt: "api", gemini: "api" };

/** Says so only when a runner does not answer (the reason on hover); silent when all is well. */
function RunnerState({ entryId }: { entryId: string }) {
  const name = RUNNER_OF[entryId];
  const status = useRunStore((s) => s.runners?.find((r) => r.name === name));
  const asked = useRunStore((s) => s.runners !== null);
  if (!name) return null;
  const provider = PALETTE.find((p) => p.id === entryId)?.provider;
  const keyOk = !provider || status?.providers?.[provider] === true;
  const on = Boolean(status?.available) && keyOk;
  return (
    <span className="text-xs text-dim" data-testid={`runner-dot-${entryId}`} data-available={on} title={status?.message || status?.version || undefined}>
      {!asked ? ko.addStationMenu.runnerState : on ? "" : keyOk ? ko.addStationMenu.runnerState2 : ""}
    </span>
  );
}

/** The reason an entry cannot be used right now: fixed (not built yet) or a missing API key. */
function useDisabledReason(entry: PaletteEntry): string | undefined {
  const status = useRunStore((s) => s.runners?.find((r) => r.name === "api"));
  const asked = useRunStore((s) => s.runners !== null);
  if (entry.disabledReason) return entry.disabledReason;
  if (!entry.provider) return undefined;
  if (!asked) return ko.addStationMenu.useDisabledReason;
  return status?.providers?.[entry.provider] ? undefined : ko.addStationMenu.useDisabledReason2;
}

function Item({ entry, onPick }: { entry: PaletteEntry; onPick: (entry: PaletteEntry) => void }) {
  const reason = useDisabledReason(entry);
  return (
    <button type="button" disabled={Boolean(reason)} title={reason} data-testid={`add-${entry.id}`} onClick={() => onPick(entry)}
      className="flex w-full items-center gap-2 rounded-field px-2 py-1.5 text-left text-sm enabled:hover:bg-bg disabled:opacity-45">
      <span className="flex-1">{entry.title}</span>
      {reason ? <span className="text-xs text-dim">{reason}</span> : <RunnerState entryId={entry.id} />}
    </button>
  );
}

export const ADD_MENU = { width: 280, height: 380 };

/** The list at a point of the canvas: type to narrow it, Enter takes the first one. */
export function AddStationMenu({ left, top, onPick, onClose }: { left: number; top: number; onPick: (entry: PaletteEntry) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  // The learning stations are folded away unless this graph already trains something.
  const training = useGraphStore((s) => s.nodes.some((n) => n.data.kind === "dataset" || n.data.kind === "export" || STAGE_KINDS.includes(n.data.kind)));
  const [unfolded, setUnfolded] = useState(false);
  const found = searchStations(query);
  const api = useRunStore((s) => s.runners?.find((r) => r.name === "api"));
  const usable = (p: PaletteEntry) => !p.disabledReason && (!p.provider || api?.providers?.[p.provider] === true);
  return (
    <>
      <button type="button" aria-label={ko.addStationMenu.addStationMenuAriaLabel} tabIndex={-1} className="absolute inset-0 z-10 cursor-default" onClick={onClose} />
      <div role="dialog" aria-label={ko.addStationMenu.addStationMenuAriaLabel2} data-testid="add-menu" className="absolute z-20 flex flex-col rounded-panel border border-line bg-surface p-2 shadow-lg"
        style={{ left, top, width: ADD_MENU.width, maxHeight: ADD_MENU.height }}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          e.stopPropagation(); // Delete in the search box must not delete the selected station
        }}>
        <input autoFocus className="field shrink-0" placeholder={ko.addStationMenu.addStationMenuPlaceholder} aria-label={ko.addStationMenu.addStationMenuPlaceholder} data-testid="add-search" value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            const first = found.find(usable);
            if (e.key === "Enter" && !e.nativeEvent.isComposing && first) onPick(first);
          }} />
        <div className="mt-1 min-h-0 overflow-y-auto">
          {STATION_GROUPS.map(([group, title, note]) => {
            const items = found.filter((p) => p.group === group);
            if (!items.length) return null;
            return (
              <section key={group} className="mt-1.5">
                {group === "stage" && !training && !query ? (
                  <button type="button" className="w-full px-2 py-1 text-left text-xs font-bold text-dim hover:text-ink" aria-expanded={unfolded} data-testid="learning-group" onClick={() => setUnfolded(!unfolded)}>
                    {unfolded ? "▾" : "▸"} {title}
                  </button>
                ) : <h3 className="px-2 py-1 text-xs font-bold text-dim">{title}</h3>}
                {(group !== "stage" || training || query || unfolded) && (
                  <>
                    {items.map((p) => <Item key={p.id} entry={p} onPick={onPick} />)}
                    {note && <p className="px-2 pt-1 text-xs leading-relaxed text-dim">{note}</p>}
                  </>
                )}
              </section>
            );
          })}
          {!found.length && <p className="p-2 text-sm text-dim">{ko.addStationMenu.addStationMenu}</p>}
        </div>
      </div>
    </>
  );
}
