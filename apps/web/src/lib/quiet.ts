/**
 * When a warning stays unsaid: on a station just put down, until it is left or a run is asked for, and during the
 * tutorial until its run step. Errors are always shown.
 */
import { STEPS } from "./tutorial";

type Issue = { level: string; node_id?: string | null; edge_id?: string | null };

export function isQuiet(level: string | undefined, id: string | null | undefined, fresh: string[], tutorialStep: number | null): boolean {
  if (level !== "warning") return false;
  if (tutorialStep !== null && tutorialStep < STEPS.length - 1) return true;
  return Boolean(id) && fresh.includes(id!);
}

export const shownIssues = <I extends Issue>(issues: I[], fresh: string[], tutorialStep: number | null): I[] =>
  issues.filter((i) => !isQuiet(i.level, i.node_id ?? i.edge_id, fresh, tutorialStep));

/** The just-added ids that are still being worked on. */
export const stillFresh = (fresh: string[], selected: Set<string>, editing: string | null): string[] =>
  fresh.filter((id) => selected.has(id) || id === editing);
