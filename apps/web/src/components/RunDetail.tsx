"use client";

import { AppHeader } from "./AppHeader";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { HistoryCanvas } from "@/canvas/HistoryCanvas";
import { api } from "@/lib/api";
import { apiToFlow, STAGE_KINDS, type AgentEdge, type AgentNode, type NodeRunOut, type RunDetail } from "@/lib/convert";
import { borrowLayout } from "@/lib/groups";
import { resultLine } from "@/lib/resultLine";
import { fmtCost, fmtDay, fmtDuration, fmtSeconds, fmtTime, fmtTokens, RUN_KIND_LABEL, runDurationMs } from "@/lib/format";
import { isResumable, STATUS_LABEL, type NodeStatus } from "@/lib/runEvents";
import { STATUS_TEXT } from "@/lib/statusStyle";
import { ApprovalPanel } from "./ApprovalPanel";
import { Documents, useDocuments } from "./Documents";
import { StatusText } from "./RunsList";
import { RunResultCard } from "./RunResultCard";
import { RunStrip } from "./RunStrip";
import { RunSummaryPanel } from "./RunSummaryPanel";
import { StageResult } from "./StageResult";
import { tx } from "../copy";
import { runHref } from "@/lib/routes";

const btn = "whitespace-nowrap rounded-field border px-3 py-1 text-sm disabled:opacity-40";
const SHOWN_CHARS = 20000;

function Pre({ title, text }: { title: string; text: string | null | undefined }) {
  const value = text ?? "";
  return (
    <div>
      <div className="mb-1 text-xs text-dim">{title}</div>
      <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-field border border-line bg-bg p-2 text-xs leading-relaxed">
        {value
          ? value.length > SHOWN_CHARS
            ? tx.runDetail.pre(value.slice(0, SHOWN_CHARS), value.length - SHOWN_CHARS)
            : value
          : tx.runDetail.pre2}
      </pre>
    </div>
  );
}

/** Whether a node run belongs on screen for the picked item. Stage nodes (train, register, eval: item -1) belong to no item. */
function inView(r: NodeRunOut, activeItem: number | null): boolean {
  return (r.item_index ?? 0) < 0 || activeItem === null || (r.item_index ?? 0) === activeItem;
}

function ReplayBadge({ replayable }: { replayable: boolean | null | undefined }) {
  if (replayable == null) return null;
  return replayable ? (
    <span className="rounded border border-line px-1.5 py-0.5 text-xs text-ink" title={tx.runDetail.replayBadgeTitle}>{tx.runDetail.replayBadge}</span>
  ) : (
    <span className="rounded border border-line-2 px-1.5 py-0.5 text-xs text-ink" title={tx.runDetail.replayBadgeTitle2}>{tx.runDetail.replayBadge2}</span>
  );
}

