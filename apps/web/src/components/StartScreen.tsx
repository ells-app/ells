"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { adaptModels, helperName } from "@/lib/ai";
import { apiToFlow, type Helper, type TemplateInfo } from "@/lib/convert";
import { autoLayout } from "@/lib/layout";
import { draftInstruction, draftName, EXAMPLES, installedStudents, MAX_SENTENCE, projectExamples, SENTENCES, withMemos, withoutInventedPaths, TABS, TEAM_EXAMPLES, type Tab } from "@/lib/startScreen";
import { useGraphStore } from "@/store/graphStore";
import { useTutorialStore } from "@/store/tutorialStore";
import { useRunStore } from "@/store/runStore";
import { useViewStore } from "@/store/viewStore";
import { NeedsAi, useHelperAi } from "./NeedsAi";
import { useStartScreen } from "./useStartScreen";
import { LinePicture } from "./LinePicture";
import { tx } from "../copy";
import { runHref } from "@/lib/routes";
import { useRouter } from "next/navigation";

/** Whatever was last looked at, a new graph opens to be edited. */
/** Stations that run other programs: a team with one cannot be tried in practice mode (the engine refuses too). */
const STAGE_TYPES = ["train", "register", "eval", "promote", "scicheck"];

const editView = () => useViewStore.getState().set({ view: "free" });

/** Says when an example or draft was moved off Claude onto what is connected. */
function openAdapted(graph: Parameters<typeof adaptModels>[0], load: (g: typeof graph) => void) {
  const { graph: fitted, swapped } = adaptModels(graph, useRunStore.getState().runners);
  load(fitted);
  if (swapped) useViewStore.getState().say(tx.ai.swapped[swapped]);
}

