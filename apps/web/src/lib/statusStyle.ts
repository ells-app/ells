import type { NodeStatus } from "./runEvents";

/** Tailwind classes per node run state: the editor canvas and the history canvas look the same. */
export const STATUS_BORDER: Partial<Record<NodeStatus, string>> = {
  running: "border-ink animate-pulse",
  completed: "border-ink",
  reused: "border-line",
  failed: "border-ink",
  interrupted: "border-line-2",
  waiting_human: "border-line-2 animate-pulse",
  waiting_resources: "border-line-2 border-dashed",
  waiting_quota: "border-line-2 border-dashed animate-pulse",
  rejected: "border-ink",
};
export const STATUS_DOT: Record<NodeStatus, string> = {
  pending: "bg-line",
  running: "bg-ink",
  completed: "bg-ink",
  reused: "bg-dim",
  failed: "bg-ink",
  skipped: "bg-line",
  cancelled: "bg-line-2",
  interrupted: "bg-line-2",
  waiting_human: "bg-line-2",
  waiting_resources: "bg-line-2",
  waiting_quota: "bg-line-2",
  rejected: "bg-ink",
};
export const STATUS_TEXT: Record<NodeStatus, string> = {
  pending: "text-dim",
  running: "text-ink",
  completed: "text-ink",
  reused: "text-dim",
  failed: "text-ink",
  skipped: "text-dim",
  cancelled: "text-ink",
  interrupted: "text-ink",
  waiting_human: "text-ink",
  waiting_resources: "text-ink",
  waiting_quota: "text-ink",
  rejected: "text-ink",
};