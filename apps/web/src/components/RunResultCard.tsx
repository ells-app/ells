"use client";

import type { RunDetail } from "@/lib/convert";
import { fmtCost, fmtDuration, fmtTime, runDurationMs } from "@/lib/format";
import { f4, pct, sf4 } from "@/lib/stage";
import { activeMs, runResult, type MetricLine } from "@/lib/summary";
import { plain } from "@/lib/names";
import { runVerdict, shortWarning } from "@/lib/verdict";
import { ko } from "../copy/ko";

const value = (m: MetricLine, v: number | null) => (m.percent ? pct(v) : f4(v));
const signed = (m: MetricLine, v: number) => (m.percent ? `${v >= 0 ? "+" : ""}${(v * 100).toFixed(1)}p` : sf4(v));

/** The rule's threshold as written in the rule: "+0.01", "+5p". */
const limitText = (m: MetricLine, v: number) => `${v >= 0 ? "+" : ""}${m.percent ? `${+(v * 100).toFixed(1)}p` : +v.toFixed(4)}`;

/** The difference with its 95% interval around zero; the tinted side is the direction that counts as better. */
function IntervalBar({ m, delta }: { m: MetricLine; delta: number }) {
  const [low, high] = m.ci ?? [delta, delta];
  const ext = Math.max(Math.abs(low), Math.abs(high), Math.abs(delta), Math.abs(m.limit ?? 0)) * 1.15 || 1;
  const x = (v: number) => 150 + (Math.max(-ext, Math.min(ext, v)) / ext) * 144;
  // Tinted: what passes the rule; without a rule, the direction that is better.
  const edge = x(m.limit ?? 0);
  return (
    <svg viewBox="0 0 300 34" className="mt-3 w-full" role="img" aria-label={ko.runResultCard.intervalBarAriaLabel2(signed(m, delta), m.ci ? ko.runResultCard.intervalBarAriaLabel(signed(m, low), signed(m, high)) : "")}>
      <rect x={m.better === "up" ? edge : 6} y={5} width={m.better === "up" ? 294 - edge : edge - 6} height={24} fill="var(--color-tint-pass)" stroke="var(--color-line-3)" strokeOpacity={0.45} />
      <line x1={6} y1={17} x2={294} y2={17} stroke="var(--color-line)" />
      <line x1={150} y1={3} x2={150} y2={31} stroke="var(--color-ink)" strokeOpacity={0.5} />
      {m.ci && <line x1={x(low)} y1={17} x2={x(high)} y2={17} stroke="var(--color-ink)" strokeWidth={2} />}
      <circle cx={x(delta)} cy={17} r={5} fill="var(--color-ink)" />
    </svg>
  );
}

/** How the run ended: the decision in a word, a sentence, why it is uncertain, and the numbers it rests on. */
export function RunResultCard({ detail, kinds }: { detail: RunDetail; kinds: Record<string, string> }) {
  const runs = detail.node_runs ?? [];
  const result = runResult(runs, (id) => kinds[id]);
  const active = activeMs(runs, new Set(Object.keys(kinds).filter((id) => kinds[id] === "human")));
  const elapsed = runDurationMs(detail.started_at, detail.finished_at);
  const { word, sentence } = runVerdict(result, detail.status);
  return (
    <section className="px-12 py-10" data-testid="result-card">
      <div className="page-column flex flex-wrap items-start gap-10">
      <div className="max-w-[360px] flex-[1_1_280px]">
        <h2 className="text-[56px] font-black leading-[1.15] tracking-tight" data-testid="result-verdict">{word}</h2>
        <p className="mt-4 text-[16px] leading-7">{sentence}</p>
        {result && result.warnings.length > 0 && (
          <div className="mt-2.5 text-[14px] leading-6 text-dim" data-testid="result-warnings">
            {shortWarning(result.warnings).map((line) => <p key={line}>{line}</p>)}
            <details className="mt-1">
              <summary className="cursor-pointer text-[13px] underline">{ko.runResultCard.runResultCard}</summary>
              <ul className="mt-1">{result.warnings.map((w) => <li key={w} className="mt-1">{plain(w)}</li>)}</ul>
            </details>
          </div>
        )}
        <p className="mt-4 text-[13.5px] text-dim" data-testid="result-times" title={ko.runResultCard.runResultCardTitle}>{ko.runResultCard.runResultCard2}{" "}<b className="text-ink">{fmtDuration(active)}</b>{ko.runResultCard.runResultCard4(detail.calls, detail.cost_usd ? ko.runResultCard.runResultCard3(fmtCost(detail.cost_usd)) : "")}
        </p>
        <p className="text-[13.5px] text-dim">{ko.runResultCard.runResultCard5(fmtTime(detail.started_at), fmtDuration(elapsed))}</p>
      </div>
      {result && result.metrics.length > 0 && (
        <div className="grid flex-[999_1_600px] grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-4" data-testid="result-metrics">
          {result.metrics.map((m) => {
            const known = m.before !== null && m.after !== null;
            const delta = known ? (m.after as number) - (m.before as number) : 0;
            return (
              <div key={m.key} className="card p-6">
                <h3 className="text-[14px] text-dim">{ko.runResultCard.runResultCard6(m.label)}</h3>
                <p className="mt-1 text-[26px] font-black">{known ? signed(m, delta) : "-"}</p>
                <p className="text-[14px]">{ko.runResultCard.runResultCard7(value(m, m.before))}<b>{value(m, m.after)}</b></p>
                {known && <IntervalBar m={m} delta={delta} />}
                <p className="mt-2 text-xs leading-5 text-dim" title={m.ci ? ko.runResultCard.runResultCardTitle2(signed(m, m.ci[0]), signed(m, m.ci[1])) : ko.runResultCard.runResultCardTitle3}>
                  {m.limit === null
                    ? ko.runResultCard.runResultCard8
                    : ko.runResultCard.runResultCard11(limitText(m, m.limit), m.better === "up" ? ko.runResultCard.runResultCard9 : ko.runResultCard.runResultCard10)}
                </p>
              </div>
            );
          })}
        </div>
      )}
      </div>
    </section>
  );
}
