"use client";

import { AppHeader } from "./AppHeader";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { ExperimentDetail, MetricResult } from "@/lib/convert";
import {
  chartExtent,
  EXPERIMENT_STATUS_LABEL,
  experimentTitle,
  fmtMetricValue,
  fmtNum,
  fmtSigned,
  halfWidth,
  isGoing,
  digitsOf,
  rowVerdict,
} from "@/lib/experiment";
import { fmtCost, fmtTime } from "@/lib/format";
import { armLabel } from "@/lib/ablation";
import { abConclusion, abVerdict } from "@/lib/verdict";
import { AbLines, useFlow } from "./AbLines";
import { AblationView } from "./AblationView";
import { TuneView } from "./TuneView";
import { ko } from "../copy/ko";
import { runHref } from "@/lib/routes";

/** One metric: the difference B − A as a dot with its 95% interval as a bar. The middle line is "no difference";
 *  the shaded band (score only) is the noise of repeated runs of the same graph, from an A/A experiment. */
function DiffChart({ m, noise }: { m: MetricResult; noise: number | null }) {
  const effect = m.stats.cohens_d != null ? ko.experimentResultView.diffChart(fmtNum(m.stats.cohens_d, 2)) : ko.experimentResultView.diffChart2;
  const s = m.stats;
  const W = 250;
  const H = 28;
  const ext = chartExtent(m, noise);
  const x = (v: number) => W / 2 + (v / ext) * (W / 2 - 6);
  if (s.mean_diff == null) return <span className="text-dim">-</span>;
  const color = "var(--color-ink)";
  return (
    <svg width={W} height={H} role="img" aria-label={ko.experimentResultView.diffChartAriaLabel(m.label, fmtSigned(s.mean_diff, digitsOf(m.key)))} data-testid={`chart-${m.key}`}>
      <title>{effect}</title>
      <line x1={0} y1={H / 2} x2={W} y2={H / 2} stroke="var(--color-line)" />
      {noise != null && <rect x={x(-noise)} y={4} width={Math.max(x(noise) - x(-noise), 1)} height={H - 8} fill="var(--color-line-2)" opacity={0.18} />}
      <line x1={W / 2} y1={2} x2={W / 2} y2={H - 2} stroke="var(--color-line)" strokeWidth={1.5} />
      {s.ci_low != null && s.ci_high != null && (
        <>
          <line x1={x(s.ci_low)} y1={H / 2} x2={x(s.ci_high)} y2={H / 2} stroke={color} strokeWidth={2} />
        </>
      )}
      <circle cx={x(s.mean_diff)} cy={H / 2} r={4.5} fill={color} />
    </svg>
  );
}

/** A difference in the unit of its metric: percentage points for a rate, thousands separators for tokens. */
function diffText(m: MetricResult, v: number | null | undefined, scale: number, signed = true): string {
  if (v == null) return "-";
  const x = v * scale;
  const text = m.key === "tokens" ? Math.abs(Math.round(x)).toLocaleString("ko-KR") : Math.abs(x).toFixed(m.key === "pass_rate" ? 0 : digitsOf(m.key));
  return signed ? `${x >= 0 ? "+" : "−"}${text}` : text;
}

function MetricRow({ m, noise }: { m: MetricResult; noise: number | null }) {
  const s = m.stats;
  const hw = halfWidth(m);
  const scale = m.key === "pass_rate" ? 100 : 1; // a pass rate is shown in percentage points
  const unit = m.key === "pass_rate" ? "p" : "";
  return (
    <tr className="border-t border-line align-middle text-[14px]" data-testid={`metric-${m.key}`}>
      <td className="py-2.5 pr-3 font-bold">{m.label}</td>
      <td className="py-2.5 pr-3 text-right tabular-nums text-dim">{fmtMetricValue(m, s.mean_a)}</td>
      <td className="py-2.5 pr-3 text-right tabular-nums">{fmtMetricValue(m, s.mean_b)}</td>
      <td className="whitespace-nowrap py-2.5 pr-6 text-right font-bold tabular-nums">
        {diffText(m, s.mean_diff, scale)}{s.mean_diff != null && unit}
        {hw != null && ` ± ${diffText(m, hw, scale, false)}${unit}`}
      </td>
      <td className="py-2.5"><DiffChart m={m} noise={noise} /></td>
    </tr>
  );
}

