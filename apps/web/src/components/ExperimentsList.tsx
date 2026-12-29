"use client";

import { AppHeader } from "./AppHeader";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { ExperimentSummary } from "@/lib/convert";
import { EXPERIMENT_STATUS_LABEL, EXPERIMENT_STATUS_TONE, experimentTitle, isGoing } from "@/lib/experiment";
import { fmtCost, fmtTime } from "@/lib/format";
import { ko } from "../copy/ko";
import { experimentHref } from "@/lib/routes";

export function ExperimentsList() {
  const router = useRouter();
  const [list, setList] = useState<ExperimentSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const active = list?.some((e) => isGoing(e.status)) ?? false;

  useEffect(() => {
    let alive = true;
    const load = () => api.listExperiments().then((x) => alive && (setList(x.filter((e) => !e.archived)), setError(null))).catch((e: unknown) => alive && setError(e instanceof Error ? e.message : String(e)));
    void load();
    const timer = active ? setInterval(() => void load(), 2000) : undefined;
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [active]);

  return (
    <div className="flex h-full flex-col">
      <AppHeader actions={<Link href="/experiments/new" data-testid="new-experiment" className="btn-primary">{ko.experimentsList.experimentsListActions}</Link>}>
        {list && <span className="text-[13.5px] text-dim">{ko.experimentsList.experimentsList(list.length)}</span>}
      </AppHeader>
      <main className="min-h-0 flex-1 overflow-auto p-6">
        <div className="page-column">
        {error && <p role="alert" className="mb-4 rounded-field border border-ink bg-tint-out px-3 py-2 text-sm text-on-tint-out">{error}</p>}
        {!list && !error && <p className="text-dim">{ko.experimentsList.experimentsList2}</p>}
        {list && list.length === 0 && (
          <p className="max-w-xl text-dim">{ko.experimentsList.experimentsList3}</p>
        )}
        {list && list.length > 0 && (
          <table className="w-full min-w-[760px] border-collapse text-sm" data-testid="experiments-table">
            <thead>
              <tr className="border-b border-line text-left text-xs text-dim">
                <th className="py-2 pr-3 font-semibold">{ko.experimentsList.experimentsList4}</th>
                <th className="py-2 pr-3 font-semibold">{ko.experimentsList.experimentsList5}</th>
                <th className="py-2 pr-3 font-semibold">{ko.experimentsList.experimentsList6}</th>
                <th className="py-2 pr-3 text-right font-semibold">{ko.experimentsList.experimentsList7}</th>
                <th className="py-2 pr-3 font-semibold">{ko.experimentsList.experimentsList8}</th>
                <th className="py-2 text-right font-semibold">{ko.experimentsList.experimentsList9}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((e) => (
                <tr key={e.id} data-testid={`experiment-row-${e.id}`} tabIndex={0} onClick={() => router.push(experimentHref(e.id))}
                  onKeyDown={(ev) => ev.key === "Enter" && router.push(experimentHref(e.id))}
                  className="cursor-pointer border-b border-line hover:bg-surface focus:bg-surface focus:outline-none">
                  <td className="py-2 pr-3">{experimentTitle(e)}</td>
                  <td className="py-2 pr-3 text-xs">{ko.experimentsList.experimentsList12(e.kind === "aa" ? "A/A" : e.kind === "ablation" ? ko.experimentsList.experimentsList10 : e.kind === "tune" ? ko.experimentsList.experimentsList11 : "A/B", e.n, e.epochs > 1 ? ` × ${e.epochs}` : "")}</td>
                  <td className={`py-2 pr-3 ${EXPERIMENT_STATUS_TONE[e.status] ?? ""}`}>{EXPERIMENT_STATUS_LABEL[e.status] ?? e.status}</td>
                  <td className="py-2 pr-3 text-right text-xs">{e.units_done}/{e.units_total}</td>
                  <td className="py-2 pr-3 text-xs text-dim">{fmtTime(e.created_at)}</td>
                  <td className="py-2 text-right text-xs">{fmtCost(e.cost_usd)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        </div>
      </main>
    </div>
  );
}
