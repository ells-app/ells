"use client";

import { BaseEdge, EdgeLabelRenderer, type Edge, type EdgeProps } from "@xyflow/react";
import { memo } from "react";
import type { AgentEdgeData } from "@/lib/convert";
import type { LineView } from "@/lib/map";
import { useGraphStore } from "@/store/graphStore";

export type LineEdgeData = AgentEdgeData & { view?: LineView; onPick?: (id: string) => void };

const WIDTH = { main: 8, loop: 4, branch: 5 } as const;

/** One component for handoff, parallel and loop: the map (lib/map.ts) has already decided the path and the look. */
function LineEdgeView({ id, selected, data }: EdgeProps<Edge<LineEdgeData>>) {
  const issue = useGraphStore((s) => s.edgeIssues[id]);
  const view = data?.view;
  if (!view) return null;
  const color = issue === "error" ? "var(--color-ink)" : view.color;
  const added = data?.ghost === "added";
  const opacity = data?.ghost === "removed" ? 0.3 : 1;
  return (
    <>
      <BaseEdge
        id={id}
        path={view.path}
        interactionWidth={20}
        style={{
          fill: "none",
          stroke: color,
          strokeWidth: WIDTH[view.role] + (selected ? 3 : 0),
          strokeLinecap: "round",
          strokeLinejoin: "round",
          strokeDasharray: added ? "2 12" : undefined,
          opacity,
        }}
      />
      {view.role === "loop" && <Arrow view={view} color={color} opacity={opacity} />}
      {view.badge && (
        <EdgeLabelRenderer>
          <button
            type="button"
            className="react-flow__edge-note nodrag nopan absolute whitespace-nowrap rounded-full bg-surface px-2.5 text-xs leading-[21px] text-ink"
            style={{
              // Never smaller on screen than written (12px).
              transform: `translate(-50%, -50%) translate(${view.badge.x}px, ${view.badge.y}px) scale(max(1, var(--label-scale, 1)))`,
              border: `1.5px solid ${color}`,
              opacity,
              pointerEvents: data?.onPick ? "all" : "none",
              fontWeight: selected ? 700 : 400,
            }}
            data-testid={`badge-${id}`}
            tabIndex={data?.onPick ? 0 : -1}
            onClick={() => data?.onPick?.(id)}
          >
            {view.badge.text}
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

/** A loop runs against the reading direction, so it says which way it goes, just before it arrives. */
function Arrow({ view, color, opacity }: { view: LineView; color: string; opacity: number }) {
  const [a, b] = view.points.slice(-2);
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (!length) return null;
  const [dx, dy] = [(b.x - a.x) / length, (b.y - a.y) / length];
  const tip = { x: b.x - dx * 17, y: b.y - dy * 17 };
  const base = { x: tip.x - dx * 10, y: tip.y - dy * 10 };
  return <path d={`M ${tip.x},${tip.y} L ${base.x - dy * 7},${base.y + dx * 7} L ${base.x + dy * 7},${base.y - dx * 7} Z`} style={{ fill: color, opacity }} />;
}

export const LineEdgeComponent = memo(LineEdgeView);
