"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { stationState } from "@/canvas/Station";
import { api } from "@/lib/api";
import { apiToFlow, type AgentEdge, type AgentNode, type ExperimentSummary, type HomeRounds, type RunSummary } from "@/lib/convert";
import { EXPERIMENT_STATUS_LABEL, experimentTitle, rowVerdict } from "@/lib/experiment";
import { fmtCost, fmtDay, fmtDuration, fmtTime, RUN_KIND_LABEL, runDurationMs } from "@/lib/format";
import { ablationWord } from "@/lib/ablation";
import { borrowLayout } from "@/lib/groups";
import { groupColors, NO_GROUP_COLOR } from "@/lib/map";
import { RUN_STATUS_LABEL, type NodeStatus, type RunStatus } from "@/lib/runEvents";
import { checkKey, checkTitle, EXPERIMENT_KIND, gatherRuns, kindWords, matches, RUN_GROUPS, runGroup, type RunGroup } from "@/lib/runList";
import { lineOrder } from "@/lib/strip";
import { abVerdict } from "@/lib/verdict";
import { rememberOpened } from "@/lib/graphList";
import { bundleRecord, headerState, manageBody, promotedAmong, runRecord, toggleAll, type Record_ } from "@/lib/records";
import { STORAGE_KEY } from "@/store/graphStore";
import { DeleteRecords, ExportRun, RecordMenu, SelectionBar, type MenuItem } from "./RecordActions";
import type { components } from "@/types/api";
import { AppHeader } from "./AppHeader";
import { LineStrip } from "./LineStrip";
import { ko } from "../copy/ko";
import { experimentHref, runHref } from "@/lib/routes";

type Digest = components["schemas"]["RunDigest"];
type Flow = { nodes: AgentNode[]; edges: AgentEdge[] };

export const RUN_TONE: Record<string, string> = { cancelled: "text-dim" };

export function StatusText({ status }: { status: string }) {
  return <span className={RUN_TONE[status] ?? "text-ink"}>{RUN_STATUS_LABEL[status as RunStatus] ?? status}</span>;
}

const key = (r: RunSummary) => `${r.graph_id}@${r.graph_version}`;

/** The graph versions the listed runs used, fetched once each. A graph that cannot be read just has no line. */
function useGraphs(runs: RunSummary[] | null) {
  const [graphs, setGraphs] = useState<Record<string, Flow>>({});
  const wanted = [...new Set((runs ?? []).map(key))].sort().join(",");
  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    void api.templates().catch(() => []).then((templates) =>
      Promise.all(wanted.split(",").map((k) => {
        const [id, version] = k.split("@");
        return api.getGraph(id, Number(version)).then((rec) => {
          const flow = apiToFlow(rec);
          return [k, { ...flow, nodes: borrowLayout(flow.nodes, templates) }] as const;
        }).catch(() => null);
      })).then((got) => alive && setGraphs(Object.fromEntries(got.filter((g) => g !== null)))),
    );
    return () => {
      alive = false;
    };
  }, [wanted]);
  return graphs;
}

const titleOf = (r: RunSummary) => r.name || r.graph_name || r.graph_id;
const GRID = "card grid w-full grid-cols-[minmax(0,1fr)_300px_96px_104px] items-center gap-6 py-4 pl-6 pr-16 text-left";

/** The tick in front of a line; a line that cannot be ticked keeps the space. */
function Tick({ record, ticked, some, onTick }: { record?: Record_; ticked?: boolean; some?: boolean; onTick?: () => void }) {
  if (!record) return <span className="w-4 shrink-0" />;
  return <input type="checkbox" className="size-4 shrink-0" aria-label={ko.records.select(record.name)} data-testid={`tick-${record.key}`}
    ref={(el) => { if (el) el.indeterminate = !!some; }} checked={!!ticked} disabled={record.working} onChange={onTick} />;
}

