"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { freeSpot } from "@/lib/addStation";
import { adaptModels } from "@/lib/ai";
import { api } from "@/lib/api";
import { paletteEntry } from "@/lib/catalog";
import { saveLoopBack } from "@/lib/loopBack";
import { ROLES, roleConfig } from "@/lib/roles";
import { GRADER_CONFIG, LAST_HINT, LAST_TEXT, roles, STEPS, STUDENT_PARAMS, TUTORIAL_NAME, tutorialGraph, type TutorialState } from "@/lib/tutorial";
import { useGraphStore } from "@/store/graphStore";
import { useRunStore } from "@/store/runStore";
import { useTutorialStore } from "@/store/tutorialStore";
import { useViewStore } from "@/store/viewStore";
import { ko } from "../copy/ko";
import { runHref } from "@/lib/routes";

const state = (): TutorialState => {
  const { nodes, edges } = useGraphStore.getState();
  return { nodes, edges, editing: useViewStore.getState().editing, runStatus: useRunStore.getState().run?.status ?? null };
};

/** Session stations of the tutorial only pretend: no money, no model to install. */
function keepPretending() {
  const graph = useGraphStore.getState();
  if (graph.name !== TUTORIAL_NAME) return;
  const { student, grader } = roles(graph.nodes);
  for (const n of graph.nodes) {
    if (n.data.kind !== "session") continue;
    const want: Record<string, unknown> = { runner: "mock", model: "", ...(n === grader ? GRADER_CONFIG : n === student ? { params: STUDENT_PARAMS } : {}) };
    if (Object.entries(want).some(([k, v]) => JSON.stringify(n.data.config[k]) !== JSON.stringify(v))) graph.patchNodeConfig(n.id, want);
  }
  for (const e of graph.edges) {
    const as = e.source === student?.id && e.target === grader?.id ? "answer" : e.source === grader?.id && e.target === student?.id ? "feedback" : null;
    if (as && !e.data?.config.as) graph.patchEdgeConfig(e.id, { as, ...(as === "feedback" ? { mode: "field", field: "feedback" } : {}) });
  }
}

/** "대신 해 줘": the action of one step, through the same store calls the screen uses. */
async function doStep(step: number) {
  const graph = () => useGraphStore.getState();
  const add = (from?: string) => {
    const places = graph().nodes.flatMap((n) => (n.data.ui?.card_pos ? [{ id: n.id, position: n.data.ui.card_pos }] : []));
    return graph().addStation(paletteEntry("mock")!, freeSpot(places, from), from);
  };
  const { student, grader } = roles(graph().nodes);
  if (step === 1) {
    graph().setNodeLabel(student?.id ?? add(), ko.tutorial.doStep);
  }
  if (step === 2 && student) {
    if (grader) graph().onConnect({ source: student.id, target: grader.id, sourceHandle: null, targetHandle: null });
    else add(student.id);
  }
  if (step === 3 && grader) graph().setNodeLabel(grader.id, ko.tutorial.doStep2);
  if (step === 4 && student && grader) saveLoopBack(grader.id, { to: student.id, field: "score", below: 85, max: 3 });
  if (step === 5 && student) {
    graph().patchNodeConfig(student.id, roleConfig(ROLES[0], []));
    graph().patchNodeConfig(student.id, { role: ko.tutorial.doStepRole });
    useViewStore.getState().open(null);
  }
  if (step === 6) {
    keepPretending();
    await useRunStore.getState().start();
  }
}

