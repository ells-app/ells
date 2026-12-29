"use client";

import { useState } from "react";
import type { PendingApproval } from "@/lib/runEvents";
import { ko } from "../copy/ko";

/**
 * The question a `human` node asks: what is about to pass, approve or reject, with a note.
 * A modal: nothing else on the page matters while a run waits for this answer (the canvas stays visible behind it).
 */
export function ApprovalPanel({
  pending,
  itemText,
  busy,
  onDecide,
  onClose,
}: {
  pending: PendingApproval;
  /** "항목 3/50 · paper01.md", when the run goes through a dataset. */
  itemText?: string;
  busy?: boolean;
  onDecide: (decision: "approve" | "reject", note: string) => void;
  onClose?: () => void;
}) {
  const [note, setNote] = useState("");
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim-strong p-6" role="dialog" aria-modal="true" aria-label={ko.approvalPanel.approvalPanelAriaLabel} data-testid="approval-panel">
      <div className="flex max-h-[88vh] w-[46rem] max-w-full flex-col rounded-panel border border-line-2 bg-surface">
        <header className="flex items-start gap-3 border-b border-line px-5 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold">{ko.approvalPanel.approvalPanel(pending.label || pending.nodeId)}</h2>
            {itemText && <p className="mt-0.5 text-xs text-dim" data-testid="approval-item">{itemText}</p>}
          </div>
          {onClose && (
            <button type="button" onClick={onClose} className="shrink-0 rounded-field border border-line px-2.5 py-1 text-xs text-dim hover:border-ink hover:text-ink" data-testid="approval-close">{ko.approvalPanel.approvalPanel2}</button>
          )}
        </header>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4 text-sm">
          {pending.message && <p className="whitespace-pre-line rounded-field border border-line-2 bg-tint-out px-3 py-2 text-on-tint-out" data-testid="approval-message">{pending.message}</p>}
          <div>
            <div className="mb-1 text-xs text-dim">{ko.approvalPanel.approvalPanel3}</div>
            <pre className="max-h-[40vh] overflow-auto whitespace-pre-wrap break-words rounded-field border border-line bg-bg p-3 text-xs leading-relaxed" data-testid="approval-input">
              {pending.input || ko.approvalPanel.approvalPanel4}
              {pending.inputTruncated ? ko.approvalPanel.approvalPanel5 : ""}
            </pre>
          </div>
          <label className="block">
            <span className="mb-1 block text-xs text-dim">{ko.approvalPanel.approvalPanel6}</span>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} data-testid="approval-note"
              className="w-full rounded-field border border-line bg-bg px-2 py-1.5 text-sm outline-none focus:border-ink" />
          </label>
        </div>
        <footer className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
          <p className="mr-auto text-xs text-dim">{ko.approvalPanel.approvalPanel7}</p>
          <button type="button" disabled={busy} onClick={() => onDecide("reject", note)} data-testid="reject"
            className="rounded-field border border-ink px-4 py-1.5 text-sm text-ink hover:bg-tint-out hover:text-on-tint-out disabled:opacity-40">{ko.approvalPanel.approvalPanel8}</button>
          <button type="button" disabled={busy} onClick={() => onDecide("approve", note)} data-testid="approve"
            className="rounded-field border border-ink bg-tint-pass px-4 py-1.5 text-sm font-medium text-on-tint-pass hover:bg-tint-pass hover:text-on-tint-pass disabled:opacity-40">{ko.approvalPanel.approvalPanel9}</button>
        </footer>
      </div>
    </div>
  );
}