/** Under a second is not worth counting; from ten minutes on whole minutes are enough. */
const shortTime = (ms: number) => (ms < 1000 ? ko.runsList.shortTime : ms >= 600_000 ? ko.runsList.shortTime2(Math.round(ms / 60_000)) : fmtDuration(ms));

/** The word of each finished comparison or ablation, as its own screen says it. */
function useExperimentWords(experiments: ExperimentSummary[]) {
  const [words, setWords] = useState<Record<string, string>>({});
  const wanted = experiments.filter((e) => e.status === "completed" && e.kind !== "tune").map((e) => e.id).sort().join(",");
  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    void Promise.all(wanted.split(",").map((id) => api.getExperiment(id).then((d) => {
      if (d.kind === "ablation") return d.result?.ablation ? ([id, ablationWord(d.result.ablation.rows ?? [])] as const) : null;
      const main = d.result?.metrics?.find((m) => m.key === "score") ?? d.result?.metrics?.find((m) => m.key === "pass_rate");
      if (!main) return null;
      const said = abVerdict({ label: main.label, verdict: main.stats.verdict, diff: main.stats.mean_diff ?? null, directionOnly: rowVerdict(main.stats).directionOnly, lowerIsBetter: main.lower_is_better });
      return [id, said.word] as const;
    }).catch(() => null))).then((got) => alive && setWords(Object.fromEntries(got.filter((w) => w !== null))));
    return () => {
      alive = false;
    };
  }, [wanted]);
  return words;
}

function Row({ run, digest, graph, experimentKind, onOpen, onRename, tick, menu, note }: {
  run: RunSummary; digest?: Digest; graph?: Flow; experimentKind?: string; onOpen: () => void; onRename: (name: string) => void;
  tick: ReactNode; menu: MenuItem[]; note?: string;
}) {
  const [editing, setEditing] = useState(false);
  const save = (name: string) => {
    setEditing(false);
    if (name.trim() !== run.name && !(run.name === "" && name.trim() === titleOf(run))) onRename(name.trim());
  };
  const stops = useMemo(() => {
    if (!graph) return [];
    const colors = groupColors(graph.nodes);
    return lineOrder(graph.nodes, graph.edges).map((n) => ({
      id: n.id, label: n.data.label, kind: n.data.kind,
      color: (n.data.group && colors.get(n.data.group)) || NO_GROUP_COLOR,
      state: stationState((digest?.nodes[n.id] ?? "pending") as NodeStatus, true),
    }));
  }, [graph, digest]);
  const kinds = (graph?.nodes ?? []).map((n) => n.data.kind);
  const group = runGroup(digest?.experiment_id, kinds, run.graph_name);
  const elapsed = runDurationMs(run.started_at, run.finished_at);
  const verdict = digest?.promote == null ? null : digest.promote ? ko.runsList.row : ko.runsList.row2;
  return (
    <li className="flex items-center gap-3">
      {tick}
      <div className="relative min-w-0 flex-1">
      <button type="button" data-testid={`run-row-${run.id}`} onClick={onOpen}
        className={GRID}>
        <span className="min-w-0">
          <span className="block truncate text-[14.5px] font-bold">{titleOf(run)}</span>
          <span className="mt-0.5 block text-xs text-dim" title={ko.runsList.rowTitle(fmtTime(run.started_at), fmtDuration(elapsed))}>
            {fmtDay(run.started_at)}, {shortTime(digest?.active_ms || elapsed)}
            {run.kind !== "run" && `, ${RUN_KIND_LABEL[run.kind] ?? run.kind}`}
          </span>
        </span>
        {group === "round"
          ? <span aria-hidden>{stops.length > 0 && <LineStrip stops={stops} compact />}</span>
          : <span className="text-[13px] text-dim" title={group === "experiment" ? EXPERIMENT_KIND[experimentKind ?? ""] : undefined}>{kindWords(group, kinds, experimentKind)}</span>}
        <span className="text-right text-[14px]">{run.cost_usd > 0 ? fmtCost(run.cost_usd) : ""}</span>
        <span className="text-[14px]">
          {verdict && run.status === "completed" ? <b>{verdict}</b> : run.status === "completed" ? <span className="text-dim">{ko.runsList.row3}</span> : <StatusText status={run.status} />}
        </span>
      </button>
      <RecordMenu name={titleOf(run)} testId={`run-menu-${run.id}`} note={note}
        items={[{ label: ko.records.rename, testId: `rename-${run.id}`, run: () => setEditing(true) }, ...menu]} />
      {editing && (
        <input autoFocus aria-label={ko.runsList.rowAriaLabel} data-testid="rename-input" defaultValue={titleOf(run)} maxLength={120}
          placeholder={ko.runsList.rowPlaceholder} className="field absolute left-4 top-1/2 !w-[min(420px,50%)] -translate-y-1/2 border border-ink !bg-surface"
          onBlur={(e) => save(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) save(e.currentTarget.value);
            if (e.key === "Escape") setEditing(false);
          }} />
      )}
      </div>
    </li>
  );
}

