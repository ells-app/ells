import { worded } from "../lib/engineText";
import { create } from "zustand";
import { api, ApiError, runSocketUrl } from "@/lib/api";
import type { ExportOut, ItemOut, NodeRunOut, RunnerStatus, RunSummary } from "@/lib/convert";
import {
  applyRunEvent,
  isResumable,
  isTerminal,
  startView,
  viewFromDetail,
  type RunEvent,
  type RunStatus,
  type RunView,
} from "@/lib/runEvents";
import { useGraphStore } from "./graphStore";
import { useViewStore } from "./viewStore";
import { ko } from "../copy/ko";

type RunState = {
  run: RunView | null;
  /** The engine's record of the current run (config, kind ...), refreshed with `nodeRuns`. */
  info: RunSummary | null;
  /** Recorded node runs of the current run (input, output, tokens, time), refreshed as nodes finish. */
  nodeRuns: NodeRunOut[];
  /** Dataset runs: how every item stands, and the files the export nodes wrote (for the 실행 요약). */
  items: ItemOut[];
  exports: ExportOut[];
  /** The approval panel was closed with "나중에" (the run keeps waiting; the top bar can open it again). */
  approvalHidden: boolean;
  setApprovalHidden: (hidden: boolean) => void;
  starting: boolean;
  runners: RunnerStatus[] | null;
  /** Short confirmation next to the run buttons ("체크포인트 저장됨"); clears itself. */
  notice: string | null;

  start: () => Promise<void>;
  cancel: () => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
  checkpoint: () => Promise<void>;
  /** Answers the question a `human` node is waiting on. */
  decide: (decision: "approve" | "reject", note: string) => Promise<void>;
  /** After a reload: pick up the graph's latest run if it is still going or can be continued. */
  restoreLatest: (graphId: string) => Promise<void>;
  /** Forgets the run (a different graph was loaded). */
  reset: () => void;
  refreshRunners: () => Promise<void>;
};

const POLL_MS = 1000;
const NOTICE_MS = 3500;

