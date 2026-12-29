/** Joining two stations without hitting a dot: press the dot then a card, or drop the line anywhere on a card. */
import { create } from "zustand";
import { useGraphStore } from "./graphStore";

type Linking = { from: string; x: number; y: number };

type LinkState = {
  /** Set after an outgoing dot was pressed: the next card pressed gets the line. x, y = where it was pressed (screen). */
  linking: Linking | null;
  start: (from: string, at: { x: number; y: number }) => void;
  cancel: () => void;
  /** A card was pressed. Pressing the card the line starts at only cancels. */
  finish: (target: string) => void;
};

/** Draws the line if it may be drawn (the graph store says why not). */
export function link(source: string, target: string): void {
  if (source !== target) useGraphStore.getState().onConnect({ source, target, sourceHandle: null, targetHandle: null });
}

/** The station whose card (or dot) is under an element, if any. */
export const stationAt = (element: Element | null): string | null => element?.closest(".react-flow__node")?.getAttribute("data-id") ?? null;

export const useLinkStore = create<LinkState>((set, get) => ({
  linking: null,
  start: (from, at) => set({ linking: { from, ...at } }),
  cancel: () => set({ linking: null }),
  finish: (target) => {
    const from = get().linking?.from;
    set({ linking: null });
    if (from) link(from, target);
  },
}));

/** Stations no line touches; with two or more the canvas says how to join them. */
export const unlinkedCount = (nodes: { id: string }[], edges: { source: string; target: string }[]): number => {
  const touched = new Set(edges.flatMap((e) => [e.source, e.target]));
  return nodes.filter((n) => !touched.has(n.id)).length;
};
