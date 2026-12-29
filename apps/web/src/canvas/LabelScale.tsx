"use client";

import { useStore } from "@xyflow/react";
import { useEffect } from "react";
import { labelScale } from "@/lib/zoom";

/** Hands the zoom to the station words as a CSS variable, so zooming re-renders no station. Draws nothing. */
export function LabelScale() {
  const pane = useStore((s) => s.domNode);
  const zoom = useStore((s) => s.transform[2]);
  useEffect(() => {
    pane?.style.setProperty("--label-scale", String(labelScale(zoom)));
  }, [pane, zoom]);
  return null;
}
