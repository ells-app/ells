"use client";

import "@xyflow/react/dist/style.css";
import { Background, BackgroundVariant, Controls, ReactFlow, ReactFlowProvider, useStore, type Node, type NodeChange, type NodeProps } from "@xyflow/react";
import { memo, useMemo, useState } from "react";
import { KIND_NAMES, nodeSubtitle } from "@/lib/catalog";
import type { AgentEdge, AgentNode } from "@/lib/convert";
import { STATUS_LABEL, type NodeStatus } from "@/lib/runEvents";
import type { StationView } from "@/lib/map";
import { FIT_VIEW_OPTIONS, MIN_ZOOM, zoomClass } from "@/lib/zoom";
import { whoRuns } from "@/lib/who";
import { LabelScale } from "./LabelScale";
import { LineEdgeComponent } from "./edges";
import { StationNames } from "./StationNames";
import { Station, stationState } from "./Station";
import { useSubwayMap } from "./useSubwayMap";
import { ko } from "../copy/ko";

export type HistoryNodeData = {
  group?: string;
  label: string;
  kind: string;
  config: Record<string, unknown>;
  status: NodeStatus;
  /** How many times the node ran in this run (loops make it more than 1). */
  passes: number;
  /** One line about what a finished eval, promote or train node ended with. */
  result: string | null;
};
type HistoryNodeType = Node<HistoryNodeData, "history">;

function HistoryNodeView({ id, data, selected }: NodeProps<Node<HistoryNodeData & { view: StationView }, "history">>) {
  const detail = whoRuns(data.kind, data.config);
  const ran = data.status !== "pending";
  return (
    <div data-testid={`hnode-${id}`} data-status={data.status} data-side={data.view.side}>
      <Station kind={data.kind} label={data.label} color={data.view.color} side={data.view.side} terminal={data.view.terminal}
        state={stationState(data.status, true)} selected={Boolean(selected)} connectable={false} hasInput={data.kind !== "dataset"}>
        {data.result ? (
          <div className="truncate text-xs font-bold" data-testid={`node-result-${id}`}>{data.result}</div>
        ) : ran ? (
          <div className="truncate text-xs text-dim">{STATUS_LABEL[data.status]}{data.passes > 1 && ko.historyCanvas.historyNodeView(data.passes)}</div>
        ) : (
          detail && <div className="node-detail truncate text-xs text-dim" title={`${KIND_NAMES[data.kind] ?? data.kind}: ${nodeSubtitle(data.kind, data.config)}`}>{detail}</div>
        )}
      </Station>
    </div>
  );
}

// Module level: stable identities (React Flow rule).
const nodeTypes = { history: memo(HistoryNodeView) };
const edgeTypes = { handoff: LineEdgeComponent, loop: LineEdgeComponent, parallel: LineEdgeComponent };
const PRO_OPTIONS = { hideAttribution: true };

type Props = {
  nodes: AgentNode[];
  edges: AgentEdge[];
  status: Record<string, NodeStatus>;
  passes: Record<string, number>;
  results: Record<string, string | null>;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
};

function Inner({ nodes, edges, status, passes, results, selectedId, onSelect }: Props) {
  // What React Flow measured (the height differs with title and result).
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
  const onNodesChange = (changes: NodeChange<HistoryNodeType>[]) => {
    const next: Record<string, { width: number; height: number }> = {};
    for (const c of changes) if (c.type === "dimensions" && c.dimensions) next[c.id] = c.dimensions;
    if (Object.keys(next).length) setSizes((cur) => ({ ...cur, ...next }));
  };
  const flowNodes = useMemo<HistoryNodeType[]>(
    () =>
      nodes.map((n) => ({
        id: n.id,
        type: "history",
        position: n.position,
        selected: n.id === selectedId,
        draggable: false,
        measured: sizes[n.id],
        data: {
          label: n.data.label,
          kind: n.data.kind,
          config: n.data.config,
          status: status[n.id] ?? "pending",
          group: n.data.group,
          passes: passes[n.id] ?? 0,
          result: status[n.id] === "completed" || status[n.id] === "reused" ? (results[n.id] ?? null) : null,
        },
      })),
    [nodes, status, passes, results, selectedId, sizes],
  );
  const plainEdges = useMemo(() => edges.map((e) => ({ ...e, selected: false })), [edges]);
  const map = useSubwayMap(flowNodes, plainEdges);
  const far = useStore((s) => zoomClass(s.transform[2]));

  return (
    <ReactFlow
      nodes={map.nodes}
      edges={map.edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodesChange={onNodesChange}
      nodesDraggable={false}
      nodesConnectable={false}
      edgesFocusable={false}
      onNodeClick={(_, n) => n.type === "history" && onSelect(n.id)}
      onPaneClick={() => onSelect(null)}
      colorMode="light"
      fitView
      fitViewOptions={FIT_VIEW_OPTIONS}
      minZoom={MIN_ZOOM}
      className={far}
      proOptions={PRO_OPTIONS}
    >
      <Background variant={BackgroundVariant.Dots} gap={24} size={2.6} color="var(--color-grid)" />
      <LabelScale />
      <StationNames />
      <Controls showInteractive={false} fitViewOptions={FIT_VIEW_OPTIONS} />
    </ReactFlow>
  );
}

/** The graph of one recorded run, read-only: node states come from the run's records. */
export function HistoryCanvas(props: Props) {
  return (
    <ReactFlowProvider>
      <Inner {...props} />
    </ReactFlowProvider>
  );
}
