"use client";

import { useMemo } from "react";
import type { NodeRunOut } from "@/lib/convert";
import { STATUS_LABEL, type NodeStatus } from "@/lib/runEvents";
import { useRunStore } from "@/store/runStore";
import { ko } from "../copy/ko";

const SHOWN_CHARS = 3000;

function Block({ title, text }: { title: string; text: string | null | undefined }) {
  const value = text ?? "";
  const cut = value.length > SHOWN_CHARS;
  return (
    <div>
      <div className="mb-1 text-xs text-dim">{title}</div>
      <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-field border border-line bg-bg p-2 text-xs leading-relaxed">
        {value ? (cut ? ko.lastRun.block(value.slice(0, SHOWN_CHARS), value.length - SHOWN_CHARS) : value) : ko.lastRun.block2}
      </pre>
    </div>
  );
}

/** "최근 실행": the newest recorded run of the selected node in the current run. */
export function LastRun({ nodeId }: { nodeId: string }) {
  const nodeRuns = useRunStore((s) => s.nodeRuns);
  const last: NodeRunOut | undefined = useMemo(() => {
    for (let i = nodeRuns.length - 1; i >= 0; i--) if (nodeRuns[i].node_id === nodeId) return nodeRuns[i];
    return undefined;
  }, [nodeRuns, nodeId]);
  const passes = useMemo(() => nodeRuns.filter((n) => n.node_id === nodeId).length, [nodeRuns, nodeId]);

  return (
    <section className="mt-5 border-t border-line pt-3" data-testid="last-run">
      <h3 className="mb-2 text-xs font-semibold text-dim">{ko.lastRun.lastRun}</h3>
      {!last ? (
        <p className="text-xs text-dim">{ko.lastRun.lastRun2}</p>
      ) : (
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-dim">
            <span>{STATUS_LABEL[last.status as NodeStatus] ?? last.status}</span>
            {passes > 1 && <span>{ko.lastRun.lastRun3(passes)}</span>}
            <span>{ko.lastRun.lastRun4((last.duration_ms / 1000).toFixed(2))}</span>
            <span>{ko.lastRun.lastRun5(last.tokens_in, last.tokens_out)}
            </span>
            {last.cost_usd != null && last.cost_usd > 0 && <span>${last.cost_usd.toFixed(4)}</span>}
            {last.attempt > 1 && <span>{ko.lastRun.lastRun6(last.attempt - 1)}</span>}
          </div>
          {last.error && <p className="rounded-field border border-ink bg-tint-out px-2 py-1.5 text-xs text-on-tint-out">{last.error}</p>}
          {last.rendered_system && <Block title={ko.lastRun.lastRunTitle} text={last.rendered_system} />}
          <Block title={ko.lastRun.lastRunTitle2} text={last.input_text} />
          <Block title={ko.lastRun.lastRunTitle3} text={last.output_text} />
        </div>
      )}
    </section>
  );
}
