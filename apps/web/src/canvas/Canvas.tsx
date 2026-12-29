"use client";

import "@xyflow/react/dist/style.css";
import { Background, BackgroundVariant, ReactFlow, ReactFlowProvider, useStore, useReactFlow, ViewportPortal, type NodeChange, type OnConnectEnd } from "@xyflow/react";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { previewElements } from "@/lib/editPreview";
import { useEditStore } from "@/store/editStore";
import { CARD } from "@/lib/cards";
import { placeCards } from "@/lib/cardPlaces";
import { StartScreen } from "@/components/StartScreen";
import { useStartScreen } from "@/components/useStartScreen";
import { NODE_HEIGHT, NODE_WIDTH, type PaletteEntry } from "@/lib/catalog";
import { autoLayout, type Positions } from "@/lib/layout";
import { snap } from "@/lib/snap";
import { useViewStore } from "@/store/viewStore";
import { freeSpot } from "@/lib/addStation";
import { ADD_MENU, AddStationMenu } from "@/components/AddStationMenu";
import { GraphTitle } from "@/components/TopBar";
import type { AgentNode } from "@/lib/convert";
import { useGraphStore } from "@/store/graphStore";
import { link, stationAt, unlinkedCount, useLinkStore } from "@/store/linkStore";
import { CARD_FIT_OPTIONS, FIT_VIEW_OPTIONS, MIN_ZOOM, zoomClass } from "@/lib/zoom";
import { AgentNodeComponent } from "./AgentNode";
import { LabelScale } from "./LabelScale";
import { LinkHint } from "./LinkHint";
import { LineEdgeComponent } from "./edges";
import { StationNames } from "./StationNames";
import { useSubwayMap } from "./useSubwayMap";
import { CanvasChrome } from "./CanvasChrome";
import { useDrawn, useDrawnRef, useFitAll } from "./useFitAll";
import { ko } from "../copy/ko";

// Declared at module level so the object identities are stable across renders (React Flow perf rule).
const nodeTypes = { agent: AgentNodeComponent };
const edgeTypes = { handoff: LineEdgeComponent, loop: LineEdgeComponent, parallel: LineEdgeComponent };
const DELETE_KEYS = ["Delete"];
const PRO_OPTIONS = { hideAttribution: true };