/** Where the light falls for a step: the first of these that is on screen (several in one entry are lit together). */
function targets(step: number, s: TutorialState): string[][] {
  const { student, grader } = roles(s.nodes);
  const node = (id?: string) => `[data-testid="node-${id}"]`;
  const one = (selector: string) => [selector];
  const named = student?.data.label.trim() === ko.tutorial.doStep;
  if (step === 1) return [one('[data-testid="add-menu"]'), ...(student && !named ? [one('[data-testid="card-name"]')] : []), one('[data-testid="add-station"]')];
  if (step === 2) return [one('[data-testid="add-menu"]'), [node(student?.id), `${node(student?.id)} [data-testid="card-add"]`]];
  if (step === 3) return [one('[data-testid="card-name"]'), one(node(grader?.id))];
  if (step === 4) return [one('[data-testid="go-back-form"]'), one('[data-testid="go-back"]'), one(node(grader?.id))];
  if (step === 5) return [one('[data-testid="role-start"]'), one('[data-testid="role-input"]'), one(node(student?.id))];
  if (step === 6) return [one('[data-testid="run"]'), one(".react-flow")];
  return [];
}

type Box = { left: number; top: number; width: number; height: number };
const BUBBLE = { width: 340, height: 210 };

function boxOf(groups: string[][]): Box | null {
  for (const group of groups) {
    const rects = group.flatMap((s) => [...document.querySelectorAll(s)].map((e) => e.getBoundingClientRect())).filter((r) => r.width);
    if (!rects.length) continue;
    const left = Math.min(...rects.map((r) => r.left)) - 8;
    const top = Math.min(...rects.map((r) => r.top)) - 8;
    return { left, top, width: Math.max(...rects.map((r) => r.right)) + 8 - left, height: Math.max(...rects.map((r) => r.bottom)) + 8 - top };
  }
  return null;
}

/** Beside the lit place, never on it: below, above, right, left, else the bottom right corner. */
export function bubbleAt(lit: Box | null, screen: { width: number; height: number }): { left: number; top: number } {
  const clampX = (x: number) => Math.max(12, Math.min(x, screen.width - BUBBLE.width - 12));
  const clampY = (y: number) => Math.max(12, Math.min(y, screen.height - BUBBLE.height - 12));
  if (!lit) return { left: clampX((screen.width - BUBBLE.width) / 2), top: clampY((screen.height - BUBBLE.height) / 2) };
  if (lit.top + lit.height + BUBBLE.height + 24 <= screen.height) return { left: clampX(lit.left), top: lit.top + lit.height + 12 };
  if (lit.top - BUBBLE.height - 24 >= 0) return { left: clampX(lit.left), top: lit.top - BUBBLE.height - 12 };
  if (lit.left + lit.width + BUBBLE.width + 24 <= screen.width) return { left: lit.left + lit.width + 12, top: clampY(lit.top) };
  if (lit.left - BUBBLE.width - 24 >= 0) return { left: lit.left - BUBBLE.width - 12, top: clampY(lit.top) };
  return { left: screen.width - BUBBLE.width - 12, top: screen.height - BUBBLE.height - 12 };
}