export const useRunStore = create<RunState>((set, get) => {
  let socket: WebSocket | null = null;
  let poller: ReturnType<typeof setInterval> | undefined;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0; // bumps on every start/reset so late messages of an old run are dropped

  const notify = (text: string) => {
    clearTimeout(noticeTimer);
    set({ notice: text });
    noticeTimer = setTimeout(() => set({ notice: null }), NOTICE_MS);
  };
  const fail = (e: unknown) => useGraphStore.getState().setError(e instanceof Error ? e.message : String(e));

  const closeLive = () => {
    if (socket) {
      socket.onmessage = socket.onclose = socket.onerror = null;
      socket.close();
      socket = null;
    }
    clearInterval(poller);
    clearTimeout(refreshTimer);
  };

  const loadDetail = async (runId: string, gen: number) => {
    try {
      const d = await api.getRun(runId);
      if (gen === generation) set({ nodeRuns: d.node_runs ?? [], info: d, items: d.items ?? [], exports: d.exports ?? [] });
      return d;
    } catch {
      return null;
    }
  };
  const refreshSoon = (runId: string, gen: number) => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => void loadDetail(runId, gen), 150);
  };

  const onEvent = (ev: RunEvent, gen: number) => {
    if (gen !== generation) return;
    const cur = get().run;
    if (!cur) return;
    const next = applyRunEvent(cur, ev);
    if (next !== cur) set({ run: next });
    if (ev.type === "checkpoint_saved") notify(ko.runStore.useRunStore);
    if (ev.type === "waiting_human") set({ approvalHidden: false });
    if (/^(node_|run_|item_|human_|waiting_)/.test(ev.type)) refreshSoon(cur.runId, gen);
    if (isTerminal(next.status)) {
      closeLive(); // also drops the pending refresh above, so load the final records right now
      void loadDetail(cur.runId, gen);
    }
  };

  /** No socket (engine restarted, blocked): ask the engine for the run every second until it stops. */
  const startPolling = (runId: string, gen: number) => {
    clearInterval(poller);
    poller = setInterval(async () => {
      const d = await loadDetail(runId, gen);
      if (!d || gen !== generation) return;
      const cur = get().run;
      if (!cur) return;
      const view = viewFromDetail(d, cur.total);
      set({ run: { ...view, nodes: { ...cur.nodes, ...view.nodes } } });
      if (isTerminal(view.status)) closeLive();
    }, POLL_MS);
  };

  const connect = (runId: string, gen: number) => {
    try {
      socket = new WebSocket(runSocketUrl(runId));
    } catch {
      return startPolling(runId, gen);
    }
    socket.onmessage = (m) => {
      try {
        const ev = worded(JSON.parse(String(m.data)) as RunEvent);
        if (ev.type === "run_snapshot") {
          // The run stopped before this engine started: no event history, only where it ended up.
          void loadDetail(runId, gen).then((d) => {
            if (d && gen === generation) set((s) => ({ run: s.run && { ...s.run, status: d.status as RunStatus, error: d.error ?? undefined } }));
          });
          return;
        }
        onEvent(ev, gen);
      } catch {
        /* a malformed frame is ignored */
      }
    };
    // A close before the run's last event means the connection dropped: fall back to polling.
    socket.onclose = () => {
      const cur = get().run;
      if (gen === generation && cur && !isTerminal(cur.status)) startPolling(runId, gen);
    };
  };

  /** Shows a run that exists already (restored after reload, or just resumed): the records first, live events on top. */
  const attach = async (runId: string) => {
    closeLive();
    const gen = ++generation;
    const d = await loadDetail(runId, gen);
    if (!d || gen !== generation) return;
    set({ run: viewFromDetail(d, useGraphStore.getState().nodes.length) });
    if (d.status === "running" || d.status === "waiting_human" || d.status === "waiting_quota") connect(runId, gen);
  };

  return {
    run: null,
    info: null,
    nodeRuns: [],
    items: [],
    exports: [],
    approvalHidden: false,
    setApprovalHidden: (hidden) => set({ approvalHidden: hidden }),
    starting: false,
    runners: null,
    notice: null,

    async start() {
      const g = useGraphStore.getState();
      const cur = get().run;
      if (g.status !== "ready" || get().starting || (cur && !isTerminal(cur.status))) return;
      set({ starting: true });
      g.setError(null);
      useViewStore.setState({ fresh: [] }); // a run was asked for: whatever is missing is said now
      try {
        if (g.nodes.length === 0) return g.setError(ko.runStore.useRunStore2);
        // Ask the engine about the graph as it is now (a pending debounce must not hide a fresh error).
        await useGraphStore.getState().validateNow();
        const { issues, validation } = useGraphStore.getState();
        const errors = issues.filter((i) => i.level === "error");
        if (validation === "done" && errors.length > 0) {
          const shown = errors.slice(0, 3).map((i) => `- ${i.message}`).join("\n");
          return g.setError(ko.runStore.useRunStore3(errors.length, shown, errors.length > 3 ? "\n…" : ""));
        }
        // Save first: the engine runs a stored version, and that version is what the run records.
        const s = useGraphStore.getState();
        if (s.dirty || !s.graphId) {
          await s.save();
          if (useGraphStore.getState().error || !useGraphStore.getState().graphId) return;
        }
        const after = useGraphStore.getState();
        const summary = await api.startRun({ graph_id: after.graphId!, version: after.version, auto_approve: false, skip_stages: false });
        closeLive();
        const gen = ++generation;
        set({ run: startView(summary.id), nodeRuns: [], items: [], exports: [], info: summary, approvalHidden: false });
        connect(summary.id, gen);
      } catch (e) {
        if (e instanceof ApiError && e.status === 422) {
          const issues = ((e.detail as { issues?: { message: string }[] } | undefined)?.issues ?? []).slice(0, 3);
          g.setError(ko.runStore.useRunStore4(issues.map((i) => `- ${i.message}`).join("\n")));
        } else {
          g.setError(e instanceof Error ? e.message : String(e));
        }
      } finally {
        set({ starting: false });
      }
    },

    async cancel() {
      const cur = get().run;
      if (!cur || isTerminal(cur.status)) return;
      try {
        await api.cancelRun(cur.runId);
      } catch (e) {
        // 409 = it ended on its own just now; anything else is worth showing
        if (!(e instanceof ApiError && e.status === 409)) fail(e);
      }
    },

    /** Stops after the node that is running now; the "일시정지" status arrives as an event. */
    async pause() {
      const cur = get().run;
      if (!cur || isTerminal(cur.status)) return;
      try {
        await api.pauseRun(cur.runId);
        notify(ko.runStore.useRunStore5);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 409)) fail(e);
      }
    },

    async resume() {
      const { run, info } = get();
      if (!run || !isResumable(run.status)) return;
      let budgets: { max_calls?: number; max_tokens?: number; max_cost_usd?: number } | undefined;
      if (run.status === "paused_budget" && info) {
        const c: { max_calls?: number | null; max_tokens?: number | null; max_cost_usd?: number | null } = info.config ?? {};
        const limited = [c.max_calls, c.max_tokens, c.max_cost_usd].some((v) => v != null);
        if (limited && window.confirm(ko.runStore.useRunStore6)) {
          budgets = {
            ...(c.max_calls != null && { max_calls: c.max_calls * 2 }),
            ...(c.max_tokens != null && { max_tokens: c.max_tokens * 2 }),
            ...(c.max_cost_usd != null && { max_cost_usd: c.max_cost_usd * 2 }),
          };
        }
      }
      try {
        await api.resumeRun(run.runId, budgets);
        await attach(run.runId);
      } catch (e) {
        fail(e);
      }
    },

    async checkpoint() {
      const cur = get().run;
      if (!cur) return;
      try {
        const { result } = await api.checkpointRun(cur.runId);
        // a stopped run is saved at once; a running one right after its current node (the event confirms it)
        if (result === "saved") notify(ko.runStore.useRunStore);
        else notify(ko.runStore.useRunStore7);
        void loadDetail(cur.runId, generation);
      } catch (e) {
        fail(e);
      }
    },

    async decide(decision, note) {
      const cur = get().run;
      if (!cur?.pending) return;
      try {
        await api.decideHuman(cur.runId, cur.pending.nodeId, decision, note);
        // The `human_decided` event clears the panel; do it here too so a second click cannot send a second answer.
        set((s) => ({ run: s.run && { ...s.run, pending: undefined, status: "running" } }));
        void loadDetail(cur.runId, generation);
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) void loadDetail(cur.runId, generation); // answered elsewhere
        else fail(e);
      }
    },

    async restoreLatest(graphId) {
      try {
        const [latest] = await api.listRuns(graphId, 1);
        if (latest && (latest.status === "running" || latest.status === "waiting_human" || latest.status === "waiting_quota" || isResumable(latest.status as RunStatus))) await attach(latest.id);
      } catch {
        /* engine unreachable: nothing to restore */
      }
    },

    reset() {
      closeLive();
      generation++;
      set({ run: null, info: null, nodeRuns: [], items: [], exports: [], notice: null, approvalHidden: false });
    },

    async refreshRunners() {
      try {
        set({ runners: await api.runners() });
      } catch {
        set({ runners: null }); // engine unreachable: "미확인"
      }
    },
  };
});
