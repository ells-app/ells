"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { connectedJudges, verdictLines, type Judge } from "@/lib/compare";
import type { CompareDetail, Criterion, GraphRecord, InputConfig, PickView } from "@/lib/convert";
import { AppHeader } from "./AppHeader";
import { Markdown } from "./Documents";
import { hasInput, inputOf, InputFields } from "./InputFields";
import { VersionLine } from "./VersionLine";
import { cardNames, chanceWords, commentary, headline, versionDiff } from "@/lib/versionDiff";
import { NeedsAi } from "./NeedsAi";
import { ko } from "../copy/ko";

const t = ko.compare;
const POLL_MS = 1500;
const SIZES = [5, 10, 20] as const;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Node = NonNullable<GraphRecord["nodes"]>[number];
const sessions = (g: GraphRecord | null) => (g?.nodes ?? []).filter((n) => n.type === "session");
const configOf = (n: Node) => (n.config ?? {}) as Record<string, unknown>;
const comparable = (g: GraphRecord) => ["input", "output"].every((kind) => (g.nodes ?? []).some((n) => n.type === kind));

function RubricEditor({ rubric, onChange }: { rubric: Criterion[]; onChange: (r: Criterion[]) => void }) {
  const patch = (i: number, p: Partial<Criterion>) => onChange(rubric.map((c, j) => (i === j ? { ...c, ...p } : c)));
  return (
    <div className="flex flex-col gap-2" data-testid="rubric">
      {rubric.map((c, i) => (
        <div key={i} className="flex gap-2">
          <input className="field !w-48" aria-label={t.criterionName} placeholder={t.criterionName} value={c.name} onChange={(e) => patch(i, { name: e.target.value })} />
          <input className="field flex-1" aria-label={t.criterionWhat} placeholder={t.criterionWhat} value={c.description ?? ""} onChange={(e) => patch(i, { description: e.target.value })} />
          <button type="button" className="btn-quiet" disabled={rubric.length === 1} onClick={() => onChange(rubric.filter((_, j) => j !== i))}>{t.removeCriterion}</button>
        </div>
      ))}
      {rubric.length < 8 && <button type="button" className="self-start text-[13px] underline" onClick={() => onChange([...rubric, { name: "", description: "" }])}>{t.addCriterion}</button>}
    </div>
  );
}
// The two score columns line up under their version headings.
const CRITERIA_COLS = "grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_40px_40px] items-center gap-3";
const ITEM_COLS = "grid grid-cols-[minmax(0,1fr)_40px_40px] items-baseline gap-2";
const filled = (r: Criterion[]) => r.filter((c) => c.name.trim());

