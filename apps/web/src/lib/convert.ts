import type { Edge, MarkerType, Node } from "@xyflow/react";
import type { components } from "@/types/api";

export type GraphRecord = components["schemas"]["GraphRecord"];
export type GraphBody = components["schemas"]["GraphBody"];
export type Issue = components["schemas"]["Issue"];
export type TemplateInfo = components["schemas"]["TemplateInfo"];
export type OllamaModels = components["schemas"]["OllamaModels"];
export type Helper = components["schemas"]["Helper"];
export type RunSummary = components["schemas"]["RunSummary"];
export type RunDetail = components["schemas"]["RunDetail"];
export type NodeRunOut = components["schemas"]["NodeRunOut"];
export type RunnerStatus = components["schemas"]["RunnerStatus"];
export type RunCreate = components["schemas"]["RunCreate"];
export type ResumeRequest = components["schemas"]["ResumeRequest"];
export type CheckpointOut = components["schemas"]["CheckpointOut"];
export type ItemOut = components["schemas"]["ItemOut"];
export type ExportOut = components["schemas"]["ExportOut"];
export type PendingHuman = components["schemas"]["PendingHuman"];
export type GraphSummary = components["schemas"]["GraphSummary"];
export type ExperimentCreate = components["schemas"]["ExperimentCreate"];
export type ExperimentSummary = components["schemas"]["ExperimentSummary"];
export type Settings = components["schemas"]["Settings"];
export type ResourcesOut = components["schemas"]["ResourcesOut"];
export type ExperimentDetail = components["schemas"]["ExperimentDetail"];
export type ExperimentResult = components["schemas"]["ExperimentResult"];
export type MetricResult = components["schemas"]["MetricResult"];
export type AblationResult = components["schemas"]["AblationResult"];
export type TuneResult = components["schemas"]["TuneResult"];
export type TuneStep = components["schemas"]["TuneStep"];
export type ModelChoice = components["schemas"]["ModelChoice"];
export type AblationRow = components["schemas"]["AblationRow"];
export type PairedOut = components["schemas"]["PairedOut"];
export type EditPreview = components["schemas"]["EditPreview"];
export type EditProposeRequest = components["schemas"]["EditProposeRequest"];
export type PatchDiff = components["schemas"]["PatchDiff"];
export type ResultDocument = components["schemas"]["Document"];
export type Tool = components["schemas"]["Tool"];
export type Upload = components["schemas"]["Upload"];
export type InputConfig = components["schemas"]["InputConfig"];
export type Criterion = components["schemas"]["Criterion"];
export type CompareDetail = components["schemas"]["CompareDetail"];
export type CompareCreate = components["schemas"]["CompareCreate"];
export type PickView = components["schemas"]["PickView"];

type ApiNode = NonNullable<GraphBody["nodes"]>[number];
type ApiEdge = NonNullable<GraphBody["edges"]>[number];

/** Engine node types the editor knows. train/register/eval are stage nodes: they run once, after all items. */
export const NODE_KINDS = ["session", "dataset", "human", "checkpoint", "export", "router", "train", "register", "eval", "promote", "scicheck", "input", "output"] as const;
export const STAGE_KINDS: readonly string[] = ["train", "register", "eval", "promote", "scicheck"];
export type NodeKind = (typeof NODE_KINDS)[number];
export const EDGE_KINDS = ["handoff", "parallel", "loop"] as const;
export type EdgeKind = (typeof EDGE_KINDS)[number];

export type NodeUi = { map_pos?: { x: number; y: number }; card_pos?: { x: number; y: number }; pinned?: boolean; memo?: string };

/** The data we keep on every React Flow node. */
export type AgentNodeData = {
  kind: string; // engine node type, see NODE_KINDS
  label: string;
  config: Record<string, unknown>;
  /** The ablation experiment may take this node out (saved with the node only when true). */
  removable?: boolean;
  /** Canvas-only: the box this node is drawn in (saved with the graph, never read by a run). */
  group?: string;
  /** Display-only fields (place in the map view, pin, memo); runs never read them. */
  ui?: NodeUi;
  /** Natural-language edit preview only (never saved): added = dashed, removed = faded, updated = ringed. */
  ghost?: "added" | "removed" | "updated";
};
export type AgentNode = Node<AgentNodeData, "agent">;

export type AgentEdgeData = {
  kind: string; // engine edge type, see EDGE_KINDS
  config: Record<string, unknown>;
  ghost?: "added" | "removed";
};
export type AgentEdge = Edge<AgentEdgeData>;

