/**
 * Run events (engine `runtime/events.py`) folded into what the canvas shows. Pure: no React, no network.
 * The reducer keeps the object of every node it did not touch, so a node component that selects
 * `run.nodes[id]` re-renders only when its own state changes.
 */

export type RunStatus =
  | "running"
  | "waiting_human"
  | "waiting_quota"
  | "paused"
  | "paused_budget"
  | "interrupted"
  | "completed"
  | "failed"
  | "cancelled";
export type NodeStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "skipped"
  | "cancelled"
  | "reused"
  | "interrupted"
  | "waiting_human"
  | "waiting_resources"
  | "waiting_quota"
  | "rejected";

import { fmtClock } from "./format";
import { ko } from "../copy/ko";

export type RunEvent = { type: string; run_id: string; item_index?: number; ts?: string } & Record<string, unknown>;

export type NodeView = {
  status: NodeStatus;
  /** 0-based pass number of the latest start (a loop makes it grow). */
  iteration: number;
  /** Most passes this node can have because of loops it takes part in (max_iterations + 1); 0 = not in a loop. */
  maxAttempts: number;
  error?: string;
  /** A local model: how much memory it takes (MB), shown while it runs. */
  sizeMb?: number;
  /** Why it waits for a free slot (`waiting_resources`). */
  note?: string;
};

/** A `human` node waiting for an answer. */
export type PendingApproval = {
  nodeId: string;
  itemIndex: number;
  label: string;
  message: string;
  input: string;
  inputTruncated: boolean;
};

export type RunView = {
  runId: string;
  status: RunStatus;
  /** Nodes of the graph (the "3/5" of the badge). */
  total: number;
  nodes: Record<string, NodeView>;
  error?: string;
  pausedDetail?: string;
  /** `waiting_quota`: when the run expects to go on (ISO, UTC). */
  resumeAt?: string;
  /** Dataset runs: how many items there are, which one is on (1-based) and how many have ended. 0 = no dataset. */
  itemCount: number;
  itemPos: number;
  itemsDone: number;
  itemLabel?: string;
  pending?: PendingApproval;
};

const PENDING: NodeView = { status: "pending", iteration: 0, maxAttempts: 0 };

