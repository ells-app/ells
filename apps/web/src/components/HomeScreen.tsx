"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { GraphRecord, GraphSummary, HomeRounds, RunSummary, TemplateInfo, Tool } from "@/lib/convert";
import { fmtDay } from "@/lib/format";
import { byRecent, lastResult, openedTimes, rememberOpened, sectioned } from "@/lib/graphList";
import { runTitle, splitRuns } from "@/lib/home";
import { STORAGE_KEY, useGraphStore } from "@/store/graphStore";
import { useTutorialStore } from "@/store/tutorialStore";
import { AppHeader } from "./AppHeader";
import { FirstRun } from "./FirstRun";
import { HomeRunning } from "./HomeRunning";
import { LinePicture } from "./LinePicture";
import { PcStatus, useChecks } from "./PcStatus";
import { RoundTrend } from "./RoundTrend";
import { ko } from "../copy/ko";
import { runHref } from "@/lib/routes";

const REFRESH_MS = 30_000;

type Data = { graphs: GraphSummary[]; runs: RunSummary[]; promoted: Record<string, boolean | null | undefined> };

/** Where things stand now; with nothing made yet, how to begin. */
export function HomeScreen() {
  const router = useRouter();
  const [data, setData] = useState<Data | null>(null);
  const [rounds, setRounds] = useState<HomeRounds | null>(null);
  const [templates, setTemplates] = useState<TemplateInfo[]>([]);
  const [records, setRecords] = useState<Record<string, GraphRecord>>({});
  const [tools, setTools] = useState<Tool[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [now, setNow] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    const timer = setInterval(reload, REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload]);

  useEffect(() => {
    api.templates().then(setTemplates).catch(() => undefined);
  }, []);

  useEffect(() => {
    Promise.all([api.listGraphs(), api.listRuns(undefined, 200), api.runDigests().catch(() => ({}))]).then(([graphs, runs, digests]) => {
      setData({ graphs: graphs.filter((g) => !g.archived), runs, promoted: Object.fromEntries(Object.entries(digests).map(([id, d]) => [id, (d as { promote?: boolean | null }).promote])) });
      setNow(Date.now());
      setError(null);
    }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
    api.homeRounds().then(setRounds).catch(() => undefined);
    api.tools().then(setTools).catch(() => undefined);
  }, [tick]);

  const recent = data ? byRecent(data.graphs, openedTimes()).slice(0, 3) : [];
  const wanted = recent.map((g) => `${g.id}@${g.version}`).join(",");
  useEffect(() => {
    if (!wanted) return;
    Promise.all(wanted.split(",").map((k) => api.getGraph(k.split("@")[0]).catch(() => null)))
      .then((got) => setRecords(Object.fromEntries(got.filter((r) => r !== null).map((r) => [r.id, r]))));
  }, [wanted]);

  const loaded = data !== null;
  useEffect(() => {
    if (loaded && window.location.hash === "#pc") document.getElementById("pc")?.scrollIntoView();
  }, [loaded]);

  const { live, waiting } = splitRuns(data?.runs ?? []);
  const quota = live.find((r) => r.status === "waiting_quota");
  const first = data !== null && data.graphs.length === 0 && data.runs.length === 0;
  const checks = useChecks(tick, quota ? quota.resume_at ?? null : undefined, first);

  const open = (id: string) => {
    window.localStorage.setItem(STORAGE_KEY, id);
    rememberOpened(id);
    router.push("/editor");
  };
  /** A new graph is the editor with nothing in it: the start screen with the examples. */
  const startNew = () => {
    useGraphStore.getState().newGraph();
    router.push("/editor");
  };
  const tutorial = () => {
    startNew();
    useTutorialStore.getState().start();
  };

  return (
    <div className="flex h-full flex-col">
      <AppHeader />
      <main className="min-h-0 flex-1 overflow-auto">
        {error && <p role="alert" className="page-column mt-4 rounded-field border border-ink bg-tint-out text-on-tint-out px-3 py-2 text-sm">{ko.home.loadError(error)}</p>}
        {!data && !error && <p className="p-8 text-dim">{ko.runsList.runsList3}</p>}
        {first && <FirstRun checks={checks} onTutorial={tutorial} onExample={startNew} />}
        {data && !first && (
          <div className="page-column flex flex-col gap-5 px-8 py-9" data-testid="home">
            {(live.length > 0 || waiting.length > 0) && (
              <div className={`grid gap-4 ${live.length && waiting.length ? "grid-cols-[minmax(0,1fr)_300px]" : ""}`} data-testid="home-top">
                {live[0] && <HomeRunning key={live[0].id} run={live[0]} others={live.length - 1} templates={templates} now={now} onChange={reload} />}
                {waiting.length > 0 && (
                  <section className="flex flex-col gap-2.5 rounded-card bg-tint-out text-on-tint-out px-5 py-5" data-testid="home-waiting">
                    <h2 className="text-[15px] font-bold">{ko.home.waitingTitle(waiting.length)}</h2>
                    <p className="text-sm leading-relaxed">{waiting[0].status === "waiting_human" ? ko.home.waitingHuman(runTitle(waiting[0])) : ko.home.waitingPaused(runTitle(waiting[0]))}</p>
                    <Link href={waiting.length > 1 && waiting[0].status !== "waiting_human" ? "/runs" : runHref(waiting[0].id)} className="btn-primary mt-auto self-start" data-testid="home-check">{ko.home.check}</Link>
                  </section>
                )}
              </div>
            )}
            {rounds && <RoundTrend rounds={rounds} />}
            {tools.length > 0 && (
              <section data-testid="my-tools">
                <h2 className="text-lg font-black">{ko.team.myTools}</h2>
                <ul className="mt-3 flex flex-wrap gap-2.5">
                  {tools.map((tool) => (
                    <li key={tool.graph_id}>
                      <Link href={`/tool?id=${tool.graph_id}`} className="card block px-4 py-3 text-[15px] font-bold hover:border-ink" data-testid={`tool-${tool.graph_id}`}>{tool.name}</Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            <section>
              <div className="flex items-baseline">
                <h2 className="mr-auto text-lg font-black">{ko.home.continueTitle}</h2>
                <Link href="/graphs" className="text-[13.5px] underline">{ko.home.allGraphs}</Link>
              </div>
              <ul className="mt-3 grid grid-cols-4 gap-3.5">
                <li className="flex flex-col gap-2.5 rounded-card bg-tint-pass text-on-tint-pass px-4 py-4">
                  <span className="text-[15px] font-bold">{ko.home.newGraph}</span>
                  <span className="text-[12.5px] leading-relaxed">{ko.home.newGraphWhat}</span>
                  <span className="mt-auto flex gap-3 text-[12.5px]">
                    <button type="button" className="font-bold underline" data-testid="home-new" onClick={startNew}>{ko.home.make}</button>
                    <button type="button" className="underline" data-testid="home-tutorial" onClick={tutorial}>{ko.home.tutorial}</button>
                  </span>
                </li>
                {recent.map((g) => (
                  <li key={g.id}>
                    <button type="button" className="card flex h-full w-full flex-col gap-2.5 px-4 py-4 text-left hover:border-ink" data-testid={`home-graph-${g.id}`} onClick={() => open(g.id)}>
                      <span className="line-clamp-2 text-[15px] font-bold [overflow-wrap:anywhere]">{g.name}</span>
                      {records[g.id] && <LinePicture graph={sectioned(records[g.id], templates)} />}
                      <span className="mt-auto flex justify-between gap-3 text-[12.5px] text-dim">
                        <span>{ko.graphList.savedOn(fmtDay(g.updated_at))}</span>
                        <span>{lastResult(g.id, data.runs, data.promoted)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
            <PcStatus checks={checks} />
          </div>
        )}
      </main>
    </div>
  );
}
