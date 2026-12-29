import type { GraphBody } from "@/lib/convert";
import { MAX_DOTS, picture } from "@/lib/startScreen";

/** The graph as one row of stations on a line, painted by section. */
export function LinePicture({ graph }: { graph: Pick<GraphBody, "nodes" | "edges"> }) {
  const colors = picture(graph);
  const gap = 20;
  return (
    <svg aria-hidden preserveAspectRatio="xMinYMid meet" viewBox={`0 0 ${gap * MAX_DOTS} 16`} className="h-4 w-full" data-testid="line-picture">
      {colors.slice(1).map((color, i) => <line key={i} x1={gap * i + 10} y1="8" x2={gap * (i + 1) + 10} y2="8" stroke={color} strokeWidth="3" />)}
      {colors.map((color, i) => <circle key={i} cx={gap * i + 10} cy="8" r="4.5" fill="var(--color-surface)" stroke={color} strokeWidth="2.5" />)}
    </svg>
  );
}
