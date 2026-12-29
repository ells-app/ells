import { apiToFlow, type GraphRecord } from "@/lib/convert";
import { lineOrder } from "@/lib/strip";
import { shortName } from "@/lib/versionDiff";

const COLOR: Record<string, [dot: string, line: string]> = {
  input: ["border-line-1", "bg-line-1"],
  output: ["border-line-3", "bg-line-3"],
  other: ["border-line-2", "bg-line-2"],
};

/** A version as a small line of its stations; the ones the other version does not have are drawn strong. */
export function VersionLine({ graph, other }: { graph: GraphRecord; other: GraphRecord }) {
  const known = new Set((other.nodes ?? []).map((n) => n.id));
  const { edges } = apiToFlow(graph);
  const stations = lineOrder(graph.nodes ?? [], edges);
  return (
    <ol className="flex overflow-x-auto" data-testid="version-line">
      {stations.map((n, i) => {
        const [dot, line] = COLOR[n.type ?? ""] ?? COLOR.other;
        const own = !known.has(n.id);
        return (
          <li key={n.id} className="relative flex min-w-14 flex-1 flex-col items-center gap-1" data-own={own || undefined} title={n.label || n.id}>
            <span className="relative flex h-5 w-full items-center justify-center">
              {i > 0 && <span className={`absolute right-1/2 h-1 w-full ${line}`} />}
              <span className={`relative z-10 rounded-full bg-surface ${dot} ${own ? "size-[18px] border-4" : "size-3.5 border-[3px]"}`} />
            </span>
            <span className={`px-0.5 text-center text-[11px] leading-tight ${own ? "font-black text-ink" : "text-dim"}`}>{shortName(n)}</span>
          </li>
        );
      })}
    </ol>
  );
}