function CanvasInner() {
  // Selectors per field: never subscribe to the whole store here.
  const nodes = useGraphStore((s) => s.nodes);
  const edges = useGraphStore((s) => s.edges);
  const onNodesChange = useGraphStore((s) => s.onNodesChange);
  const onEdgesChange = useGraphStore((s) => s.onEdgesChange);
  const onConnect = useGraphStore((s) => s.onConnect);
  const addStation = useGraphStore((s) => s.addStation);
  const preview = useEditStore((s) => s.preview);
  // While a proposal is shown the canvas is read-only and draws the change on top of the real graph.
  // Nodes that only exist in the preview are not in the store, so their measured size is kept here (React Flow needs it to draw their edges).
  const [ghostSize, setGhostSize] = useState<Record<string, { width: number; height: number }>>({});
  const real = useMemo(() => (preview?.ok && preview.graph ? previewElements(nodes, edges, preview, ghostSize) : { nodes, edges }), [preview, nodes, edges, ghostSize]);

  const view = useViewStore((s) => s.view);
  const map_ = view === "map"; // the automatic subway map: to look at only
  const align = useViewStore((s) => s.align);
  const grid = useViewStore((s) => s.grid);
  const setView = useViewStore((s) => s.set);
  const restore = useViewStore((s) => s.restore);
  const openStation = useViewStore((s) => s.open);
  const editing = useViewStore((s) => s.editing !== null);
  useEffect(() => restore(), [restore]);
  const patchNodeUi = useGraphStore((s) => s.patchNodeUi);
  const arrange = useGraphStore((s) => s.arrange);
  const ensureCards = useGraphStore((s) => s.ensureCards);
  const rf = useReactFlow();
  const onScreen = useDrawnRef();
  const fitAll = useFitAll(onScreen);
  const box = useRef<HTMLDivElement>(null);
  const screenSize = () => ({ width: box.current?.clientWidth || 1100, height: box.current?.clientHeight || 640 });

  // A graph from before cards is arranged once before it is shown.
  const unplaced = nodes.some((n) => !n.data.ui?.card_pos);
  useEffect(() => {
    if (!unplaced) return;
    let stale = false;
    const { nodes, edges } = useGraphStore.getState();
    void autoLayout(nodes, edges, screenSize()).then((auto) => {
      if (stale) return;
      ensureCards(placeCards(nodes, auto));
      setTimeout(() => fitAll(CARD_FIT_OPTIONS), 80);
    });
    return () => {
      stale = true;
    };
  }, [unplaced, ensureCards, fitAll]);
  // A graph that already had its places is framed once, lines included.
  const [opened] = useState(() => !unplaced);
  useEffect(() => {
    if (!opened) return;
    const timer = setTimeout(() => fitAll(map_ ? FIT_VIEW_OPTIONS : CARD_FIT_OPTIONS), 80);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the canvas opens
  }, []);

  // The map's layout depends on who is connected to whom, not on where anything is.
  const shape = JSON.stringify([real.nodes.map((n) => [n.id, n.data.group]), real.edges.map((e) => [e.source, e.target, e.data?.kind])]);
  const latest = useRef(real);
  useEffect(() => {
    latest.current = real;
  });
  const [auto, setAuto] = useState<{ shape: string; positions: Positions } | null>(null);
  useEffect(() => {
    if (!map_) return;
    let stale = false;
    void autoLayout(latest.current.nodes, latest.current.edges).then((positions) => {
      if (stale) return;
      setAuto({ shape, positions });
      setTimeout(() => fitAll(FIT_VIEW_OPTIONS), 80);
    });
    return () => {
      stale = true;
    };
  }, [map_, shape, fitAll]);

  // Where each view draws a node. The same source node gives the same object back, so unchanged stations are not redrawn.
  const [drawn] = useState(() => new WeakMap<AgentNode, { at: string; out: AgentNode }>());
  const shown = useMemo(() => {
    const places = real.nodes.flatMap((n) => (n.data.ui?.card_pos ? [{ id: n.id, position: n.data.ui.card_pos }] : []));
    return {
      edges: real.edges,
      nodes: real.nodes.map((n) => {
        // A node only a proposal has so far gets a free place beside the others.
        const position = map_ ? n.data.ui?.map_pos ?? auto?.positions[n.id] ?? n.position : n.data.ui?.card_pos ?? freeSpot(places);
        const at = `${map_} ${position.x} ${position.y}`;
        const hit = drawn.get(n);
        if (hit?.at === at) return hit.out;
        const out = map_ ? { ...n, position, measured: { width: NODE_WIDTH, height: NODE_HEIGHT } } : { ...n, position, measured: CARD };
        drawn.set(n, { at, out });
        return out;
      }),
    };
  }, [map_, auto, real, drawn]);
  const locked = Boolean(preview?.ok);
  // A line waiting for its other end is given up when the canvas stops taking lines, and when it goes away.
  useEffect(() => () => useLinkStore.getState().cancel(), [locked, map_]);
  const selectItem = useGraphStore((s) => s.selectItem);
  const pickEdge = useCallback((id: string) => selectItem({ edgeId: id }), [selectItem]);
  // Stations and lines are drawn from the graph.
  const map = useSubwayMap(shown.nodes, shown.edges, locked || map_ ? undefined : pickEdge, !map_);
  useDrawn(onScreen, map.nodes, map.edges);
  const [guide, setGuide] = useState<{ x?: number; y?: number }>({});
  const snapped = useRef<Record<string, { x: number; y: number }>>({});
  const onNodesChangeOrGhost = (changes: NodeChange<AgentNode>[]) => {
    const known = new Set(nodes.map((n) => n.id));
    const sizes: Record<string, { width: number; height: number }> = {};
    const rest: NodeChange<AgentNode>[] = [];
    for (const c of changes) {
      if (c.type === "dimensions" && !known.has(c.id)) {
        if (c.dimensions) sizes[c.id] = c.dimensions;
      } else if (c.type === "position") {
        if (map_ || !c.position) continue;
        // Line a single dragged card up with the others; the last snapped place is what a drop keeps.
        let position = c.position;
        if (c.dragging) {
          const others = shown.nodes.filter((n) => n.id !== c.id && !n.selected).map((n) => n.position);
          const result = snap(position, others, { align, grid });
          position = snapped.current[c.id] = result.position;
          setGuide(result.guide);
        } else if (snapped.current[c.id]) {
          position = snapped.current[c.id];
          delete snapped.current[c.id];
          setGuide({});
        }
        patchNodeUi(c.id, { card_pos: position });
      } else rest.push(c);
    }
    if (Object.keys(sizes).length) setGhostSize((cur) => ({ ...cur, ...sizes }));
    if (rest.length) onNodesChange(rest);
  };

  const far = useStore((s) => zoomClass(s.transform[2])); // a string: re-renders only when the threshold is crossed
  // Adding a station: the list opens at a point of the canvas; `flow` is where the card will land.
  const [adding, setAdding] = useState<{ left: number; top: number; flow: { x: number; y: number }; from?: string } | null>(null);
  // The toolbar's button continues the line: beside the card furthest along.
  const rightmost = () => [...shown.nodes].sort((a, b) => b.position.x - a.position.x || a.position.y - b.position.y)[0]?.id;
  /** `client` = where the pointer was (screen px); without it the list opens in the middle of the canvas. */
  const openAdd = (client?: { x: number; y: number }, from?: string) => {
    useViewStore.setState({ blankFor: useGraphStore.getState().loadToken }); // the start screen is left behind
    const rect = box.current!.getBoundingClientRect();
    const at = client ?? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    const p = rf.screenToFlowPosition(at);
    const flow = client && !from
      ? { x: Math.round(p.x - CARD.width / 2), y: Math.round(p.y - CARD.height / 2) }
      : freeSpot(shown.nodes, from ?? rightmost());
    const clamp = (v: number, max: number) => Math.max(8, Math.min(v, max - 8));
    setAdding({
      left: clamp(at.x - rect.left - (client ? 0 : ADD_MENU.width / 2), rect.width - ADD_MENU.width),
      top: clamp(at.y - rect.top - (client ? 0 : ADD_MENU.height / 2), rect.height - ADD_MENU.height),
      flow,
      from,
    });
  };
  const addFrom = useViewStore((s) => s.addFrom);
  useEffect(() => {
    if (!addFrom) return;
    useViewStore.getState().requestAdd(null);
    const node = useGraphStore.getState().nodes.find((n) => n.id === addFrom);
    if (!node?.data.ui?.card_pos || locked || map_) return;
    // Beside the card whose "+" was pressed.
    openAdd(rf.flowToScreenPosition({ x: node.data.ui.card_pos.x + CARD.width + 24, y: node.data.ui.card_pos.y }), addFrom);
  });
  const notice = useViewStore((s) => s.notice);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => useViewStore.getState().say(null), 7000);
    return () => clearTimeout(timer);
  }, [notice]);
  const pick = (entry: PaletteEntry) => {
    if (!adding) return;
    addStation(entry, adding.flow, adding.from);
    setAdding(null);
    // Bring the new card into view when it landed outside of it.
    const corner = rf.flowToScreenPosition({ x: adding.flow.x + CARD.width, y: adding.flow.y + CARD.height });
    const start = rf.flowToScreenPosition(adding.flow);
    const rect = box.current!.getBoundingClientRect();
    if (start.x < rect.left || start.y < rect.top || corner.x > rect.right || corner.y > rect.bottom || nodes.length === 0) setTimeout(() => fitAll(CARD_FIT_OPTIONS), 80);
  };
  const onPaneClick = (e: ReactMouseEvent) => {
    if (useLinkStore.getState().linking) return useLinkStore.getState().cancel();
    if (e.detail === 2 && !locked && !map_) openAdd({ x: e.clientX, y: e.clientY });
  };
  // A line pulled out of a station: dropped anywhere on a card it joins the two, on empty canvas it asks what should be there.
  const onConnectEnd: OnConnectEnd = (e, state) => {
    if (locked || map_ || state.isValid || !state.fromNode || state.fromHandle?.type !== "source") return;
    if (!("clientX" in e)) return;
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const target = stationAt(under);
    if (target) return link(state.fromNode.id, target);
    if (under?.classList.contains("react-flow__pane")) openAdd({ x: e.clientX, y: e.clientY }, state.fromNode.id);
  };

  const starting = useStartScreen();
  const pinned = nodes.filter((n) => n.data.ui?.pinned).length;
  const tidy = async () => {
    const loose = nodes.map((n) => (n.data.ui?.pinned ? n : { ...n, data: { ...n.data, ui: { ...n.data.ui, card_pos: undefined } } }));
    arrange(placeCards(loose, await autoLayout(nodes, edges, screenSize())));
    setTimeout(() => fitAll(CARD_FIT_OPTIONS), 80);
  };
  const show = (next: "free" | "map") => {
    setView({ view: next });
    if (next === "free") setTimeout(() => fitAll(CARD_FIT_OPTIONS), 80); // the map fits when its places arrive
  };

  return (
    <div className="flex h-full w-full flex-col">
      <GraphTitle>
        {!starting && <>
        {!map_ && <button type="button" className="btn-secondary" data-testid="add-station" disabled={locked} onClick={() => openAdd()}>{ko.canvas.canvasInner}</button>}
        <div className="segmented" role="group" aria-label={ko.canvas.canvasInnerAriaLabel}>
          <button type="button" aria-pressed={view === "free"} data-testid="view-free" onClick={() => show("free")}>{ko.canvas.canvasInner2}</button>
          <button type="button" aria-pressed={view === "map"} data-testid="view-map" onClick={() => show("map")}>{ko.canvas.canvasInner3}</button>
        </div>
        {!map_ && (
          <button type="button" className="btn-secondary" data-testid="tidy" disabled={locked || !nodes.length} onClick={() => void tidy()}>
            {pinned ? ko.canvas.canvasInner4(pinned) : ko.canvas.canvasInner5}
          </button>
        )}
        </>}
      </GraphTitle>
      <div ref={box} className="relative min-h-0 flex-1">
      {notice && (
        <p role="alert" data-testid="notice" className="absolute left-1/2 top-3 z-30 w-max max-w-[80%] -translate-x-1/2 rounded-panel border border-ink bg-surface px-4 py-2 text-sm">{notice}</p>
      )}
      {/* Cards without a place yet would be drawn on top of each other. */}
      <ReactFlow
        style={{ visibility: !map_ && unplaced ? "hidden" : undefined }}
        nodes={map.nodes}
        edges={map.edges}
        nodesDraggable={!locked && !map_}
        nodesConnectable={!locked && !map_}
        edgesFocusable={!locked && !map_}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChangeOrGhost}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onConnectEnd={onConnectEnd}
        onPaneClick={onPaneClick}
        connectOnClick={false}
        onNodeClick={(_, n) => useLinkStore.getState().linking && useLinkStore.getState().finish(n.id)}
        onEdgeClick={() => useLinkStore.getState().cancel()}
        deleteKeyCode={locked || editing || map_ ? null : DELETE_KEYS}
        zoomOnDoubleClick={false}
        onNodeDoubleClick={(_, n) => !locked && !map_ && n.type === "agent" && openStation(n.id)}
        colorMode="light"
        fitView
        fitViewOptions={map_ ? FIT_VIEW_OPTIONS : CARD_FIT_OPTIONS}
        minZoom={MIN_ZOOM}
        className={far}
        proOptions={PRO_OPTIONS}
      >
        <Background variant={BackgroundVariant.Dots} gap={24} size={2.6} color="var(--color-grid)" />
        <LabelScale />
        <StationNames />
        <CanvasChrome fit={map_ ? FIT_VIEW_OPTIONS : CARD_FIT_OPTIONS} edges={map.edges} nodes={map.nodes} />
        <ViewportPortal>
          {guide.x !== undefined && <div data-testid="guide-x" className="pointer-events-none absolute border-l border-dashed border-line-3" style={{ left: guide.x, top: -4000, height: 8000 }} />}
          {guide.y !== undefined && <div data-testid="guide-y" className="pointer-events-none absolute border-t border-dashed border-line-3" style={{ top: guide.y, left: -4000, width: 8000 }} />}
        </ViewportPortal>
      </ReactFlow>
      {!map_ && !locked && unlinkedCount(nodes, edges) >= 2 && (
        <p data-testid="unlinked-hint" className="pointer-events-none absolute bottom-16 left-1/2 z-10 w-max max-w-[80%] -translate-x-1/2 rounded-full border border-line bg-surface px-4 py-1.5 text-[13px] text-dim">{ko.canvas.linkHelp}</p>
      )}
      <LinkHint />
      {!nodes.length && !adding && <StartScreen />}
      {adding && <AddStationMenu left={adding.left} top={adding.top} onPick={pick} onClose={() => setAdding(null)} />}
      </div>
    </div>
  );
}

export function Canvas() {
  return (
    <ReactFlowProvider>
      <CanvasInner />
    </ReactFlowProvider>
  );
}