/** React Flow component key used for every engine node type (the component switches on data.kind). */
export const NODE_COMPONENT = "agent" as const;

export const LOOP_COLOR = "var(--color-line-2)";
export const EDGE_COLOR = "var(--color-line-3)";
export const PARALLEL_COLOR = "var(--color-line-1)";

/** View-only edge props derived from the engine edge type. They never reach the saved JSON. */
export function edgeView(kind: string): Pick<AgentEdge, "type" | "markerEnd"> {
  return {
    type: kind === "loop" ? "loop" : kind === "parallel" ? "parallel" : "handoff",
    markerEnd: { type: "arrowclosed" as MarkerType, color: kind === "loop" ? LOOP_COLOR : kind === "parallel" ? PARALLEL_COLOR : EDGE_COLOR },
  };
}

/** Only what says something is kept, so a graph nobody arranged is saved exactly as before. */
function uiOf(ui: ApiNode["ui"] | NodeUi | null | undefined): { ui?: NodeUi } {
  const out: NodeUi = {
    ...(ui?.map_pos ? { map_pos: { x: ui.map_pos.x ?? 0, y: ui.map_pos.y ?? 0 } } : {}),
    ...(ui?.card_pos ? { card_pos: { x: ui.card_pos.x ?? 0, y: ui.card_pos.y ?? 0 } } : {}),
    ...(ui?.pinned ? { pinned: true } : {}),
    ...(ui?.memo ? { memo: ui.memo } : {}),
  };
  return Object.keys(out).length ? { ui: out } : {};
}

export function apiToFlow(graph: Pick<GraphBody, "nodes" | "edges">): {
  nodes: AgentNode[];
  edges: AgentEdge[];
} {
  // The generated types mark list fields optional (they have server defaults).
  const nodes: AgentNode[] = (graph.nodes ?? []).map((n) => ({
    id: n.id,
    type: NODE_COMPONENT,
    position: { x: n.ui?.free_pos?.x ?? n.position?.x ?? 0, y: n.ui?.free_pos?.y ?? n.position?.y ?? 0 },
    data: {
      kind: n.type ?? "session",
      label: n.label ?? "",
      config: (n.config ?? {}) as Record<string, unknown>,
      ...(n.removable === true ? { removable: true } : {}),
      ...(n.group ? { group: n.group } : {}),
      ...uiOf(n.ui),
    },
  }));
  const edges: AgentEdge[] = (graph.edges ?? []).map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    ...edgeView(e.type ?? "handoff"),
    data: { kind: e.type ?? "handoff", config: (e.config ?? {}) as Record<string, unknown> },
  }));
  return { nodes, edges };
}

/** Store graph -> engine JSON. Only schema fields are emitted, so view state never leaks into saved versions. */
export function flowToApi(name: string, nodes: AgentNode[], edges: AgentEdge[]): GraphBody {
  return {
    name,
    nodes: nodes.map(
      (n) =>
        ({
          id: n.id,
          type: n.data.kind,
          label: n.data.label,
          position: { x: n.position.x, y: n.position.y },
          config: n.data.config,
          ...(n.data.removable ? { removable: true } : {}),
          ...(n.data.group ? { group: n.data.group } : {}),
          ...(uiOf(n.data.ui).ui ? { ui: { free_pos: { x: n.position.x, y: n.position.y }, ...uiOf(n.data.ui).ui } } : {}),
        }) as ApiNode,
    ),
    edges: edges.map(
      (e) =>
        ({
          id: e.id,
          source: e.source,
          target: e.target,
          type: e.data?.kind ?? "handoff",
          config: e.data?.config ?? {},
        }) as ApiEdge,
    ),
  };
}

/** Stable string used to decide whether the graph differs from the last saved version. */
export function snapshotOf(name: string, nodes: AgentNode[], edges: AgentEdge[]): string {
  return JSON.stringify(flowToApi(name, nodes, edges));
}

export type HomeRounds = components["schemas"]["HomeRounds"];
export type RoundPoint = components["schemas"]["RoundPoint"];
export type HomePc = components["schemas"]["HomePc"];

export type Connection = components["schemas"]["Connection"];
export type PullState = components["schemas"]["PullState"];
export type KeyTest = components["schemas"]["KeyTest"];
export type Folders = components["schemas"]["Folders"];
export type Paths = components["schemas"]["Paths"];
export type Library = components["schemas"]["Library"];
