"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { stationState } from "@/canvas/Station";
import { api, runSocketUrl } from "@/lib/api";
import { apiToFlow, type RunSummary, type TemplateInfo } from "@/lib/convert";
import { worded } from "@/lib/engineText";
import { progressLine, runMeta, runTitle } from "@/lib/home";
import { borrowLayout } from "@/lib/groups";
import { groupColors, NO_GROUP_COLOR } from "@/lib/map";
import { applyRunEvent, viewFromDetail, type RunEvent, type RunView } from "@/lib/runEvents";
import { lineOrder } from "@/lib/strip";
import { LineStrip } from "./LineStrip";
import { ko } from "../copy/ko";
import { runHref } from "@/lib/routes";

type Flow = ReturnType<typeof apiToFlow>;

/** The newest run that is going on: its line and what it is doing, moved by the run's own events. */
export function HomeRunning({ run, others, templates, now, onChange }: {
  run: RunSummary; others: number; templates: TemplateInfo[]; now: number; onChange: () => void;
}) {
  const [flow, setFlow] = useState<Flow | null>(null);
  const [view, setView] = useState<RunView | null>(null);

  useEffect(() => {
    let alive = true;
    api.getGraph(run.graph_id, run.graph_version).then((rec) => {
      const f = apiToFlow(rec);
      if (alive) setFlow({ ...f, nodes: borrowLayout(f.nodes, templates) });
    }).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [run.graph_id, run.graph_version, templates]);

  useEffect(() => {
    let alive = true;
    let socket: WebSocket | null = null;
    api.getRun(run.id).then((detail) => {
      if (!alive) return;
      setView(viewFromDetail(detail, 0));
      socket = new WebSocket(runSocketUrl(run.id));
      socket.onmessage = (m) => {
        const ev = worded(JSON.parse(String(m.data)) as RunEvent);
        setView((v) => v && applyRunEvent(v, ev));
        // a station ended, or the run stopped: the numbers and the two top cards are read again
        if (/^(node_finished|run_finished|run_failed|run_cancelled|run_paused|waiting_)/.test(ev.type)) onChange();
      };
    }).catch(() => undefined);
    return () => {
      alive = false;
      socket?.close();
    };
  }, [run.id, onChange]);

  const colors = groupColors(flow?.nodes ?? []);
  const nodes = flow ? lineOrder(flow.nodes, flow.edges) : [];
  const stops = nodes.map((n) => ({
    id: n.id, label: n.data.label, kind: n.data.kind,
    color: (n.data.group && colors.get(n.data.group)) || NO_GROUP_COLOR,
    state: stationState(view?.nodes[n.id]?.status ?? "pending", true),
  }));
  const current = nodes.find((n) => ["running", "waiting_human", "waiting_quota", "waiting_resources"].includes(view?.nodes[n.id]?.status ?? ""))?.id;

  return (
    <section className="card min-w-0 px-6 py-5" data-testid="home-running">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-lg font-black">{runTitle(run)}</h2>
        <span className="text-[13.5px] text-dim">{runMeta(run, now)}</span>
        {others > 0 && <Link href="/runs" className="text-[13.5px] text-dim underline">{ko.home.more(others)}</Link>}
        <Link href={runHref(run.id)} className="btn-secondary ml-auto" data-testid="home-open-run">{ko.home.open}</Link>
      </div>
      <div className="mt-4 overflow-x-auto">
        <div style={{ minWidth: stops.length * 52 }}>
          <LineStrip stops={stops} current={current} testId="home-line" />
        </div>
      </div>
      {view && <p className="mt-3 text-sm" data-testid="home-progress">{progressLine(view, Object.fromEntries(nodes.map((n) => [n.id, n.data.label])))}</p>}
    </section>
  );
}
