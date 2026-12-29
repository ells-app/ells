"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { GraphRecord, GraphSummary, RunSummary, TemplateInfo } from "@/lib/convert";
import { fmtDay } from "@/lib/format";
import { byRecent, lastResult, openedTimes, rememberOpened, sectioned } from "@/lib/graphList";
import { headerState, toggleAll } from "@/lib/records";
import { matches } from "@/lib/runList";
import type { components } from "@/types/api";
import { STORAGE_KEY, useGraphStore } from "@/store/graphStore";
import { AppHeader } from "./AppHeader";
import { DeleteGraphs } from "./DeleteGraphs";
import { LinePicture } from "./LinePicture";
import { SelectionBar } from "./RecordActions";
import { ko } from "../copy/ko";

const item = "block w-full rounded-field px-2 py-1.5 text-left text-sm hover:bg-line";

function GraphCard({ graph, record, result, ticked, onOpen, onRename, onCopy, onArchive, onDelete }: {
  graph: GraphSummary; record?: GraphRecord; result: string; ticked?: boolean; onOpen: () => void; onRename: (name: string) => void; onCopy: () => void; onArchive: () => void; onDelete: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const save = (name: string) => {
    setEditing(false);
    if (name.trim() && name.trim() !== graph.name) onRename(name.trim());
  };
  const choosing = ticked !== undefined; // the card is then a choice, not a way in
  return (
    <li className="relative" data-testid={`graph-card-${graph.id}`}>
      <button type="button" className={`card flex h-full min-h-40 w-full flex-col gap-3 p-5 text-left hover:border-ink ${ticked ? "!border-ink" : ""}`} aria-pressed={ticked} data-testid={`graph-open-${graph.id}`} onClick={onOpen}>
        <span className="mr-10 line-clamp-2 text-[15px] font-black [overflow-wrap:anywhere]">{graph.name}</span>
        {record && <LinePicture graph={record} />}
        <span className="mt-auto flex justify-between gap-3 text-xs text-dim">
          <span>{ko.graphList.savedOn(fmtDay(graph.updated_at))}</span>
          <span data-testid="graph-result">{result}</span>
        </span>
      </button>
      {choosing ? (
        <input type="checkbox" className="pointer-events-none absolute right-5 top-5 size-4" tabIndex={-1} readOnly checked={ticked}
          aria-label={ko.records.select(graph.name)} data-testid={`tick-${graph.id}`} />
      ) : (
        <button type="button" className="btn-quiet absolute right-3 top-3 min-w-9 text-base leading-none" aria-expanded={menu} aria-label={ko.graphList.menu(graph.name)}
          data-testid={`graph-menu-${graph.id}`} onClick={() => setMenu(!menu)}>⋯</button>
      )}
      {menu && !choosing && (
        <>
          <button type="button" aria-label={ko.topBar.graphMenuAriaLabel2} className="fixed inset-0 z-10 cursor-default" onClick={() => setMenu(false)} />
          <div className="absolute right-3 top-12 z-20 w-40 rounded-card border border-line bg-surface p-1.5">
            <button type="button" className={item} data-testid="graph-archive" onClick={() => { setMenu(false); onArchive(); }}>{graph.archived ? ko.graphList.unarchive : ko.graphList.toArchive}</button>
            <button type="button" className={item} data-testid="graph-rename" onClick={() => { setMenu(false); setEditing(true); }}>{ko.graphList.rename}</button>
            <button type="button" className={item} data-testid="graph-copy" onClick={() => { setMenu(false); onCopy(); }}>{ko.graphList.copy}</button>
            <button type="button" className={item} data-testid="graph-delete" onClick={() => { setMenu(false); onDelete(); }}>{ko.graphList.remove}</button>
          </div>
        </>
      )}
      {editing && (
        <input autoFocus aria-label={ko.graphList.rename} defaultValue={graph.name} maxLength={120} data-testid="graph-rename-input"
          className="field absolute left-3 right-3 top-3 !w-auto border border-ink !bg-surface" onBlur={(e) => save(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) save(e.currentTarget.value);
            if (e.key === "Escape") setEditing(false);
          }} />
      )}
    </li>
  );
}

