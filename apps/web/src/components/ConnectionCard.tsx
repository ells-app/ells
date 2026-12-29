"use client";

import type { AgentEdge } from "@/lib/convert";
import { josa } from "@/lib/josa";
import { readBelow } from "@/lib/loopBack";
import { portName } from "@/lib/names";
import { edgeSentence } from "@/lib/sentence";
import { useGraphStore } from "@/store/graphStore";
import { EdgeInspector } from "./EdgeInspector";
import { ItemIssues } from "./ItemIssues";
import { NamedInput } from "./NamedInput";
import { NumberInput, inputCls } from "./ui";
import { ko } from "../copy/ko";

/** The selected connection as one sentence, with the two things most often changed; the rest is folded. */
export function ConnectionCard({ edge }: { edge: AgentEdge }) {
  const patch = useGraphStore((s) => s.patchEdgeConfig);
  const sourceName = useGraphStore((s) => s.nodes.find((n) => n.id === edge.source)?.data.label || ko.connectionCard.connectionCard);
  const targetName = useGraphStore((s) => s.nodes.find((n) => n.id === edge.target)?.data.label || ko.connectionCard.connectionCard);
  const config = edge.data?.config ?? {};
  const loop = edge.data?.kind === "loop";
  const below = readBelow(config.condition);
  return (
    <div className="shrink-0 rounded-panel bg-surface p-[22px]" data-testid="connection-card">
      <p className="text-xs text-dim">{ko.catalog.lineFromTo(sourceName, targetName)}</p>
      <h2 className="mt-1.5 text-[15px] font-black leading-relaxed" data-testid="connection-sentence">{edgeSentence(edge, sourceName, targetName)}</h2>
      {loop && (
        <div className="mt-3 flex gap-2">
          {below && (
            <label className="min-w-0 flex-1">
              <span className="mb-1 block text-[13px] font-bold">{ko.connectionCard.connectionCard2(josa(portName(below.field), "이/가"))}</span>
              <NumberInput value={below.below} onChange={(v) => v !== undefined && patch(edge.id, { condition: `${below.field} < ${v}` })} testId="edge-below" />
            </label>
          )}
          <label className="w-24 shrink-0">
            <span className="mb-1 block text-[13px] font-bold">{ko.connectionCard.connectionCard3}</span>
            <NumberInput value={typeof config.max_iterations === "number" ? config.max_iterations : undefined}
              onChange={(v) => patch(edge.id, { max_iterations: v })} min={1} step={1} testId="edge-max-iterations" />
          </label>
        </div>
      )}
      <ItemIssues edgeId={edge.id} className="mt-3" />
      <details className="mt-3" data-testid="edge-more">
        <summary className="cursor-pointer text-[13px] text-dim hover:text-ink">{ko.connectionCard.connectionCard4}</summary>
        <div className="mt-2">
          <label className="mb-3 block">
            <span className="mb-1 block text-[13px] font-bold">{ko.connectionCard.connectionCard5}</span>
            <NamedInput className={inputCls} value={typeof config.condition === "string" ? config.condition : ""} onChange={(v) => patch(edge.id, { condition: v.trim() ? v : undefined })}
              placeholder={ko.connectionCard.connectionCardPlaceholder} data-testid="edge-condition" />
          </label>
          <EdgeInspector edge={edge} brief />
        </div>
      </details>
    </div>
  );
}