/** Several runs as one row (an experiment, or repeated checks); opening it shows them. */
function BundleRow({ testId, title, day, activeMs, count, kind, kindTitle, cost, word, tick, menu, open, onToggle, children }: {
  testId: string; title: string; day: string; activeMs: number; count: number; kind: string; kindTitle?: string; cost: number; word: ReactNode;
  tick: ReactNode; menu: ReactNode; open: boolean; onToggle: () => void; children: ReactNode;
}) {
  return (
    <li>
      <div className="flex items-center gap-3">
        {tick}
        <div className="relative min-w-0 flex-1">
        <button type="button" data-testid={testId} aria-expanded={open} onClick={onToggle} className={GRID}>
          <span className="min-w-0">
            <span className="block truncate text-[14.5px] font-bold"><span aria-hidden className="mr-1.5 text-dim">{open ? "▾" : "▸"}</span>{title}</span>
            <span className="mt-0.5 block text-xs text-dim">{ko.runsList.bundleRow(fmtDay(day), activeMs > 0 ? `, ${shortTime(activeMs)}` : "", count)}</span>
          </span>
          <span className="text-[13px] text-dim" title={kindTitle}>{kind}</span>
          <span className="text-right text-[14px]">{cost > 0 ? fmtCost(cost) : ""}</span>
          <span className="text-[14px]">{word}</span>
        </button>
        {menu}
        </div>
      </div>
      {open && <ul className="mt-2 flex flex-col gap-2 pl-8">{children}</ul>}
    </li>
  );
}

