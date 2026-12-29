"use client";

import { AppHeader } from "./AppHeader";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "@/lib/api";
import type { ExperimentCreate, GraphRecord, GraphSummary } from "@/lib/convert";
import { parseModels } from "@/lib/tune";
import { ko } from "../copy/ko";
import { experimentHref } from "@/lib/routes";

const STORAGE_KEY = "agentloom.graphId"; // the editor opens this graph (see graphStore.init)
export const AB_DRAFT_KEY = "agentloom.abDraft"; // set while a B is being edited in the canvas: where to come back to

const field = "rounded-field border border-line bg-bg px-2 py-1.5 text-sm outline-none focus:border-ink";

/** Numeric fields of the JSON output of the session nodes: the things a score can be read from. */
export function metricChoices(g: GraphRecord | null): { node: string; label: string; fields: string[] }[] {
  const out: { node: string; label: string; fields: string[] }[] = [];
  for (const n of g?.nodes ?? []) {
    if (n.type !== "session") continue;
    const cfg = n.config as { output_format?: string; output_schema?: { properties?: Record<string, { type?: string }> } };
    if (cfg.output_format !== "json") continue;
    const props = cfg.output_schema?.properties ?? {};
    const fields = Object.entries(props).filter(([, v]) => v?.type === "number" || v?.type === "integer").map(([k]) => k);
    out.push({ node: n.id, label: n.label || n.id, fields: fields.length ? fields : ["score"] });
  }
  return out;
}

