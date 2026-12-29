"use client";

import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { shownIssues } from "@/lib/quiet";
import { useGraphStore } from "@/store/graphStore";
import { useTutorialStore } from "@/store/tutorialStore";
import { useViewStore } from "@/store/viewStore";
import { ko } from "../copy/ko";

/** What the validator says, beside the graph menu. Click for the list; clicking an entry selects the node or edge. */
export function IssueBadge() {
  const fresh = useViewStore((s) => s.fresh);
  const step = useTutorialStore((s) => s.step);
  const { validation, errors, warnings } = useGraphStore(
    useShallow((s) => ({
      validation: s.validation,
      errors: s.issues.filter((i) => i.level === "error").length,
      warnings: shownIssues(s.issues, fresh, step).filter((i) => i.level === "warning").length,
    })),
  );
  const [open, setOpen] = useState(false);

  if (validation !== "unchecked" && errors + warnings === 0) return null; // nothing to report

  // Only errors get a badge; warnings alone are a quiet count beside the graph menu.
  let text: string;
  let tone = "px-1 text-dim";
  if (validation === "unchecked") text = ko.issueBadge.issueBadge;
  else if (validation === "checking") text = ko.issueBadge.issueBadge2;
  else if (errors) {
    text = warnings ? ko.issueBadge.issueBadge3(errors, warnings) : ko.issueBadge.issueBadge4(errors);
    tone = "rounded-full bg-alert px-3 font-medium text-on-ink";
  } else text = ko.issueBadge.issueBadge5(warnings);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        data-testid="issue-badge"
        aria-expanded={open}
        title={validation === "unchecked" ? ko.issueBadge.issueBadgeTitle : ko.issueBadge.issueBadgeTitle2}
        className={`py-1 text-xs ${tone}`}
      >
        {text}
      </button>
      {open && (
        <>
          <button type="button" aria-label={ko.issueBadge.issueBadgeAriaLabel} className="fixed inset-0 z-10 cursor-default" onClick={() => setOpen(false)} />
          <IssueList onPick={() => setOpen(false)} />
        </>
      )}
    </div>
  );
}

function IssueList({ onPick }: { onPick: () => void }) {
  const all = useGraphStore((s) => s.issues);
  const fresh = useViewStore((s) => s.fresh);
  const step = useTutorialStore((s) => s.step);
  const issues = shownIssues(all, fresh, step);
  const validation = useGraphStore((s) => s.validation);
  const selectItem = useGraphStore((s) => s.selectItem);
  const nodes = useGraphStore((s) => s.nodes);
  const nameOf = (id: string) => nodes.find((n) => n.id === id)?.data.label || ko.issueBadge.issueList;

  return (
    <div
      data-testid="issue-list"
      className="absolute left-0 top-full z-20 mt-2 max-h-96 w-96 overflow-y-auto rounded-card border border-line bg-surface p-2"
    >
      {validation === "unchecked" && <p className="p-2 text-xs text-dim">{ko.issueBadge.issueList2}</p>}
      {validation !== "unchecked" && issues.length === 0 && <p className="p-2 text-xs text-ink">{ko.issueBadge.issueList3}</p>}
      {issues.map((i, k) => {
        const where = i.node_id ? ko.issueBadge.issueList4(nameOf(i.node_id)) : i.edge_id ? ko.issueBadge.issueList5 : ko.issueBadge.issueList6;
        return (
          <button
            key={k}
            type="button"
            onClick={() => {
              if (i.node_id || i.edge_id) selectItem({ nodeId: i.node_id, edgeId: i.edge_id });
              onPick();
            }}
            className="block w-full rounded-field px-2 py-1.5 text-left text-xs leading-relaxed hover:bg-line"
          >
            <span className={i.level === "error" ? "font-semibold text-ink" : "font-semibold text-ink"}>
              {i.level === "error" ? ko.issueBadge.issueList7 : ko.issueBadge.issueList8}
            </span>{" "}
            <span className="text-dim">[{where}]</span> {i.message}
          </button>
        );
      })}
    </div>
  );
}
