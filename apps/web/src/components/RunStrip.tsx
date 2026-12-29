"use client";

import type { ReactNode } from "react";
import { stationState } from "@/canvas/Station";
import type { AgentEdge, AgentNode } from "@/lib/convert";
import { groupColors, NO_GROUP_COLOR } from "@/lib/map";
import type { NodeStatus } from "@/lib/runEvents";
import { lineOrder } from "@/lib/strip";
import { LineStrip } from "./LineStrip";
import { ko } from "../copy/ko";

/** The run as one line, with what each color stands for. A click opens that station's records below. */
export function RunStrip({ title, day, about, notes, nodes, edges, status, current, onPick }: {
  title: string;
  day: string;
  /** Under the legend: how this run relates to another, and the folded details. */
  about?: ReactNode;
  notes: Record<string, string | null>;
  nodes: AgentNode[];
  edges: AgentEdge[];
  status: Record<string, NodeStatus>;
  current: string | null;
  onPick: (id: string) => void;
}) {
  const colors = groupColors(nodes);
  const stops = lineOrder(nodes, edges).map((n) => ({
    id: n.id,
    label: n.data.label,
    kind: n.data.kind,
    color: (n.data.group && colors.get(n.data.group)) || NO_GROUP_COLOR,
    state: stationState(status[n.id] ?? "pending", true),
    note: notes[n.id]?.replace("→", " → "), // spaces let a narrow station wrap it
  }));
  const done = stops.filter((s) => (status[s.id] ?? "pending") === "completed" || status[s.id] === "reused").length;
  return (
    <section className="border-b border-line bg-surface px-12 py-6" data-testid="run-strip">
      <div className="page-column">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <div className="mr-auto flex flex-wrap items-baseline gap-x-4">
          <h1 className="text-[22px] font-black">{title}</h1>
          <p className="text-[13.5px] text-dim" data-testid="run-meta">
            {day}, {done === stops.length ? ko.runStrip.runStrip(stops.length) : ko.runStrip.runStrip2(stops.length, done)}
          </p>
        </div>
        {[...colors].map(([name, color]) => (
          <span key={name} className="flex items-center gap-2 text-[13.5px]">
            <span aria-hidden className="h-1.5 w-[22px] rounded-full" style={{ background: color }} />
            {name}
          </span>
        ))}
      </div>
      <div className="mt-4 overflow-x-auto"><div style={{ minWidth: stops.length * 76 }}>
        <LineStrip stops={stops} current={current ?? undefined} onPick={onPick} testId="run-line" />
      </div></div>
      {about}
      </div>
    </section>
  );
}
