"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import type { AgentNode } from "@/lib/convert";
import { inputAliases } from "@/lib/names";
import { foldRecorded } from "@/lib/preview";
import { previewParts, type PreviewValue } from "@/lib/stationCards";
import { useGraphStore } from "@/store/graphStore";
import { useRunStore } from "@/store/runStore";
import { ko } from "../copy/ko";

type First = { text: string; label: string } | { error: string } | null;

/** The first item of the graph's dataset, when there is one (read by the engine, never run). */
function useFirstItem(): First {
  const config = useGraphStore((s) => s.nodes.find((n) => n.data.kind === "dataset")?.data.config);
  const key = config ? JSON.stringify(config) : "";
  const [got, setGot] = useState<{ key: string; first: First }>({ key: "", first: null });
  useEffect(() => {
    if (!key) return;
    let stale = false;
    api.firstDatasetItem(JSON.parse(key)).then(
      (item) => !stale && setGot({ key, first: item }),
      (e) => !stale && setGot({ key, first: { error: e instanceof Error ? e.message : String(e) } }),
    );
    return () => {
      stale = true;
    };
  }, [key]);
  return got.key === key ? got.first : null;
}

function Text({ template, values, aliases }: { template: string; values: PreviewValue[]; aliases: Map<string, string> }) {
  return previewParts(template, values, aliases).map((p, i) =>
    "mark" in p ? <span key={i} className="rounded bg-tint-pass text-on-tint-pass px-1">{p.mark}</span> : <span key={i}>{p.text}</span>,
  );
}

/**
 * What the model gets: the role text with its `{name}` values filled in, then the content sent with it. Always
 * drawn; an unknown value stands as its name.
 */
export function PromptPreview({ node, inputs }: { node: AgentNode; inputs: { name: string; label: string; fromData: boolean }[] }) {
  const nodeRuns = useRunStore((s) => s.nodeRuns);
  const recorded = useMemo(() => [...nodeRuns].reverse().find((r) => r.node_id === node.id && r.rendered_prompt), [nodeRuns, node.id]);
  const first = useFirstItem();
  const role = typeof node.data.config.role === "string" ? node.data.config.role.trim() : "";
  const template = typeof node.data.config.input_template === "string" ? node.data.config.input_template : "";
  const values: PreviewValue[] = inputs.map((i) => ({ ...i, value: i.fromData && first && "text" in first ? first.text : undefined }));
  const aliases = inputAliases(inputs.map((i) => ({ name: i.name, source: i.label })));
  const folded = recorded ? foldRecorded(recorded.rendered_prompt ?? "", recorded.input_text) : null;
  // The record keeps the engine's section names; here they read like the rest of the screen.
  const sent = folded === null ? null : inputs.reduce((t, i) => t.split(`## ${i.name}\n`).join(`## ${i.label}\n`), folded);
  const whole = template.trim() ? template : inputs.map((i) => `## ${i.label}\n{{inputs.${i.name}}}`).join("\n\n");
  const from = sent !== null
    ? ko.promptPreview.promptPreview
    : first && "text" in first
      ? ko.promptPreview.promptPreview2(first.label)
      : first && "error" in first
        ? ko.promptPreview.promptPreview3(first.error)
        : ko.promptPreview.promptPreview4;

  return (
    <section className="min-w-0 rounded-[12px] bg-bg px-4 py-3.5" data-testid="prompt-preview">
      <h3 className="text-[13px] font-bold">{ko.promptPreview.promptPreview5}</h3>
      <p className="mt-1 text-[12.5px] text-dim">{from}</p>
      <div className="mt-2.5 max-h-80 overflow-auto whitespace-pre-wrap break-words text-[12.5px] leading-relaxed" data-testid="prompt-preview-text">
        {role ? <Text template={role} values={values} aliases={aliases} /> : <span className="text-dim">{ko.promptPreview.promptPreview6}</span>}
        {(inputs.length > 0 || template.trim()) && (
          <div className="mt-3 border-t border-line pt-3" data-testid="prompt-preview-sent">
            {sent ?? <Text template={whole} values={values} aliases={aliases} />}
          </div>
        )}
      </div>
    </section>
  );
}
