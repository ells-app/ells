"use client";

import { useEffect, useMemo, useState } from "react";
import { groupColors, NO_GROUP_COLOR } from "@/lib/map";
import { inputAliases, portLabels, portName } from "@/lib/names";
import { toward } from "@/lib/sentence";
import { carried, conditionCard, outputFields } from "@/lib/stationCards";
import { lineOrder } from "@/lib/strip";
import { useGraphStore } from "@/store/graphStore";
import { useViewStore } from "@/store/viewStore";
import { EdgeInspector } from "./EdgeInspector";
import { LineStrip } from "./LineStrip";
import { ItemIssues } from "./ItemIssues";
import { LastRun } from "./LastRun";
import { NodeInspector, RemovableField } from "./NodeInspector";
import { StationMemo } from "./StationDisplay";
import { StationSession } from "./StationSession";
import { ko } from "../copy/ko";

/**
 * One station, opened wide (double-click on the map): where it is on the line, what comes in, what it does and what
 * goes out. Every field saves the same way as the side panel (into the graph; "저장" makes a version).
 */
export function StationEditor() {
  const id = useViewStore((s) => s.editing);
  const open = useViewStore((s) => s.open);
  const nodes = useGraphStore((s) => s.nodes);
  const edges = useGraphStore((s) => s.edges);
  const setLabel = useGraphStore((s) => s.setNodeLabel);
  const graphName = useGraphStore((s) => s.name);
  const node = nodes.find((n) => n.id === id);

  useEffect(() => {
    if (!id) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && open(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [id, open]);

  const stops = useMemo(() => {
    const colors = groupColors(nodes);
    const here = nodes.find((n) => n.id === id)?.data.group ?? "";
    // Only the section of the station being edited is painted; the rest of the line is grey.
    return lineOrder(nodes, edges).map((n) => ({
      id: n.id, label: n.data.label, kind: n.data.kind, color: (n.data.group && colors.get(n.data.group)) || NO_GROUP_COLOR,
      state: (n.data.group ?? "") === here ? ("done" as const) : ("ahead" as const),
    }));
  }, [nodes, edges, id]);

  const [shown, setShown] = useState<string | null>(null);
  const colorOf = (other: string) => stops.find((s) => s.id === other)?.color ?? NO_GROUP_COLOR;

  if (!node) return null;
  const incoming = edges.filter((e) => e.target === node.id);
  const outgoing = edges.filter((e) => e.source === node.id);
  const nodeOf = (other: string) => nodes.find((n) => n.id === other);
  const name = (other: string) => nodeOf(other)?.data.label || ko.stationEditor.stationEditor;
  const session = node.data.kind === "session";
  const fields = outputFields(node.data.config);
  const key = (e: (typeof edges)[number]) => String(e.data?.config.as || e.source); // what the engine calls this value
  const rows = incoming.map((e) => ({ name: key(e), source: name(e.source) }));
  const labels = portLabels(rows);
  const aliases = inputAliases(rows);
  const inputName = (e: (typeof edges)[number]) => labels.get(key(e)) ?? name(e.source);
  // As in "넣을 값": the screen name when it stands for this connection, otherwise the input name.
  const written = (e: (typeof edges)[number]) => (aliases.get(inputName(e)) === key(e) ? inputName(e) : key(e));
  const holding = (e: (typeof edges)[number]) => {
    if (e.data?.config.mode === "field") return ko.stationEditor.stationEditor2(portName(String(e.data.config.field)));
    if (e.data?.config.mode === "file") return ko.stationEditor.stationEditor3;
    return nodeOf(e.source)?.data.kind === "dataset" ? ko.stationEditor.stationEditor4(inputName(e)) : ko.stationEditor.stationEditor5;
  };
  const conditions = outgoing.flatMap((e) => {
    const card = conditionCard(e, node.data.label, name(e.target));
    return card ? [{ edge: e, ...card }] : [];
  });

  /** A card of the right column: a click opens the connection's settings under it. */
  const card = (key: string, edge: (typeof edges)[number], title: string, body: string, testId: string) => (
    <div key={key} className="mt-2 rounded-xl border-l-[5px] bg-surface" style={{ borderLeftColor: colorOf(node.id) }}>
      <button type="button" className="flex w-full items-start gap-2 px-3.5 py-3 text-left" aria-expanded={shown === key} data-testid={testId}
        onClick={() => setShown(shown === key ? null : key)}>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold leading-normal">{title}</span>
          <span className="mt-0.5 block text-[12.5px] leading-normal text-dim">{body}</span>
        </span>
        <span aria-hidden className="text-dim">{shown === key ? "▴" : "▾"}</span>
      </button>
      {shown === key && (
        <div className="border-t border-line px-3.5 py-3">
          <button type="button" className="mb-2 text-xs underline" onClick={() => open(edge.target)}>{ko.stationEditor.stationEditor6(name(edge.target))}</button>
          <EdgeInspector edge={edge} />
        </div>
      )}
    </div>
  );
  const heading = "text-[13px] font-bold text-dim";
  const mark = <span aria-hidden className={`size-[22px] shrink-0 border-[5px] bg-surface ${node.data.kind === "human" ? "rounded" : "rounded-full"}`} style={{ borderColor: colorOf(node.id) }} />;

  return (
    <div className="absolute inset-0 z-20 overflow-y-auto bg-bg" role="dialog" aria-modal="true" aria-label={ko.stationEditor.stationEditorAriaLabel(node.data.label)} data-testid="station-editor">
      <div className="px-12 pt-4">
        <button type="button" className="text-sm text-dim hover:text-ink" data-testid="station-back" autoFocus onClick={() => open(null)}>‹ {graphName}</button>
        <div className="mt-2.5 max-w-[820px]">
          <LineStrip stops={stops} current={node.id} onPick={open} testId="station-strip" quiet />
        </div>
      </div>
      <div className="grid grid-cols-[minmax(200px,260px)_minmax(0,1fr)_minmax(200px,260px)] items-start gap-5 px-12 pb-8 pt-4">
        <aside data-testid="station-incoming">
          <h2 className={heading}>{ko.stationEditor.stationEditor7}</h2>
          {incoming.length === 0 && <p className="mt-2 text-[13.5px] text-dim">{ko.stationEditor.stationEditor8}</p>}
          {incoming.map((e) => (
            <div key={e.id} className="mt-2 rounded-xl border-l-[5px] bg-surface px-3.5 py-3" style={{ borderLeftColor: colorOf(e.source) }}>
              <div className="text-sm font-bold">
                {`{${written(e)}}`}
              </div>
              <p className="mt-0.5 text-[12.5px] leading-normal text-dim">
                <button type="button" className="hover:underline" onClick={() => open(e.source)}>{name(e.source)}</button>{ko.stationEditor.stationEditor9(holding(e))}
              </p>
            </div>
          ))}
          {session && incoming.length > 0 && (
            <p className="mt-5 text-[12.5px] leading-relaxed text-dim">{ko.stationEditor.stationEditor10}</p>
          )}
        </aside>

        <main className="min-w-0 rounded-2xl bg-surface px-7 py-6">
          <div className="mb-3.5 flex items-center gap-3">
            {mark}
            <input aria-label={ko.stationEditor.stationEditorAriaLabel2} data-testid="station-label" value={node.data.label} placeholder={ko.stationEditor.stationEditorPlaceholder} onChange={(e) => setLabel(node.id, e.target.value)}
              className="min-h-11 min-w-0 flex-1 rounded-field bg-transparent px-1 text-2xl font-black hover:bg-bg focus:bg-bg" />
          </div>
          <ItemIssues nodeId={node.id} className="mb-4" />
          {session ? <StationSession key={node.id} node={node} /> : <NodeInspector node={node} titled />}
          <StationMemo node={node} />
          {session && <div className="mt-3"><RemovableField node={node} /></div>}
          <LastRun nodeId={node.id} />
        </main>

        <aside data-testid="station-outgoing">
          <h2 className={heading}>{ko.stationEditor.stationEditor11}</h2>
          {outgoing.length === 0 && <p className="mt-2 text-[13.5px] text-dim">{ko.stationEditor.stationEditor12}</p>}
          {outgoing.map((e) => card(`out-${e.id}`, e, `${toward(name(e.target))}`, carried(e, fields), `out-card-${e.id}`))}
          {outgoing.length > 0 && (
            <>
              <h2 className={`${heading} mt-5`}>{ko.stationEditor.stationEditor13}</h2>
              {conditions.length === 0 && <p className="mt-2 text-[13.5px] text-dim">{ko.stationEditor.stationEditor14}</p>}
              {conditions.map((c) => card(`if-${c.edge.id}`, c.edge, c.title, c.body, `if-card-${c.edge.id}`))}
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
