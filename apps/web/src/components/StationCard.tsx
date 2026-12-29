"use client";

import type { AgentNode } from "@/lib/convert";
import { groupColors, NO_GROUP_COLOR } from "@/lib/map";
import { stationLine } from "@/lib/who";
import { inputAliases, portName } from "@/lib/names";
import { useGraphStore } from "@/store/graphStore";
import { useViewStore } from "@/store/viewStore";
import { ItemIssues } from "./ItemIssues";
import { ModelPicker } from "./ModelPicker";
import { NextStations } from "./NextStations";
import { useOllamaModels } from "./NodeInspector";
import { ko } from "../copy/ko";

function ModelPick({ node }: { node: AgentNode }) {
  const patch = useGraphStore((s) => s.patchNodeConfig);
  const { data: ollama } = useOllamaModels(true);
  const runner = String(node.data.config.runner || "claude_code");
  const model = String(node.data.config.model ?? "");
  return (
    <div className="mt-2">
      <span className="mb-1 block text-[13px] font-bold">{ko.stationCard.modelPick}</span>
      <ModelPicker runner={runner} model={model} ollama={ollama} testId="card-model"
        onChange={(v) => {
          const [to, ...name] = v.split("|");
          patch(node.id, { runner: to, model: name.join("|") });
        }} />
    </div>
  );
}

/** The selected station: what it is, its model, whether tidying may move it, and the way into its own screen. */
export function StationCard({ node }: { node: AgentNode }) {
  const patch = useGraphStore((s) => s.patchNodeUi);
  const setLabel = useGraphStore((s) => s.setNodeLabel);
  const open = useViewStore((s) => s.open);
  const color = useGraphStore((s) => (node.data.group && groupColors(s.nodes).get(node.data.group)) || NO_GROUP_COLOR);
  const { kind, config } = node.data;
  // A string, so the card re-renders only when the line itself changes.
  const line = useGraphStore((s) => {
    const inputs = s.edges.filter((e) => e.target === node.id).map((e) => ({
      name: String(e.data?.config.as ?? "").trim() || e.source,
      source: s.nodes.find((n) => n.id === e.source)?.data.label ?? e.source,
    }));
    const aliases = Object.fromEntries([...inputAliases(inputs)].map(([alias, name]) => [alias, portName(name, inputs.find((i) => i.name === name)?.source)]));
    return stationLine(kind, config, node.data.ui?.memo, aliases);
  });
  return (
    <div className="shrink-0 rounded-panel bg-surface p-[22px]" data-testid="station-card-side">
      <div className="flex items-center gap-2.5">
        <span aria-hidden className={`size-4 shrink-0 border-4 bg-surface ${kind === "human" ? "rounded-[3px]" : "rounded-full"}`} style={{ borderColor: color }} />
        <input aria-label={ko.stationCard.stationCardAriaLabel} data-testid="card-name" value={node.data.label} placeholder={ko.stationCard.stationCardPlaceholder} onChange={(e) => setLabel(node.id, e.target.value)}
          className="min-w-0 flex-1 rounded-field bg-transparent px-1 text-lg font-black hover:bg-bg focus:bg-bg" />
      </div>
      <p className="mt-2 text-[13.5px] leading-relaxed text-dim">{line}</p>
      {kind === "session" && <ModelPick node={node} />}
      <label className="mt-2 flex min-h-10 cursor-pointer items-center gap-2.5">
        <input type="checkbox" className="size-[18px] accent-ink" checked={Boolean(node.data.ui?.pinned)} data-testid="node-pin"
          onChange={(e) => patch(node.id, { pinned: e.target.checked })} />{ko.stationCard.stationCard}</label>
      <p className="text-[12.5px] leading-normal text-dim">{ko.stationCard.stationCard2}</p>
      <NextStations node={node} />
      <ItemIssues nodeId={node.id} className="mt-3" />
      <button type="button" className="btn-secondary mt-3 w-full" data-testid="open-station" onClick={() => open(node.id)}>{ko.stationCard.stationCard3}</button>
    </div>
  );
}
