import {
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type EdgeChange,
  type NodeChange,
  type XYPosition,
} from "@xyflow/react";
import { create } from "zustand";
import { api, ApiError } from "@/lib/api";
import { makeNodeId, type PaletteEntry } from "@/lib/catalog";
import {
  type GraphRecord,
  apiToFlow,
  edgeView,
  flowToApi,
  snapshotOf,
  NODE_COMPONENT,
  type AgentEdge,
  type AgentNode,
  type NodeUi,
  type GraphBody,
  type Issue,
} from "@/lib/convert";
import { toPoint } from "@/lib/cardPlaces";
import { connectError, reaches } from "@/lib/connect";
import { useViewStore } from "./viewStore";
import { rememberOpened } from "@/lib/graphList";
import { ko } from "../copy/ko";

export const STORAGE_KEY = "agentloom.graphId";
const DEFAULT_NAME = ko.graphStore.defaultName;
const VALIDATE_DEBOUNCE_MS = 500;
const DEFAULT_MAX_ITERATIONS = 3;

type Status = "loading" | "ready" | "error";
/** unchecked = the engine could not be asked ("미확인"), checking = request pending or debounced. */
export type ValidationStatus = "unchecked" | "checking" | "done";
export type Severity = "error" | "warning";

type GraphState = {
  graphId: string | null;
  name: string;
  version: number; // 0 = never saved
  nodes: AgentNode[];
  edges: AgentEdge[];
  savedSnapshot: string;
  currentSnapshot: string;
  dirty: boolean;
  status: Status;
  saving: boolean;
  error: string | null;
  /** Bumped whenever a whole graph is loaded, so the canvas remounts and fits the view. */
  loadToken: number;

  issues: Issue[];
  validation: ValidationStatus;
  nodeIssues: Record<string, Severity>;
  edgeIssues: Record<string, Severity>;

  init: () => Promise<void>;
  /** An empty, unsaved graph: the editor shows the start screen. */
  newGraph: () => void;
  save: () => Promise<void>;
  setError: (message: string | null) => void;
  setName: (name: string) => void;
  /** Replaces the whole editor content with an unsaved graph (new from template, import). */
  loadGraph: (body: GraphBody) => void;
  /** Shows a graph as it was just saved. */
  openSaved: (rec: GraphRecord) => void;
  /** Replaces nodes and edges with the result of an accepted natural-language edit (unsaved: Ctrl+S saves it, a reload drops it). */
  applyEdited: (body: GraphBody) => void;
  onNodesChange: (changes: NodeChange<AgentNode>[]) => void;
  onEdgesChange: (changes: EdgeChange<AgentEdge>[]) => void;
  onConnect: (c: Connection) => void;
  addNode: (entry: PaletteEntry, position: XYPosition) => string;
  /** A node from the add-station list: connected from `from` when it was dragged out of that station. */
  addStation: (entry: PaletteEntry, card: XYPosition, from?: string) => string;
  setNodeLabel: (id: string, label: string) => void;
  /** Merges into node.config; a value of `undefined` removes the key. */
  patchNodeConfig: (id: string, patch: Record<string, unknown>) => void;
  setEdgeKind: (id: string, kind: "handoff" | "parallel" | "loop") => void;
  setNodeRemovable: (id: string, removable: boolean) => void;
  patchEdgeConfig: (id: string, patch: Record<string, unknown>) => void;
  /** Merges into the node's display fields. */
  patchNodeUi: (id: string, patch: NodeUi) => void;
  /** "정리하기": the cards take these places; pinned ones stay. */
  arrange: (cards: Record<string, XYPosition>) => void;
  /** Gives a card place to nodes that have none (a graph from before cards). Not an edit: a saved graph stays saved. */
  ensureCards: (cards: Record<string, XYPosition>) => void;
  deleteSelected: () => void;
  selectItem: (target: { nodeId?: string | null; edgeId?: string | null }) => void;
  validateNow: () => Promise<void>;
};

function applyPatch(config: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const next = { ...config };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete next[k];
    else next[k] = v;
  }
  return next;
}

function severityMaps(issues: Issue[]) {
  const nodeIssues: Record<string, Severity> = {};
  const edgeIssues: Record<string, Severity> = {};
  const bump = (map: Record<string, Severity>, id: string, level: Severity) => {
    if (map[id] !== "error") map[id] = level;
  };
  for (const i of issues) {
    if (i.node_id) bump(nodeIssues, i.node_id, i.level);
    if (i.edge_id) bump(edgeIssues, i.edge_id, i.level);
  }
  return { nodeIssues, edgeIssues };
}

