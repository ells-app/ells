"use client";

import { useState } from "react";
import { ko } from "@/copy/ko";
import { graphQuestion } from "@/lib/records";
import type { components } from "@/types/api";
import { Modal } from "./Modal";

/**
 * Asks before graphs go. Without run records it is a plain yes; with them the person picks between deleting the records
 * too and only putting the graphs away. A promoted round among them is warned about once more, as in the run history.
 */
export function DeleteGraphs({ names, usage, promoted, canArchive, onDelete, onArchive, onClose }: {
  names: string[]; usage: components["schemas"]["GraphUsage"]; promoted: boolean; canArchive: boolean;
  onDelete: (withRuns: boolean, files: boolean) => void; onArchive: () => void; onClose: () => void;
}) {
  const [files, setFiles] = useState(false);
  const [warning, setWarning] = useState(false);
  const t = ko.graphList;
  const question = graphQuestion(usage);
  const title = names.length === 1 ? t.deleteOne(names[0]) : t.deleteMany(names.length);
  const list = names.length > 1 && (
    <ul className="mb-2 max-h-40 w-full overflow-y-auto text-sm font-bold">{names.map((n, i) => <li key={i} className="truncate">{n}</li>)}</ul>
  );
  if (question === "working")
    return (
      <Modal title={t.workingTitle} onClose={onClose} testId="graph-working">
        <p className="mb-2 w-full text-sm">{t.working}</p>
        <button type="button" className="btn-primary" autoFocus onClick={onClose}>{t.close}</button>
      </Modal>
    );
  if (warning)
    return (
      <Modal title={ko.records.promotedTitle} onClose={onClose} testId="delete-promoted">
        <p className="mb-2 w-full text-sm">{ko.records.promotedWarning}</p>
        <button type="button" className="btn-quiet" data-testid="delete-anyway" onClick={() => onDelete(true, files)}>{ko.records.deleteAnyway}</button>
        <button type="button" className="btn-quiet" onClick={onClose}>{ko.leave.cancel}</button>
        {canArchive && <button type="button" className="btn-primary" autoFocus data-testid="archive-instead" onClick={onArchive}>{ko.records.archiveInstead}</button>}
      </Modal>
    );
  if (question === "plain")
    return (
      <Modal title={title} onClose={onClose} testId="delete-dialog">
        {list}
        <p className="mb-2 w-full text-sm">{ko.records.cannotUndo}</p>
        <button type="button" className="btn-quiet" autoFocus onClick={onClose}>{ko.leave.cancel}</button>
        <button type="button" className="btn-primary" data-testid="delete-confirm" onClick={() => onDelete(false, false)}>{ko.records.remove}</button>
      </Modal>
    );
  const count = usage.run_ids.length;
  return (
    <Modal title={title} onClose={onClose} testId="delete-graph-runs">
      {list}
      <p className="w-full text-sm font-bold" data-testid="graph-run-count">{names.length === 1 ? t.hasRuns(count) : t.hasRunsMany(count)}</p>
      {!!usage.experiments && <p className="w-full text-sm text-dim">{t.wholeExperiments(usage.experiments, usage.other_runs ?? 0)}</p>}
      <p className="w-full text-sm">{ko.records.cannotUndo}</p>
      <label className="mb-2 flex w-full items-center gap-2 text-sm">
        <input type="checkbox" checked={files} data-testid="delete-files" onChange={(e) => setFiles(e.target.checked)} />
        {ko.records.deleteFiles}
      </label>
      <button type="button" className="btn-quiet" autoFocus={!canArchive} onClick={onClose}>{ko.leave.cancel}</button>
      <button type="button" className="btn-secondary" data-testid="delete-with-runs" onClick={() => (promoted ? setWarning(true) : onDelete(true, files))}>{t.withRuns}</button>
      {canArchive && <button type="button" className="btn-primary" autoFocus data-testid="archive-only" onClick={onArchive}>{t.archiveOnly}</button>}
    </Modal>
  );
}
