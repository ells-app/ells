"use client";

import { getViewportForBounds, useReactFlow, useStoreApi } from "@xyflow/react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { drawnBounds, FIT_MARGIN } from "@/lib/fit";

export type Drawn = { nodes: Parameters<typeof drawnBounds>[0]; lines: Parameters<typeof drawnBounds>[1] };

/** Keeps a ref on what is drawn now. */
export function useDrawn(ref: RefObject<Drawn>, nodes: Drawn["nodes"], lines: Drawn["lines"]) {
  useEffect(() => {
    ref.current = { nodes, lines };
  });
}

export const useDrawnRef = () => useRef<Drawn>({ nodes: [], lines: [] });

/** Frames stations, lines and badges. The function stays the same while the graph changes, so timers may hold it. */
export function useFitAll(drawn: RefObject<Drawn>) {
  const rf = useReactFlow();
  const store = useStoreApi();
  // Made once: rf, the store and the ref never change.
  const [fit] = useState(() => (zoom: { minZoom: number; maxZoom: number }) => {
    const bounds = drawnBounds(drawn.current.nodes, drawn.current.lines);
    const { width, height } = store.getState();
    if (!bounds || !width || !height) return;
    const margin = `${FIT_MARGIN}px` as const;
    // The bottom keeps more: the zoom buttons and "말로 고치기" float over it.
    const padding = { top: margin, left: margin, right: margin, bottom: `${FIT_MARGIN * 2}px` as const };
    void rf.setViewport(getViewportForBounds(bounds, width, height, zoom.minZoom, zoom.maxZoom, padding));
  });
  return fit;
}
