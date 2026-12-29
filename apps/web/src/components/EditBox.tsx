"use client";

import { useState } from "react";
import { helperName } from "@/lib/ai";
import { diffSummary } from "@/lib/editPreview";
import { useEditStore } from "@/store/editStore";
import { NeedsAi, useHelperAi } from "./NeedsAi";
import { useStartScreen } from "./useStartScreen";
import { ko } from "../copy/ko";

/** The box under the canvas: say what to change, look at the proposal drawn on the canvas, then apply or cancel. */
export function EditBox() {
  const instruction = useEditStore((s) => s.instruction);
  const setInstruction = useEditStore((s) => s.setInstruction);
  const busy = useEditStore((s) => s.busy);
  const preview = useEditStore((s) => s.preview);
  const error = useEditStore((s) => s.error);
  const propose = useEditStore((s) => s.propose);
  const accept = useEditStore((s) => s.accept);
  const cancel = useEditStore((s) => s.cancel);
  const reviewing = Boolean(preview?.ok);
  const [open, setOpen] = useState(false);
  const helper = useHelperAi();

  // The start screen has its own sentence box.
  const starting = useStartScreen();
  if (starting && !preview && !error && !busy) return null;

  // Folded to a pill until asked for; a proposal, an error or a running request keeps it open.
  if (!open && !preview && !error && !busy) {
    return (
      <button type="button" data-testid="edit-open" onClick={() => setOpen(true)}
        className="absolute bottom-3 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full border border-line bg-surface px-4 py-2 text-[13.5px] hover:border-ink">{ko.editBox.editBox}</button>
    );
  }

  return (
    <div className="shrink-0 border-t border-line bg-surface px-4 py-2" data-testid="edit-box">
      {preview && (
        <div className="mb-2 flex flex-col gap-1 text-sm" data-testid="edit-preview">
          {preview.ok ? (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-medium" data-testid="edit-summary">{preview.summary || ko.editBox.editBox2}</span>
                <span className="text-xs text-dim" data-testid="edit-diff">{diffSummary(preview.diff)}</span>
                <span className="text-xs text-dim">{ko.editBox.editBox3}</span>
              </div>
              {(preview.warnings ?? []).map((w) => <p key={w} className="text-xs text-ink">{ko.editBox.editBox4(w)}</p>)}
              <div className="flex gap-2">
                <button type="button" onClick={accept} data-testid="edit-accept" className="rounded-field bg-ink px-3 py-1 text-sm font-medium text-on-ink">{ko.editBox.editBox5}</button>
                <button type="button" onClick={cancel} data-testid="edit-cancel" className="rounded-field border border-line px-3 py-1 text-sm hover:border-ink">{ko.editBox.editBox6}</button>
                <span className="self-center text-xs text-dim">{ko.editBox.editBox7}</span>
              </div>
            </>
          ) : (
            <div role="alert" className="rounded-field border border-ink bg-tint-out px-3 py-2 text-on-tint-out" data-testid="edit-errors">
              <p className="font-medium">{ko.editBox.editBox8(preview.summary ? `: ${preview.summary}` : "")}</p>
              <ul className="mt-1 list-disc pl-5 text-xs">{(preview.errors ?? []).map((m) => <li key={m}>{m}</li>)}</ul>
              <button type="button" onClick={cancel} className="mt-1 text-xs underline" data-testid="edit-dismiss">{ko.editBox.editBox9}</button>
            </div>
          )}
        </div>
      )}
      {error && <p role="alert" className="mb-2 text-sm text-ink" data-testid="edit-error">{error}</p>}
      {helper && !helper.ready ? <NeedsAi className="py-1.5" /> : <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void propose(); }}>
        <input value={instruction} onChange={(e) => setInstruction(e.target.value)} disabled={busy || reviewing}
          placeholder={reviewing ? ko.editBox.editBoxPlaceholder : ko.editBox.editBoxPlaceholder2}
          data-testid="edit-input" autoFocus onKeyDown={(e) => e.key === "Escape" && setOpen(false)} className="min-w-0 flex-1 rounded-field border border-line bg-bg px-3 py-1.5 text-sm outline-none focus:border-ink disabled:opacity-50" />
        <button type="submit" disabled={busy || reviewing || !instruction.trim()} data-testid="edit-send"
          title={helper ? ko.editBox.editBoxTitle(helperName(helper)) : undefined}
          className="whitespace-nowrap rounded-field border border-line px-3 py-1.5 text-sm hover:border-ink disabled:opacity-40">{busy ? ko.editBox.editBox10 : ko.editBox.editBox11}</button>
        {!preview && !error && !busy && <button type="button" data-testid="edit-close" onClick={() => setOpen(false)} className="whitespace-nowrap px-2 text-sm text-dim hover:text-ink">{ko.editBox.editBox12}</button>}
      </form>}
    </div>
  );
}