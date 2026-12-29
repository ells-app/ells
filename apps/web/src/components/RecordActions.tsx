"use client";

import { useEffect, useState } from "react";
import { api, exportUrl } from "@/lib/api";
import { fmtSize, type Record_ } from "@/lib/records";
import type { components } from "@/types/api";
import { Modal } from "./Modal";
import { ko } from "../copy/ko";

export type MenuItem = { label: string; testId: string; run: () => void; blocked?: boolean };

/** The "⋯" of one line. A blocked item stays in the list with the reason under it. */
export function RecordMenu({ name, items, testId, note }: { name: string; items: MenuItem[]; testId: string; note?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`absolute inset-y-0 right-3 flex items-center ${open ? "z-40" : ""}`}>
      <button type="button" className="btn-quiet min-w-9 text-base leading-none" aria-expanded={open} aria-label={ko.records.menu(name)}
        data-testid={testId} onClick={() => setOpen(!open)}>⋯</button>
      {open && (
        <>
          <button type="button" aria-label={ko.topBar.graphMenuAriaLabel2} className="fixed inset-0 z-10 cursor-default" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-[calc(50%+20px)] z-20 w-48 rounded-card border border-line bg-surface p-1.5" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
            {items.map((item) => (
              <button key={item.testId} type="button" data-testid={item.testId} disabled={item.blocked}
                className="block w-full rounded-field px-3 py-1.5 text-left text-sm hover:bg-bg disabled:text-dim disabled:hover:bg-transparent"
                onClick={() => { setOpen(false); item.run(); }}>{item.label}</button>
            ))}
            {note && <p className="px-3 py-1.5 text-xs text-dim">{note}</p>}
          </div>
        </>
      )}
    </div>
  );
}

/** What goes into the zip, and how large it will be, before it is made. */
export function ExportRun({ runId, name, onClose }: { runId: string; name: string; onClose: () => void }) {
  const [info, setInfo] = useState<components["schemas"]["ExportInfo"] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [large, setLarge] = useState(false);
  const [share, setShare] = useState(false);
  const t = ko.records;
  useEffect(() => {
    api.exportInfo(runId).then(setInfo, (e: unknown) => setFailed(e instanceof Error ? e.message : String(e)));
  }, [runId]);
  return (
    <Modal title={t.exportTitle} onClose={onClose} testId="export-dialog">
      <p className="w-full truncate text-sm font-bold">{name}</p>
      <p className="w-full text-sm text-dim">{t.exportWhat}</p>
      <label className="flex w-full items-center gap-2 text-sm">
        <input type="checkbox" checked={large} disabled={!info?.large_bytes} data-testid="export-large" onChange={(e) => setLarge(e.target.checked)} />
        {t.exportLarge(info?.large_bytes ? fmtSize(info.large_bytes) : "")}
      </label>
      {info && !info.large_bytes && <p className="w-full pl-6 text-xs text-dim">{t.exportNoLarge}</p>}
      <label className="flex w-full items-center gap-2 text-sm">
        <input type="checkbox" checked={share} data-testid="export-share" onChange={(e) => setShare(e.target.checked)} />
        {t.exportShare}
      </label>
      <p className={`mb-2 w-full text-[13px] ${failed ? "text-alert" : "text-dim"}`} data-testid="export-size">
        {failed ?? (info ? t.exportSize(fmtSize(info.bytes + (large ? info.large_bytes : 0))) : t.exportSizing)}
      </p>
      <button type="button" className="btn-quiet" onClick={onClose}>{ko.leave.cancel}</button>
      <button type="button" className="btn-primary" autoFocus disabled={!info} data-testid="export-confirm"
        onClick={() => { window.location.assign(exportUrl(runId, large, share)); onClose(); }}>{t.exportDo}</button>
    </Modal>
  );
}

/** Asks before deleting. A promoted round among them is warned about once more, with archiving offered first. */
export function DeleteRecords({ records, promoted, onDelete, onArchive, onClose }: {
  records: Record_[]; promoted: Record_[]; onDelete: (files: boolean) => void; onArchive: () => void; onClose: () => void;
}) {
  const [files, setFiles] = useState(false);
  const [warning, setWarning] = useState(false);
  const t = ko.records;
  const names = (list: Record_[]) => (
    <ul className="mb-2 max-h-40 w-full overflow-y-auto text-sm font-bold">
      {list.map((r) => <li key={r.key} className="truncate">{r.name}</li>)}
    </ul>
  );
  if (warning)
    return (
      <Modal title={t.promotedTitle} onClose={onClose} testId="delete-promoted">
        {names(promoted)}
        <p className="mb-2 w-full text-sm">{t.promotedWarning}</p>
        <button type="button" className="btn-quiet" data-testid="delete-anyway" onClick={() => onDelete(files)}>{t.deleteAnyway}</button>
        <button type="button" className="btn-quiet" onClick={onClose}>{ko.leave.cancel}</button>
        <button type="button" className="btn-primary" autoFocus data-testid="archive-instead" onClick={onArchive}>{t.archiveInstead}</button>
      </Modal>
    );
  return (
    <Modal title={t.deleteTitle(records.length)} onClose={onClose} testId="delete-records">
      {names(records)}
      {records.some((r) => r.experiment) && <p className="w-full text-sm text-dim">{t.wholeExperiment}</p>}
      <p className="w-full text-sm">{t.cannotUndo}</p>
      <label className="mb-2 flex w-full items-center gap-2 text-sm">
        <input type="checkbox" checked={files} data-testid="delete-files" onChange={(e) => setFiles(e.target.checked)} />
        {t.deleteFiles}
      </label>
      <button type="button" className="btn-quiet" autoFocus onClick={onClose}>{ko.leave.cancel}</button>
      <button type="button" className="btn-primary" data-testid="delete-confirm" onClick={() => (promoted.length ? setWarning(true) : onDelete(files))}>{t.remove}</button>
    </Modal>
  );
}

/** The line above a list while things are being chosen. `state` is what "select all" shows for the lines on screen. */
export function SelectionBar({ count, state, empty, archiveLabel, onAll, onArchive, onDelete, onCancel }: {
  count: number; state: "none" | "some" | "all"; empty: boolean; archiveLabel: string;
  onAll: () => void; onArchive: () => void; onDelete: () => void; onCancel: () => void;
}) {
  const t = ko.records;
  return (
    <div className="sticky top-0 z-30 mb-2 flex min-h-12 flex-wrap items-center gap-3 bg-bg" data-testid="selection-bar">
      <span className="text-sm font-bold" data-testid="selected-count">{t.selected(count)}</span>
      <label className="mr-auto flex items-center gap-2 text-sm">
        <input type="checkbox" className="size-4" data-testid="tick-all" disabled={empty}
          ref={(el) => { if (el) el.indeterminate = state === "some"; }} checked={state === "all"} onChange={onAll} />
        {t.selectAll}
      </label>
      <button type="button" className="btn-secondary" disabled={!count} data-testid="selection-archive" onClick={onArchive}>{archiveLabel}</button>
      <button type="button" className="btn-primary" disabled={!count} data-testid="selection-delete" onClick={onDelete}>{t.remove}</button>
      <button type="button" className="btn-quiet" data-testid="selection-cancel" onClick={onCancel}>{ko.leave.cancel}</button>
    </div>
  );
}
