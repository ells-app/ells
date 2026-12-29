"use client";

import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { connectError } from "@/lib/connect";
import type { AgentNode } from "@/lib/convert";
import { particle } from "@/lib/josa";
import { backTargets, saveLoopBack } from "@/lib/loopBack";
import { portName } from "@/lib/names";
import { outputFields } from "@/lib/stationCards";
import { useGraphStore } from "@/store/graphStore";
import { useViewStore } from "@/store/viewStore";
import { ko } from "../copy/ko";

const title = "mb-1 block text-[13px] font-bold";

/** "다음으로 보낼 곳": the lines out of this station, and a list to add one without dragging. */
function Outgoing({ node }: { node: AgentNode }) {
  const nodes = useGraphStore(useShallow((s) => s.nodes.map((n) => `${n.id}\u0000${n.data.label || ko.nextStations.outgoing}`)));
  const lines = useGraphStore(useShallow((s) => s.edges.filter((e) => e.source === node.id).map((e) => `${e.id}\u0000${e.target}\u0000${e.data?.kind ?? ""}`)));
  const [error, setError] = useState<string | null>(null);
  const names = new Map(nodes.map((n) => n.split("\u0000") as [string, string]));

  const connect = (target: string) => {
    const graph = useGraphStore.getState();
    const why = connectError(graph.nodes, graph.edges, node.id, target);
    setError(why);
    if (why) return;
    graph.onConnect({ source: node.id, target, sourceHandle: null, targetHandle: null });
    // Stay on this station, so the next line can be added at once.
    graph.selectItem({ nodeId: node.id });
  };
  const remove = (id: string) => {
    useGraphStore.getState().onEdgesChange([{ type: "remove", id }]);
    setError(null);
  };

  return (
    <div className="mt-3" data-testid="next-stations">
      <span className={title}>{ko.nextStations.outgoing2}</span>
      {lines.map((line) => {
        const [id, target, kind] = line.split("\u0000");
        return (
          <div key={id} className="flex min-h-8 items-center gap-2 text-[13.5px]" data-testid="next-line">
            <span className="min-w-0 flex-1 truncate">{names.get(target)}{kind === "loop" ? ko.nextStations.outgoing3 : ""}</span>
            <button type="button" className="text-[13px] text-dim hover:text-ink" aria-label={ko.nextStations.outgoingAriaLabel(names.get(target))} onClick={() => remove(id)}>{ko.nextStations.outgoing4}</button>
          </div>
        );
      })}
      {!lines.length && <p className="text-[12.5px] text-dim">{ko.nextStations.outgoing5}</p>}
      <select className="field mt-1" aria-label={ko.nextStations.outgoingAriaLabel2} data-testid="add-connection" value="" onChange={(e) => e.target.value && connect(e.target.value)}>
        <option value="">{ko.nextStations.outgoingAriaLabel2}</option>
        {[...names].filter(([id]) => id !== node.id).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      {error && <p role="alert" className="mt-1.5 text-[13px] text-alert" data-testid="connect-error">{error}</p>}
    </div>
  );
}

/** "결과가 부족하면 되돌리기": one sentence instead of a condition expression. */
function GoBack({ node }: { node: AgentNode }) {
  const targets = useGraphStore(useShallow((s) => backTargets(s.nodes, s.edges, node.id).map((n) => `${n.id}\u0000${n.data.label || ko.nextStations.outgoing}`)));
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [field, setField] = useState("score");
  const [below, setBelow] = useState(85);
  const [max, setMax] = useState(3);
  const fields = [...new Set(["score", ...outputFields(node.data.config).filter((f) => {
    const schema = node.data.config.output_schema as { properties: Record<string, { type?: string }> };
    return ["number", "integer"].includes(schema.properties[f]?.type ?? "");
  })])];
  const options = targets.map((t) => t.split("\u0000"));
  const chosen = options.some(([id]) => id === to) ? to : (options[0]?.[0] ?? "");

  if (!open) {
    return <button type="button" className="btn-secondary mt-3 w-full" data-testid="go-back" onClick={() => setOpen(true)}>{ko.nextStations.goBack}</button>;
  }
  const inline = "rounded-field bg-surface px-2 py-1 text-sm";
  return (
    <div className="mt-3 rounded-field bg-bg p-3 text-[13.5px] leading-loose" data-testid="go-back-form">
      {!options.length ? (
        <p>{ko.nextStations.goBack2}</p>
      ) : (
        <>
          <select className={inline} aria-label={ko.nextStations.goBackAriaLabel} data-testid="go-back-to" value={chosen} onChange={(e) => setTo(e.target.value)}>
            {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>{ko.nextStations.goBack3(particle(options.find(([id]) => id === chosen)?.[1] ?? "", "로/으로"))}
          <select className={inline} aria-label={ko.nextStations.goBackAriaLabel2} data-testid="go-back-field" value={field} onChange={(e) => setField(e.target.value)}>
            {fields.map((f) => <option key={f} value={f}>{portName(f)}</option>)}
          </select>{" "}
          <input type="number" className={`${inline} w-16`} aria-label={ko.nextStations.goBackAriaLabel3} data-testid="go-back-below" value={below} onChange={(e) => setBelow(Number(e.target.value))} />{ko.nextStations.goBack4}{" "}
          <input type="number" min={1} className={`${inline} w-14`} aria-label={ko.nextStations.goBackAriaLabel4} data-testid="go-back-max" value={max} onChange={(e) => setMax(Math.max(1, Number(e.target.value)))} />{ko.nextStations.goBack5}</>
      )}
      <div className="mt-2 flex gap-2">
        {options.length > 0 && (
          <button type="button" className="btn-primary" data-testid="go-back-save"
            onClick={() => {
              saveLoopBack(node.id, { to: chosen, field, below, max });
              const why = useViewStore.getState().notice;
              if (!why) useGraphStore.getState().selectItem({ nodeId: node.id });
              setOpen(false);
            }}>{ko.nextStations.goBack6}</button>
        )}
        <button type="button" className="btn-quiet" onClick={() => setOpen(false)}>{ko.nextStations.goBack7}</button>
      </div>
    </div>
  );
}

export function NextStations({ node }: { node: AgentNode }) {
  return (
    <>
      <Outgoing node={node} />
      {node.data.kind === "session" && <GoBack node={node} />}
    </>
  );
}
