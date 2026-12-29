/** How the editor shows the graph (not part of the graph): which view, and how dragging helps. Kept in the browser. */
import { create } from "zustand";

/** "free" = the editor's cards; "map" = the automatic subway map, to look at only. */
export type CanvasView = "free" | "map";
type Prefs = { view: CanvasView; align: boolean; grid: boolean };

const KEY = "agentloom.view";
const DEFAULTS: Prefs = { view: "free", align: true, grid: false };

type ViewState = Prefs & {
  restore: () => void;
  set: (patch: Partial<Prefs>) => void;
  /** The station opened wide, if any (not kept across reloads). */
  editing: string | null;
  open: (id: string | null) => void;
  /** The card whose "+" was pressed; the canvas opens its list of stations for it. */
  addFrom: string | null;
  requestAdd: (id: string | null) => void;
  /** Why the last action did nothing, shown over the canvas. */
  notice: string | null;
  say: (notice: string | null) => void;
  /** The loaded graph (its load token) for which the empty canvas was asked for instead of the start screen. */
  blankFor: number | null;
  /** Just-added stations and lines still being worked on: their warnings wait. */
  fresh: string[];
};

export const useViewStore = create<ViewState>((set, get) => ({
  ...DEFAULTS,
  editing: null,
  open: (editing) => set({ editing }),
  addFrom: null,
  requestAdd: (addFrom) => set({ addFrom }),
  notice: null,
  say: (notice) => set({ notice }),
  blankFor: null,
  fresh: [],
  restore() {
    try {
      set({ ...DEFAULTS, ...(JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Partial<Prefs>) });
    } catch {
      set(DEFAULTS);
    }
  },
  set(patch) {
    set(patch);
    const { view, align, grid } = get();
    if (typeof window !== "undefined") window.localStorage.setItem(KEY, JSON.stringify({ view, align, grid }));
  },
}));
