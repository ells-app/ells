"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { api, ApiError, describeSchemaError } from "@/lib/api";
import { downloadText, exportFileName, parseImport, serializeGraph } from "@/lib/graphJson";
import { flowToApi } from "@/lib/convert";
import { useGraphStore } from "@/store/graphStore";
import { AppHeader } from "./AppHeader";
import { AB_DRAFT_KEY } from "./ExperimentForm";
import { IssueBadge } from "./IssueBadge";
import { ResourceGauge } from "./ResourceGauge";
import { RunBadge, RunButton } from "./RunControls";
import { useRunStore } from "@/store/runStore";
import { useViewStore } from "@/store/viewStore";
import { useTutorialStore } from "@/store/tutorialStore";
import { askLeave } from "@/store/leaveStore";
import { ko } from "../copy/ko";

const menuItem = "block w-full rounded-field px-2 py-1.5 text-left text-sm hover:bg-line disabled:opacity-40";

function useGraphFiles() {
  const input = useRef<HTMLInputElement>(null);
  const loadGraph = useGraphStore((s) => s.loadGraph);
  const setError = useGraphStore((s) => s.setError);

  const exportGraph = () => {
    const { name, nodes, edges } = useGraphStore.getState();
    downloadText(exportFileName(name), serializeGraph(flowToApi(name, nodes, edges)));
  };

  const importFile = async (file: File) => {
    const parsed = parseImport(await file.text());
    if (!parsed.ok) return setError(ko.topBar.useGraphFiles(parsed.error));
    try {
      // The engine decides: an imported graph must pass validation (no errors) before it opens.
      const issues = await api.validate(null, parsed.body);
      const errors = issues.filter((i) => i.level === "error");
      if (errors.length) {
        const shown = errors.slice(0, 3).map((i) => `- ${i.message}`).join("\n");
        return setError(ko.topBar.useGraphFiles2(errors.length, shown, errors.length > 3 ? "\n…" : ""));
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 422) return setError(ko.topBar.useGraphFiles3(describeSchemaError(e)));
      return setError(e instanceof Error ? e.message : String(e));
    }
    askLeave(() => loadGraph(parsed.body));
  };

  return { input, exportGraph, importFile };
}

/** Everything about the graph that is not running it, in one menu beside its title. */
function GraphMenu() {
  const [open, setOpen] = useState(false);
  const newGraph = useGraphStore((s) => s.newGraph);
  const graphId = useGraphStore((s) => s.graphId);
  const version = useGraphStore((s) => s.version);
  const dirty = useGraphStore((s) => s.dirty);
  const saving = useGraphStore((s) => s.saving);
  const save = useGraphStore((s) => s.save);
  const ready = useGraphStore((s) => s.status === "ready");
  const hasInput = useGraphStore((s) => s.nodes.some((n) => n.data.kind === "input"));
  const hasOutput = useGraphStore((s) => s.nodes.some((n) => n.data.kind === "output"));
  const router = useRouter();
  const saved = graphId !== null && !dirty;
  const makeTool = () => {
    const { graphId: id, name } = useGraphStore.getState();
    if (id) void api.saveTool(id, name).then(() => router.push(`/tool?id=${id}`));
  };
  const { input, exportGraph, importFile } = useGraphFiles();

  const toggle = () => setOpen(!open);
  const close = () => setOpen(false);

  return (
    <div className="relative">
      <button type="button" className="btn-quiet min-w-10 text-base leading-none" onClick={toggle} aria-expanded={open} aria-label={ko.topBar.graphMenuAriaLabel} data-testid="new-graph">
        ⋯
      </button>
      {open && (
        <>
          <button type="button" aria-label={ko.topBar.graphMenuAriaLabel2} className="fixed inset-0 z-10 cursor-default" onClick={close} />
          <div className="absolute left-0 top-full z-30 mt-2 max-h-[70vh] w-80 overflow-y-auto whitespace-normal break-keep rounded-card border border-line bg-surface p-1.5">
            <button type="button" className={menuItem} data-testid="menu-new-graph" onClick={() => { close(); askLeave(newGraph); }}>{ko.topBar.graphMenu9}</button>
            <button type="button" className={menuItem} data-testid="save" disabled={!ready || saving || !dirty} onClick={() => { close(); void save(); }}>
              {saving ? ko.topBar.graphMenu : ko.topBar.graphMenu2}
            </button>
            <button type="button" className={menuItem} data-testid="import-graph" onClick={() => { close(); input.current?.click(); }}>{ko.topBar.graphMenu3}</button>
            <button type="button" className={menuItem} data-testid="export-graph" title={ko.topBar.graphMenuTitle} onClick={() => { close(); exportGraph(); }}>{ko.topBar.graphMenu4}</button>
            <button type="button" className={menuItem} data-testid="tutorial-again" onClick={() => { close(); useTutorialStore.getState().start(); }}>{ko.topBar.graphMenu5}</button>
            <div className="mt-1.5 border-t border-line pt-1.5">
              {hasInput && hasOutput && (
                <button type="button" className={menuItem} data-testid="make-tool" disabled={!saved} title={saved ? undefined : ko.team.makeToolOff} onClick={() => { close(); makeTool(); }}>{ko.team.makeTool}</button>
              )}
              {saved && hasOutput ? (
                <Link href={`/compare?graph=${graphId}`} className={menuItem} data-testid="compare-from-here">{ko.team.measure}</Link>
              ) : graphId !== null && !dirty ? (
                <Link href={`/experiments/new?a=${graphId}&av=${version}`} className={menuItem} data-testid="ab-from-here" title={ko.topBar.graphMenuTitle2}>{ko.topBar.graphMenu7}</Link>
              ) : (
                <button type="button" disabled className={menuItem} data-testid="ab-from-here" title={ko.topBar.graphMenuTitle3}>{ko.topBar.graphMenu8}</button>
              )}
            </div>
          </div>
        </>
      )}
      <input ref={input} type="file" accept=".json,application/json" hidden data-testid="import-file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // allow picking the same file again
          if (file) void importFile(file);
        }} />
    </div>
  );
}