export const useGraphStore = create<GraphState>((set, get) => {
  // Validation runs 0.5 s after the last edit; only the newest answer is applied.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let requestSeq = 0;

  const scheduleValidation = () => {
    if (typeof window === "undefined") return; // no browser: tests and SSR never call the engine
    clearTimeout(timer);
    set({ validation: "checking" });
    timer = setTimeout(() => void get().validateNow(), VALIDATE_DEBOUNCE_MS);
  };

  /**
   * Applies a change and recomputes `dirty`. Validation is scheduled only when the saved-form graph
   * actually changed, so selecting or measuring nodes does not trigger an engine call.
   */
  const commit = (patch: Partial<GraphState>): Partial<GraphState> => {
    const s = { ...get(), ...patch };
    const snap = snapshotOf(s.name, s.nodes, s.edges);
    if (snap !== get().currentSnapshot) queueMicrotask(scheduleValidation);
    return { ...patch, currentSnapshot: snap, dirty: snap !== s.savedSnapshot };
  };

  const updateNode = (id: string, fn: (n: AgentNode) => AgentNode) =>
    set((s) => commit({ nodes: s.nodes.map((n) => (n.id === id ? fn(n) : n)) }));
  const updateEdge = (id: string, fn: (e: AgentEdge) => AgentEdge) =>
    set((s) => commit({ edges: s.edges.map((e) => (e.id === id ? fn(e) : e)) }));

  const loadContent = (
    fields: { graphId: string | null; name: string; version: number; body: Pick<GraphBody, "nodes" | "edges">; saved: boolean },
  ) => {
    const { nodes, edges } = apiToFlow(fields.body);
    const snap = snapshotOf(fields.name, nodes, edges);
    set((s) => ({
      graphId: fields.graphId,
      name: fields.name,
      version: fields.version,
      nodes,
      edges,
      savedSnapshot: fields.saved ? snap : "", // never saved -> always dirty
      currentSnapshot: snap,
      dirty: !fields.saved,
      status: "ready",
      error: null,
      loadToken: s.loadToken + 1,
      issues: [],
      nodeIssues: {},
      edgeIssues: {},
      validation: "checking",
    }));
    void get().validateNow();
  };

  return {
    graphId: null,
    name: DEFAULT_NAME,
    version: 0,
    nodes: [],
    edges: [],
    savedSnapshot: "",
    currentSnapshot: "",
    dirty: false,
    status: "loading",
    saving: false,
    error: null,
    loadToken: 0,
    issues: [],
    validation: "unchecked",
    nodeIssues: {},
    edgeIssues: {},

    async init() {
      const id = typeof window === "undefined" ? null : window.localStorage.getItem(STORAGE_KEY);
      const blank = () => get().newGraph();
      if (!id) return blank();
      try {
        const rec = await api.getGraph(id);
        loadContent({ graphId: rec.id, name: rec.name, version: rec.version, body: rec, saved: true });
        rememberOpened(rec.id);
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) {
          // The stored id no longer exists (data/ was reset): start over instead of showing an error.
          window.localStorage.removeItem(STORAGE_KEY);
          return blank();
        }
        set({ status: "error", error: e instanceof Error ? e.message : String(e) });
      }
    },

    newGraph() {
      if (typeof window !== "undefined") window.localStorage.removeItem(STORAGE_KEY);
      loadContent({ graphId: null, name: DEFAULT_NAME, version: 0, body: { nodes: [], edges: [] }, saved: false });
    },

    openSaved(rec) {
      window.localStorage.setItem(STORAGE_KEY, rec.id);
      rememberOpened(rec.id);
      loadContent({ graphId: rec.id, name: rec.name, version: rec.version, body: rec, saved: true });
    },

    async save() {
      const { graphId, name, nodes, edges, saving } = get();
      if (saving) return;
      set({ saving: true, error: null });
      try {
        const body = flowToApi(name, nodes, edges);
        const rec = graphId ? await api.updateGraph(graphId, body) : await api.createGraph(body);
        window.localStorage.setItem(STORAGE_KEY, rec.id);
        rememberOpened(rec.id);
        set({
          graphId: rec.id,
          version: rec.version,
          savedSnapshot: snapshotOf(name, nodes, edges),
          saving: false,
        });
        set(commit({}));
      } catch (e) {
        set({ saving: false, error: e instanceof Error ? e.message : String(e) });
      }
    },

    setError: (message) => set({ error: message }),
    setName: (name) => set(commit({ name })),
    loadGraph: (body) => loadContent({ graphId: null, name: body.name, version: 0, body, saved: false }),

    applyEdited: (body) => {
      const { nodes, edges } = apiToFlow(body);
      set(commit({ nodes, edges }));
    },

    onNodesChange: (changes) => set((s) => commit({ nodes: applyNodeChanges(changes, s.nodes) })),
    onEdgesChange: (changes) => set((s) => commit({ edges: applyEdgeChanges(changes, s.edges) })),
    onConnect: (c) => {
      if (!c.source || !c.target) return;
      // A line that could never work is not drawn, and the reason is said where it was tried.
      const why = connectError(get().nodes, get().edges, c.source, c.target);
      useViewStore.getState().say(why);
      if (why) return;
      // A line back to something that already leads here is a loop; any other starts as a plain handoff.
      const back = reaches(get().edges, c.target, c.source);
      const kind = back ? "loop" : "handoff";
      const edge: AgentEdge = {
        id: `e_${crypto.randomUUID().slice(0, 8)}`,
        source: c.source,
        target: c.target,
        ...edgeView(kind),
        data: { kind, config: back ? { max_iterations: DEFAULT_MAX_ITERATIONS } : {} },
      };
      set((s) => commit({ edges: [...s.edges, edge] }));
      if (back) useViewStore.setState((s) => ({ fresh: [...s.fresh, edge.id] }));
      // Its condition is the next thing to set: show the connection's card.
      if (back) get().selectItem({ edgeId: edge.id });
    },

    addNode: (entry, position) => {
      const id = makeNodeId(entry.idPrefix, get().nodes.map((n) => n.id));
      const node: AgentNode = {
        id,
        type: NODE_COMPONENT,
        position,
        selected: true,
        data: { kind: entry.kind, label: entry.label, config: entry.config() },
      };
      set((s) =>
        commit({
          // the new node becomes the only selection so the inspector opens on it
          nodes: [...s.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)), node],
          edges: s.edges.map((e) => (e.selected ? { ...e, selected: false } : e)),
        }),
      );
      return id;
    },

    addStation: (entry, card, from) => {
      // `position` stays the small-station place the read-only maps draw from.
      const id = get().addNode(entry, toPoint(card));
      get().patchNodeUi(id, { card_pos: card });
      if (from) get().onConnect({ source: from, target: id, sourceHandle: null, targetHandle: null });
      useViewStore.setState((s) => ({ fresh: [...s.fresh, id] }));
      return id;
    },

    setNodeLabel: (id, label) => updateNode(id, (n) => ({ ...n, data: { ...n.data, label } })),
    patchNodeConfig: (id, patch) =>
      updateNode(id, (n) => ({ ...n, data: { ...n.data, config: applyPatch(n.data.config, patch) } })),

    setNodeRemovable: (id, removable) =>
      updateNode(id, (n) => ({ ...n, data: { ...n.data, removable: removable ? true : undefined } })),
    setEdgeKind: (id, kind) =>
      updateEdge(id, (e) => {
        const config = { ...(e.data?.config ?? {}) };
        // A loop needs an iteration cap (the engine rejects it otherwise); a handoff has none.
        if (kind === "loop") config.max_iterations ??= DEFAULT_MAX_ITERATIONS;
        else delete config.max_iterations;
        return { ...e, ...edgeView(kind), data: { kind, config } };
      }),
    patchEdgeConfig: (id, patch) =>
      updateEdge(id, (e) => ({
        ...e,
        data: { kind: e.data?.kind ?? "handoff", config: applyPatch(e.data?.config ?? {}, patch) },
      })),

    patchNodeUi: (id, patch) => updateNode(id, (n) => ({ ...n, data: { ...n.data, ui: { ...n.data.ui, ...patch } } })),
    arrange: (cards) =>
      set((s) =>
        commit({
          nodes: s.nodes.map((n) => (n.data.ui?.pinned && n.data.ui.card_pos) || !cards[n.id] ? n : { ...n, data: { ...n.data, ui: { ...n.data.ui, card_pos: cards[n.id] } } }),
        }),
      ),
    ensureCards: (cards) =>
      set((s) => {
        const nodes = s.nodes.map((n) => (n.data.ui?.card_pos || !cards[n.id] ? n : { ...n, data: { ...n.data, ui: { ...n.data.ui, card_pos: cards[n.id] } } }));
        const snap = snapshotOf(s.name, nodes, s.edges);
        return { nodes, currentSnapshot: snap, ...(s.dirty ? {} : { savedSnapshot: snap }) };
      }),
    deleteSelected: () =>
      set((s) => {
        const gone = new Set(s.nodes.filter((n) => n.selected).map((n) => n.id));
        return commit({
          nodes: s.nodes.filter((n) => !gone.has(n.id)),
          edges: s.edges.filter((e) => !e.selected && !gone.has(e.source) && !gone.has(e.target)),
        });
      }),

    selectItem: ({ nodeId, edgeId }) =>
      set((s) => ({
        nodes: s.nodes.map((n) => ({ ...n, selected: n.id === nodeId })),
        edges: s.edges.map((e) => ({ ...e, selected: e.id === edgeId })),
      })),

    async validateNow() {
      clearTimeout(timer);
      const { graphId, name, nodes, edges } = get();
      const mine = ++requestSeq;
      set({ validation: "checking" });
      try {
        const issues = await api.validate(graphId, flowToApi(name, nodes, edges));
        if (mine !== requestSeq) return; // a newer edit already asked again
        set({ issues, validation: "done", ...severityMaps(issues) });
      } catch {
        if (mine !== requestSeq) return;
        // Engine down or the graph body was refused: show "미확인" rather than stale results.
        set({ issues: [], validation: "unchecked", nodeIssues: {}, edgeIssues: {} });
      }
    },
  };
});