function GraphPick({ label, graphs, graphId, version, onGraph, onVersion, testId }: {
  label: string; graphs: GraphSummary[]; graphId: string; version: string; testId: string;
  onGraph: (id: string) => void; onVersion: (v: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold text-dim">{label}</span>
      <select value={graphId} onChange={(e) => onGraph(e.target.value)} data-testid={`${testId}-graph`} className={field}>
        <option value="">{ko.experimentForm.graphPick}</option>
        {graphs.map((g) => <option key={g.id} value={g.id}>{g.name} (v{g.version})</option>)}
      </select>
      <input value={version} onChange={(e) => onVersion(e.target.value.replace(/\D/g, ""))} placeholder={ko.experimentForm.graphPickPlaceholder} inputMode="numeric"
        data-testid={`${testId}-version`} className={`${field}`} />
    </div>
  );
}

/** The graphs to start from come from the URL; a new URL (e.g. coming back from the canvas) starts a fresh form. */
export function ExperimentForm() {
  const params = useSearchParams();
  return <ExperimentFormInner key={params.toString()} />;
}

function ExperimentFormInner() {
  const router = useRouter();
  const params = useSearchParams();
  const [graphs, setGraphs] = useState<GraphSummary[] | null>(null);
  const [kind, setKind] = useState<"ab" | "aa" | "ablation" | "tune">("ab");
  const [aId, setAId] = useState(params.get("a") ?? "");
  const [aVer, setAVer] = useState(params.get("av") ?? "");
  const [bId, setBId] = useState(params.get("b") ?? "");
  const [bVer, setBVer] = useState(params.get("bv") ?? "");
  const [aRec, setARec] = useState<GraphRecord | null>(null);
  // What the person picked; the shown choice falls back to a sensible default when it does not fit the graph.
  const [pickedNode, setMetricNode] = useState<string | null>(null);
  const [pickedField, setMetricField] = useState<string | null>(null);
  const [n, setN] = useState(params.get("n") ?? "3");
  const [epochs, setEpochs] = useState("1");
  const [seed, setSeed] = useState("0");
  const [minEffect, setMinEffect] = useState("");
  const [runCalls, setRunCalls] = useState("");
  const [runCost, setRunCost] = useState("");
  const [totalCost, setTotalCost] = useState("");
  const [holdout, setHoldout] = useState("40");
  const [target, setTarget] = useState("");
  const [tuneNodes, setTuneNodes] = useState<string[]>([]);
  const [modelText, setModelText] = useState("claude_code:haiku\nclaude_code:sonnet");
  const [maxRuns, setMaxRuns] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.listGraphs().then(setGraphs).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(() => {
    if (!aId) return;
    let alive = true;
    api.getGraph(aId, aVer ? Number(aVer) : undefined).then((g) => alive && setARec(g)).catch(() => alive && setARec(null));
    return () => {
      alive = false;
    };
  }, [aId, aVer]);

  const removable = useMemo(() => (aRec?.nodes ?? []).filter((x) => x.removable === true), [aRec]);
  const sessions = useMemo(() => (aRec?.nodes ?? []).filter((x) => x.type === "session"), [aRec]);
  const parsedModels = useMemo(() => parseModels(modelText), [modelText]);
  const choices = useMemo(() => metricChoices(aRec), [aRec]);
  const fallback = choices.find((c) => c.fields.includes("score")) ?? choices[0];
  const picked = pickedNode === "" ? undefined : choices.find((c) => c.node === pickedNode) ?? fallback;
  const metricNode = picked?.node ?? "";
  const metricField = picked ? (pickedField && picked.fields.includes(pickedField) ? pickedField : picked.fields[0]) : "score";
  const aName = graphs?.find((g) => g.id === aId)?.name ?? aRec?.name ?? "";

  /** "버전 복제해서 B 만들기": B is a copy of A that is edited in the canvas; saving there makes a new version of B. */
  const cloneForB = async () => {
    if (!aId) return setError(ko.experimentForm.experimentFormInner);
    setBusy(true);
    try {
      const src = await api.getGraph(aId, aVer ? Number(aVer) : undefined);
      const copy = await api.createGraph({ name: `${src.name} (B)`, nodes: src.nodes, edges: src.edges });
      window.sessionStorage.setItem(AB_DRAFT_KEY, JSON.stringify({ a: aId, av: aVer || String(src.version), b: copy.id }));
      window.localStorage.setItem(STORAGE_KEY, copy.id);
      router.push("/editor");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const submit = async () => {
    setError(null);
    if (!aId) return setError(ko.experimentForm.experimentFormInner2);
    if (kind === "ablation" && removable.length === 0) return setError(ko.experimentForm.experimentFormInner3);
    if (kind === "tune") {
      if (!metricNode) return setError(ko.experimentForm.experimentFormInner4);
      if (target.trim() === "" || !Number.isFinite(Number(target))) return setError(ko.experimentForm.experimentFormInner5);
      if (tuneNodes.length === 0) return setError(ko.experimentForm.experimentFormInner6);
      if (parsedModels.errors.length > 0 || parsedModels.models.length === 0) return setError(parsedModels.errors[0] ?? ko.experimentForm.experimentFormInner7);
    }
    if (kind === "ab" && !bId) return setError(ko.experimentForm.experimentFormInner8);
    const num = (s: string) => (s.trim() === "" ? undefined : Number(s));
    const body: ExperimentCreate = {
      kind,
      name: "",
      a: { graph_id: aId, version: aVer ? Number(aVer) : undefined },
      ...(kind === "ab" ? { b: { graph_id: bId, version: bVer ? Number(bVer) : undefined } } : {}),
      ...(kind === "tune" ? { tune: { target_min: Number(target), nodes: tuneNodes, models: parsedModels.models, ...(num(maxRuns) ? { max_runs: num(maxRuns) } : {}) } } : {}),
      holdout_ratio: kind === "ablation" || kind === "tune" ? Math.min(80, Math.max(0, Number(holdout) || 0)) / 100 : 0.5,
      n: Math.max(1, Number(n) || 1),
      epochs: Math.max(1, Number(epochs) || 1),
      seed: Number(seed) || 0,
      ...(metricNode ? { metric: { node_id: metricNode, field: metricField || "score" } } : {}),
      ...(num(minEffect) ? { min_effect: num(minEffect) } : {}),
      run: { max_calls: num(runCalls), max_cost_usd: num(runCost) },
      max_cost_usd: num(totalCost),
    };
    setBusy(true);
    try {
      const d = await api.createExperiment(body);
      window.sessionStorage.removeItem(AB_DRAFT_KEY);
      router.push(experimentHref(d.id));
    } catch (e) {
      setError(e instanceof ApiError && typeof e.detail === "string" ? e.detail : e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const arms = kind === "ablation" ? 1 + removable.length : 2;
  const units = kind === "tune"
    ? Math.round((Number(n) || 0) * (1 - (Number(holdout) || 0) / 100)) * (1 + tuneNodes.length * parsedModels.models.length)
    : (Number(n) || 0) * (Number(epochs) || 1) * arms;
  return (
    <div className="flex h-full flex-col">
      <AppHeader>
        <span className="text-[13.5px] font-bold">{ko.experimentForm.experimentFormInner9}</span>
      </AppHeader>
      <main className="min-h-0 flex-1 overflow-auto p-6">
        <div className="mx-auto flex max-w-3xl flex-col gap-5">
          {error && <p role="alert" className="rounded-field border border-ink bg-tint-out px-3 py-2 text-sm text-on-tint-out" data-testid="form-error">{error}</p>}
          <div className="flex gap-2" role="radiogroup" aria-label={ko.experimentForm.experimentFormInnerAriaLabel}>
            {([["ab", ko.experimentForm.experimentFormInner10], ["aa", ko.experimentForm.experimentFormInner11], ["ablation", ko.experimentForm.experimentFormInner12], ["tune", ko.experimentForm.experimentFormInner13]] as const).map(([k, text]) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} data-testid={`kind-${k}`}
                className={`rounded-field border px-3 py-1.5 text-sm ${kind === k ? "border-ink bg-tint-pass text-on-tint-pass" : "border-line text-dim hover:border-ink"}`}>{text}</button>
            ))}
          </div>
          <div className={`grid gap-4 ${kind === "ab" ? "grid-cols-2" : "grid-cols-1"}`}>
            <GraphPick label="A" testId="a" graphs={graphs ?? []} graphId={aId} version={aVer} onGraph={setAId} onVersion={setAVer} />
            {kind === "ab" && <GraphPick label="B" testId="b" graphs={graphs ?? []} graphId={bId} version={bVer} onGraph={setBId} onVersion={setBVer} />}
          </div>
          {kind === "ab" && (
            <div>
              <button type="button" disabled={busy || !aId} onClick={() => void cloneForB()} data-testid="clone-b"
                className="rounded-field border border-line px-3 py-1.5 text-sm hover:border-ink disabled:opacity-40">{ko.experimentForm.experimentFormInner14}</button>
              <span className="ml-3 text-xs text-dim">{ko.experimentForm.experimentFormInner15}</span>
            </div>
          )}
          {kind === "tune" && (
            <div className="flex flex-col gap-3 rounded-card border border-line p-4 text-sm" data-testid="tune-setup">
              <div className="text-xs font-semibold text-dim">{ko.experimentForm.experimentFormInner16}</div>
              <label className="flex w-64 flex-col gap-1 text-xs text-dim">{ko.experimentForm.experimentFormInner17}<input value={target} onChange={(e) => setTarget(e.target.value.replace(/[^\d.-]/g, ""))} data-testid="tune-target" className={`${field} text-ink`} />
              </label>
              <div>
                <div className="mb-1 text-xs text-dim">{ko.experimentForm.experimentFormInner18}</div>
                {sessions.length === 0 ? <p className="text-ink">{aId ? ko.experimentForm.experimentFormInner19 : ko.experimentForm.experimentFormInner20}</p> : (
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {sessions.map((x) => (
                      <label key={x.id} className="flex items-center gap-1.5">
                        <input type="checkbox" checked={tuneNodes.includes(x.id)} data-testid={`tune-node-${x.id}`}
                          onChange={(e) => setTuneNodes((cur) => (e.target.checked ? [...cur, x.id] : cur.filter((i) => i !== x.id)))} />
                        {x.label || x.id}
                      </label>
                    ))}
                  </div>
                )}
              </div>
              <label className="flex flex-col gap-1 text-xs text-dim">{ko.experimentForm.experimentFormInner21}<textarea value={modelText} onChange={(e) => setModelText(e.target.value)} rows={4} data-testid="tune-models" className={`${field} text-ink`} />
              </label>
              {parsedModels.errors.map((er) => <p key={er} className="text-xs text-ink">{er}</p>)}
              <label className="flex w-64 flex-col gap-1 text-xs text-dim">{ko.experimentForm.experimentFormInner22}<input value={maxRuns} onChange={(e) => setMaxRuns(e.target.value.replace(/\D/g, ""))} data-testid="tune-max-runs" className={`${field} text-ink`} />
              </label>
              <label className="flex w-56 flex-col gap-1 text-xs text-dim" title={ko.experimentForm.experimentFormInnerTitle}>{ko.experimentForm.experimentFormInner23}<input value={holdout} onChange={(e) => setHoldout(e.target.value.replace(/\D/g, ""))} data-testid="holdout" className={`${field} text-ink`} />
              </label>
              <p className="text-xs text-dim">{ko.experimentForm.experimentFormInner24}</p>
            </div>
          )}
          {kind === "ablation" && (
            <div className="rounded-card border border-line p-4 text-sm" data-testid="ablation-setup">
              <div className="text-xs font-semibold text-dim">{ko.experimentForm.experimentFormInner25}</div>
              {removable.length > 0 ? (
                <p className="mt-1">{removable.map((x) => x.label || x.id).join(", ")} <span className="text-xs text-dim">{ko.experimentForm.experimentFormInner26(removable.length)}</span></p>
              ) : (
                <p className="mt-1 text-ink">{aId ? ko.experimentForm.experimentFormInner27 : ko.experimentForm.experimentFormInner28}</p>
              )}
              <label className="mt-3 flex w-56 flex-col gap-1 text-xs text-dim" title={ko.experimentForm.experimentFormInnerTitle2}>{ko.experimentForm.experimentFormInner23}<input value={holdout} onChange={(e) => setHoldout(e.target.value.replace(/\D/g, ""))} data-testid="holdout" className={`${field} text-ink`} />
              </label>
              <p className="mt-2 text-xs text-dim">{ko.experimentForm.experimentFormInner29}</p>
            </div>
          )}
          <p className="text-xs text-dim">{ko.experimentForm.experimentFormInner30}</p>

          <fieldset className="flex flex-col gap-3 rounded-card border border-line p-4">
            <legend className="px-1 text-xs font-semibold text-dim">{ko.experimentForm.experimentFormInner31}</legend>
            {choices.length === 0 ? (
              <p className="text-sm text-dim">{aId ? ko.experimentForm.experimentFormInner32 : ko.experimentForm.experimentFormInner33}</p>
            ) : (
              <div className="flex gap-3">
                <select value={metricNode} onChange={(e) => { setMetricNode(e.target.value); setMetricField(null); }} data-testid="metric-node" className={`${field} flex-1`}>
                  <option value="">{ko.experimentForm.experimentFormInner34}</option>
                  {choices.map((c) => <option key={c.node} value={c.node}>{c.label} ({c.node})</option>)}
                </select>
                <select value={metricField} onChange={(e) => setMetricField(e.target.value)} data-testid="metric-field" className={`${field} w-40`}>
                  {(choices.find((c) => c.node === metricNode)?.fields ?? ["score"]).map((f) => <option key={f} value={f}>{f}</option>)}
                </select>
              </div>
            )}
            <p className="text-xs text-dim">{ko.experimentForm.experimentFormInner35}</p>
          </fieldset>

          <fieldset className="grid grid-cols-2 gap-4 rounded-card border border-line p-4 sm:grid-cols-4">
            <legend className="px-1 text-xs font-semibold text-dim">{ko.experimentForm.experimentFormInner36}</legend>
            <label className="flex flex-col gap-1 text-xs text-dim">{ko.experimentForm.experimentFormInner37}<input value={n} onChange={(e) => setN(e.target.value.replace(/\D/g, ""))} data-testid="n" className={`${field} text-ink`} /></label>
            <label className="flex flex-col gap-1 text-xs text-dim">{ko.experimentForm.experimentFormInner38}<input value={epochs} onChange={(e) => setEpochs(e.target.value.replace(/\D/g, ""))} data-testid="epochs" className={`${field} text-ink`} /></label>
            <label className="flex flex-col gap-1 text-xs text-dim">seed<input value={seed} onChange={(e) => setSeed(e.target.value.replace(/[^\d-]/g, ""))} data-testid="seed" className={`${field} text-ink`} /></label>
            <label className="flex flex-col gap-1 text-xs text-dim" title={ko.experimentForm.experimentFormInnerTitle3}>{ko.experimentForm.experimentFormInner39}<input value={minEffect} onChange={(e) => setMinEffect(e.target.value.replace(/[^\d.]/g, ""))} placeholder={ko.experimentForm.experimentFormInnerPlaceholder} data-testid="min-effect" className={`${field} text-ink`} /></label>
          </fieldset>
          {Number(n) > 0 && Number(n) < 10 && <p className="-mt-2 text-xs text-ink">{ko.experimentForm.experimentFormInner40}</p>}

          <fieldset className="grid grid-cols-3 gap-4 rounded-card border border-line p-4">
            <legend className="px-1 text-xs font-semibold text-dim">{ko.experimentForm.experimentFormInner41}</legend>
            <label className="flex flex-col gap-1 text-xs text-dim">{ko.experimentForm.experimentFormInner42}<input value={runCalls} onChange={(e) => setRunCalls(e.target.value.replace(/\D/g, ""))} data-testid="run-calls" className={`${field} text-ink`} /></label>
            <label className="flex flex-col gap-1 text-xs text-dim">{ko.experimentForm.experimentFormInner43}<input value={runCost} onChange={(e) => setRunCost(e.target.value.replace(/[^\d.]/g, ""))} data-testid="run-cost" className={`${field} text-ink`} /></label>
            <label className="flex flex-col gap-1 text-xs text-dim">{ko.experimentForm.experimentFormInner44}<input value={totalCost} onChange={(e) => setTotalCost(e.target.value.replace(/[^\d.]/g, ""))} data-testid="total-cost" className={`${field} text-ink`} /></label>
          </fieldset>

          <div className="flex items-center gap-4">
            <button type="button" disabled={busy} onClick={() => void submit()} data-testid="start-experiment"
              className="rounded-field bg-ink px-4 py-2 text-sm font-medium text-on-ink disabled:opacity-40">{busy ? ko.experimentForm.experimentFormInner45 : ko.experimentForm.experimentFormInner46}</button>
            <p className="text-xs text-dim">
              {ko.experimentForm.experimentFormInner51(aName ? ko.experimentForm.experimentFormInner47(aName) : "", units, kind === "ablation" ? ko.experimentForm.experimentFormInner48 : kind === "tune" ? ko.experimentForm.experimentFormInner49 : ko.experimentForm.experimentFormInner50)}</p>
          </div>
        </div>
      </main>
    </div>
  );
}
