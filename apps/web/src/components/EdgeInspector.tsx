"use client";

import type { AgentEdge } from "@/lib/convert";
import { useGraphStore } from "@/store/graphStore";
import { NamedInput } from "./NamedInput";
import { NumberInput, Row, Select, inputCls } from "./ui";
import { particle } from "@/lib/josa";
import { tx } from "../copy";

/** `brief`: condition and repeat count are asked for outside (the right column's card). */
export function EdgeInspector({ edge, brief }: { edge: AgentEdge; brief?: boolean }) {
  const setKind = useGraphStore((s) => s.setEdgeKind);
  const patch = useGraphStore((s) => s.patchEdgeConfig);
  const sourceName = useGraphStore((s) => s.nodes.find((n) => n.id === edge.source)?.data.label || tx.edgeInspector.edgeInspector);
  const targetName = useGraphStore((s) => s.nodes.find((n) => n.id === edge.target)?.data.label || tx.edgeInspector.edgeInspector);

  const id = edge.id;
  const kind = edge.data?.kind === "loop" ? "loop" : edge.data?.kind === "parallel" ? "parallel" : "handoff";
  const cfg = edge.data?.config ?? {};
  const str = (k: string) => (typeof cfg[k] === "string" ? (cfg[k] as string) : "");
  const mode = str("mode") || "full";

  return (
    <div data-testid="edge-inspector">
      <p className="mb-3 text-xs text-dim">
        <span className="text-ink">{sourceName}</span>{tx.edgeInspector.from}<span className="text-ink">{targetName}</span>{particle(targetName, "로/으로")}
      </p>
      <Row label={tx.edgeInspector.edgeInspectorLabel} hint={kind === "loop" ? tx.edgeInspector.edgeInspectorHint : kind === "parallel" ? tx.edgeInspector.edgeInspectorHint2 : tx.edgeInspector.edgeInspectorHint3}>
        <Select value={kind} testId="edge-kind" onChange={(v) => setKind(id, v as "handoff" | "parallel" | "loop")}
          options={[{ value: "handoff", label: tx.edgeInspector.edgeInspectorLabel2 }, { value: "parallel", label: tx.edgeInspector.edgeInspectorLabel3 }, { value: "loop", label: tx.edgeInspector.edgeInspectorLabel4 }]} />
      </Row>
      <Row label={tx.edgeInspector.edgeInspectorLabel5} hint={tx.edgeInspector.edgeInspectorHint4}>
        <NamedInput className={inputCls} value={str("as")} onChange={(v) => patch(id, { as: v.trim() || undefined })} placeholder={sourceName} data-testid="edge-as" />
      </Row>
      <Row label={tx.edgeInspector.edgeInspectorLabel6}>
        <Select value={mode} testId="edge-mode" onChange={(v) => patch(id, { mode: v === "full" ? undefined : v, ...(v === "field" ? {} : { field: undefined }) })}
          options={[
            { value: "full", label: tx.edgeInspector.edgeInspectorLabel7 },
            { value: "field", label: tx.edgeInspector.edgeInspectorLabel8 },
            { value: "file", label: tx.edgeInspector.edgeInspectorLabel9 },
          ]} />
      </Row>
      {mode === "field" && (
        <Row label={tx.edgeInspector.edgeInspectorLabel10}>
          <NamedInput className={inputCls} value={str("field")} onChange={(v) => patch(id, { field: v.trim() || undefined })} placeholder={tx.edgeInspector.edgeInspectorPlaceholder} data-testid="edge-field" />
        </Row>
      )}
      {!brief && <Row label={tx.edgeInspector.edgeInspectorLabel11} hint={tx.edgeInspector.edgeInspectorHint5}>
        <NamedInput className={inputCls} value={str("condition")} onChange={(v) => patch(id, { condition: v.trim() ? v : undefined })} placeholder={tx.edgeInspector.edgeInspectorPlaceholder2} data-testid="edge-condition" />
      </Row>}
      {str("condition").trim() && kind !== "loop" && (
        <label className="mb-3 flex items-start gap-2 text-sm" title={tx.edgeInspector.edgeInspectorTitle}>
          <input type="checkbox" className="mt-1" checked={cfg.required === true} data-testid="edge-required"
            onChange={(e) => patch(id, { required: e.target.checked ? true : undefined })} />
          <span>{tx.edgeInspector.edgeInspector2}<span className="block text-xs text-dim">{tx.edgeInspector.edgeInspector3}</span>
          </span>
        </label>
      )}
      {kind === "loop" && !brief && (
        <Row label={tx.edgeInspector.edgeInspectorLabel12} hint={tx.edgeInspector.edgeInspectorHint6}>
          <NumberInput value={typeof cfg.max_iterations === "number" ? cfg.max_iterations : undefined}
            onChange={(v) => patch(id, { max_iterations: v })} min={1} step={1} testId="edge-max-iterations" />
        </Row>
      )}
    </div>
  );
}
