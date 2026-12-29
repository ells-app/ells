"use client";

import type { AblationResult, AblationRow, PairedOut } from "@/lib/convert";
import { ciLabel, chartExtent, costText, rowVerdict, scoreText } from "@/lib/ablation";
import { ko } from "../copy/ko";

const TONE = { ok: "text-ink", accent: "text-ink", warn: "text-ink", muted: "text-dim", danger: "text-ink" } as const;
const W = 220;
const H = 26;

/** The change of the score when the node is taken out: a dot (mean) with its interval; the middle line is "no change". */
function IntervalChart({ s, ext, tone }: { s: PairedOut | null | undefined; ext: number; tone: keyof typeof TONE }) {
  if (!s || s.mean_diff == null) return <span className="text-dim">-</span>;
  const x = (v: number) => W / 2 + (v / ext) * (W / 2 - 6);
  const color = tone === "danger" ? "var(--color-ink)" : tone === "ok" ? "var(--color-line-3)" : "var(--color-dim)";
  return (
    <svg width={W} height={H} role="img" aria-label={ko.ablationView.intervalChartAriaLabel(scoreText(s))}>
      <line x1={W / 2} y1={2} x2={W / 2} y2={H - 2} stroke="var(--color-line)" strokeWidth={1.5} />
      {s.ci_low != null && s.ci_high != null && (
        <>
          <line x1={x(s.ci_low)} y1={H / 2} x2={x(s.ci_high)} y2={H / 2} stroke={color} strokeWidth={2} />
          <line x1={x(s.ci_low)} y1={H / 2 - 5} x2={x(s.ci_low)} y2={H / 2 + 5} stroke={color} strokeWidth={2} />
          <line x1={x(s.ci_high)} y1={H / 2 - 5} x2={x(s.ci_high)} y2={H / 2 + 5} stroke={color} strokeWidth={2} />
        </>
      )}
      <circle cx={x(s.mean_diff)} cy={H / 2} r={4.5} fill={color} />
    </svg>
  );
}

/** The cost change as a bar from the middle line: to the left = cheaper. */
function CostBar({ rel }: { rel: number | null | undefined }) {
  if (rel == null) return <span className="text-dim">-</span>;
  const half = W / 2 - 6;
  const len = Math.min(1, Math.abs(rel)) * half;
  const left = rel < 0;
  return (
    <svg width={W} height={H} role="img" aria-label={ko.ablationView.costBarAriaLabel(costText(rel))}>
      <line x1={W / 2} y1={2} x2={W / 2} y2={H - 2} stroke="var(--color-line)" strokeWidth={1.5} />
      <rect x={left ? W / 2 - len : W / 2} y={7} width={Math.max(len, 1)} height={H - 14} rx={2} fill={left ? "var(--color-line-3)" : "var(--color-line-2)"} opacity={0.8} />
    </svg>
  );
}

function Row({ r, ext }: { r: AblationRow; ext: number }) {
  const v = rowVerdict(r);
  if (r.skipped) {
    return (
      <tr className="border-t border-line text-dim" data-testid={`ablation-row-${r.node_id}`}>
        <td className="py-2 pr-3">{r.label}</td>
        <td className="py-2 pr-3 text-xs" colSpan={3}>{r.skipped}</td>
        <td className="py-2 text-xs">{v.label}</td>
      </tr>
    );
  }
  return (
    <tr className={`border-t border-line align-middle ${r.candidate ? "bg-tint-pass text-on-tint-pass" : ""}`} data-testid={`ablation-row-${r.node_id}`} data-candidate={r.candidate}>
      <td className="py-2 pr-3 font-medium">{r.label}<span className="ml-2 text-xs text-dim">{r.node_id}</span></td>
      <td className="py-2 pr-3 text-right tabular-nums" data-testid={`ablation-score-${r.node_id}`}>
        {scoreText(r.confirm)}
        <div className="text-xs text-dim" title={ko.ablationView.rowTitle}>{ko.ablationView.row(scoreText(r.explore))}</div>
      </td>
      <td className="py-2 pr-3"><IntervalChart s={r.confirm} ext={ext} tone={v.tone} /></td>
      <td className="py-2 pr-3">
        <div className="text-right tabular-nums" data-testid={`ablation-cost-${r.node_id}`}>{costText(r.cost_rel)}</div>
        <CostBar rel={r.cost_rel} />
      </td>
      <td className={`py-2 text-sm ${TONE[v.tone]}`} data-testid={`ablation-verdict-${r.node_id}`}>{v.label}</td>
    </tr>
  );
}

export function AblationView({ ab, headline }: { ab: AblationResult; headline: string }) {
  const rows = ab.rows ?? [];
  const ext = chartExtent(rows);
  const ran = rows.filter((r) => !r.skipped);
  return (
    <section className="flex flex-col gap-3" data-testid="ablation-view">
      <p className="text-lg font-semibold" data-testid="headline">{headline}</p>
      <p className="text-sm text-dim">{ko.ablationView.ablationView}{" "}<b>{ko.ablationView.ablationView2}</b>{ko.ablationView.ablationView3((ab.explore_items ?? []).length, ciLabel(ab.ci_level))}{ab.split ? <>{ko.ablationView.ablationView4}{" "}<b>{ko.ablationView.ablationView5}</b>{ko.ablationView.ablationView6((ab.confirm_items ?? []).length)}</> : ko.ablationView.ablationView7}{ko.ablationView.ablationView8}</p>
      {(ab.warnings ?? []).map((w) => (
        <p key={w} className="rounded-field border border-line-2 bg-tint-out px-3 py-2 text-sm text-on-tint-out" data-testid="ablation-warning">{w}</p>
      ))}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] border-collapse text-sm" data-testid="ablation-table">
          <thead>
            <tr className="text-left text-xs text-dim">
              <th className="py-2 pr-3 font-semibold">{ko.ablationView.ablationView9}</th>
              <th className="py-2 pr-3 text-right font-semibold">{ko.ablationView.ablationView10(ab.metric_label)}</th>
              <th className="py-2 pr-3 font-semibold">{ko.ablationView.ablationView11(ciLabel(ab.ci_level))}</th>
              <th className="py-2 pr-3 font-semibold">{ko.ablationView.ablationView12}</th>
              <th className="py-2 font-semibold">{ko.ablationView.ablationView13}</th>
            </tr>
          </thead>
          <tbody>{rows.map((r) => <Row key={r.node_id} r={r} ext={ext} />)}</tbody>
        </table>
      </div>
      {ran.length === 0 && <p className="text-sm text-dim">{ko.ablationView.ablationView14}</p>}
    </section>
  );
}