export function RunsList() {
  const router = useRouter();
  const [runs, setRuns] = useState<RunSummary[] | null>(null);
  const [digests, setDigests] = useState<Record<string, Digest>>({});
  const [error, setError] = useState<string | null>(null);
  const [group, setGroup] = useState<RunGroup | "all" | "archive">("all");
  const [query, setQuery] = useState("");
  const active = runs?.some((r) => r.status === "running" || r.status === "queued") ?? false;
  const graphs = useGraphs(runs);
  const [experiments, setExperiments] = useState<ExperimentSummary[]>([]);
  const words = useExperimentWords(experiments);
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const inArchive = group === "archive";
  const [selecting, setSelecting] = useState(false);
  const [archived, setArchived] = useState<RunSummary[]>([]);
  const [rounds, setRounds] = useState<HomeRounds | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [deleting, setDeleting] = useState<Record_[] | null>(null);
  const [exporting, setExporting] = useState<RunSummary | null>(null);
  const [turn, setTurn] = useState(0); // bumped after something was put away, taken back or deleted

  useEffect(() => {
    let alive = true;
    const load = () => {
      api
        .listRuns(undefined, 200)
        .then((r) => alive && (setRuns(r), setError(null)))
        .catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
      api.runDigests().then((d) => alive && setDigests(d)).catch(() => undefined); // the list works without lines
      api.listExperiments().then((e) => alive && setExperiments(e)).catch(() => undefined);
      api.listArchivedRuns().then((r) => alive && setArchived(r)).catch(() => undefined);
      api.homeRounds().then((r) => alive && setRounds(r)).catch(() => undefined); // for the warning before a deletion
    };
    load();
    const timer = active ? setInterval(load, 2000) : undefined; // keep a running row moving
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [active, turn]);

  const experimentOf = (id: string | null | undefined) => experiments.find((e) => e.id === id);
  const nodesOf = (r: RunSummary) => graphs[key(r)]?.nodes ?? [];
  const groupOf = (r: RunSummary) => runGroup(digests[r.id]?.experiment_id, nodesOf(r).map((n) => n.data.kind), r.graph_name);
  // What bundles a run with others: its experiment, or for a check of the pipeline its day and stations.
  const bundleOf = (r: RunSummary) => {
    const id = digests[r.id]?.experiment_id;
    if (experimentOf(id)) return id;
    if (groupOf(r) === "tutorial") return `tutorial:${new Date(r.started_at).toDateString()}`;
    const kinds = nodesOf(r).map((n) => n.data.kind);
    return kinds.length && groupOf(r) === "check" && kindWords("check", kinds) === ko.runsList.runsList ? checkKey(r.started_at, nodesOf(r)) : null;
  };
  const isTutorial = (entry: { run: RunSummary } | { experiment: string; runs: RunSummary[] }) => groupOf("run" in entry ? entry.run : entry.runs[0]) === "tutorial";
  const gathered = (list: RunSummary[]) => gatherRuns(list, bundleOf)
    .map((entry) => ("experiment" in entry && entry.runs.length === 1 && !experimentOf(entry.experiment) ? { run: entry.runs[0] } : entry));
  const entries = gathered((inArchive ? archived : runs) ?? [])
    .filter((entry) => {
      if ("run" in entry) return matches(titleOf(entry.run), query) && (group === "all" || inArchive || groupOf(entry.run) === group);
      const experiment = experimentOf(entry.experiment);
      const names = [experiment ? experimentTitle(experiment) : checkTitle(titleOf(entry.runs[0]), nodesOf(entry.runs[0])), ...entry.runs.map(titleOf)];
      return (group === "all" || inArchive || group === (experiment ? "experiment" : groupOf(entry.runs[0]))) && names.some((n) => matches(n, query));
    })
    .sort((a, b) => Number(isTutorial(a)) - Number(isTutorial(b))); // practice goes to the bottom, the rest keeps its order
  const toggle = (id: string) => setOpened((all) => {
    const next = new Set(all);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  const manage = (action: "archive" | "restore" | "delete", records: Record_[], files = false) => {
    setDeleting(null);
    void api.manageRecords({ action, ...manageBody(records), delete_files: files }).then(() => {
      stopSelecting();
      setError(null);
      setTurn((n) => n + 1);
    }, fail);
  };
  const stopSelecting = () => {
    setSelecting(false);
    setTicked(new Set());
  };
  const pickGroup = (next: RunGroup | "all" | "archive") => {
    if ((next === "archive") !== inArchive) setTicked(new Set()); // the two sides hold different records
    setGroup(next);
  };
  const openGraph = (graphId: string) => {
    window.localStorage.setItem(STORAGE_KEY, graphId);
    rememberOpened(graphId);
    router.push("/editor");
  };
  const again = (r: RunSummary) => void api.startRun({ ...r.config, graph_id: r.graph_id, version: r.graph_version } as Parameters<typeof api.startRun>[0])
    .then((started) => router.push(runHref(started.id)), fail);
  const keeping = (record: Record_): MenuItem[] => [
    inArchive
      ? { label: ko.records.restore, testId: "record-restore", run: () => manage("restore", [record]), blocked: record.working }
      : { label: ko.records.archive, testId: "record-archive", run: () => manage("archive", [record]), blocked: record.working },
    { label: ko.records.remove, testId: "record-delete", run: () => setDeleting([record]), blocked: record.working },
  ];
  // The tick of a line. A group of checks has none of its own: it stands for the runs in it.
  const tickFor = (record: Record_) => {
    if (!selecting) return false; // no box and no space for one
    const keys = record.experiment ? [record.key] : record.runs;
    const state = headerState(keys, ticked);
    return <Tick record={record} ticked={state === "all"} some={state === "some"} onTick={() => setTicked((all) => toggleAll(keys, all))} />;
  };
  const row = (r: RunSummary, experimentKind?: string) => {
    // A run of an experiment has no tick and no put away / delete of its own: the bundle above has them.
    const unit = experimentOf(digests[r.id]?.experiment_id) !== undefined;
    const record = runRecord(r, titleOf(r));
    return (
      <Row key={r.id} run={r} digest={digests[r.id]} graph={graphs[key(r)]} experimentKind={experimentKind} onOpen={() => (selecting && !unit && !record.working ? setTicked((all) => toggleAll([r.id], all)) : router.push(runHref(r.id)))}
        tick={unit ? (selecting ? null : false) : tickFor(record)}
        note={unit ? ko.records.inExperiment : record.working ? ko.records.stopFirst : undefined}
        menu={[
          { label: ko.records.again, testId: "record-again", run: () => again(r) },
          { label: ko.records.openGraph, testId: "record-graph", run: () => openGraph(r.graph_id) },
          { label: ko.records.export, testId: "record-export", run: () => setExporting(r) },
          ...(unit ? [] : keeping(record)),
        ]}
        onRename={(name) => void api.renameRun(r.id, name).then(() => setTurn((n) => n + 1), fail)} />
    );
  };
  const wholeOf = (entry: (typeof entries)[number]): Record_ => {
    if ("run" in entry) return runRecord(entry.run, titleOf(entry.run));
    const experiment = experimentOf(entry.experiment);
    const name = experiment ? experimentTitle(experiment) : checkTitle(titleOf(entry.runs[0]), nodesOf(entry.runs[0]));
    return bundleRecord(entry.experiment, name, entry.runs, experiment);
  };
  // What can be ticked among the lines shown now (the filter and the search included): runs, and experiments as a whole.
  const tickable = entries.flatMap((entry) => {
    const whole = wholeOf(entry);
    if ("run" in entry || whole.experiment) return whole.working ? [] : [whole];
    // a group with a run still working cannot be ticked as a line; its other runs can once it is open
    if (whole.working && !opened.has(entry.experiment)) return [];
    return entry.runs.map((r) => runRecord(r, titleOf(r))).filter((r) => !r.working);
  });
  const keys = tickable.map((r) => r.key);
  const selected = tickable.filter((r) => ticked.has(r.key));
  const header = headerState(keys, ticked);

  return (
    <div className="flex h-full flex-col">
      <AppHeader current="runs" />
      <main className="min-h-0 flex-1 overflow-auto px-12 py-9">
        <div className="page-column">
          <div className="flex items-center gap-4">
            <h1 className="mr-auto text-[28px] font-black tracking-tight">{ko.runsList.runsList2}</h1>
            {!selecting && entries.length > 0 && (
              <button type="button" className="btn-secondary" data-testid="select-mode" onClick={() => setSelecting(true)}>{ko.records.pick}</button>
            )}
          </div>
          <div className="my-5 flex flex-wrap items-center gap-2" role="group" aria-label={ko.runsList.runsListAriaLabel}>
            {[...RUN_GROUPS, { key: "archive" as const, label: ko.records.archiveFilter }].map((g) => (
              <button key={g.key} type="button" aria-pressed={group === g.key} data-testid={`filter-${g.key}`}
                className={group === g.key ? "btn-primary" : "btn-secondary"} onClick={() => pickGroup(g.key)}>{g.label}</button>
            ))}
            <input aria-label={ko.runsList.runsListAriaLabel2} placeholder={ko.runsList.runsListAriaLabel2} data-testid="run-search" className="field ml-auto !w-60 !bg-surface" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          {error && <p role="alert" className="mb-4 rounded-field border border-ink bg-tint-out text-on-tint-out px-3 py-2 text-sm">{error}</p>}
          {!runs && !error && <p className="text-dim">{ko.runsList.runsList3}</p>}
          {!inArchive && runs && runs.length === 0 && <p className="text-dim">{ko.runsList.runsList4}</p>}
          {inArchive && archived.length === 0 && <p className="text-dim">{ko.records.archiveEmpty}</p>}
          {((inArchive ? archived : runs)?.length ?? 0) > 0 && entries.length === 0 && <p className="text-dim">{ko.runsList.runsList5}</p>}
          {selecting && (
            <SelectionBar count={selected.length} state={header} empty={keys.length === 0}
              archiveLabel={inArchive ? ko.records.restore : ko.records.archive}
              onAll={() => setTicked((all) => toggleAll(keys, all))} onArchive={() => manage(inArchive ? "restore" : "archive", selected)}
              onDelete={() => setDeleting(selected)} onCancel={stopSelecting} />
          )}
          <ul className="flex flex-col gap-2" data-testid="runs-table">
            {entries.map((entry) => {
              if ("run" in entry) return row(entry.run);
              const experiment = experimentOf(entry.experiment);
              const id = entry.experiment;
              const open = opened.has(id);
              const activeMs = entry.runs.reduce((sum, r) => sum + (digests[r.id]?.active_ms ?? 0), 0);
              const inside = entry.runs.map((r) => row(r, experiment?.kind));
              const whole = wholeOf(entry);
              if (!experiment) {
                const first = entry.runs[0];
                return (
                  <BundleRow key={id} testId="check-group" title={checkTitle(titleOf(first), nodesOf(first))} day={first.started_at} activeMs={activeMs}
                    count={entry.runs.length} tick={tickFor(whole)} menu={<RecordMenu name={whole.name} testId="bundle-menu" items={keeping(whole)} note={whole.working ? ko.records.stopFirst : undefined} />}
                    kind={groupOf(first) === "tutorial" ? ko.runList.tutorial : ko.runsList.runsList} cost={entry.runs.reduce((sum, r) => sum + r.cost_usd, 0)} word={<span className="text-dim">{ko.runsList.row3}</span>}
                    open={open} onToggle={() => toggle(id)}>{inside}</BundleRow>
                );
              }
              return (
                <BundleRow key={id} testId={`experiment-group-${id}`} title={experimentTitle(experiment)} day={experiment.created_at} activeMs={activeMs}
                  count={experiment.units_done} kind={kindWords("experiment", [], experiment.kind)} kindTitle={EXPERIMENT_KIND[experiment.kind]} cost={experiment.cost_usd}
                  word={words[id] ? <b>{words[id]}</b> : <span className="text-dim">{EXPERIMENT_STATUS_LABEL[experiment.status] ?? experiment.status}</span>}
                  tick={tickFor(whole)} menu={<RecordMenu name={whole.name} testId={`experiment-menu-${id}`} note={whole.working ? ko.records.stopFirst : undefined}
                    items={[{ label: ko.records.result, testId: `experiment-open-${id}`, run: () => router.push(experimentHref(id)) }, ...keeping(whole)]} />}
                  open={open} onToggle={() => toggle(id)}>{inside}</BundleRow>
              );
            })}
          </ul>
          {entries.length > 0 && <p className="mt-3 text-[13px] text-dim">{ko.runsList.runsList6}</p>}
        </div>
      </main>
      {exporting && <ExportRun runId={exporting.id} name={titleOf(exporting)} onClose={() => setExporting(null)} />}
      {deleting && (
        <DeleteRecords records={deleting} promoted={promotedAmong(deleting, rounds)} onClose={() => setDeleting(null)}
          onDelete={(files) => manage("delete", deleting, files)} onArchive={() => manage("archive", deleting)} />
      )}
    </div>
  );
}
