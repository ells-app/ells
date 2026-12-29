"use client";

import { plain } from "@/lib/names";
import { josa, particle } from "@/lib/josa";
import type { NodeRunOut } from "@/lib/convert";
import { agreementRows, evalHeadline, evalView, f4, lossPath, lossPoints, pct, pp, promoteView, sciRows, sciTypeRows, sf4, VERDICT_TEXT } from "@/lib/stage";
import { ko } from "../copy/ko";

const W = 360;
const H = 90;

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** A training run: the loss curve and where the files went. */
function TrainResult({ out }: { out: Record<string, unknown> }) {
  const points = lossPoints(out);
  const final = typeof out.final_loss === "number" ? out.final_loss : null;
  return (
    <div data-testid="train-result" className="flex flex-col gap-2">
      <div className="text-xs text-dim">{ko.stageResult.trainResult2(points.length, final !== null ? ko.stageResult.trainResult(final.toFixed(4)) : "")}</div>
      {points.length > 0 ? (
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-field border border-line bg-bg" role="img" aria-label={ko.stageResult.trainResultAriaLabel} data-testid="loss-curve">
          <path d={lossPath(points, W, H)} fill="none" stroke="var(--color-line-2)" strokeWidth="2" />
          {points.map((p, i) => (
            <title key={i}>{ko.stageResult.trainResult3(p.step, p.loss)}</title>
          ))}
        </svg>
      ) : (
        <p className="text-xs text-dim">{ko.stageResult.trainResult4}</p>
      )}
      <dl className="grid grid-cols-[5rem_1fr] gap-x-2 gap-y-1 text-xs text-dim">
        <dt>{ko.stageResult.trainResult5}</dt><dd>{ko.stageResult.trainResult6(String(out.examples ?? "-"))}</dd>
        <dt>{ko.stageResult.trainResult7}</dt><dd className="break-all">{str(out.adapter) || "-"}</dd>
        <dt>GGUF</dt><dd className="break-all">{str(out.gguf) || ko.stageResult.trainResult8}</dd>
        <dt>{ko.stageResult.trainResult9}</dt><dd className="break-all">{str(out.log) || "-"}</dd>
        {Array.isArray(out.unloaded_models) && out.unloaded_models.length > 0 && (
          <>
            <dt>{ko.stageResult.trainResult10}</dt><dd>{ko.stageResult.trainResult11((out.unloaded_models as string[]).join(", "))}</dd>
          </>
        )}
      </dl>
    </div>
  );
}

function RegisterResult({ out }: { out: Record<string, unknown> }) {
  const name = str(out.model);
  return (
    <div data-testid="register-result" className="flex flex-col gap-1 text-xs">
      <div>{ko.stageResult.registerResult}{" "}<span className=" text-ink">{name}</span>{ko.stageResult.registerResult2(particle(name, "을/를"))}<span className="">{str(out.base_model)}</span>{" "}{ko.stageResult.registerResult3}</div>
      <div className="text-dim">{ko.stageResult.registerResult4}{" "}<code className="rounded bg-bg px-1 py-0.5">ollama run {name}</code>{" "}{ko.stageResult.registerResult5}</div>
      <div className="break-all text-xs text-dim">Modelfile: {str(out.modelfile)}</div>
    </div>
  );
}

/** With repeats > 1: how often each item got the same answer. */
function Agreement({ out }: { out: unknown }) {
  const rows = agreementRows(out);
  if (rows.length === 0) return null;
  return (
    <div data-testid="eval-agreement" className="flex flex-col gap-1 text-xs">
      <div className="text-dim">{ko.stageResult.agreement}</div>
      {rows.map((r) => (
        <details key={r.model}>
          <summary className="cursor-pointer text-xs">{ko.stageResult.agreement2(r.model, pct(r.mean), r.differing, r.items)}</summary>
          <ul className="max-h-40 overflow-auto pl-4 text-xs text-dim">
            {r.unstable.map((u) => <li key={u.item} className="break-all">{u.item}: {pct(u.rate)}</li>)}
          </ul>
        </details>
      ))}
    </div>
  );
}

