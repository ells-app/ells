/**
 * Zoom rules of both canvases. "Fit to screen" never goes below FIT_MIN_ZOOM (a bigger graph is panned instead of
 * shrunk until nothing can be read); by hand one can zoom out further, and then the small text is left out.
 */
export const MIN_ZOOM = 0.25;
export const FIT_MIN_ZOOM = 0.6;
export const DETAIL_ZOOM = FIT_MIN_ZOOM; // whatever "fit to screen" shows is shown in full

export const FIT_VIEW_OPTIONS = { minZoom: FIT_MIN_ZOOM, maxZoom: 1, padding: 0.18 };

/** How much a station's words are enlarged on the canvas so that they keep their size on screen at any zoom. */
export const labelScale = (zoom: number): number => 1 / zoom;

export const zoomClass = (zoom: number): string => (zoom < DETAIL_ZOOM ? "zoomed-out" : "");

/** The map (read-only views): station and name, then also the memo line. */
export type ZoomLevel = "far" | "mid";
export const MEMO_ZOOM = 0.8;
export const zoomLevel = (zoom: number): ZoomLevel => (zoom < MEMO_ZOOM ? "far" : "mid");

/** "Fit to screen" of the editor's cards: they stay readable at any size, so the whole graph is shown. */
export const CARD_FIT_OPTIONS = { minZoom: MIN_ZOOM, maxZoom: 1, padding: 0.18 };