/** Step 1 and 2: two versions, what goes in, how many, the judge; then the rubric. */
function Setup({ graphId }: { graphId: string }) {
  const router = useRouter();
  const [latest, setLatest] = useState<GraphRecord | null>(null);
  const [picked, setPicked] = useState<{ a: number; b: number } | null>(null);
  const [versions, setVersions] = useState<Record<number, GraphRecord>>({});
  const [input, setInput] = useState<InputConfig | null>(null);
  const [size, setSize] = useState<number>(10);
  const [judges, setJudges] = useState<Judge[] | null>(null);
  const [judge, setJudge] = useState(0);
  const [rubric, setRubric] = useState<Criterion[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getGraph(graphId).then((g) => {
      setLatest(g);
      setPicked({ a: Math.max(1, g.version - 1), b: g.version });
      const box = (g.nodes ?? []).find((n) => n.type === "input");
      setInput(inputOf(box ? configOf(box) : {}));
    }).catch((e: unknown) => setError(message(e)));
    Promise.all([api.helper().catch(() => null), api.runners().catch(() => [])]).then(([helper, runners]) => setJudges(connectedJudges(helper, runners)));
  }, [graphId]);

  useEffect(() => {
    if (!picked) return;
    for (const v of [picked.a, picked.b]) api.getGraph(graphId, v).then((g) => setVersions((all) => ({ ...all, [v]: g }))).catch((e: unknown) => setError(message(e)));
  }, [graphId, picked]);

  const a = picked ? versions[picked.a] : undefined;
  const b = picked ? versions[picked.b] : undefined;
  const boxes = a && b ? comparable(a) && comparable(b) : true;
  const given = input && (input.kind === "file" ? (input.files?.length ?? 0) : input.kind === "list" ? (input.text ?? "").split("\n").filter((l) => l.trim()).length - (input.csv ? 1 : 0) : input.kind === "text" ? 1 : 0);
  const n = input?.kind === "folder" || !given ? size : Math.min(size, given);
  const calls = n * (sessions(a ?? null).length + sessions(b ?? null).length) + n;
  const accounts = [...new Set([...sessions(a ?? null), ...sessions(b ?? null)].map((s) => String(configOf(s).runner ?? "claude_code")).concat(judges?.[judge]?.runner ?? []))]
    .map((r) => ko.ai.runnerNames[r as keyof typeof ko.ai.runnerNames] ?? r).join(", ");
  const ready = latest && latest.version > 1 && a && b && boxes && input && hasInput(input) && judges && judges.length > 0;

  const suggest = async () => {
    if (!picked || !latest) return;
    if (latest.rubric?.length) return setRubric(latest.rubric);
    setBusy(true);
    setError(null);
    setRubric([]);
    try {
      setRubric((await api.suggestRubric(graphId, picked.b)).rubric);
    } catch (e) {
      setError(message(e));
      setRubric([{ name: "", description: "" }]);
    } finally {
      setBusy(false);
    }
  };

  const begin = async () => {
    if (!picked || !input || !rubric || !judges) return;
    setBusy(true);
    setError(null);
    try {
      await api.saveRubric(graphId, filled(rubric));
      const made = await api.createCompare({
        graph_id: graphId, version_a: picked.a, version_b: picked.b, inputs: input, items: size, rubric: filled(rubric),
        judge_runner: judges[judge].runner, judge_model: judges[judge].model,
      });
      router.replace(`/compare?id=${made.id}`);
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  };

  if (!latest || !picked || !input) return error ? <p role="alert" className="text-alert">{error}</p> : null;
  const versionSelect = (side: "a" | "b", label: string) => (
    <label className="flex items-center gap-2 text-sm">
      <span className="font-bold">{label}</span>
      <select className="field !w-auto" data-testid={`version-${side}`} value={picked[side]} onChange={(e) => { setPicked({ ...picked, [side]: Number(e.target.value) }); setRubric(null); }}>
        {Array.from({ length: latest.version }, (_, i) => i + 1).map((v) => <option key={v} value={v}>{t.version(v)}</option>)}
      </select>
    </label>
  );
  return (
    <>
      <h1 className="text-2xl font-black">{t.head(latest.name)}</h1>
      <section className="card flex flex-col gap-4 p-5" data-testid="compare-setup">
        <h2 className="text-[15px] font-bold">{t.prepare}</h2>
        {latest.version < 2 && <p className="text-sm text-alert">{t.needTwo}</p>}
        {!boxes && <p className="text-sm text-alert">{t.needBoxes}</p>}
        <div className="flex flex-wrap gap-5">{versionSelect("a", t.versionA)}{versionSelect("b", t.versionB)}</div>
        {a && b && (
          <div className="flex flex-col gap-3">
            {([[t.versionA, a, b], [t.versionB, b, a]] as const).map(([name, graph, other]) => (
              <div key={name} className="flex items-start gap-3">
                <span className="w-14 shrink-0 text-[13px] font-bold">{name}</span>
                <div className="min-w-0 flex-1"><VersionLine graph={graph} other={other} /></div>
              </div>
            ))}
          </div>
        )}
        <div>
          <h3 className="mb-2 text-sm font-bold">{t.put}</h3>
          <InputFields value={input} onChange={(p) => setInput({ ...input, ...p })} />
        </div>
        <fieldset className="flex flex-wrap items-center gap-4 text-sm">
          <legend className="mb-1.5 font-bold">{t.howMany}</legend>
          {SIZES.map((s) => (
            <label key={s} className="flex items-center gap-1.5">
              <input type="radio" name="size" checked={size === s} onChange={() => setSize(s)} data-testid={`size-${s}`} />
              {t.sizes[s]}
            </label>
          ))}
        </fieldset>
        {judges && judges.length === 0 && <NeedsAi />}
        {judges && judges.length > 0 && (
          <label className="flex items-center gap-2 text-sm">
            <span className="font-bold">{t.judge}</span>
            <select className="field !w-auto" data-testid="judge" value={judge} onChange={(e) => setJudge(Number(e.target.value))}>
              {judges.map((j, i) => <option key={`${j.runner}-${j.model}`} value={i}>{j.label}</option>)}
            </select>
          </label>
        )}
        <p className="text-[13px] leading-relaxed text-dim" data-testid="estimate">{t.estimate(calls, n)} {t.accounts(accounts)}</p>
        {!rubric && <button type="button" className="btn-primary self-start" data-testid="make-rubric" disabled={!ready || busy} onClick={() => void suggest()}>{t.next}</button>}
      </section>
      {rubric && (
        <section className="card flex flex-col gap-3 p-5">
          <h2 className="text-[15px] font-bold">{t.rubric}</h2>
          <p className="text-[13px] text-dim">{busy && !rubric.length ? t.rubricMaking : t.rubricHint}</p>
          {rubric.length > 0 && <RubricEditor rubric={rubric} onChange={setRubric} />}
          <button type="button" className="btn-primary self-start" data-testid="begin-compare" disabled={!ready || busy || !filled(rubric).length} onClick={() => void begin()}>{t.begin}</button>
        </section>
      )}
      {error && <p role="alert" className="text-sm text-alert">{error}</p>}
    </>
  );
}