function Entry({ n, kind, canRerun, onRerun, busy }: { n: NodeRunOut; kind?: string; canRerun: boolean; onRerun: (n: NodeRunOut) => void; busy: boolean }) {
  const status = n.status as NodeStatus;
  return (
    <li className="rounded-card border border-line bg-bg p-3" data-testid={`entry-${n.id}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums text-xs">
        <span className="font-semibold text-ink">#{n.iteration + 1}</span>
        <span className={STATUS_TEXT[status] ?? "text-dim"}>{STATUS_LABEL[status] ?? n.status}</span>
        {n.attempt > 1 && <span className="text-ink">{tx.runDetail.entry(n.attempt)}</span>}
        {n.nondeterministic
          ? <span className="rounded border border-line-2 px-1.5 py-0.5 text-xs text-ink" title={n.nondeterministic} data-testid="nondeterministic">{tx.runDetail.entry2}</span>
          : <ReplayBadge replayable={n.replayable} />}
        <span className="text-dim">{fmtDuration(n.duration_ms)}</span>
        <span className="text-dim">{tx.runDetail.entry3(fmtTokens(n.tokens_in, n.tokens_out))}</span>
        {n.cost_usd ? <span className="text-dim">{fmtCost(n.cost_usd)}</span> : null}
      </div>
      {n.runner && <div className="mt-1 text-xs text-dim">{n.runner}{n.model ? `, ${n.model}` : ""}</div>}
      {n.error && <p className="mt-2 rounded-field border border-ink bg-tint-out px-2 py-1 text-xs text-on-tint-out">{n.error}</p>}
      {n.retry_reason && <p className="mt-2 text-xs text-ink">{tx.runDetail.entry4((tx.runDetail.kinds as Record<string, string>)[n.retry_reason] ?? n.retry_reason)}</p>}
      {kind && STAGE_KINDS.includes(kind) && <div className="mt-2"><StageResult kind={kind} run={n} /></div>}
      <div className="mt-2 flex flex-col gap-2">
        <Pre title={tx.runDetail.entryTitle} text={n.input_text} />
        {n.rendered_prompt != null && n.rendered_prompt !== n.input_text && <Pre title={tx.runDetail.entryTitle2} text={n.rendered_prompt} />}
        <Pre title={tx.runDetail.entryTitle3} text={n.output_text} />
        {n.raw_response && (
          <details>
            <summary className="cursor-pointer text-xs text-dim">{tx.runDetail.entry5}</summary>
            <div className="mt-1"><Pre title="" text={n.raw_response} /></div>
          </details>
        )}
      </div>
      {canRerun && n.rendered_prompt != null && (
        <button type="button" disabled={busy} onClick={() => onRerun(n)} data-testid={`rerun-${n.id}`}
          className={`${btn} mt-3 border-ink text-ink hover:bg-tint-pass hover:text-on-tint-pass`}>{tx.runDetail.entry6}</button>
      )}
    </li>
  );
}

/** A node rerun next to the execution it repeated: same input, are the outputs the same? */
function Comparison({ original, again }: { original: NodeRunOut | undefined; again: NodeRunOut | undefined }) {
  if (!original || !again) return null;
  const sameInput = original.rendered_prompt === again.rendered_prompt;
  const sameOutput = original.output_text === again.output_text;
  return (
    <section className="border-b border-line bg-surface px-4 py-3" data-testid="comparison">
      <div className="mb-2 flex flex-wrap items-center gap-3 text-sm">
        <span className="font-semibold">{tx.runDetail.comparison}</span>
        <span className={sameInput ? "text-ink" : "text-ink"}>{sameInput ? tx.runDetail.comparison2 : tx.runDetail.comparison3}</span>
        <span className={sameOutput ? "text-ink" : "text-ink"} data-testid="same-output">{sameOutput ? tx.runDetail.comparison4 : tx.runDetail.comparison5}</span>
        <ReplayBadge replayable={again.replayable} />
        {!sameOutput && !again.replayable && <span className="text-xs text-dim">{tx.runDetail.comparison6}</span>}
        {!sameOutput && again.replayable && <span className="text-xs text-ink">{tx.runDetail.comparison7}</span>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <div className="mb-1 tabular-nums text-xs text-dim">{tx.runDetail.comparison8(fmtDuration(original.duration_ms), fmtTokens(original.tokens_in, original.tokens_out))}</div>
          <Pre title="" text={original.output_text} />
        </div>
        <div>
          <div className="mb-1 tabular-nums text-xs text-dim">{tx.runDetail.comparison9(fmtDuration(again.duration_ms), fmtTokens(again.tokens_in, again.tokens_out))}</div>
          <Pre title="" text={again.output_text ?? again.error} />
        </div>
      </div>
    </section>
  );
}

function Repro({ d }: { d: RunDetail }) {
  const runners = Object.entries((d.repro?.runners ?? {}) as Record<string, { version?: string; models?: Record<string, { digest?: string | null }> }>);
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-dim">{tx.runDetail.repro}</summary>
      <p className="mt-2 text-dim" data-testid="repro-ids">{tx.runDetail.repro2(d.id, d.graph_version, d.repro?.seed != null ? `, seed ${String(d.repro.seed)}` : "", fmtTokens(d.tokens_in, d.tokens_out))}
      </p>
      <ul className="mt-2 flex flex-col gap-1 text-xs text-dim" data-testid="repro">
        {runners.length === 0 && <li>{tx.runDetail.repro3}</li>}
        {runners.map(([name, r]) => (
          <li key={name} className="">
            {name} {r.version ?? "?"}
            {Object.entries(r.models ?? {}).map(([m, info]) => (
              <span key={m} className="ml-2">{m}{info?.digest ? ` (${String(info.digest).slice(0, 19)}…)` : ""}</span>
            ))}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function RunDetailView({ runId }: { runId: string }) {
  const router = useRouter();
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [parent, setParent] = useState<RunDetail | null>(null);
  const [graph, setGraph] = useState<{ nodes: AgentNode[]; edges: AgentEdge[] } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pickedItem, setPickedItem] = useState<number | null>(null);
  const [approvalHidden, setApprovalHidden] = useState(false);

  const status = detail?.status;
  const going = status === "running" || status === "queued" || status === "waiting_human" || status === "waiting_quota";

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .getRun(runId)
        .then((d) => alive && (setDetail(d), setError(null)))
        .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    void load();
    const timer = going ? setInterval(() => void load(), 1000) : undefined;
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [runId, going]);

  const graphId = detail?.graph_id;
  const graphVersion = detail?.graph_version;
  useEffect(() => {
    if (!graphId || !graphVersion) return;
    let alive = true;
    // the templates only lend their grouping to runs recorded before groups; the page works without them
    Promise.all([api.getGraph(graphId, graphVersion), api.templates().catch(() => [])])
      .then(([rec, templates]) => {
        if (!alive) return;
        const flow = apiToFlow(rec);
        setGraph({ ...flow, nodes: borrowLayout(flow.nodes, templates) });
      })
      .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [graphId, graphVersion]);

  const parentId = detail?.kind !== "run" ? detail?.parent_run_id : null;
  useEffect(() => {
    if (!parentId) return;
    let alive = true;
    api.getRun(parentId).then((d) => alive && setParent(d)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [parentId]);

  // Dataset runs: the canvas and the timeline show one item at a time (the picked one, else the newest that ran).
  const items = detail?.items ?? [];
  const lastRan = (detail?.node_runs ?? []).filter((r) => (r.item_index ?? 0) >= 0).at(-1)?.item_index ?? 0;
  const activeItem = items.length > 0 ? (pickedItem ?? lastRan) : null;

  const { nodeStatus, passes } = useMemo(() => {
    const st: Record<string, NodeStatus> = {};
    const pc: Record<string, number> = {};
    for (const n of (detail?.node_runs ?? []).filter((r) => inView(r, activeItem))) {
      st[n.node_id] = n.status as NodeStatus;
      if (n.status === "completed" || n.status === "reused") pc[n.node_id] = (pc[n.node_id] ?? 0) + 1;
    }
    return { nodeStatus: st, passes: pc };
  }, [detail, activeItem]);

  const results = useMemo(
    () => Object.fromEntries((graph?.nodes ?? []).map((n) => [n.id, resultLine(n.data.kind, (detail?.node_runs ?? []).filter((r) => inView(r, activeItem)), n.id)])),
    [graph, detail, activeItem],
  );

  const entries = useMemo(
    () => (detail?.node_runs ?? []).filter((n) => n.node_id === selected && inView(n, activeItem)),
    [detail, selected, activeItem],
  );
  const selectedNode = graph?.nodes.find((n) => n.id === selected);
  const kinds = useMemo(() => Object.fromEntries((graph?.nodes ?? []).map((n) => [n.id, n.data.kind])), [graph]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const rerun = (n: NodeRunOut) => {
    const how = n.replayable
      ? tx.runDetail.runDetailView
      : tx.runDetail.runDetailView2;
    if (!window.confirm(tx.runDetail.runDetailView3(how))) return;
    void act(async () => {
      const r = await api.rerunNode(runId, n.id);
      router.push(runHref(r.id));
    });
  };
  const branch = () => {
    if (!selected) return;
    if (!window.confirm(tx.runDetail.runDetailView4(selectedNode?.data.label || selected))) return;
    void act(async () => {
      const r = await api.branchRun(runId, selected, activeItem ?? 0);
      router.push(runHref(r.id));
    });
  };

  const original = (parent?.node_runs ?? []).find((n) => n.id === detail?.parent_node_run_id);
  const again = detail?.kind === "node_rerun" ? (detail.node_runs ?? []).at(-1) : undefined;

  // A team with a result box: its documents come first, how they were made is folded under them.
  const documents = useDocuments(detail && !going ? runId : null, detail?.status ?? "");
  const [howOpen, setHowOpen] = useState(false);
  const showHow = documents.length === 0 || howOpen;
  const runners = (detail?.node_runs ?? []).flatMap((n) => (n.runner ? [n.runner] : []));
  const practice = runners.length > 0 && runners.every((r) => r === "mock");

  return (
    <div className="flex h-full flex-col">
      <AppHeader current="runs" actions={<>
          {detail && documents.length === 0 && <span className="text-sm text-dim" data-testid="run-status"><StatusText status={detail.status} /></span>}
          {detail && isResumable(detail.status as never) && (
            <button type="button" disabled={busy} data-testid="resume-from-detail" className="btn-primary"
              onClick={() => void act(async () => { await api.resumeRun(runId); setDetail(await api.getRun(runId)); })}>{tx.runDetail.runDetailViewActions}</button>
          )}
          {going && (
            <>
              <button type="button" disabled={busy} className="btn-secondary" onClick={() => void act(() => api.pauseRun(runId))}>{tx.runDetail.runDetailViewActions2}</button>
              <button type="button" disabled={busy} className="btn-primary" onClick={() => void act(() => api.cancelRun(runId))}>{tx.runDetail.runDetailViewActions3}</button>
            </>
          )}
      </>} />
      {error && <p role="alert" className="border-b border-ink bg-tint-out px-4 py-2 text-sm text-on-tint-out">{error}</p>}
      {practice && <p className="border-b border-line-2 bg-tint-out px-4 py-2 text-sm text-on-tint-out" data-testid="practice-notice">{tx.runDetail.practice}</p>}
      {detail?.error && <p className="border-b border-ink bg-tint-out px-4 py-2 text-sm text-on-tint-out">{detail.error}</p>}
      {detail?.paused_reason && isResumable(detail.status as never) && <p className="border-b border-line-2 bg-tint-out px-4 py-2 text-sm text-on-tint-out">{detail.paused_reason}</p>}
      {detail?.kind === "node_rerun" && <Comparison original={original} again={again} />}
      {detail?.pending_human && (
        <div className="flex items-center gap-3 border-b border-line-2 bg-tint-out px-4 py-2 text-sm text-on-tint-out">{tx.runDetail.runDetailView5}<button type="button" onClick={() => setApprovalHidden(false)} data-testid="open-approval" className={`${btn} border-line-2 hover:bg-tint-out hover:text-on-tint-out`}>{tx.runDetail.runDetailView6}</button>
        </div>
      )}
      {detail?.pending_human && !approvalHidden && (
        <ApprovalPanel
          key={`${detail.pending_human.node_id}-${detail.pending_human.item_index}`}
          pending={{
            nodeId: detail.pending_human.node_id,
            itemIndex: detail.pending_human.item_index,
            label: detail.pending_human.label ?? detail.pending_human.node_id,
            message: detail.pending_human.message ?? "",
            input: detail.pending_human.input_text ?? "",
            inputTruncated: false,
          }}
          itemText={items.length > 0 ? tx.runDetail.runDetailViewItemText(detail.pending_human.item_index + 1, items.length) : undefined}
          busy={busy}
          onClose={() => setApprovalHidden(true)}
          onDecide={(decision, note) =>
            void act(async () => {
              await api.decideHuman(runId, detail.pending_human!.node_id, decision, note);
              setDetail(await api.getRun(runId));
            })
          }
        />
      )}
      <div className="min-h-0 flex-1 overflow-y-auto">
      {documents.length > 0 && (
        <div className="page-column flex max-w-3xl flex-col gap-3 px-6 py-6">
          {detail && (
            <p className="text-sm text-dim" data-testid="run-status">
              <StatusText status={detail.status} />
              {detail.finished_at && `, ${tx.team.took(fmtSeconds(runDurationMs(detail.started_at, detail.finished_at)))}`}
            </p>
          )}
          <Documents runId={runId} documents={documents} />
          <button type="button" className="self-start text-sm font-bold underline" aria-expanded={howOpen} data-testid="how-made" onClick={() => setHowOpen(!howOpen)}>{tx.team.howMade}</button>
        </div>
      )}
      {showHow && detail && graph && (
        <>
          <RunStrip title={detail.name || detail.graph_name || detail.graph_id} day={fmtDay(detail.started_at)} notes={results}
            about={<div className="mt-3 flex flex-wrap items-start gap-x-4 gap-y-1 text-xs">
              {detail.kind !== "run" && <span>{RUN_KIND_LABEL[detail.kind ?? "run"]}{detail.parent_node_id ? `, ${graph.nodes.find((n) => n.id === detail.parent_node_id)?.data.label || detail.parent_node_id}` : ""}</span>}
              {detail.parent_run_id && <Link href={runHref(detail.parent_run_id)} className="underline">{tx.runDetail.runDetailViewAbout}</Link>}
              <Repro d={detail} />
            </div>} nodes={graph.nodes} edges={graph.edges} status={nodeStatus} current={selected} onPick={setSelected} />
          <RunResultCard detail={detail} kinds={kinds} />
        </>
      )}
      {showHow && (
      <div className="flex h-[680px] border-y border-line">
        <main className="relative min-w-0 flex-1" data-testid="history-canvas">
          {!graph && !error && <p className="p-6 text-dim">{tx.runDetail.runDetailView7}</p>}
          {graph && (
            <HistoryCanvas key={`${graphId}-${graphVersion}`} nodes={graph.nodes} edges={graph.edges} status={nodeStatus} passes={passes} results={results} selectedId={selected} onSelect={setSelected} />
          )}
        </main>
        <aside className="w-[28rem] shrink-0 overflow-y-auto border-l border-line bg-surface p-4 text-sm" data-testid="timeline">
          {!selected && (
            <div className="flex flex-col gap-4">
              <p className="text-dim">{tx.runDetail.runDetailView8}</p>
              {detail && (
                <RunSummaryPanel items={items} exports={detail.exports ?? []} selectedItem={activeItem} onSelectItem={setPickedItem}
                  totals={{ calls: detail.calls, tokensIn: detail.tokens_in ?? 0, tokensOut: detail.tokens_out ?? 0, costUsd: detail.cost_usd ?? 0 }} />
              )}
              {detail && (detail.checkpoints?.length ?? 0) > 0 && (
                <div>
                  <h3 className="mb-1 text-xs font-semibold text-dim">{tx.runDetail.runDetailView9}</h3>
                  <ul className="text-xs text-dim">
                    {(detail.checkpoints ?? []).map((c) => (
                      <li key={c.id}>{fmtTime(c.created_at)}, {c.reason}{c.node_id ? `, ${c.node_id}` : ""}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
          {selected && (
            <>
              <div className="mb-3 flex items-center gap-2">
                <h2 className="min-w-0 flex-1 truncate text-base font-semibold">
                  {selectedNode?.data.label || selected}
                  {activeItem !== null && <span className="ml-2 text-xs font-normal text-dim">{tx.runDetail.runDetailView10(activeItem + 1, items.length)}</span>}
                </h2>
                {!(selectedNode && STAGE_KINDS.includes(selectedNode.data.kind)) && ( // a stage node runs once after the items: there is no item to branch from
                  <button type="button" disabled={busy || going} onClick={branch} data-testid="branch" title={tx.runDetail.runDetailViewTitle}
                    className={`${btn} border-line-2 text-ink hover:bg-tint-out hover:text-on-tint-out`}>{tx.runDetail.runDetailView11}</button>
                )}
              </div>
              {entries.length === 0 ? (
                <p className="text-dim">{tx.runDetail.runDetailView12}</p>
              ) : (
                <ol className="flex flex-col gap-3">
                  {entries.map((n) => (
                    <Entry key={n.id} n={n} kind={selectedNode?.data.kind} canRerun={!going} onRerun={rerun} busy={busy} />
                  ))}
                </ol>
              )}
            </>
          )}
        </aside>
      </div>
      )}
      </div>
    </div>
  );
}
