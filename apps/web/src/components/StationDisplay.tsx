"use client";

import type { AgentNode } from "@/lib/convert";
import { useGraphStore } from "@/store/graphStore";
import { ko } from "../copy/ko";

/** How this station is shown (never read by a run): its one-line memo. */
export function StationMemo({ node }: { node: AgentNode }) {
  const patch = useGraphStore((s) => s.patchNodeUi);
  return (
    <label className="mt-5 block text-[13px] font-bold">{ko.stationDisplay.stationMemo}<input className="field mt-1 font-normal" value={node.data.ui?.memo ?? ""} placeholder={ko.stationDisplay.stationMemoPlaceholder} data-testid="node-memo"
        onChange={(e) => patch(node.id, { memo: e.target.value })} />
    </label>
  );
}
