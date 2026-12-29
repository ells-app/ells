"use client";

import { useState } from "react";
import { api } from "@/lib/api";
import type { ExperimentDetail, TuneResult } from "@/lib/convert";
import { ciLabel, costText, scoreText } from "@/lib/ablation";
import { applyState, stepState } from "@/lib/tune";
import { ko } from "../copy/ko";

const TONE = { ok: "text-ink", danger: "text-ink", muted: "text-dim" } as const;

export function TuneView({ expId, d, tune, onChange }: { expId: string; d: ExperimentDetail; tune: TuneResult; onChange: (d: ExperimentDetail) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = d.status === "completed";
  const state = applyState(tune.adopted, tune.applied);
  const apply = async () => {
    setBusy(true);
    setError(null);
    try {
      onChange(await api.applyExperiment(expId));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="flex flex-col gap-3" data-testid="tune-view">
      <p className="text-lg font-semibold" data-testid="headline">{tune.headline || ko.tuneView.tuneView}</p>
      <p className="text-sm text-dim">{ko.tuneView.tuneView2(tune.metric_label, tune.target_min)}<b>{ko.tuneView.tuneView3}</b>{ko.tuneView.tuneView4((tune.explore_items ?? []).length)}{tune.split ? <>{ko.tuneView.tuneView5}{" "}<b>{ko.tuneView.tuneView6}</b>{ko.tuneView.tuneView7((tune.confirm_items ?? []).length)}</> : ko.tuneView.tuneView8}{ko.tuneView.tuneView9(ciLabel(tune.ci_level))}{tune.base_score != null && <>{ko.tuneView.tuneView10(tune.base_score.toFixed(1))}{tune.final_score != null && tune.adopted > 0 ? <>{ko.tuneView.tuneView11(tune.final_score.toFixed(1))}</> : null}.</>}
      </p>
      {(tune.warnings ?? []).map((w) => (
        <p key={w} className="rounded-field border border-line-2 bg-tint-out px-3 py-2 text-sm text-on-tint-out" data-testid="tune-warning">{w}</p>
      ))}
      {tune.stopped && <p className="rounded-field border border-line bg-surface px-3 py-2 text-sm text-dim" data-testid="tune-stopped">{tune.stopped}</p>}

      <ul className="flex flex-col gap-2" data-testid="tune-steps">
        {(tune.steps ?? []).map((s, i) => {
          const st = stepState(s);
          return (
            <li key={`${s.node_id}-${s.to_model}-${i}`} className={`rounded-card border px-4 py-2 ${s.adopted ? "border-line bg-tint-pass text-on-tint-pass" : "border-line"}`} data-testid={`tune-step-${s.node_id}-${s.to_model || "none"}`} data-adopted={s.adopted}>
              <div className="flex items-baseline gap-3">
                <span className={`w-12 shrink-0 text-xs font-semibold ${TONE[st.tone]}`}>{st.label}</span>
                <span className="font-medium" data-testid="tune-summary">{s.summary}</span>
              </div>
              <div className="ml-[3.75rem] text-xs text-dim">
                {s.tried && <span>{ko.tuneView.tuneView12(scoreText(s.explore), costText(s.cost_rel))}</span>}{s.reason}
              </div>
            </li>
          );
        })}
      </ul>

      {tune.adopted > 0 && (
        <div className="rounded-card border border-line bg-surface px-4 py-3 text-sm" data-testid="tune-confirm">
          <div className="text-xs font-semibold text-dim">{ko.tuneView.tuneView13}</div>
          <p className="mt-1 ">{ko.tuneView.tuneView14(scoreText(tune.confirm), costText(tune.cost_rel))}
            {tune.confirm && <span className="ml-2 text-xs text-dim">{ko.tuneView.tuneView15(tune.confirm.n)}</span>}
          </p>
        </div>
      )}

      {done && (
        <div className="flex items-center gap-3">
          <button type="button" disabled={busy || !state.can} onClick={() => void apply()} data-testid="apply-tune"
            className="rounded-field bg-ink px-4 py-2 text-sm font-medium text-on-ink disabled:opacity-40">{ko.tuneView.tuneView16}</button>
          <span className="text-sm text-dim" data-testid="apply-note">{state.note}</span>
          {error && <span role="alert" className="text-sm text-ink">{error}</span>}
        </div>
      )}
    </section>
  );
}