export function GraphsList() {
  const router = useRouter();
  const [graphs, setGraphs] = useState<GraphSummary[] | null>(null);
  const [records, setRecords] = useState<Record<string, GraphRecord>>({});
  const [runs, setRuns] = useState<RunSummary[]>([]);
  const [promoted, setPromoted] = useState<Record<string, boolean | null | undefined>>({});
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<{ graphs: GraphSummary[]; usage: components["schemas"]["GraphUsage"]; promoted: boolean } | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [inArchive, setInArchive] = useState(false);
  const [turn, setTurn] = useState(0); // bumped after a rename, copy or delete: read the list again
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  /** A new graph is the editor with nothing in it: the start screen. */
  const startNew = useCallback(() => {
    useGraphStore.getState().newGraph();
    router.push("/editor");
  }, [router]);

  useEffect(() => {
    api.listGraphs().then((list) => {
      setGraphs(byRecent(list, openedTimes()));
      return Promise.all(list.map((g) => api.getGraph(g.id).catch(() => null)))
        .then((got) => setRecords(Object.fromEntries(got.filter((r) => r !== null).map((r) => [r.id, r]))));
    }).catch(fail);
  }, [turn]);

  useEffect(() => {
    api.templates().then(setTemplates).catch(() => undefined); // without them an old graph is one colour
    api.listRuns(undefined, 200).then(setRuns).catch(() => undefined);
    api.runDigests().then((d) => setPromoted(Object.fromEntries(Object.entries(d).map(([id, x]) => [id, x.promote])))).catch(() => undefined);
  }, []);

  const open = (id: string) => {
    window.localStorage.setItem(STORAGE_KEY, id);
    rememberOpened(id);
    router.push("/editor");
  };
  const act = (work: () => Promise<unknown>) => void work().then(() => {
    setError(null);
    setTurn((t) => t + 1);
  }).catch(fail);
  const stopSelecting = () => {
    setSelecting(false);
    setTicked(new Set());
  };
  const shown = (graphs ?? []).filter((g) => Boolean(g.archived) === inArchive && matches(g.name, query));
  const keys = shown.map((g) => g.id);
  const selected = shown.filter((g) => ticked.has(g.id));
  const putAway = (list: GraphSummary[], archived: boolean) => {
    setDeleting(null);
    stopSelecting();
    act(async () => {
      for (const g of list) await api.archiveGraph(g.id, archived);
    });
  };
  /** What the deletion would touch is read first: it decides which question is asked. */
  const ask = (list: GraphSummary[]) => void Promise.all([api.graphUsage(list.map((g) => g.id)), api.homeRounds()]).then(([usage, rounds]) => {
    const ids = new Set(usage.run_ids);
    setDeleting({ graphs: list, usage, promoted: rounds.points.some((p) => p.promoted && !!p.run_id && ids.has(p.run_id)) });
  }, fail);
  const remove = (list: GraphSummary[], withRuns: boolean, files: boolean) => {
    setDeleting(null);
    stopSelecting();
    act(async () => {
      await api.deleteGraphs({ graphs: list.map((g) => g.id), with_runs: withRuns, delete_files: files });
      const last = window.localStorage.getItem(STORAGE_KEY);
      if (list.some((g) => g.id === last)) window.localStorage.removeItem(STORAGE_KEY);
    });
  };
  return (
    <div className="flex h-full flex-col">
      <AppHeader current="graphs" />
      <main className="min-h-0 flex-1 overflow-auto px-12 py-9">
        <div className="page-column">
          <div className="flex items-center gap-4">
            <h1 className="mr-auto text-[28px] font-black tracking-tight">{ko.graphList.title}</h1>
            {!selecting && shown.length > 0 && (
              <button type="button" className="btn-secondary" data-testid="select-mode" onClick={() => setSelecting(true)}>{ko.records.pick}</button>
            )}
          </div>
          <div className="my-5 flex flex-wrap items-center gap-2" role="group" aria-label={ko.runsList.runsListAriaLabel}>
            {([[false, "all", ko.graphList.all], [true, "archive", ko.graphList.archive]] as const).map(([archive, name, label]) => (
              <button key={name} type="button" aria-pressed={inArchive === archive} data-testid={`filter-${name}`}
                className={inArchive === archive ? "btn-primary" : "btn-secondary"} onClick={() => { setInArchive(archive); setTicked(new Set()); }}>{label}</button>
            ))}
            <input aria-label={ko.runsList.runsListAriaLabel2} placeholder={ko.runsList.runsListAriaLabel2} data-testid="graph-search" className="field ml-auto !w-60 !bg-surface" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {error && <p role="alert" className="mb-4 rounded-field border border-ink bg-tint-out text-on-tint-out px-3 py-2 text-sm">{error}</p>}
          {!graphs && !error && <p className="text-dim">{ko.runsList.runsList3}</p>}
          {selecting && (
            <SelectionBar count={selected.length} state={headerState(keys, ticked)} empty={keys.length === 0}
              archiveLabel={inArchive ? ko.graphList.unarchive : ko.records.archive}
              onAll={() => setTicked((all) => toggleAll(keys, all))} onArchive={() => putAway(selected, !inArchive)}
              onDelete={() => ask(selected)} onCancel={stopSelecting} />
          )}
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3" data-testid="graph-list">
            {!inArchive && !selecting && <li>
              <button type="button" className="flex h-full min-h-40 w-full flex-col items-center justify-center gap-1 rounded-card border-2 border-ink bg-surface text-lg font-black hover:bg-ink hover:text-on-ink" data-testid="graph-new" onClick={startNew}>
                <span aria-hidden className="text-3xl leading-none">+</span>
                {ko.topBar.graphMenu9}
              </button>
            </li>}
            {shown.map((g) => (
              <GraphCard key={g.id} graph={g} record={records[g.id] && { ...records[g.id], ...sectioned(records[g.id], templates) }} result={lastResult(g.id, runs, promoted)} ticked={selecting ? ticked.has(g.id) : undefined}
                onOpen={() => (selecting ? setTicked((all) => toggleAll([g.id], all)) : open(g.id))}
                onRename={(name) => act(async () => {
                  const rec = await api.getGraph(g.id);
                  await api.updateGraph(g.id, { name, nodes: rec.nodes, edges: rec.edges });
                })}
                onCopy={() => act(async () => {
                  const rec = await api.getGraph(g.id);
                  await api.createGraph({ name: ko.graphList.copyName(g.name), nodes: rec.nodes, edges: rec.edges });
                })}
                onArchive={() => act(() => api.archiveGraph(g.id, !g.archived))}
                onDelete={() => ask([g])} />
            ))}
          </ul>
          {graphs && shown.length === 0 && <p className="mt-3 text-dim">{inArchive && !query ? ko.graphList.archiveEmpty : ko.runsList.runsList5}</p>}
        </div>
      </main>
      {deleting && (
        <DeleteGraphs names={deleting.graphs.map((g) => g.name)} usage={deleting.usage} promoted={deleting.promoted}
          canArchive={deleting.graphs.some((g) => !g.archived)} onClose={() => setDeleting(null)}
          onDelete={(withRuns, files) => remove(deleting.graphs, withRuns, files)} onArchive={() => putAway(deleting.graphs, true)} />
      )}
    </div>
  );
}