/** The guide that lights one place at a time. It never takes clicks away from the app: only its bubble does. */
export function Tutorial() {
  const step = useTutorialStore((s) => s.step);
  const go = useTutorialStore((s) => s.go);
  const close = useTutorialStore((s) => s.close);
  const router = useRouter();
  const path = usePathname();
  const [lit, setLit] = useState<Box | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  // Whether the step was already done when it opened (after "이전"): then it waits for "다음".
  const already = useRef(false);

  useEffect(() => {
    if (step === null || step >= STEPS.length) return;
    already.current = STEPS[step].done(state());
    const tick = () => {
      keepPretending();
      const s = state();
      const next = boxOf(targets(step, s));
      setLit((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next));
      const finished = STEPS[step].done(s);
      setDone(finished);
      if (!finished) already.current = false;
      else if (!already.current) {
        if (step < STEPS.length - 1) go(step + 1);
        else {
          const run = useRunStore.getState().run;
          go(STEPS.length);
          if (run) router.push(runHref(run.runId));
        }
      }
    };
    const timer = setInterval(tick, 250);
    tick();
    return () => clearInterval(timer);
  }, [step, go, router]);

  if (step === null) return null;
  const begin = async () => {
    const graph = useGraphStore.getState();
    if (graph.dirty && graph.nodes.length && !window.confirm(ko.tutorial.tutorial)) return;
    useViewStore.getState().set({ view: "free" });
    useViewStore.getState().open(null);
    const empty = { name: TUTORIAL_NAME, nodes: [], edges: [] };
    try {
      // The same graph again, emptied: its old versions stay for the runs that point at them.
      const old = tutorialGraph(await api.listGraphs());
      if (old?.archived) await api.archiveGraph(old.id, false);
      if (old) graph.openSaved(await api.updateGraph(old.id, empty));
      else graph.loadGraph(empty);
    } catch {
      graph.loadGraph(empty);
    }
    if (path !== "/editor") router.push("/editor");
    go(1);
  };
  const openExample = async () => {
    const template = (await api.templates().catch(() => [])).find((t) => t.id === "distill-parallel");
    close();
    router.push("/editor");
    if (!template) return;
    const { graph, swapped } = adaptModels(template.graph, useRunStore.getState().runners);
    useGraphStore.getState().loadGraph(graph);
    if (swapped) useViewStore.getState().say(ko.ai.swapped[swapped]);
  };
  const last = step >= STEPS.length;
  const box = step === 0 || last ? null : lit;
  const screen = typeof window === "undefined" ? { width: 1280, height: 800 } : { width: window.innerWidth, height: window.innerHeight };

  return (
    <>
      {box ? (
        <div aria-hidden className="pointer-events-none fixed z-40 rounded-xl border-2 border-ink" style={{ ...box, boxShadow: "0 0 0 100vmax var(--color-scrim-soft)" }} />
      ) : (
        <div aria-hidden className="pointer-events-none fixed inset-0 z-40" style={{ background: "var(--color-scrim-soft)" }} />
      )}
      <div role="dialog" aria-label={ko.tutorial.tutorialAriaLabel} data-testid="tutorial" data-step={step + 1} className="fixed z-50 rounded-panel border border-ink bg-surface p-4 text-sm shadow-lg" style={{ width: BUBBLE.width, ...bubbleAt(box, screen) }}>
        {!last && <p className="text-xs text-dim">{step + 1}/{STEPS.length}</p>}
        <p className="mt-1 leading-relaxed">{last ? LAST_TEXT : STEPS[step].text}</p>
        {last && <p className="mt-2 text-[13px] text-dim">{LAST_HINT}</p>}
        <div className="mt-3 flex items-center gap-2">
          {step === 0 && <button type="button" className="btn-primary" data-testid="tutorial-begin" onClick={() => void begin()}>{ko.tutorial.tutorial2}</button>}
          {last && (
            <>
              <button type="button" className="btn-primary" data-testid="tutorial-finish" onClick={close}>{ko.tutorial.tutorial3}</button>
              <button type="button" className="btn-secondary" data-testid="tutorial-example" onClick={() => void openExample()}>{ko.tutorial.tutorial4}</button>
            </>
          )}
          {step > 0 && !last && <button type="button" className="btn-quiet" data-testid="tutorial-back" onClick={() => go(step - 1)}>{ko.tutorial.tutorial5}</button>}
          {step > 0 && !last && done && step < STEPS.length - 1 && <button type="button" className="btn-secondary" data-testid="tutorial-next" onClick={() => go(step + 1)}>{ko.tutorial.tutorial6}</button>}
          {!last && <button type="button" className="ml-auto text-[13px] text-dim hover:text-ink" data-testid="tutorial-skip" onClick={close}>{ko.tutorial.tutorial7}</button>}
        </div>
        {step > 0 && !last && !done && (
          <button type="button" className="mt-2 text-[13px] underline" data-testid="tutorial-do" disabled={busy}
            onClick={() => {
              setBusy(true);
              void doStep(step).finally(() => setBusy(false));
            }}>{ko.tutorial.tutorial8}</button>
        )}
      </div>
    </>
  );
}
