"use client";

import { useMemo } from "react";
import { shownIssues } from "@/lib/quiet";
import { useGraphStore } from "@/store/graphStore";
import { useTutorialStore } from "@/store/tutorialStore";
import { useViewStore } from "@/store/viewStore";
import { ko } from "../copy/ko";

/** Problems the engine found for the selected node or edge, so the cause is visible right where it is edited. */
export function ItemIssues({ nodeId, edgeId, className = "" }: { nodeId?: string; edgeId?: string; className?: string }) {
  const issues = useGraphStore((s) => s.issues);
  const fresh = useViewStore((s) => s.fresh);
  const step = useTutorialStore((s) => s.step);
  const mine = useMemo(
    () => shownIssues(issues.filter((i) => (nodeId ? i.node_id === nodeId : i.edge_id === edgeId)), fresh, step),
    [issues, nodeId, edgeId, fresh, step],
  );
  if (mine.length === 0) return null;
  return (
    <ul className={`flex flex-col gap-1.5 ${className}`} data-testid="item-issues">
      {mine.map((i, k) => (
        <li key={k} className="rounded-field border border-ink bg-tint-out px-2 py-1.5 text-xs leading-relaxed text-on-tint-out">
          {i.level === "error" ? ko.itemIssues.itemIssues : ko.itemIssues.itemIssues2}: {i.message}
        </li>
      ))}
    </ul>
  );
}
