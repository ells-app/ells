"use client";

import { doneCount, isResumable, isTerminal, quotaBadge, RUN_STATUS_LABEL } from "@/lib/runEvents";
import { useGraphStore } from "@/store/graphStore";
import { useRunStore } from "@/store/runStore";
import { useStartScreen } from "./useStartScreen";
import { ko } from "../copy/ko";

/** Top-bar run state: "실행 중 · 노드 3/5", or how the last run ended. */
export function RunBadge() {
  const run = useRunStore((s) => s.run);
  const notice = useRunStore((s) => s.notice);
  const approvalHidden = useRunStore((s) => s.approvalHidden);
  const setApprovalHidden = useRunStore((s) => s.setApprovalHidden);
  if (!run) return notice ? <span className="whitespace-nowrap text-xs text-dim">{notice}</span> : null;
  const done = doneCount(run);
  const items = run.itemCount > 0 ? ko.runControls.runBadge(run.itemPos || 1, run.itemCount) : "";
  const text =
    run.status === "running"
      ? ko.runControls.runBadge2(items, Math.min(done + 1, Math.max(run.total, 1)), run.total || "?")
      : run.status === "waiting_quota"
        ? ko.runControls.runBadge3(quotaBadge(run), items, done, run.total || "?")
        : ko.runControls.runBadge3(RUN_STATUS_LABEL[run.status], items, done, run.total || "?");
  const tone =
    run.status === "running"
      ? "text-ink"
      : run.status === "waiting_human" || run.status === "waiting_quota"
        ? "text-ink"
      : run.status === "completed"
        ? "text-ink"
        : isResumable(run.status)
          ? "text-ink"
          : "text-ink";
  const detail = run.error ?? run.pausedDetail;
  return (
    <span className="flex items-center gap-2">
      <span className={`whitespace-nowrap text-xs ${tone}`} data-testid="run-badge" title={detail}>
        {text}
      </span>
      {run.pending && approvalHidden && (
        <button type="button" onClick={() => setApprovalHidden(false)} data-testid="open-approval"
          className="whitespace-nowrap rounded-field border border-line-2 px-2.5 py-0.5 text-xs text-ink hover:bg-tint-out hover:text-on-tint-out">{ko.runControls.runBadge4}</button>
      )}
      {notice && <span className="whitespace-nowrap text-xs text-dim">{notice}</span>}
    </span>
  );
}

export function RunButton() {
  const startScreen = useStartScreen(); // its own button is the one black button of that screen
  const ready = useGraphStore((s) => s.status === "ready");
  const status = useRunStore((s) => s.run?.status);
  const hasRun = useRunStore((s) => s.run !== null);
  const starting = useRunStore((s) => s.starting);
  const start = useRunStore((s) => s.start);
  const cancel = useRunStore((s) => s.cancel);
  const pause = useRunStore((s) => s.pause);
  const resume = useRunStore((s) => s.resume);
  const checkpoint = useRunStore((s) => s.checkpoint);

  const running = status !== undefined && !isTerminal(status);
  const resumable = status !== undefined && isResumable(status);

  return (
    <>
      {hasRun && (running || resumable) && (
        <button
          type="button"
          onClick={() => void checkpoint()}
          data-testid="checkpoint"
          title={ko.runControls.runButtonTitle}
          className="btn-quiet"
        >{ko.runControls.runButton}</button>
      )}
      {running && (
        <>
          <button type="button" onClick={() => void pause()} data-testid="pause-run" className="btn-secondary">{ko.runControls.runButton2}</button>
          <button type="button" onClick={() => void cancel()} data-testid="cancel-run" className="btn-secondary">{ko.runControls.runButton3}</button>
        </>
      )}
      {resumable && (
        <button type="button" onClick={() => void resume()} data-testid="resume-run" className="btn-secondary">{ko.runControls.runButton4}</button>
      )}
      {!running && (
        <button
          type="button"
          onClick={() => void start()}
          disabled={!ready || starting}
          data-testid="run"
          title={ko.runControls.runButtonTitle2}
          className={startScreen ? "btn-secondary" : "btn-primary"}
        >
          {starting ? ko.runControls.runButton5 : resumable ? ko.runControls.runButton6 : ko.runControls.runButton7}
        </button>
      )}
    </>
  );
}