export function ExperimentResultView({ expId }: { expId: string }) {
  const [d, setD] = useState<ExperimentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rowMetric, setRowMetric] = useState<string | null>(null);
  const going = d ? isGoing(d.status) : true;

  useEffect(() => {
    let alive = true;
    const load = () =>
      api.getExperiment(expId).then((x) => alive && (setD(x), setError(null))).catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    void load();
    const timer = going ? setInterval(() => void load(), 2000) : undefined;
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [expId, going]);

  const act = async (fn: () => Promise<ExperimentDetail>) => {
    setBusy(true);
    try {
      setD(await fn());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const result = d?.result ?? null;
  const metrics = result?.metrics ?? [];
  const main = metrics.find((m) => m.key === "score") ?? metrics.find((m) => m.key === "pass_rate");
  const noise = result?.noise?.half_width ?? null;
  const tableKey = rowMetric ?? main?.key ?? "pass_rate";
  const tableMetric = metrics.find((m) => m.key === tableKey);
  const samples = main?.stats.sample_level;
  const said = abVerdict({
    label: main?.label ?? "",
    verdict: main?.stats.verdict ?? "no_data",
    diff: main?.stats.mean_diff ?? null,
    directionOnly: main ? rowVerdict(main.stats).directionOnly : false,
    lowerIsBetter: main?.lower_is_better,
  });

  const two = d?.kind === "ab" || d?.kind === "aa";
  const flow = useFlow(d?.a.graph_id ?? "", d?.a.version);
  // Papers are counted in 편; anything else is an item.
  const papers = flow?.edges.some((e) => e.data?.config.as === "paper") ?? false;
  const count = (k: number) => (papers ? ko.experimentResultView.experimentResultView(k) : ko.experimentResultView.experimentResultView2(k));
  const cost = metrics.find((m) => m.key === "cost");
  const lines = abConclusion({
    label: main?.label ?? "",
    diff: main?.stats.mean_diff ?? null,
    amount: main ? `${diffText(main, main.stats.mean_diff, main.key === "pass_rate" ? 100 : 1, false)}${main.key === "pass_rate" ? "p" : ""}` : "",
    costRel: cost?.stats.rel_diff,
  });
  const few = Boolean(samples && samples !== "good");
  const caution = few
    ? ko.experimentResultView.experimentResultView5(papers ? ko.experimentResultView.experimentResultView3 : ko.experimentResultView.experimentResultView4, count(result?.items_paired ?? 0), count(50))
    : main?.stats.verdict === "different" || main?.stats.verdict === "meaningful" ? ko.experimentResultView.experimentResultView6 : ko.experimentResultView.experimentResultView7;
  const again = d && `/experiments/new?${new URLSearchParams({ a: d.a.graph_id, av: String(d.a.version ?? ""), b: d.b.graph_id, bv: String(d.b.version ?? ""), n: "50" })}`;
  const about = [
    ko.experimentResultView.experimentResultView8,
    result ? ko.experimentResultView.experimentResultView9(result.items_paired, result.items_total) : "",
    d && d.epochs > 1 ? ko.experimentResultView.experimentResultView10(d.epochs) : "",
    noise != null ? ko.experimentResultView.experimentResultView11(fmtNum(noise, 1)) : "",
  ].filter(Boolean).join(". ");
  const table = d && metrics.length > 0 && d.kind !== "tune" && (going ? (result?.items_paired ?? 0) > 0 : true) && (
    <section className="card overflow-x-auto px-6 py-3">
      <table className="w-full min-w-[620px] border-collapse" data-testid="metrics-table">
        <thead>
          <tr className="text-left text-xs text-dim">
            <th className="py-2 pr-3 font-semibold">{ko.experimentResultView.experimentResultView12}</th>
            <th className="py-2 pr-3 text-right font-semibold">A</th>
            <th className="py-2 pr-3 text-right font-semibold">B</th>
            <th className="py-2 pr-6 text-right font-semibold">{ko.experimentResultView.experimentResultView13}</th>
            <th className="py-2 font-semibold" title={about}>{ko.experimentResultView.experimentResultView14}</th>
          </tr>
        </thead>
        <tbody>{metrics.map((m) => <MetricRow key={m.key} m={m} noise={m.key === main?.key ? noise : null} />)}</tbody>
      </table>
    </section>
  );

  return (
    <div className="flex h-full flex-col">
      <AppHeader current="runs" actions={<>
          {d && <span className="text-sm text-dim" data-testid="experiment-status">{EXPERIMENT_STATUS_LABEL[d.status] ?? d.status}</span>}
          {d && isGoing(d.status) && (
            <button type="button" disabled={busy} onClick={() => void act(() => api.cancelExperiment(expId))} data-testid="cancel-experiment" className="btn-primary">{ko.experimentResultView.experimentResultViewActions}</button>
          )}
          {d?.resumable && (
            <button type="button" disabled={busy} data-testid="resume-experiment" className="btn-primary"
              onClick={() => {
                let limit: number | undefined;
                if (d.status === "paused_budget" && d.config.max_cost_usd) {
                  const raw = window.prompt(ko.experimentResultView.experimentResultViewOnClick(d.config.max_cost_usd), String(d.config.max_cost_usd * 2));
                  if (raw === null) return;
                  limit = Number(raw) > 0 ? Number(raw) : undefined;
                }
                void act(() => api.resumeExperiment(expId, limit));
              }}>{ko.experimentResultView.experimentResultViewActions2}</button>
          )}
      </>} />
      {error && <p role="alert" className="border-b border-ink bg-tint-out px-4 py-2 text-sm text-on-tint-out">{error}</p>}
      {d?.error && <p className="border-b border-ink bg-tint-out px-4 py-2 text-sm text-on-tint-out">{d.error}</p>}
      {d?.paused_reason && d.resumable && <p className="border-b border-line-2 bg-tint-out px-4 py-2 text-sm text-on-tint-out">{d.paused_reason}</p>}
      <main className="min-h-0 flex-1 overflow-auto">
        {!d && !error && <p className="p-6 text-dim">{ko.experimentResultView.experimentResultView15}</p>}
        {d && (
          <>
          <section className="border-b border-line bg-surface px-12 py-7">
            <div className="page-column">
            <h1 className="text-[22px] font-black">{experimentTitle(d)}</h1>
            {two && <AbLines d={d} />}
            {d.kind === "tune" && <p className="mt-1 text-[13.5px] text-dim" data-testid="tune-base">{ko.experimentResultView.experimentResultView16(d.a_name, (d.config.tune?.nodes ?? []).join(", "))}</p>}
            {d.kind === "ablation" && <p className="mt-1 text-[13.5px] text-dim" data-testid="ablation-base">{ko.experimentResultView.experimentResultView17(d.a_name, (d.config.variants ?? []).filter((v) => v.graph_id).length)}</p>}
            </div>
          </section>
          <div className="px-12 py-10"><div className="page-column flex flex-col gap-6">
            {going && (
              <div data-testid="progress">
                <div className="mb-1 flex justify-between text-xs text-dim"><span>{ko.experimentResultView.experimentResultView18}</span><span>{d.units_done}/{d.units_total}</span></div>
                <div className="h-2 overflow-hidden rounded-full bg-line"><div className="h-full bg-ink transition-all" style={{ width: `${d.units_total ? (100 * d.units_done) / d.units_total : 0}%` }} /></div>
              </div>
            )}

            {result?.tune && <TuneView expId={expId} d={d} tune={result.tune} onChange={setD} />}

            {result?.ablation && (result.ablation.rows ?? []).length > 0 && <AblationView ab={result.ablation} headline={result.headline ?? ""} />}

            {going && d.kind !== "ablation" && d.kind !== "tune" && result && result.items_paired === 0 && (
              <p className="text-sm text-dim" data-testid="no-pairs-yet">{ko.experimentResultView.experimentResultView19}</p>
            )}

            {two && result && main && result.items_paired > 0 ? (
              <div className="flex flex-wrap items-start gap-10">
                <section className="max-w-[360px] flex-[1_1_260px]">
                  <h2 className="text-[36px] font-black leading-tight tracking-tight" data-testid="headline">{said.word}</h2>
                  <div className="mt-3 text-[16px] leading-7" data-testid="conclusion">{lines.map((l) => <p key={l}>{l}</p>)}</div>
                  <p className="mt-2.5 text-[14px] leading-6 text-dim" data-testid="sample-warning">{caution}</p>
                  {few && again && <Link href={again} className="btn-primary mt-5 inline-flex items-center" data-testid="run-again">{ko.experimentResultView.experimentResultView20(count(50))}</Link>}
                </section>
                <div className="min-w-0 flex-[999_1_640px]">{table}</div>
              </div>
            ) : table}

            {result && d.kind !== "tune" && (result.rows ?? []).length > 0 && tableMetric && (
              <details>
                <summary className="cursor-pointer text-[13px] text-dim">{ko.experimentResultView.experimentResultView21}</summary>
                <div className="mb-2 mt-2 flex items-center gap-3">
                  <select value={tableKey} onChange={(e) => setRowMetric(e.target.value)} data-testid="row-metric"
                    className="rounded-field border border-line bg-bg px-2 py-1 text-sm">
                    {metrics.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
                  </select>
                </div>
                <table className="w-full border-collapse text-sm" data-testid="items-table">
                  <thead>
                    <tr className="text-left text-xs text-dim">
                      <th className="py-2 pr-3 font-semibold">{ko.experimentResultView.experimentResultView4}</th>
                      <th className="py-2 pr-3 text-right font-semibold">A</th>
                      <th className="py-2 pr-3 text-right font-semibold">B</th>
                      <th className="py-2 text-right font-semibold">{ko.experimentResultView.experimentResultView13}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(result.rows ?? []).map((r) => {
                      const a = r.a?.[tableKey] ?? null;
                      const b = r.b?.[tableKey] ?? null;
                      const diff = a != null && b != null ? b - a : null;
                      return (
                        <tr key={r.item_index} className="border-t border-line" data-testid={`item-row-${r.item_index}`}>
                          <td className="py-1.5 pr-3 text-xs">{r.label}</td>
                          <td className="py-1.5 pr-3 text-right tabular-nums">{fmtMetricValue(tableMetric, a)}</td>
                          <td className="py-1.5 pr-3 text-right tabular-nums">{fmtMetricValue(tableMetric, b)}</td>
                          <td className="py-1.5 text-right tabular-nums">{diff == null ? "-" : fmtSigned(tableKey === "pass_rate" ? diff * 100 : diff, tableKey === "pass_rate" ? 0 : digitsOf(tableKey))}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </details>
            )}

            <p className="text-[13px] text-dim">{ko.experimentResultView.experimentResultView22(fmtTime(d.created_at), d.units_done, d.units_total, fmtCost(d.cost_usd), d.id)}</p>

            {(d.units ?? []).length > 0 && (
              <details className="text-xs">
                <summary className="cursor-pointer text-dim">{ko.experimentResultView.experimentResultView23((d.units ?? []).length)}</summary>
                <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
                  {(d.units ?? []).map((u) => (
                    <li key={u.run_id}>
                      <Link href={runHref(u.run_id)} className="text-ink hover:underline">
                        {armLabel(u.arm)}{u.item_index + 1}{d.epochs > 1 ? `-${u.epoch + 1}` : ""}
                      </Link>{" "}
                      <span className="text-dim">{u.run_status}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div></div>
          </>
        )}
      </main>
    </div>
  );
}
