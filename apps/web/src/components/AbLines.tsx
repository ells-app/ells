"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { apiToFlow, type AgentEdge, type AgentNode, type ExperimentDetail } from "@/lib/convert";
import { borrowLayout } from "@/lib/groups";
import { groupColors, NO_GROUP_COLOR } from "@/lib/map";
import { lineOrder } from "@/lib/strip";
import { LineStrip, type StripStop } from "./LineStrip";
import { ko } from "../copy/ko";

type Flow = { nodes: AgentNode[]; edges: AgentEdge[] };

export function useFlow(graphId: string, version: number | null | undefined): Flow | null {
  const [flow, setFlow] = useState<Flow | null>(null);
  useEffect(() => {
    if (!graphId) return;
    let alive = true;
    Promise.all([api.getGraph(graphId, version ?? undefined), api.templates().catch(() => [])])
      .then(([rec, templates]) => {
        const f = apiToFlow(rec);
        if (alive) setFlow({ ...f, nodes: borrowLayout(f.nodes, templates) });
      })
      .catch(() => undefined); // the numbers stand without the drawing
    return () => {
      alive = false;
    };
  }, [graphId, version]);
  return flow;
}

/** One side's line over both graphs' stations: a station the side does not have is drawn as passed by. */
function stopsFor(side: Flow, both: AgentNode[], edges: AgentEdge[]): StripStop[] {
  const colors = groupColors(both);
  const own = new Set(side.nodes.map((n) => n.id));
  return lineOrder(both, edges).map((n) => ({
    id: n.id, label: n.data.label, kind: n.data.kind,
    color: (n.data.group && colors.get(n.data.group)) || NO_GROUP_COLOR,
    state: own.has(n.id) ? "done" : "skipped",
  }));
}

export function AbLines({ d }: { d: ExperimentDetail }) {
  const a = useFlow(d.a.graph_id, d.a.version);
  const b = useFlow(d.b.graph_id, d.b.version);
  if (!a || !b) return null;
  const both = [...a.nodes, ...b.nodes.filter((n) => !a.nodes.some((m) => m.id === n.id))];
  const edges = [...a.edges, ...b.edges];
  return (
    <div className="mt-4 flex flex-col gap-4" data-testid="ab-lines">
      {([["A", d.a_name, a], ["B", d.b_name, b]] as const).map(([name, label, flow]) => (
        <div key={name} className="grid grid-cols-[40px_minmax(0,1040px)] items-start gap-3">
          <b className="pt-1 text-[15px] font-black" title={`${label}${d.kind === "aa" && name === "B" ? ko.abLines.abLinesTitle : ""}`}>{name}</b>
          <div className="overflow-x-auto"><div style={{ minWidth: both.length * 72 }}><LineStrip stops={stopsFor(flow, both, edges)} through /></div></div>
        </div>
      ))}
    </div>
  );
}
