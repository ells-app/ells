"use client";

import { useEffect } from "react";
import { Canvas } from "@/canvas/Canvas";
import { refreshDefaultModels } from "@/lib/defaults";
import { stillFresh } from "@/lib/quiet";
import { useGraphStore } from "@/store/graphStore";
import { useRunStore } from "@/store/runStore";
import { useViewStore } from "@/store/viewStore";
import { ApprovalPanel } from "./ApprovalPanel";
import { LeaveGuard } from "./LeaveGuard";
import { Inspector } from "./Inspector";
import { StationEditor } from "./StationEditor";
import { EditBox } from "./EditBox";
import { GraphTitle, TopBar } from "./TopBar";
import { ko } from "../copy/ko";

/** The approval question of a run that is waiting for a person (opens by itself, "나중에" hides it). */
function ApprovalModal() {
  const pending = useRunStore((s) => s.run?.pending);
  const itemCount = useRunStore((s) => s.run?.itemCount ?? 0);
  const itemPos = useRunStore((s) => s.run?.itemPos ?? 0);
  const itemLabel = useRunStore((s) => s.run?.itemLabel);
  const hidden = useRunStore((s) => s.approvalHidden);
  const setHidden = useRunStore((s) => s.setApprovalHidden);
  const decide = useRunStore((s) => s.decide);
  if (!pending || hidden) return null;
  const itemText = itemCount > 0 ? ko.editor.approvalModal(itemPos || 1, itemCount, itemLabel ? `, ${itemLabel}` : "") : undefined;
  return <ApprovalPanel key={`${pending.nodeId}-${pending.itemIndex}`} pending={pending} itemText={itemText} onDecide={(d, n) => void decide(d, n)} onClose={() => setHidden(true)} />;
}

export function Editor() {
  const status = useGraphStore((s) => s.status);
  const error = useGraphStore((s) => s.error);
  const setError = useGraphStore((s) => s.setError);
  const loadToken = useGraphStore((s) => s.loadToken);
  const init = useGraphStore((s) => s.init);

  useEffect(() => {
    void init();
    void refreshDefaultModels(); // what a new node starts with comes from the settings
  }, [init]);

  // A different graph (template, import, first load) must not inherit the previous run's node states.
  const resetRun = useRunStore((s) => s.reset);
  const restoreLatest = useRunStore((s) => s.restoreLatest);
  useEffect(() => {
    resetRun();
    // A saved graph that was running (page reload) or stopped part-way (engine restart) shows that run again.
    const { graphId } = useGraphStore.getState();
    if (graphId) void restoreLatest(graphId);
  }, [loadToken, resetRun, restoreLatest]);

  // Which runners answer (the add-station list and the run button say so); asked again e.g. when Ollama starts later.
  const refreshRunners = useRunStore((s) => s.refreshRunners);
  useEffect(() => {
    void refreshRunners();
    const timer = setInterval(() => void refreshRunners(), 30_000);
    return () => clearInterval(timer);
  }, [refreshRunners]);

  // A just-added station or line has been left: from now on its warnings are said.
  useEffect(() => {
    const settle = () => {
      const { fresh, editing } = useViewStore.getState();
      if (!fresh.length) return;
      const { nodes, edges } = useGraphStore.getState();
      const selected = new Set([...nodes, ...edges].filter((x) => x.selected).map((x) => x.id));
      const next = stillFresh(fresh, selected, editing);
      if (next.length !== fresh.length) useViewStore.setState({ fresh: next });
    };
    const off = [useGraphStore.subscribe(settle), useViewStore.subscribe(settle)];
    return () => off.forEach((stop) => stop());
  }, []);

  // Ctrl+S saves a new version. (Delete is handled by React Flow, which ignores it while typing in a field.)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault(); // otherwise the browser opens "save page as"
        const s = useGraphStore.getState();
        if (s.status === "ready" && s.dirty && !s.saving) void s.save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex h-full flex-col">
      <TopBar />
      {error && (
        <div role="alert" className="flex items-start gap-3 border-b border-ink bg-tint-out px-4 py-2 text-sm text-on-tint-out">
          <span className="flex-1 whitespace-pre-line">{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label={ko.editor.editorAriaLabel} className="shrink-0 hover:text-ink">
            ×
          </button>
        </div>
      )}
      <div className="relative flex min-h-0 flex-1">
        <main className="relative flex min-w-0 flex-1 flex-col">
          {status !== "ready" && <GraphTitle />}
          <div className="relative min-h-0 flex-1">
            {status === "loading" && <p className="p-6 text-dim">{ko.editor.editor}</p>}
            {/* key: a freshly loaded graph remounts the canvas so the view fits it */}
            {status === "ready" && <Canvas key={loadToken} />}
          </div>
          {status === "ready" && <EditBox />}
        </main>
        <Inspector />
        <StationEditor />
      </div>
      <ApprovalModal />
      <LeaveGuard />
    </div>
  );
}
