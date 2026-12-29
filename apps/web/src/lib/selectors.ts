/**
 * Store selectors used through `useShallow`. They must return values that compare equal for an unchanged graph:
 * an array of new objects never does, and React then re-renders until the page crashes.
 */
import type { AgentNode } from "./convert";

/** "<node id>\u0000<label>" for every session node. */
export function sessionKeys(nodes: AgentNode[]): string[] {
  return nodes.filter((n) => n.data.kind === "session").map((n) => `${n.id}\u0000${n.data.label || n.id}`);
}

export function splitKey(key: string): { id: string; label: string } {
  const [id, label] = key.split("\u0000");
  return { id, label };
}
