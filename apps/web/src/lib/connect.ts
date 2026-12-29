/** Why two stations cannot be joined, in one sentence; null when they can. Mirrors the engine's graph/validate.py. */
import { STAGE_KINDS } from "./convert";
import { josa } from "./josa";
import { ko } from "../copy/ko";

type Node = { id: string; data: { kind: string; label: string } };
type Edge = { source: string; target: string; data?: { kind: string } };

/** What each kind of station hands on, as the sentence says it. */
const GIVES: Record<string, string> = { train: ko.connect.givesTrain, register: ko.connect.givesRegister, eval: ko.connect.givesEval, promote: ko.connect.givesPromote, scicheck: ko.connect.givesScicheck, export: ko.connect.givesExport };

export const topic = (word: string): string => josa(word, "은/는");

/** Whether the forward connections lead from one node to another. */
export function reaches(edges: Edge[], from: string, to: string): boolean {
  const seen = new Set([from]);
  for (const id of seen) {
    for (const e of edges) if (e.source === id && e.data?.kind !== "loop") seen.add(e.target);
  }
  return seen.has(to);
}

export function connectError(nodes: Node[], edges: Edge[], source: string, target: string): string | null {
  const from = nodes.find((n) => n.id === source);
  const to = nodes.find((n) => n.id === target);
  if (!from || !to) return ko.connect.connectError;
  const name = (n: Node) => n.data.label || ko.connect.connectError2;
  if (source === target) return ko.connect.connectError3;
  if (edges.some((e) => e.source === source && e.target === target)) return ko.connect.connectError4(name(from), josa(name(to), "로/으로"));
  if (to.data.kind === "dataset") return ko.connect.connectError5(topic(name(to)));
  const fromStage = STAGE_KINDS.includes(from.data.kind);
  const toStage = STAGE_KINDS.includes(to.data.kind);
  if (fromStage && !toStage) return ko.connect.connectError7(topic(name(to)), name(from), GIVES[from.data.kind] ?? ko.connect.connectError6);
  if (toStage && !fromStage && from.data.kind !== "export") {
    return ko.connect.connectError8(topic(name(to)), name(from));
  }
  if ((fromStage || toStage) && reaches(edges, target, source)) return ko.connect.connectError9;
  return null;
}
