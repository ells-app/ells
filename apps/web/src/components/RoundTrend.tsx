import Link from "next/link";
import type { HomeRounds, RoundPoint } from "@/lib/convert";
import { reasonLine, roundName, roundSummary } from "@/lib/home";
import { ko } from "../copy/ko";
import { runHref } from "@/lib/routes";

const LEFT = 44;
const RIGHT = 550;
const TOP = 30;
const BOTTOM = 216;
const score = (n: number) => n.toFixed(3);

/** f1 (thick blue) and the false-alarm rate (dashed grey) round by round. */
function Chart({ points, best }: { points: RoundPoint[]; best: RoundPoint | null }) {
  const max = Math.max(0.2, Math.ceil(Math.max(...points.flatMap((p) => [p.f1, p.fp_rate])) * 5) / 5);
  const x = (i: number) => LEFT + (points.length < 2 ? 0 : ((RIGHT - LEFT) * i) / (points.length - 1));
  const y = (v: number) => BOTTOM - ((BOTTOM - TOP) * v) / max;
  const path = (value: (p: RoundPoint) => number) => points.map((p, i) => `${i ? "L" : "M"}${x(i)} ${y(value(p))}`).join(" ");
  const last = points.length - 1;
  const said = points.map((p) => `${roundName(p)} ${ko.home.scores(score(p.f1), score(p.fp_rate))}`).join(". ");
  return (
    <svg viewBox="0 0 640 250" className="w-full" role="img" aria-label={ko.home.roundsChart(said)}>
      {Array.from({ length: Math.round(max * 5) + 1 }, (_, i) => i / 5).map((v) => (
        <g key={v}>
          <line x1={LEFT} y1={y(v)} x2={RIGHT} y2={y(v)} stroke="var(--color-line)" />
          <text x={LEFT - 10} y={y(v) + 4} textAnchor="end" fontSize="11.5" fill="var(--color-dim)">{v.toFixed(1)}</text>
        </g>
      ))}
      <path d={path((p) => p.fp_rate)} fill="none" stroke="var(--color-dim)" strokeWidth="2" strokeDasharray="4 4" />
      <path d={path((p) => p.f1)} fill="none" stroke="var(--color-line-3)" strokeWidth="3.5" strokeLinejoin="round" />
      {points.map((p, i) => {
        const base = p.round === null || p.round === undefined;
        return (
          <g key={roundName(p)} data-promoted={String(p.promoted)}>
            <circle cx={x(i)} cy={y(p.f1)} r={base ? 5 : 6} strokeWidth={base ? 0 : 3} stroke="var(--color-line-3)"
              fill={base ? "var(--color-dim)" : p.promoted ? "var(--color-line-3)" : "var(--color-surface)"} />
            <text x={x(i)} y={238} textAnchor="middle" fontSize="12" fill={p === best ? "var(--color-ink)" : "var(--color-dim)"} fontWeight={p === best ? 700 : 400}>{roundName(p)}</text>
            {p === best && (
              <>
                <circle cx={x(i)} cy={y(p.f1)} r="11" fill="none" stroke="var(--color-ink)" strokeWidth="1.5" />
                <text x={x(i)} y={y(p.f1) - 18} textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--color-ink)">{ko.home.bestModel}</text>
              </>
            )}
          </g>
        );
      })}
      <text x={RIGHT + 12} y={y(points[last].f1) + 4} fontSize="12.5" fontWeight="700" fill="var(--color-line-3)">{ko.home.f1(score(points[last].f1))}</text>
      <text x={RIGHT + 12} y={y(points[last].fp_rate) + 4} fontSize="12.5" fill="var(--color-dim)">{ko.home.fp(score(points[last].fp_rate))}</text>
    </svg>
  );
}

export function RoundTrend({ rounds }: { rounds: HomeRounds }) {
  const summary = roundSummary(rounds.points);
  if (!summary) return null;
  const { best, last } = summary;
  const why = reasonLine(last);
  return (
    <section className="card px-6 py-5" data-testid="home-rounds">
      <div className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-lg font-black">{rounds.project ? ko.home.roundsTitleProject : ko.home.roundsTitle}</h2>
        <span className="text-[13.5px] text-dim">{ko.home.roundsLegend}</span>
      </div>
      <div className="mt-2 grid grid-cols-[minmax(0,1fr)_230px] items-start gap-7">
        <Chart points={rounds.points} best={best} />
        <div className="flex flex-col gap-3.5 pt-2">
          <div>
            <p className="text-[13px] text-dim">{ko.home.bestModel}</p>
            <p className="mt-0.5 text-3xl font-black">{best ? roundName(best) : ko.home.noBest}</p>
            {best && <p className="text-[13px] text-dim">{ko.home.scores(score(best.f1), score(best.fp_rate))}</p>}
          </div>
          <div className="border-t border-line pt-3">
            <p className="text-[13px] text-dim">{ko.home.lastRound}</p>
            <p className="mt-0.5 text-[15px] font-bold">{last.promoted ? ko.home.promoted(roundName(last)) : last.promoted === false ? ko.home.notPromoted(roundName(last)) : roundName(last)}</p>
            {why && <p className="mt-1 text-[13px] leading-relaxed text-dim">{why}</p>}
          </div>
          {last.run_id && <Link href={runHref(last.run_id)} className="text-[13.5px] font-medium underline">{ko.home.seeResult(roundName(last))}</Link>}
        </div>
      </div>
    </section>
  );
}
