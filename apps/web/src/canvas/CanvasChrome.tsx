"use client";

import { Panel, useReactFlow, useStore } from "@xyflow/react";
import { shallow } from "zustand/shallow";
import { CARD } from "@/lib/cards";
import { NODE_WIDTH, STATION_Y } from "@/lib/catalog";
import type { LineView } from "@/lib/map";
import { FIT_VIEW_OPTIONS } from "@/lib/zoom";
import { useDrawn, useDrawnRef, useFitAll } from "./useFitAll";
import { tx } from "../copy";

/** Zoom controls bottom left, the small overview map bottom right: the same on every full canvas. */
export function CanvasChrome({ fit = FIT_VIEW_OPTIONS, edges, nodes }: { fit?: typeof FIT_VIEW_OPTIONS; edges: MapLine[]; nodes: MapStop[] }) {
  const rf = useReactFlow();
  const onScreen = useDrawnRef();
  useDrawn(onScreen, nodes, edges);
  const fitAll = useFitAll(onScreen);
  const percent = useStore((s) => Math.round(s.transform[2] * 100));
  const button = "min-h-8 min-w-8 rounded-full px-2 text-[13.5px] hover:bg-bg";
  return (
    <>
      <Panel position="bottom-left">
        <div className="flex items-center rounded-full border border-line bg-surface p-[3px]" role="group" aria-label={tx.canvasChrome.canvasChromeAriaLabel}>
          <button type="button" className={button} aria-label={tx.canvasChrome.canvasChromeAriaLabel2} data-testid="zoom-out" onClick={() => void rf.zoomOut()}>−</button>
          <span className="w-12 text-center text-xs text-dim" data-testid="zoom-percent">{percent}%</span>
          <button type="button" className={button} aria-label={tx.canvasChrome.canvasChromeAriaLabel3} data-testid="zoom-in" onClick={() => void rf.zoomIn()}>+</button>
          <button type="button" className={`${button} px-3`} data-testid="zoom-fit" onClick={() => fitAll(fit)}>{tx.canvasChrome.canvasChrome}</button>
        </div>
      </Panel>
      <Panel position="bottom-right">
        <LineMap edges={edges} nodes={nodes} />
      </Panel>
    </>
  );
}

type MapLine = { id: string; data?: { view?: LineView } };
type MapStop = { id: string; position: { x: number; y: number }; data: { view: { color: string; card: boolean } } };

const MAP = { width: 168, height: 92 };

/** The overview: the lines of the map, with a dark frame around the part now on screen. Click to go there. */
function LineMap({ edges, nodes }: { edges: MapLine[]; nodes: MapStop[] }) {
  const rf = useReactFlow();
  const [panX, panY, zoom] = useStore((s) => s.transform, shallow);
  const width = useStore((s) => s.width);
  const height = useStore((s) => s.height);
  const seen = { x: -panX / zoom, y: -panY / zoom, w: width / zoom, h: height / zoom };
  const stops = nodes.map((n) => ({
    id: n.id,
    color: n.data.view.color,
    x: n.position.x + (n.data.view.card ? CARD.width / 2 : NODE_WIDTH / 2),
    y: n.position.y + (n.data.view.card ? CARD.height / 2 : STATION_Y),
  }));
  const xs = [...stops.map((p) => p.x), ...edges.flatMap((e) => e.data?.view?.points.map((p) => p.x) ?? [])];
  const ys = [...stops.map((p) => p.y), ...edges.flatMap((e) => e.data?.view?.points.map((p) => p.y) ?? [])];
  if (!stops.length) return null;
  // The picture is framed by the graph; a view larger than the graph is simply clipped at the edge.
  const pad = 80;
  const box = { x: Math.min(...xs) - pad, y: Math.min(...ys) - pad, w: Math.max(...xs) - Math.min(...xs) + pad * 2, h: Math.max(...ys) - Math.min(...ys) + pad * 2 };
  const unit = Math.max(box.w / MAP.width, box.h / MAP.height); // canvas units per picture pixel
  const view = `${box.x + box.w / 2 - (MAP.width * unit) / 2} ${box.y + box.h / 2 - (MAP.height * unit) / 2} ${MAP.width * unit} ${MAP.height * unit}`;
  const inside = {
    x: Math.max(seen.x, box.x), y: Math.max(seen.y, box.y),
    x1: Math.min(seen.x + seen.w, box.x + box.w), y1: Math.min(seen.y + seen.h, box.y + box.h),
  };

  return (
    <div className="rounded-[12px] border border-line bg-surface px-2.5 pb-1 pt-2">
      <svg width={MAP.width} height={MAP.height} viewBox={view} role="img" aria-label={tx.canvasChrome.lineMapAriaLabel} data-testid="line-map" className="block cursor-pointer"
        onClick={(e) => {
          const at = new DOMPoint(e.clientX, e.clientY).matrixTransform(e.currentTarget.getScreenCTM()!.inverse());
          void rf.setCenter(at.x, at.y, { zoom });
        }}>
        {edges.map((e) => e.data?.view && <path key={e.id} d={e.data.view.path} fill="none" stroke={e.data.view.color} strokeWidth={unit * 2.5} strokeLinejoin="round" />)}
        {stops.map((p) => <circle key={p.id} cx={p.x} cy={p.y} r={unit * 2.5} fill={p.color} />)}
        {inside.x1 > inside.x && inside.y1 > inside.y && (
          <rect x={inside.x} y={inside.y} width={inside.x1 - inside.x} height={inside.y1 - inside.y} rx={unit * 4} fill="none" stroke="var(--color-ink)" strokeWidth={unit * 1.6} />
        )}
      </svg>
      <div className="text-[11.5px] text-dim">{tx.canvasChrome.lineMap}</div>
    </div>
  );
}
