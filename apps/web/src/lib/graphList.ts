/** The "my graphs" list: which was opened last, and the one word about its last run. */
import type { GraphBody } from "./convert";
import { borrowLayout } from "./groups";
import type { RunStatus } from "./runEvents";
import { RUN_STATUS_LABEL } from "./runEvents";
import { ko } from "../copy/ko";

const KEY = "agentloom.opened"; // graph id -> ISO time it was last opened in this browser

export function openedTimes(): Record<string, string> {
  try {
    return JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

export function rememberOpened(id: string): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  window.localStorage.setItem(KEY, JSON.stringify({ ...openedTimes(), [id]: new Date().toISOString() }));
}

/** Most recently opened first; a graph never opened here goes by when it was last saved. */
export function byRecent<G extends { id: string; updated_at: string }>(graphs: G[], opened: Record<string, string>): G[] {
  const at = (g: G) => Math.max(Date.parse(opened[g.id] ?? "") || 0, Date.parse(g.updated_at) || 0);
  return [...graphs].sort((a, b) => at(b) - at(a));
}

/** The graph with the sections of the template it was made from, when it was saved without any (as the run list does). */
export function sectioned(graph: GraphBody, templates: { graph: GraphBody }[]): GraphBody {
  const nodes = graph.nodes ?? [];
  const placed = nodes.map((n) => ({ id: n.id, position: n.position ?? { x: 0, y: 0 }, data: { kind: n.type ?? "session", group: n.group ?? undefined } }));
  const got = borrowLayout(placed, templates);
  return { ...graph, nodes: nodes.map((n, i) => ({ ...n, group: got[i].data.group })) as GraphBody["nodes"] };
}

type Run = { id: string; graph_id: string; status: string };

/** One word for the newest run of a graph (`runs` come newest first): a round says whether it was promoted. */
export function lastResult(graphId: string, runs: Run[], promoted: Record<string, boolean | null | undefined>): string {
  const run = runs.find((r) => r.graph_id === graphId);
  if (!run) return ko.graphList.neverRun;
  const decided = promoted[run.id];
  if (run.status !== "completed") return RUN_STATUS_LABEL[run.status as RunStatus] ?? run.status;
  return decided == null ? ko.graphList.done : decided ? ko.runsList.row : ko.runsList.row2;
}