/** While a copy made for B is open, the way back to the experiment form (session storage: it is not data of the graph). */
function BackToExperiment() {
  const graphId = useGraphStore((s) => s.graphId);
  const dirty = useGraphStore((s) => s.dirty);
  const rawDraft = useSyncExternalStore(
    () => () => {},
    () => window.sessionStorage.getItem(AB_DRAFT_KEY),
    () => null,
  );
  const draft = useMemo(() => {
    try {
      return rawDraft ? (JSON.parse(rawDraft) as { a: string; av: string; b: string }) : null;
    } catch {
      return null;
    }
  }, [rawDraft]);
  if (!draft || draft.b !== graphId) return null;
  return (
    <Link href={`/experiments/new?a=${draft.a}&av=${draft.av}&b=${draft.b}`} className="whitespace-nowrap rounded-field border border-line-2 px-3 py-1 text-sm text-ink hover:bg-tint-out hover:text-on-tint-out" data-testid="back-to-ab"
      title={dirty ? ko.topBar.backToExperimentTitle : undefined}>{ko.topBar.backToExperiment}</Link>
  );
}

/** The row above the canvas: the graph's name, its menu, what needs attention and the canvas's own buttons. */
export function GraphTitle({ children }: { children?: ReactNode }) {
  const name = useGraphStore((s) => s.name);
  const setName = useGraphStore((s) => s.setName);
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 px-5 pb-1 pt-3">
      <Link href="/graphs" className="whitespace-nowrap text-[13.5px] text-dim hover:text-ink" data-testid="to-graphs"><span aria-hidden className="mr-1">←</span>{ko.topBar.toGraphs}</Link>
      <input value={name} onChange={(e) => setName(e.target.value)} aria-label={ko.topBar.graphTitleAriaLabel} title={name} data-testid="graph-name"
        style={{ width: `${[...name].length + 2}em` }}
        className="min-w-24 max-w-full text-ellipsis rounded-field bg-transparent px-2 py-1 text-[22px] font-black hover:bg-surface focus:bg-surface" />
      <GraphMenu />
      <IssueBadge />
      <RunBadge />
      <BackToExperiment />
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">{children}</div>
    </div>
  );
}

export function TopBar() {
  const version = useGraphStore((s) => s.version);
  const dirty = useGraphStore((s) => s.dirty);
  const saving = useGraphStore((s) => s.saving);
  const save = useGraphStore((s) => s.save);
  const ready = useGraphStore((s) => s.status === "ready");
  const editing = useViewStore((s) => s.editing !== null);
  const openStation = useViewStore((s) => s.open);
  const running = useRunStore((s) => s.run?.status === "running");

  return (
    <AppHeader
      current="graphs"
      actions={
        <>
          {running && <ResourceGauge />}
          <span className="whitespace-nowrap text-[13.5px] text-dim" data-testid="save-state">
            {version === 0 ? ko.topBar.graphMenu9 : ko.topBar.topBarActions(version)}, {saving ? ko.topBar.topBarActions2 : dirty ? ko.topBar.topBarActions3 : ko.topBar.topBarActions4}
          </span>
          {editing ? (
            <>
              <button type="button" className="btn-secondary" data-testid="station-close" onClick={() => openStation(null)}>{ko.topBar.topBarActions5}</button>
              <button type="button" className="btn-primary" data-testid="station-save" disabled={!ready || saving || !dirty} title="Ctrl+S" onClick={() => void save()}>{ko.topBar.topBarActions6}</button>
            </>
          ) : (
            <RunButton />
          )}
        </>
      }
    />
  );
}