export function startView(runId: string): RunView {
  return { runId, status: "running", total: 0, nodes: {}, itemCount: 0, itemPos: 0, itemsDone: 0 };
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" ? v : 0);

function setNode(view: RunView, id: string, patch: Partial<NodeView>): RunView {
  if (!id) return view;
  const prev = view.nodes[id] ?? PENDING;
  return { ...view, nodes: { ...view.nodes, [id]: { ...prev, ...patch } } };
}

/** A node that was mid-call when the run stopped is not running any more. */
function stopRunning(view: RunView, to: NodeStatus): RunView {
  const nodes = { ...view.nodes };
  for (const [id, n] of Object.entries(nodes)) if (n.status === "running") nodes[id] = { ...n, status: to };
  return { ...view, nodes };
}

export function applyRunEvent(view: RunView, ev: RunEvent): RunView {
  if (ev.run_id !== view.runId) return view;
  switch (ev.type) {
    case "run_started":
      return { ...view, status: "running", total: num(ev.node_count), itemCount: num(ev.item_count) };
    case "item_started":
      // A new item runs the whole graph again: forget what the previous one did to the nodes.
      return { ...view, nodes: {}, itemPos: num(ev.position), itemCount: num(ev.item_count) || view.itemCount, itemLabel: str(ev.label) };
    case "item_finished":
      return { ...view, itemsDone: Math.max(view.itemsDone, num(ev.position)) };
    case "waiting_human":
      return {
        ...setNode(view, str(ev.node_id), { status: "waiting_human", iteration: num(ev.iteration) }),
        status: "waiting_human",
        pending: {
          nodeId: str(ev.node_id),
          itemIndex: num(ev.item_index),
          label: str(ev.label),
          message: str(ev.message),
          input: str(ev.input),
          inputTruncated: ev.input_truncated === true,
        },
      };
    case "human_decided":
      return { ...view, status: "running", pending: undefined };
    case "node_rejected":
      return setNode(view, str(ev.node_id), { status: "rejected", iteration: num(ev.iteration), error: str(ev.error) });
    case "node_waiting":
      return setNode(view, str(ev.node_id), { status: "waiting_resources", iteration: num(ev.iteration), note: str(ev.reason) });
    case "node_started":
      return setNode(view, str(ev.node_id), {
        status: "running", iteration: num(ev.iteration), error: undefined, note: undefined,
        sizeMb: ev.local === true && num(ev.size_mb) > 0 ? num(ev.size_mb) : undefined,
      });
    case "waiting_quota":
      return {
        ...setNode(view, str(ev.node_id), { status: "waiting_quota", iteration: num(ev.iteration), error: undefined, note: str(ev.reason) }),
        status: "waiting_quota", resumeAt: str(ev.resume_at) || undefined, pausedDetail: str(ev.reason),
      };
    case "quota_resumed":
      return { ...view, status: "running", resumeAt: undefined, pausedDetail: undefined };
    case "stage_progress": // the last line a training / registration / evaluation printed
      return setNode(view, str(ev.node_id), { note: str(ev.line) });
    case "node_finished":
      return setNode(view, str(ev.node_id), { status: "completed", iteration: num(ev.iteration), note: undefined });
    case "node_failed":
      return setNode(view, str(ev.node_id), { status: "failed", iteration: num(ev.iteration), error: str(ev.error) });
    case "node_skipped":
      return setNode(view, str(ev.node_id), { status: "skipped", iteration: num(ev.iteration) });
    case "loop_iteration": {
      const max = num(ev.max_iterations) + 1;
      let next = view;
      // The loop is about to re-run its stretch: both ends show the pass count, and the target is up next.
      for (const id of [str(ev.source), str(ev.target)]) {
        const prev = next.nodes[id];
        if (!prev || prev.maxAttempts < max) next = setNode(next, id, { maxAttempts: max });
      }
      return next;
    }
    case "run_finished":
      return { ...view, status: "completed" };
    case "run_failed":
      return { ...view, status: "failed", error: str(ev.error) };
    case "run_cancelled":
      return { ...stopRunning(view, "cancelled"), status: "cancelled" };
    case "run_paused":
      return { ...view, status: ev.reason === "user" ? "paused" : "paused_budget", pausedDetail: str(ev.detail) };
    case "run_resumed":
      return { ...view, status: "running", total: num(ev.node_count) || view.total, error: undefined, pausedDetail: undefined, resumeAt: undefined, pending: undefined };
    default:
      return view;
  }
}

/** Over for now: finished, or stopped so that someone has to continue it. A run waiting for a person is not over. */
export const isTerminal = (s: RunStatus) => s !== "running" && s !== "waiting_human" && s !== "waiting_quota";

/** Nodes that are over for now (finished or skipped): the "3/5" of the badge. */
export function doneCount(view: RunView): number {
  return Object.values(view.nodes).filter((n) => n.status === "completed" || n.status === "skipped").length;
}

/** "시도 2/4" while a node is part of a loop and has gone past its first pass (or is running one); else null. */
export function attemptLabel(n: NodeView | undefined): string | null {
  if (!n || n.maxAttempts === 0) return null;
  if (n.iteration === 0 && n.status !== "running") return null;
  return ko.runEvents.attemptLabel(n.iteration + 1, n.maxAttempts);
}

export const STATUS_LABEL: Record<NodeStatus, string> = {
  pending: ko.runEvents.statusLabelPending,
  running: ko.runEvents.statusLabelRunning,
  completed: ko.runEvents.statusLabelCompleted,
  failed: ko.runEvents.statusLabelFailed,
  skipped: ko.runEvents.statusLabelSkipped,
  cancelled: ko.runEvents.statusLabelCancelled,
  reused: ko.runEvents.statusLabelReused,
  interrupted: ko.runEvents.statusLabelInterrupted,
  waiting_human: ko.runEvents.statusLabelWaitingHuman,
  waiting_resources: ko.runEvents.statusLabelWaitingResources,
  waiting_quota: ko.runEvents.statusLabelWaitingQuota,
  rejected: ko.runEvents.statusLabelRejected,
};

export const RUN_STATUS_LABEL: Record<RunStatus, string> = {
  running: ko.runEvents.statusLabelRunning,
  waiting_human: ko.runEvents.runStatusLabelWaitingHuman,
  waiting_quota: ko.runEvents.statusLabelWaitingQuota,
  completed: ko.runEvents.statusLabelCompleted,
  failed: ko.runEvents.statusLabelFailed,
  cancelled: ko.runEvents.statusLabelCancelled,
  paused: ko.runEvents.runStatusLabelPaused,
  paused_budget: ko.runEvents.runStatusLabelPausedBudget,
  interrupted: ko.runEvents.runStatusLabelInterrupted,
};

/** Top-bar text of a run waiting for a usage limit: "한도 대기 · 재개 예정 21:40". */
export function quotaBadge(view: RunView): string {
  const at = view.resumeAt ? fmtClock(view.resumeAt) : "";
  return at ? ko.runEvents.quotaBadge(at) : ko.runEvents.statusLabelWaitingQuota;
}

export const RESUMABLE: RunStatus[] = ["paused", "paused_budget", "interrupted"];
export const isResumable = (s: RunStatus) => RESUMABLE.includes(s);

type DetailNodeRun = { node_id: string; item_index?: number; status: string; iteration: number; error?: string | null; retry_reason?: string | null };
type DetailItem = { status: string };
type DetailPending = { node_id: string; item_index: number; label?: string; message?: string; input_text?: string };

/** The canvas state of a run that was not watched from its start (page reload, engine restart, history page):
 *  the latest record of every node of the item that is on (or was last). Events that arrive afterwards are applied on top. */
export function viewFromDetail(
  d: {
    id: string;
    status: string;
    error?: string | null;
    paused_reason?: string | null;
    resume_at?: string | null;
    node_runs?: DetailNodeRun[];
    items?: DetailItem[];
    pending_human?: DetailPending | null;
  },
  total: number,
): RunView {
  const rows = d.node_runs ?? [];
  const current = rows.length ? (rows[rows.length - 1].item_index ?? 0) : 0;
  const nodes: Record<string, NodeView> = {};
  for (const n of rows) {
    if ((n.item_index ?? 0) !== current) continue;
    // the call that hit a usage limit is on record as failed, but the run is waiting to make it again
    const limited = d.status === "waiting_quota" && n.status === "failed" && n.retry_reason === "rate_limited";
    nodes[n.node_id] = {
      status: (limited ? "waiting_quota" : n.status) as NodeStatus,
      iteration: n.iteration,
      maxAttempts: 0,
      error: n.error ?? undefined,
    };
  }
  const items = d.items ?? [];
  const p = d.pending_human;
  return {
    runId: d.id,
    status: d.status as RunStatus,
    total,
    nodes,
    error: d.error ?? undefined,
    pausedDetail: d.paused_reason ?? undefined,
    resumeAt: d.resume_at ?? undefined,
    itemCount: items.length,
    itemPos: items.length ? Math.min(current + 1, items.length) : 0,
    itemsDone: items.filter((i) => ["completed", "failed", "rejected"].includes(i.status)).length,
    pending: p
      ? {
          nodeId: p.node_id,
          itemIndex: p.item_index,
          label: p.label ?? p.node_id,
          message: p.message ?? "",
          input: p.input_text ?? "",
          inputTruncated: false,
        }
      : undefined,
  };
}