"use client";

import { useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import type { AgentNode } from "@/lib/convert";
import { defaultModel } from "@/lib/defaults";
import { inputAliases, portLabels } from "@/lib/names";
import { BLANK } from "@/lib/roles";
import { insertAt } from "@/lib/preview";
import { MANUAL, RUN_MODES } from "@/lib/stationCards";
import { useGraphStore } from "@/store/graphStore";
import { useOllamaModels } from "./NodeInspector";
import { ModelPicker } from "./ModelPicker";
import { PromptPreview } from "./PromptPreview";
import { RoleBox, RoleStart, WritingGuide } from "./RoleHelp";
import { SchemaEditor } from "./SchemaEditor";
import { TemplateBox } from "./TemplateBox";
import { NumberInput, Row, Select, TextInput } from "./ui";
import { ko } from "../copy/ko";

const label = "mb-1.5 block text-[13px] font-bold";

/** A session in the station editor: model and how it runs, the role, then what comes back beside what will be sent. */
export function StationSession({ node }: { node: AgentNode }) {
  const id = node.id;
  const cfg = node.data.config;
  const patch = useGraphStore((s) => s.patchNodeConfig);
  const incoming = useGraphStore(
    useShallow((s) => s.edges.filter((e) => e.target === id).map((e) => {
      const source = s.nodes.find((n) => n.id === e.source);
      return `${String(e.data?.config.as || e.source)}\u0000${source?.data.label || e.source}\u0000${source?.data.kind === "dataset" ? "data" : ""}`;
    })),
  );
  const rows = incoming.map((x) => x.split("\u0000")).map(([name, source, data]) => ({ name, source, fromData: data === "data" }));
  const labels = portLabels(rows);
  const aliases = inputAliases(rows);
  const str = (k: string) => (typeof cfg[k] === "string" ? (cfg[k] as string) : "");
  const runner = str("runner") || "claude_code";
  const params = (cfg.params && typeof cfg.params === "object" ? cfg.params : {}) as Record<string, unknown>;
  const setParam = (key: string, value: number | undefined) => {
    const next = { ...params };
    if (value === undefined) delete next[key];
    else next[key] = value;
    patch(id, { params: next });
  };

  const { data: ollama } = useOllamaModels(true);
  const [typing, setTyping] = useState(false);
  // The field editor keeps its own list: it is started again when role help writes the fields.
  const [filled, setFilled] = useState(0);
  const role = useRef<HTMLTextAreaElement>(null);
  const insert = (name: string) => {
    const text = str("role");
    const box = role.current;
    const next = insertAt(text, `{${name}}`, box?.selectionStart ?? text.length, box?.selectionEnd ?? text.length);
    patch(id, { role: next.text });
    requestAnimationFrame(() => {
      box?.focus();
      box?.setSelectionRange(next.caret, next.caret);
    });
  };

  return (
    <>
      <div>
          <span className={label}>{ko.stationSession.stationSession}</span>
          {typing ? (
            <span className="block" onBlur={() => setTyping(false)}>
              <TextInput value={str("model")} onChange={(v) => patch(id, { model: v })} testId="model-input" placeholder={ko.stationSession.stationSessionPlaceholder} />
            </span>
          ) : (
            <ModelPicker runner={runner} model={str("model")} ollama={ollama} testId="model-select" manual
              onChange={(v) => {
                if (v === MANUAL) return setTyping(true);
                const [to, ...model] = v.split("|");
                patch(id, { runner: to, model: model.join("|") });
              }} />
          )}
      </div>

      <label htmlFor="station-role" className={`${label} mt-5`}>{ko.stationSession.stationSession2}</label>
      {!str("role") && (
        <RoleStart node={node} inputs={[...labels].map(([name, shown]) => (aliases.get(shown) === name ? shown : name))}
          onFilled={() => setFilled((n) => n + 1)}
          onPicked={(text) => {
            // Straight to the first blank.
            const at = text.indexOf(BLANK);
            setTimeout(() => {
              role.current?.focus();
              if (at >= 0) role.current?.setSelectionRange(at, at + BLANK.length);
            }, 50);
          }} />
      )}
      {labels.size > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[12.5px] text-dim">{ko.stationSession.stationSession3}</span>
          {[...labels].map(([name, shown]) => {
            // The screen name alone when it stands for this connection; otherwise the input name, which always works.
            const written = aliases.get(shown) === name ? shown : name;
            return (
              <button key={name} type="button" className="min-h-8 rounded-full bg-tint-out text-on-tint-out px-3 text-[13px] hover:brightness-95" data-testid={`role-insert-${name}`}
                onMouseDown={(e) => e.preventDefault()} onClick={() => insert(written)}>
                {`{${written}}`}
              </button>
            );
          })}
        </div>
      )}
      <RoleBox value={str("role")} onChange={(v) => patch(id, { role: v })} boxRef={role} />
      <WritingGuide />

      <details className="mt-3" data-testid="template-fold">
        <summary className="cursor-pointer text-[13px] text-dim hover:text-ink">{ko.stationSession.stationSession6(str("input_template").trim() ? ko.stationSession.stationSession4 : ko.stationSession.stationSession5)}</summary>
        <div className="mt-2">
          <TemplateBox value={str("input_template")} labels={labels} rows={6} onChange={(v) => patch(id, { input_template: v })} />
        </div>
      </details>

      <div className="mt-5 grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] items-start gap-6">
        <div className="min-w-0">
          <span className={label}>{ko.stationSession.stationSession7}</span>
          <p className="mb-2 text-[12.5px] text-dim">
            {str("output_format") === "json" ? ko.stationSession.stationSession8 : ko.stationSession.stationSession9}
          </p>
          <SchemaEditor key={`${id}:${filled}`} compact schema={str("output_format") === "json" ? cfg.output_schema : undefined}
            onChange={(s) => patch(id, { output_schema: s, output_format: s ? "json" : "text" })} />
        </div>
        <PromptPreview node={node} inputs={rows.filter((r, i) => rows.findIndex((o) => o.name === r.name) === i).map((r) => ({ name: r.name, label: labels.get(r.name)!, fromData: r.fromData }))} />
      </div>

      <details className="mt-5">
        <summary className="cursor-pointer text-[13px] text-dim hover:text-ink">{ko.stationSession.stationSession10}</summary>
        <div className="mt-2">
          <Row label={ko.stationSession.stationSessionLabel} hint={ko.stationSession.stationSessionHint}>
            <Select value={runner} testId="runner-select" onChange={(v) => patch(id, { runner: v, model: defaultModel(v) })} options={RUN_MODES} />
          </Row>
          <div className="grid grid-cols-2 gap-3">
            <Row label={ko.stationSession.stationSessionLabel2}>
              <NumberInput value={typeof params.temperature === "number" ? params.temperature : undefined}
                onChange={(v) => setParam("temperature", v)} min={0} step={0.1} placeholder={ko.stationSession.stationSessionPlaceholder2} testId="param-temperature" />
            </Row>
            <Row label={ko.stationSession.stationSessionLabel3}>
              <NumberInput value={typeof params.seed === "number" ? params.seed : undefined}
                onChange={(v) => setParam("seed", v)} step={1} placeholder={ko.stationSession.stationSessionPlaceholder3} testId="param-seed" />
            </Row>
          </div>
          <Row label={ko.stationSession.stationSessionLabel4} hint={ko.stationSession.stationSessionHint2}>
            <TextInput value={str("workdir")} onChange={(v) => patch(id, { workdir: v || undefined })} placeholder="shared" />
          </Row>
        </div>
      </details>
    </>
  );
}