/** The metrics of scicheck-distill, before and after, with the difference coloured by whether it is the better way. */
function SciResult({ out }: { out: unknown }) {
  const rows = sciRows(out);
  const v = evalView(out);
  if (!rows || !v) return null;
  const types = sciTypeRows(out);
  const o = out as { dev?: { sha256?: string; items_total?: number; items_used?: number; clean_items?: number } };
  return (
    <div data-testid="sci-result" className="flex flex-col gap-2">
      <div className="text-xs text-dim">{ko.stageResult.sciResult(o.dev?.items_used ?? v.n, o.dev?.clean_items ?? "?")}</div>
      <table className="w-full border-collapse tabular-nums text-xs">
        <thead>
          <tr className="text-left text-dim"><th className="py-0.5 font-normal">{ko.stageResult.sciResult2}</th><th className="font-normal" title={v.baseline}>{ko.stageResult.sciResult3}</th><th className="font-normal" title={v.model}>{ko.stageResult.sciResult4}</th><th className="font-normal">{ko.stageResult.sciResult5}</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const good = r.delta === null || r.delta === 0 ? "" : (r.delta > 0) === (r.better === "up") ? "text-ink" : "text-ink";
            return (
              <tr key={r.key} className="border-t border-line" data-testid={`sci-${r.key}`}>
                <td className="py-0.5 font-sans">{r.label}</td><td>{f4(r.base)}</td><td>{f4(r.model)}</td><td className={good}>{sf4(r.delta)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {v.ciLow !== null && v.ciHigh !== null && (
        <div className="text-xs text-dim" data-testid="sci-ci">{ko.stageResult.sciResult6(sf4(v.ciLow), sf4(v.ciHigh), VERDICT_TEXT[v.verdict] ?? v.verdict)}</div>
      )}
      <Agreement out={out} />
      {types.length > 0 && (
        <details>
          <summary className="cursor-pointer text-xs text-dim">{ko.stageResult.sciResult7}</summary>
          <table className="mt-1 w-full border-collapse text-xs" data-testid="sci-types">
            <tbody>
              {types.map((t) => (
                <tr key={t.type} className="border-t border-line"><td className="py-0.5">{t.type}</td><td>{f4(t.base)}</td><td>{f4(t.model)}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-xs text-dim">{ko.stageResult.sciResult8}</p>
        </details>
      )}
      {v.warnings.map((w, i) => (
        <p key={i} className="rounded-field border border-line-2 bg-tint-out px-2 py-1 text-xs text-on-tint-out" data-testid="eval-warning">{plain(w)}</p>
      ))}
    </div>
  );
}

function PromoteResult({ out }: { out: unknown }) {
  const v = promoteView(out);
  if (!v) return null;
  return (
    <div data-testid="promote-result" className="flex flex-col gap-1 text-xs">
      <div className={`font-semibold ${v.promote ? "text-ink" : "text-ink"}`} data-testid="promote-decision">
        {v.promote ? ko.stageResult.promoteResult(josa(String(v.model), "이/가")) : ko.stageResult.promoteResult2(josa(String(v.baseline), "을/를"))}
      </div>
      <ul className="list-disc pl-4 text-xs">
        {v.reasons.map((r, i) => <li key={i}>{plain(r)}</li>)}
      </ul>
      {v.intervals.length > 0 && (
        <div className="text-xs text-dim" data-testid="promote-ci">
          {v.intervals.map((i) => <div key={i.metric}>{ko.stageResult.promoteResult3(plain(i.metric), sf4(i.low), sf4(i.high))}</div>)}
        </div>
      )}
      {v.warnings.map((w, i) => (
        <p key={i} className="rounded-field border border-line-2 bg-tint-out px-2 py-1 text-on-tint-out" data-testid="promote-warning">{plain(w)}</p>
      ))}
      {v.relaxed && <div className="text-dim">{ko.stageResult.promoteResult4}</div>}
      <div className="text-dim">{ko.stageResult.promoteResult5}{" "}<code className="break-all rounded bg-bg px-1 py-0.5">{v.condition}</code></div>
    </div>
  );
}

function EvalResult({ out }: { out: unknown }) {
  if (sciRows(out)) return <SciResult out={out} />;
  const v = evalView(out);
  if (!v) return null;
  const max = Math.max(v.meanBaseline ?? 0, v.meanModel ?? 0, 0.0001);
  const bar = (label: string, value: number | null, color: string, testId: string) => (
    <div className="mb-1.5">
      <div className="flex justify-between text-xs"><span className="truncate">{label}</span><span data-testid={testId}>{pct(value)}</span></div>
      <div className="h-2 rounded bg-bg"><div className="h-2 rounded" style={{ width: `${((value ?? 0) / max) * 100}%`, background: color }} /></div>
    </div>
  );
  return (
    <div data-testid="eval-result" className="flex flex-col gap-1">
      <div className="text-xs text-dim">{ko.stageResult.evalResult(v.n)}</div>
      {bar(ko.stageResult.evalResult2(v.baseline), v.meanBaseline, "var(--color-dim)", "eval-baseline")}
      {bar(ko.stageResult.evalResult3(v.model), v.meanModel, "var(--color-line-3)", "eval-model")}
      <div className="text-xs" data-testid="eval-diff">{ko.stageResult.evalResult4(pp(v.diff))}
        {v.ciLow !== null && v.ciHigh !== null && <span className="text-dim">{ko.stageResult.evalResult5(pp(v.ciLow), pp(v.ciHigh))}</span>}
        {v.verdict && <span className="ml-2 text-dim">{VERDICT_TEXT[v.verdict] ?? v.verdict}</span>}
      </div>
      <p className="text-xs">{evalHeadline(v)}</p>
      <Agreement out={out} />
      {v.warnings.map((w, i) => (
        <p key={i} className="rounded-field border border-line-2 bg-tint-out px-2 py-1 text-xs text-on-tint-out" data-testid="eval-warning">{plain(w)}</p>
      ))}
    </div>
  );
}

function ScicheckResult({ out }: { out: Record<string, unknown> }) {
  const calls = typeof out.calls === "number" ? out.calls : 0;
  return (
    <div data-testid="scicheck-result" className="flex flex-col gap-1 text-xs">
      {calls > 0 && <div className="text-dim">{ko.stageResult.scicheckResult(calls, String(out.tokens_in ?? 0), String(out.tokens_out ?? 0))}</div>}
      <div className="break-all text-xs text-dim">{ko.stageResult.scicheckResult2}{" "}<span className="">{str(out.work) || "-"}</span></div>
      <div className="break-all text-xs text-dim">{ko.stageResult.scicheckResult3}{" "}<span className="">{str(out.log) || "-"}</span></div>
    </div>
  );
}

/** The result of a stage node run (the node runs with item_index -1). Null for any other node. */
export function StageResult({ kind, run }: { kind: string; run: NodeRunOut }) {
  const out = (run.output_json ?? null) as Record<string, unknown> | null;
  if (!out || run.status === "failed") return null;
  if (kind === "train" && run.status === "completed") return <TrainResult out={out} />;
  if (kind === "register") return <RegisterResult out={out} />;
  if (kind === "eval") return <EvalResult out={out} />;
  if (kind === "promote") return <PromoteResult out={out} />;
  if (kind === "scicheck") return <ScicheckResult out={out} />;
  return null;
}
