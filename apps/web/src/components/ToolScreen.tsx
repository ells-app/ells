"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { usable } from "@/lib/ai";
import type { GraphRecord, InputConfig, RunDetail, RunnerStatus, Tool } from "@/lib/convert";
import { STORAGE_KEY } from "@/store/graphStore";
import { AppHeader } from "./AppHeader";
import { Documents, useDocuments } from "./Documents";
import { hasInput, inputOf, InputFields } from "./InputFields";
import { ko } from "../copy/ko";
import { runHref } from "@/lib/routes";

const POLL_MS = 1500;
const DONE = ["completed", "failed", "cancelled"];

type Node = NonNullable<GraphRecord["nodes"]>[number];
const configOf = (n: Node) => (n.config ?? {}) as Record<string, unknown>;

/** The company (or program) a station needs that is not connected, or null when the graph can run. */
export function missingAi(nodes: Node[], runners: RunnerStatus[]): string | null {
  for (const n of nodes) {
    if (n.type !== "session") continue;
    const runner = String(configOf(n).runner ?? "claude_code");
    const model = String(configOf(n).model ?? "");
    if (usable(runners, runner, model)) continue;
    const provider = runner === "api" ? model.split("/")[0] : "";
    if (provider === "anthropic" || runner === "claude_code") return ko.ai.companies.claude;
    if (provider === "openai" || runner === "codex") return ko.ai.companies.openai;
    if (provider === "gemini" || runner === "gemini_cli") return ko.ai.companies.gemini;
    return ko.ai.runnerNames[runner as keyof typeof ko.ai.runnerNames] ?? runner;
  }
  return null;
}

/** A graph as one button: what goes in, start, one line of progress, the result. No canvas. */
export function ToolScreen() {
  const graphId = useSearchParams().get("id") ?? "";
  const router = useRouter();
  const [tool, setTool] = useState<Tool | null>(null);
  const [graph, setGraph] = useState<GraphRecord | null>(null);
  const [runners, setRunners] = useState<RunnerStatus[] | null>(null);
  const [inputs, setInputs] = useState<Record<string, InputConfig>>({});
  const [runId, setRunId] = useState<string | null>(null);
  const [run, setRun] = useState<RunDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    Promise.all([api.getGraph(graphId), api.tools()])
      .then(([g, tools]) => {
        if (!alive) return;
        setGraph(g);
        setTool(tools.find((t) => t.graph_id === graphId) ?? null);
        setInputs(Object.fromEntries((g.nodes ?? []).filter((n) => n.type === "input").map((n) => [n.id, inputOf(configOf(n))])));
      })
      .catch(() => alive && setError(ko.team.toolMissing));
    api.runners().then((r) => alive && setRunners(r)).catch(() => alive && setRunners([]));
    return () => {
      alive = false;
    };
  }, [graphId]);

  const going = runId !== null && !(run && run.id === runId && DONE.includes(run.status));
  useEffect(() => {
    if (!runId || !going) return;
    const timer = setInterval(() => void api.getRun(runId).then(setRun).catch(() => undefined), POLL_MS);
    return () => clearInterval(timer);
  }, [runId, going]);

  const shown = run && run.id === runId ? run : null;
  const documents = useDocuments(shown && DONE.includes(shown.status) ? shown.id : null, shown?.status ?? "");

  const nodes = graph?.nodes ?? [];
  const missing = graph && runners ? missingAi(nodes, runners) : null;
  const boxes = nodes.filter((n) => n.type === "input");
  const ready = boxes.length > 0 && boxes.every((n) => inputs[n.id] && hasInput(inputs[n.id]));

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const started = await api.startRun({ graph_id: graphId, inputs } as Parameters<typeof api.startRun>[0]);
      setRun(null);
      setRunId(started.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const progress = () => {
    if (!shown) return ko.team.workingOne("");
    if (shown.pending_human) return ko.team.waitingPerson;
    const items = shown.items ?? [];
    if (items.length > 1) return ko.team.working(items.filter((i) => i.status === "completed").length, items.length);
    const at = (shown.node_runs ?? []).at(-1)?.node_id;
    return ko.team.workingOne(nodes.find((n) => n.id === at)?.label ?? "");
  };

  return (
    <div className="flex h-full flex-col">
      <AppHeader />
      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="page-column flex max-w-3xl flex-col gap-5 px-8 py-9" data-testid="tool-screen">
          {graph && (
            <div className="flex items-baseline gap-4">
              <h1 className="mr-auto text-2xl font-black">{tool?.name ?? graph.name}</h1>
              <button type="button" className="text-[13px] underline text-dim hover:text-ink" data-testid="tool-edit"
                onClick={() => { window.localStorage.setItem(STORAGE_KEY, graphId); router.push("/editor"); }}>{ko.team.editGraph}</button>
              {tool && (
                <button type="button" className="text-[13px] underline text-dim hover:text-ink" data-testid="tool-remove"
                  onClick={() => void api.removeTool(graphId).then(() => router.push("/"))}>{ko.team.removeTool}</button>
              )}
            </div>
          )}
          {graph && (
            <section className="card flex flex-col gap-4 p-5">
              {boxes.map((n) => inputs[n.id] && (
                <div key={n.id}>
                  <h2 className="mb-2 text-[15px] font-bold">{n.label || ko.team.input}</h2>
                  <InputFields value={inputs[n.id]} onChange={(patch) => setInputs((all) => ({ ...all, [n.id]: { ...all[n.id], ...patch } }))} />
                </div>
              ))}
              {missing ? (
                <p className="text-sm" data-testid="tool-needs">
                  {ko.team.needs(missing)}{" "}
                  <Link href="/connections" className="font-bold underline">{ko.connections.connect}</Link>
                </p>
              ) : (
                <button type="button" className="btn-primary self-start" data-testid="tool-start" disabled={!runners || !ready || busy || going} onClick={() => void start()}>
                  {ko.team.start}
                </button>
              )}
            </section>
          )}
          {error && <p role="alert" className="text-sm text-alert">{error}</p>}
          {going && (
            <p role="status" className="flex items-center gap-4 text-sm text-dim" data-testid="tool-progress">
              <span>{progress()}</span>
              {shown?.pending_human && <Link href={runHref(runId)} className="underline">{ko.team.openRun}</Link>}
            </p>
          )}
          {shown && DONE.includes(shown.status) && shown.status !== "completed" && (
            <p role="alert" className="text-sm text-alert">{shown.error || ko.team.failed}</p>
          )}
          {shown && documents.length > 0 && <Documents key={shown.id} runId={shown.id} documents={documents} />}
        </div>
      </main>
    </div>
  );
}