/** A sentence -> a new graph, through the same call as "말로 고치기" (the helper AI). */
function Draft({ helper }: { helper: Helper }) {
  const loadGraph = useGraphStore((s) => s.loadGraph);
  const [sentence, setSentence] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const make = async () => {
    setBusy(true);
    setError(null);
    const before = useGraphStore.getState().loadToken;
    try {
      const students = (await api.ollamaModels().catch(() => null))?.models ?? [];
      const preview = await api.proposeEdit({
        instruction: draftInstruction(sentence.trim(), students),
        graph: { name: tx.startScreen.draftName, nodes: [], edges: [] },
      });
      if (!preview.ok || !preview.graph) throw new Error(preview.errors?.join(" ") || tx.startScreen.draft);
      const graph = withoutInventedPaths(installedStudents(withMemos(preview.graph), students), sentence);
      // The model does not know the canvas: lay the stations out before they are shown.
      const flow = apiToFlow(graph);
      const places = await autoLayout(flow.nodes, flow.edges);
      // Something else was opened while waiting: leave it alone.
      if (useGraphStore.getState().loadToken !== before || useGraphStore.getState().nodes.length) return;
      const name = draftName(preview.title, sentence);
      editView();
      openAdapted({ ...graph, name, nodes: (graph.nodes ?? []).map((n) => ({ ...n, position: places[n.id] ?? n.position })) }, loadGraph);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="w-full">
      <label htmlFor="draft-sentence" className="mb-2 block text-base font-black">{tx.startScreen.draft2}</label>
      <textarea id="draft-sentence" rows={3} maxLength={MAX_SENTENCE} className="field !bg-surface border border-line text-base" data-testid="draft-sentence"
        value={sentence} onChange={(e) => setSentence(e.target.value)} />
      <div className="mt-2 flex flex-col items-start gap-1.5">
        {SENTENCES.map((s, i) => (
          <button key={s} type="button" className="rounded-field bg-surface px-3 py-1.5 text-left text-[13px] text-dim hover:text-ink" data-testid={`draft-example-${i}`} onClick={() => setSentence(s)}>
            {s}
          </button>
        ))}
      </div>
      <div className="mt-2.5 flex items-center gap-3">
        <button type="button" className="btn-secondary" data-testid="draft-make" disabled={busy || !sentence.trim()} onClick={() => void make()}>
          {busy ? tx.startScreen.draft3 : tx.startScreen.draft4}
        </button>
        {busy && <span className="text-[13px] text-dim">{tx.startScreen.draft5(helperName(helper))}</span>}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-alert" data-testid="draft-error">{error}</p>}
    </div>
  );
}

/** A station, its line and the place for the next one: what an empty canvas is for. */
function BlankDrawing() {
  return (
    <span className="flex shrink-0 items-center" aria-hidden="true">
      <span className="size-3.5 rounded-full border-[3px] border-line-2 bg-surface" />
      <span className="h-1 w-8 bg-line-2" />
      <span className="flex size-7 items-center justify-center rounded-field border-[1.5px] border-dashed border-dim bg-surface text-sm leading-none text-dim">+</span>
    </span>
  );
}

/** Outside the tabs: an empty canvas is a way to start, whatever kind of team is wanted. */
function BlankCard({ onOpen }: { onOpen: () => void }) {
  return (
    <div className="card relative isolate flex items-center gap-4 overflow-hidden !border-dim p-4 hover:!border-ink" data-testid="start-blank-card">
      {/* The dot grid of the editor (same colour, gap and dot), fading out towards the words. */}
      <span aria-hidden="true" data-testid="start-blank-dots"
        className="absolute inset-y-0 right-0 -z-10 w-1/2 bg-[radial-gradient(circle,var(--color-grid)_1.3px,transparent_1.3px)] bg-[length:24px_24px] [mask-image:linear-gradient(to_right,transparent,black)]" />
      <div>
        <p className="text-[15px] font-black">{tx.startScreen.blankTitle}</p>
        <p className="text-[13px] leading-relaxed text-dim">{tx.startScreen.blankWhat}</p>
      </div>
      <BlankDrawing />
      {/* The ::after covers the card, so a click anywhere on it is a click on this button. */}
      <button type="button" className="btn-primary ml-auto shrink-0 after:absolute after:inset-0" data-testid="start-blank" onClick={onOpen}>{tx.startScreen.blankOpen}</button>
    </div>
  );
}

/** What an empty editor offers: say what you want, start from an example, or go without either. */
export function StartScreen() {
  const loadGraph = useGraphStore((s) => s.loadGraph);
  const starting = useStartScreen();
  const beBlank = () => useViewStore.setState({ blankFor: useGraphStore.getState().loadToken });
  const tutorial = useTutorialStore((s) => s.start);
  const helper = useHelperAi();
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [tab, setTab] = useState<Tab>("writing");
  const [trying, setTrying] = useState(false);
  const router = useRouter();
  useEffect(() => {
    api.templates().then(setTemplates).catch(() => setTemplates([]));
  }, []);
  if (!starting) return null;
  const card = (e: { id: string; name?: string; what: string; leaves?: string }) => {
    const template = templates.find((t) => t.id === e.id);
    return (
      <div key={e.id} className="card flex flex-col gap-2 p-4" data-testid={`start-example-${e.id}`}>
        <p className="text-[15px] font-black">{e.name ?? template?.name}</p>
        <p className="text-[13px] leading-relaxed text-dim">{e.what}</p>
        {e.leaves ? <p className="text-[13px] font-bold">{tx.startScreen.leaves(e.leaves)}</p> : e.leaves === undefined && <p className="text-[13px] font-bold">{tx.team.examples.leaves}</p>}
        {template && <LinePicture graph={template.graph} />}
        <button type="button" className="btn-secondary mt-auto self-start" disabled={!template} data-testid={`start-with-${e.id}`}
          onClick={() => { editView(); if (template) openAdapted(template.graph, loadGraph); }}>{tx.startScreen.startScreen}</button>
        {template && !(template.graph.nodes ?? []).some((n) => STAGE_TYPES.includes(n.type ?? "session")) && (
          <button type="button" className="self-start text-[13px] font-medium underline" disabled={trying} data-testid={`practise-${e.id}`}
            onClick={() => practise(e.id)}>{tx.startScreen.practise}</button>
        )}
      </div>
    );
  };
  const mine = projectExamples(templates);
  function practise(id: string) {
    setTrying(true);
    api.practise(id).then((run) => router.push(runHref(run.id)), (e: unknown) => { setTrying(false); useViewStore.getState().say(e instanceof Error ? e.message : String(e)); });
  }
  return (
    <div className="absolute inset-0 z-10 overflow-y-auto bg-bg p-6" data-testid="start-screen">
      <div className="mx-auto flex max-w-2xl flex-col gap-5">
        {helper && (helper.ready ? <Draft helper={helper} /> : <NeedsAi />)}
        <BlankCard onOpen={() => { editView(); beBlank(); }} />
        <div className="flex flex-wrap gap-1.5" role="tablist">
          {TABS.map((k) => (
            <button key={k} type="button" role="tab" aria-selected={tab === k} data-testid={`tab-${k}`} onClick={() => setTab(k)}
              className={`rounded-full border px-3 py-1 text-[13px] ${tab === k ? "border-ink font-bold text-ink" : "border-line text-dim hover:text-ink"}`}>
              {tx.team.tabs[k]}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {tab === "training" ? EXAMPLES.map(card) : TEAM_EXAMPLES.filter((e) => templates.find((t) => t.id === e.id)?.category === tab).map(card)}
        </div>
        {tab === "training" && mine.length > 0 && (
          <section className="flex flex-col gap-2" data-testid="my-project">
            <h2 className="panel-title">{tx.startScreen.myProject}</h2>
            <div className="grid grid-cols-2 gap-3">{mine.map(card)}</div>
          </section>
        )}
        <div className="flex justify-center gap-5 text-[13px] text-dim">
          <button type="button" className="underline hover:text-ink" data-testid="start-tutorial" onClick={tutorial}>{tx.startScreen.startScreen2}</button>
        </div>
      </div>
    </div>
  );
}
