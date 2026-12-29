"use client";

import { useStore, type Node, type NodeProps } from "@xyflow/react";
import { memo } from "react";
import { fmtMb } from "@/lib/format";
import { cardLevel } from "@/lib/cards";
import { useViewStore } from "@/store/viewStore";
import { zoomLevel } from "@/lib/zoom";
import { aboutNode, needs, whoRuns } from "@/lib/who";
import { resultLine } from "@/lib/resultLine";
import { placeholderParts } from "@/lib/names";
import { STAGE_KINDS, type AgentNodeData } from "@/lib/convert";
import type { StationView } from "@/lib/map";
import { attemptLabel, STATUS_LABEL, type NodeStatus } from "@/lib/runEvents";
import { useGraphStore } from "@/store/graphStore";
import { useLinkStore } from "@/store/linkStore";
import { connectError } from "@/lib/connect";
import { useRunStore } from "@/store/runStore";
import { Station, stationState } from "./Station";
import { useQuiet } from "@/components/useQuiet";
import { ko } from "../copy/ko";

export type StationNodeData = AgentNodeData & { view: StationView };

/** What the card says while its station is working. */
const runningText = (kind: string, iteration: number) => (kind === "session" ? ko.agentNode.runningText(iteration + 1) : ko.agentNode.runningText2);

// Memoised: React Flow re-renders every node on any graph change otherwise.
// One component for every engine node type; it switches on data.kind.
function AgentNodeView({ id, data, selected, isConnectable }: NodeProps<Node<StationNodeData, "agent">>) {
  // Selectors return existing objects/primitives, so this node re-renders only when its own state changes.
  const found = useGraphStore((s) => s.nodeIssues[id]);
  const quiet = useQuiet(found, id);
  const issue = quiet ? undefined : found;
  const hasRun = useRunStore((s) => s.run !== null);
  const runNode = useRunStore((s) => s.run?.nodes[id]);
  const status: NodeStatus = runNode?.status ?? "pending";
  const attempt = attemptLabel(runNode);
  const result = useRunStore((s) => (status === "completed" ? resultLine(data.kind, s.nodeRuns, id) : null));
  const teaching = useGraphStore((s) => s.nodes.some((n) => n.data.kind === "session" && n.data.config.runner === "ollama"));
  const detail = whoRuns(data.kind, data.config, teaching);
  const state = stationState(status, hasRun);
  const zoomed = useStore((s) => zoomLevel(s.transform[2])); // a string: re-renders only when a threshold is crossed
  const detailLevel = useStore((s) => cardLevel(s.transform[2]));
  const memo = data.ui?.memo?.trim();
  const role = typeof data.config.role === "string" ? data.config.role.trim() : "";
  // While a line is being drawn, the cards that may take it show a darker border.
  const dragged = useStore((s) => (s.connection.inProgress ? s.connection.fromNode.id : null));
  const armed = useLinkStore((s) => s.linking?.from ?? null);
  const from = dragged ?? armed;
  const droppable = useGraphStore((s) => from !== null && connectError(s.nodes, s.edges, from, id) === null);
  const progress = status === "running" && runNode?.note && STAGE_KINDS.includes(data.kind) ? runNode.note : null;

  const warning = issue && (
    <span className="chip node-detail border border-ink font-bold text-ink" data-testid={`warn-${id}`} title={issue === "error" ? ko.agentNode.agentNodeViewTitle : ko.agentNode.agentNodeViewTitle2}>
      △ {needs(data.kind, data.config) ?? (issue === "error" ? ko.agentNode.agentNodeView : ko.agentNode.agentNodeView2)}
    </span>
  );

  return (
    <div data-testid={`node-${id}`} data-ghost={data.ghost} data-status={status} data-side={data.view.side}>
      <Station
        kind={data.kind}
        label={data.label}
        color={data.view.color}
        side={data.view.side}
        terminal={data.view.terminal}
        state={state}
        selected={Boolean(selected)}
        connectable={isConnectable}
        hasInput={data.kind !== "dataset"}
        ghost={data.ghost}
        level={zoomed}
        pinned={data.ui?.pinned}
        card={data.view.card ? {
          level: detailLevel,
          onAdd: data.ghost ? undefined : () => useViewStore.getState().requestAdd(id),
          who: detail,
          memo,
          about: role
            ? placeholderParts(role, data.view.aliases).map((part, i) => (typeof part === "string" ? part : <span key={i} className="rounded bg-tint-pass text-on-tint-pass px-1" data-testid="card-placeholder">{part.name}</span>))
            : memo || aboutNode(data.kind, data.config),
          receives: data.view.receives,
          droppable,
          onLink: (at) => useLinkStore.getState().start(id, at),
          warning,
          need: issue ? needs(data.kind, data.config) ?? undefined : undefined,
          sends: data.view.sends,
          progress: status === "running" ? progress ?? runningText(data.kind, runNode?.iteration ?? 0)
            : hasRun && status !== "pending" ? (status === "failed" && runNode?.error ? `${STATUS_LABEL[status]}: ${runNode.error}` : result ?? STATUS_LABEL[status]) : null,
          running: status === "running",
        } : undefined}
        mark={
          <>
            {data.removable && (
              <span className="ml-1 rounded-full border border-line px-1.5 text-xs font-normal text-dim" title={ko.agentNode.agentNodeViewTitle3} data-testid={`removable-${id}`}>{ko.agentNode.agentNodeViewMark}</span>
            )}
          </>
        }
      >
        {state === "plain" || state === "ahead" ? (
          <>
            {/* On the map only a memo goes under the name; who runs a station is told on its card. */}
            {memo && <div className="node-detail truncate text-xs text-dim" title={memo}>{memo}</div>}
            {warning}
          </>
        ) : (
          <div className="truncate text-xs text-dim" title={runNode?.error ?? runNode?.note} data-testid={`node-status-${id}`}>
            {state === "failed" && runNode?.error ? (
              <span className="text-ink">{STATUS_LABEL[status]}: {runNode.error}</span>
            ) : result ? (
              <span className="font-bold text-ink" data-testid={`node-result-${id}`}>{result}</span>
            ) : progress ? (
              <span data-testid={`node-progress-${id}`}>{progress}</span>
            ) : (
              <>
                {STATUS_LABEL[status]}
                {attempt && `, ${attempt}`}
                {runNode?.sizeMb ? <span data-testid={`node-size-${id}`} title={ko.agentNode.agentNodeViewTitle4}>, {fmtMb(runNode.sizeMb)}</span> : null}
              </>
            )}
          </div>
        )}
      </Station>
    </div>
  );
}

export const AgentNodeComponent = memo(AgentNodeView);
