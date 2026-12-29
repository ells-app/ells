"use client";

import { useMemo, useState } from "react";
import { buildMap, type MapEdge, type MapNode, type SubwayMap } from "@/lib/map";

type Cache = WeakMap<object, { key: string; out: unknown }>;

/** Returns the earlier decorated object while neither the source object nor its view changed, so memoised parts stay put. */
function cached<T extends object>(cache: Cache, source: object, key: string, make: () => T): T {
  const hit = cache.get(source);
  if (hit?.key === key) return hit.out as T;
  const out = make();
  cache.set(source, { key, out });
  return out;
}

/**
 * The canvas graph with its map drawing attached: every node gets its station view, every edge its routed line.
 * `onPick` makes condition badges clickable.
 */
export function useSubwayMap<N extends MapNode, E extends MapEdge>(nodes: N[], edges: E[], onPick?: (id: string) => void, cards = false) {
  const [cache] = useState<Cache>(() => new WeakMap());
  return useMemo(() => {
    const map: SubwayMap = buildMap(nodes, edges, cards);
    const stations = nodes.map((n) => {
      const view = map.stations.get(n.id)!;
      return cached(cache, n, `${view.color}|${view.side}|${view.terminal}|${view.card}|${view.receives}|${view.sends}|${JSON.stringify(view.aliases)}`, () => ({ ...n, data: { ...n.data, view } }));
    });
    // Branches are drawn first and loops last: the loop layer lies above the main line.
    const order = { branch: 0, main: 1, loop: 2 } as const;
    const lines = edges
      .map((e) => {
        const view = map.lines.get(e.id);
        return cached(cache, e, view ? `${view.path}|${view.color}|${view.role}|${view.badge?.text}|${view.badge?.x}|${view.badge?.y}` : "", () => ({
          ...e,
          markerEnd: undefined,
          data: { ...e.data, view, onPick },
        }));
      })
      .sort((a, b) => order[a.data.view?.role ?? "main"] - order[b.data.view?.role ?? "main"]);
    return { nodes: stations, edges: lines };
  }, [nodes, edges, onPick, cards, cache]);
}
