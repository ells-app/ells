"use client";

import { useStoreApi } from "@xyflow/react";
import { useEffect } from "react";
import { crowdedNames, type NameBox } from "@/lib/crowding";
import { lineOrder } from "@/lib/strip";

/** The part of the label that has words in it: the label box itself is much wider than a short name. */
function wordsBox(id: string, label: Element): NameBox | null {
  const box = { id, left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
  const range = document.createRange();
  for (const child of label.children) {
    if (getComputedStyle(child).visibility === "hidden") continue; // a memo left out at this zoom
    range.selectNodeContents(child);
    const words = range.getBoundingClientRect();
    const own = child.getBoundingClientRect(); // cut-off words reach past their line
    if (!words.width || !own.width) continue;
    box.left = Math.min(box.left, Math.max(words.left, own.left));
    box.right = Math.max(box.right, Math.min(words.right, own.right));
    box.top = Math.min(box.top, own.top);
    box.bottom = Math.max(box.bottom, own.bottom);
  }
  return box.left < box.right ? box : null;
}

/**
 * Marks the station names that would overlap others (`data-crowded`; the stylesheet shows them again on hover). It reads
 * the drawn names, so it runs after anything on the canvas changes. The picked and working stations (`data-keep`) and the
 * two ends of the line always keep theirs. Draws nothing.
 */
export function StationNames() {
  const store = useStoreApi();
  useEffect(() => {
    let frame = 0;
    let watch: MutationObserver | undefined;
    const mark = (pane: Element) => {
      frame = 0;
      const { nodes, edges } = store.getState();
      const order = lineOrder(nodes, edges as { source: string; target: string; data?: { kind: string } }[]).map((n) => n.id);
      const keep = new Set([order[0], order[order.length - 1]]);
      const labels = new Map<string, Element>();
      for (const node of pane.querySelectorAll<HTMLElement>(".react-flow__node")) {
        const label = node.querySelector(".station-label");
        if (!label || !node.dataset.id) continue;
        label.removeAttribute("data-crowded");
        labels.set(node.dataset.id, label);
        if (label.hasAttribute("data-keep")) keep.add(node.dataset.id);
      }
      const boxes = order.flatMap((id) => {
        const label = labels.get(id);
        return (label && wordsBox(id, label)) || [];
      });
      for (const id of crowdedNames(boxes, keep)) labels.get(id)?.setAttribute("data-crowded", "");
    };
    // The pane appears after the first commit.
    const start = () => {
      const pane = store.getState().domNode;
      if (!pane) {
        frame = requestAnimationFrame(start);
        return;
      }
      const later = () => {
        frame ||= requestAnimationFrame(() => mark(pane));
      };
      // data-crowded is not in the list, so marking does not call itself again.
      watch = new MutationObserver(later);
      watch.observe(pane, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["style", "class", "data-keep"] });
      void document.fonts.ready.then(later);
      frame = 0;
      later();
    };
    start();
    return () => {
      watch?.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [store]);
  return null;
}
