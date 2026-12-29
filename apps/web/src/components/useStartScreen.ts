"use client";

import { useGraphStore } from "@/store/graphStore";
import { useTutorialStore } from "@/store/tutorialStore";
import { useViewStore } from "@/store/viewStore";

/** Whether the empty editor is offering ways to begin (the right column and "말로 고치기" make way for it). */
export function useStartScreen(): boolean {
  const empty = useGraphStore((s) => s.status === "ready" && s.nodes.length === 0);
  const loadToken = useGraphStore((s) => s.loadToken);
  const blankFor = useViewStore((s) => s.blankFor);
  const inTutorial = useTutorialStore((s) => s.step !== null);
  return empty && !inTutorial && blankFor !== loadToken;
}