/** Two marks on a 1 to 5 track: hollow for version 1, filled for version 2. */
function Dots({ a, b }: { a: number; b: number }) {
  const at = (v: number) => `${((v - 1) / 4) * 100}%`;
  return (
    <div className="relative mx-2 h-4" role="img" aria-label={`${t.total(1)} ${a.toFixed(1)}, ${t.total(2)} ${b.toFixed(1)}`}>
      <span className="absolute inset-x-0 top-1/2 h-px bg-line" />
      <span className="absolute top-0.5 size-3 -translate-x-1/2 rounded-full border-2 border-dim bg-surface" style={{ left: at(a) }} />
      <span className="absolute top-0.5 size-3 -translate-x-1/2 rounded-full bg-line-3" style={{ left: at(b) }} />
    </div>
  );
}

/** Step 3 and 5: the judge's numbers and, on top, what the judge and the person say together. */
function Result({ detail, onPick, onRejudge }: { detail: CompareDetail; onPick: () => void; onRejudge: (r: Criterion[]) => void }) {
  const [graphs, setGraphs] = useState<[GraphRecord, GraphRecord] | null>(null);
  const [editing, setEditing] = useState<Criterion[] | null>(null);
  useEffect(() => {
    Promise.all([api.getGraph(detail.graph_id, detail.version_a), api.getGraph(detail.graph_id, detail.version_b)]).then(setGraphs).catch(() => undefined);
  }, [detail.graph_id, detail.version_a, detail.version_b]);
  const lines = verdictLines(detail);
  const picks = detail.picks ?? 0;
  const criteria = detail.criteria ?? [];
  const diff = graphs ? versionDiff(graphs[0], graphs[1]) : null;
  const names = diff ? cardNames(diff) : [t.total(1), t.total(2)];
  return (
    <div className="flex flex-col gap-5" data-testid="compare-result">
      <section>
        <p className="mb-1.5 text-[13px] text-dim">{t.head(detail.graph_name)}</p>
        <h1 className="flex flex-wrap items-center gap-3 text-2xl font-black" data-testid="conclusion">
          {diff ? headline(diff, detail.winner) : lines.headline}
          {detail.few && <span className="rounded-full bg-tint-out px-2.5 py-0.5 text-[13px] font-bold text-on-tint-out" data-testid="direction-only">{t.directionOnly}</span>}
        </h1>
        <p className="mt-1.5 text-sm text-dim">{lines.detail}</p>
        <p className="mt-2 text-sm font-bold" data-testid="combined">{lines.judge} / {lines.mine}</p>
        {detail.ci_low != null && detail.ci_high != null && (
          <p className="mt-1 text-xs text-dim">
            <span tabIndex={0} className="cursor-help underline decoration-dotted" data-testid="chance" title={t.range(detail.ci_low.toFixed(2), detail.ci_high.toFixed(2))}>
              {chanceWords(detail.ci_low, detail.ci_high)}
            </span>
          </p>
        )}
      </section>
      {lines.differs && (
        <p role="alert" className="flex flex-wrap items-center gap-3 rounded-field bg-tint-out px-4 py-3 text-sm text-on-tint-out" data-testid="differs">
          <b>{t.differs}</b>
          <button type="button" className="underline" onClick={() => setEditing(detail.rubric)}>{t.editRubric}</button>
        </p>
      )}
      <div className="grid grid-cols-2 gap-4">
        {([[1, detail.total_a, "a"], [2, detail.total_b, "b"]] as const).map(([v, total, side]) => (
          <div key={v} className={`card flex flex-col gap-3 p-5 ${detail.winner === side ? "!border-2 !border-ink" : ""}`} data-testid={`version-card-${side}`}>
            <div className="flex items-baseline">
              <span className="mr-auto text-sm font-bold">{names[v - 1]}</span>
              <span className="text-3xl font-black">{total == null ? "" : total.toFixed(1)}</span>
            </div>
            {graphs && <VersionLine graph={graphs[v - 1]} other={graphs[2 - v]} />}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)_360px] items-start gap-4">
      <section className="card p-5">
        <div className="flex items-baseline gap-3">
          <h2 className="text-[15px] font-bold">{t.byCriterion}</h2>
          <span className="mr-auto text-xs text-dim">{t.dots}</span>
          <button type="button" className="text-[13px] underline" data-testid="edit-rubric" onClick={() => setEditing(detail.rubric)}>{t.editRubric}</button>
        </div>
        <div className={`mt-3 ${CRITERIA_COLS} text-xs text-dim`} aria-hidden="true">
          <span /><span /><span className="text-right">{t.total(1)}</span><span className="text-right">{t.total(2)}</span>
        </div>
        <ul className="mt-1.5 flex flex-col gap-3">
          {criteria.map((c) => (
            <li key={c.name} className={CRITERIA_COLS}>
              <div><p className="text-sm font-bold">{c.name}</p><p className="text-xs text-dim">{c.description}</p></div>
              <Dots a={c.a} b={c.b} />
              <span className="text-right text-[13px] tabular-nums text-dim">{c.a.toFixed(1)}</span>
              <span className="text-right text-[13px] font-bold tabular-nums">{c.b.toFixed(1)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-[13px] text-dim" data-testid="commentary">{commentary(criteria)}</p>
        {editing && (
          <div className="mt-4 border-t border-line pt-4">
            <RubricEditor rubric={editing} onChange={setEditing} />
            <button type="button" className="btn-primary mt-3" data-testid="rejudge" disabled={!filled(editing).length} onClick={() => { onRejudge(filled(editing)); setEditing(null); }}>{t.rejudge}</button>
          </div>
        )}
      </section>
      <section className="card p-5">
        <div className={ITEM_COLS}>
          <h2 className="text-[15px] font-bold">{t.byItem}</h2>
          <span className="text-right text-xs text-dim">{t.total(1)}</span>
          <span className="text-right text-xs text-dim">{t.total(2)}</span>
        </div>
        <ul className="mt-2 flex flex-col divide-y divide-line">
          {(detail.items ?? []).map((item) => (
            <li key={item.index} className="py-2">
              <details>
                <summary className={`cursor-pointer text-sm ${ITEM_COLS}`}>
                  <span className="truncate" title={item.label}>{item.label}</span>
                  <span className="text-right tabular-nums text-dim">{item.a?.toFixed(1)}</span>
                  <b className="text-right tabular-nums">{item.b?.toFixed(1)}</b>
                </summary>
                <p className="mt-1 text-xs text-dim">{t.total(1)}: {item.reason_a}</p>
                <p className="text-xs text-dim">{t.total(2)}: {item.reason_b}</p>
              </details>
            </li>
          ))}
        </ul>
      </section>
      </div>
      {picks < (detail.pick_total ?? 0) && (
        <section className="flex flex-wrap items-center gap-4 rounded-card bg-tint-pass px-5 py-4 text-on-tint-pass">
          <div className="mr-auto">
            <h2 className="text-[15px] font-bold">{t.ask}</h2>
            <p className="text-[13px]">{t.askWhy}</p>
          </div>
          <button type="button" className="btn-primary" data-testid="start-pick" onClick={onPick}>{t.pickStart}</button>
        </section>
      )}
    </div>
  );
}

const KEYS = { ArrowLeft: "left", ArrowDown: "same", ArrowRight: "right" } as const;

/** Step 4: one pair at a time, sides drawn by the engine; which version it was is told after the choice. */
function Picking({ detail, onPicked, onBack }: { detail: CompareDetail; onPicked: () => void; onBack: () => void }) {
  const [view, setView] = useState<PickView | null>(null);
  const [revealed, setRevealed] = useState<"a" | "b" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const cid = detail.id;

  useEffect(() => {
    api.nextPick(cid).then((v) => (v.done ? onBack() : setView(v))).catch((e: unknown) => setError(message(e)));
    // Once per screen: later pairs are asked for after each choice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cid]);

  const choose = async (choice: "left" | "right" | "same") => {
    if (!view || view.item_index == null || busy) return;
    setBusy(true);
    try {
      setRevealed((await api.pick(cid, view.item_index, choice)).left_is);
      onPicked();
      const next = await api.nextPick(cid);
      if (next.done) onBack();
      else setView(next);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const choice = KEYS[e.key as keyof typeof KEYS];
      if (!choice || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      void choose(choice);
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  });

  if (!view) return error ? <p role="alert" className="text-alert">{error}</p> : null;
  return (
    <div className="flex flex-col gap-4" data-testid="picking">
      <div className="flex items-baseline gap-4">
        <h1 className="mr-auto text-2xl font-black">{t.pickHead(detail.graph_name)}</h1>
        <span className="tabular-nums text-sm text-dim" data-testid="pick-progress">{view.number + 1} / {view.total}</span>
        <button type="button" className="text-[13px] underline" data-testid="back-to-result" onClick={onBack}>{t.backToResult}</button>
      </div>
      <div className="h-1.5 rounded-full bg-line" aria-hidden="true"><div className="h-full rounded-full bg-ink" style={{ width: `${((view.number + 1) / Math.max(1, view.total ?? 1)) * 100}%` }} /></div>
      <h2 className="text-lg font-bold">{t.pickTitle}</h2>
      <details className="text-sm text-dim">
        <summary className="cursor-pointer">{t.pickPut(view.label ?? "")}. {t.pickSee}</summary>
        <p className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-field bg-surface p-3">{view.input_text}</p>
      </details>
      <div className="grid grid-cols-2 gap-4">
        {([["A", view.left], ["B", view.right]] as const).map(([side, text]) => (
          <article key={side} className="card flex flex-col gap-3 p-5" data-testid={`side-${side}`}>
            <h3 className="flex items-center gap-3"><span className="grid size-8 place-items-center rounded-full bg-ink text-sm font-black text-on-ink">{side}</span><span className="text-xs font-normal text-dim">{t.hidden}</span></h3>
            <div className="max-h-[420px] overflow-y-auto text-sm"><Markdown text={text ?? ""} /></div>
          </article>
        ))}
      </div>
      <div className="flex justify-center gap-3">
        <button type="button" className="btn-secondary" disabled={busy} data-testid="pick-left" onClick={() => void choose("left")}>{t.leftBetter}</button>
        <button type="button" className="btn-secondary" disabled={busy} data-testid="pick-same" onClick={() => void choose("same")}>{t.similar}</button>
        <button type="button" className="btn-secondary" disabled={busy} data-testid="pick-right" onClick={() => void choose("right")}>{t.rightBetter}</button>
      </div>
      <p className="text-center text-xs text-dim">{t.keys}</p>
      {revealed && <p className="text-center text-sm" role="status" data-testid="revealed">{t.revealed(revealed === "a" ? 1 : 2)}</p>}
      {(detail.picks ?? 0) > 0 && (
        <section className="flex flex-wrap items-baseline gap-x-4 gap-y-1 rounded-card bg-tint-pass px-5 py-4 text-sm text-on-tint-pass" data-testid="tally">
          <h3 className="font-bold">{t.soFar}</h3>
          <p>{t.tally(detail.picked_b ?? 0, detail.picked_same ?? 0, detail.picked_a ?? 0)}</p>
          <p className="ml-auto">{t.agreedSoFar(detail.picks ?? 0, detail.agreed ?? 0)}</p>
        </section>
      )}
      {error && <p role="alert" className="text-sm text-alert">{error}</p>}
    </div>
  );
}

function Shown({ id }: { id: string }) {
  const [detail, setDetail] = useState<CompareDetail | null>(null);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const going = detail !== null && !["done", "failed"].includes(detail.status);

  useEffect(() => {
    api.getCompare(id).then(setDetail).catch((e: unknown) => setError(message(e)));
  }, [id, tick]);
  useEffect(() => {
    if (!going) return;
    const timer = setTimeout(() => setTick((n) => n + 1), POLL_MS);
    return () => clearTimeout(timer);
  }, [going, detail]);

  if (error) return <p role="alert" className="text-alert">{error}</p>;
  if (!detail) return null;
  if (detail.status === "failed") {
    return (
      <>
        <h1 className="text-2xl font-black">{t.head(detail.graph_name)}</h1>
        <p role="alert" className="text-sm text-alert">{t.failed} {detail.error}</p>
        <a className="btn-secondary self-start" href={`/compare?graph=${detail.graph_id}`}>{t.restart}</a>
      </>
    );
  }
  if (going) {
    return (
      <>
        <h1 className="text-2xl font-black">{t.head(detail.graph_name)}</h1>
        <p role="status" className="text-sm text-dim" data-testid="compare-progress">
          {detail.status === "running_a" ? t.stageA : detail.status === "running_b" ? t.stageB : t.judging(detail.judged ?? 0, detail.total_items ?? 0)}
        </p>
      </>
    );
  }
  const refresh = () => setTick((n) => n + 1);
  return picking ? (
    <Picking detail={detail} onPicked={refresh} onBack={() => { setPicking(false); refresh(); }} />
  ) : (
    <Result detail={detail} onPick={() => setPicking(true)}
      onRejudge={(rubric) => void api.saveRubric(detail.graph_id, rubric).then(() => api.rejudge(id, rubric)).then(setDetail).catch((e: unknown) => setError(message(e)))} />
  );
}

export function CompareScreen() {
  const params = useSearchParams();
  const id = params.get("id");
  return (
    <div className="flex h-full flex-col">
      <AppHeader />
      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="page-column flex max-w-6xl flex-col gap-5 px-8 py-9">
          {id ? <Shown key={id} id={id} /> : <Setup graphId={params.get("graph") ?? ""} />}
        </div>
      </main>
    </div>
  );
}
