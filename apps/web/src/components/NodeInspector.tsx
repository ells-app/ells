"use client";

import { useCallback, useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { api } from "@/lib/api";
import { KIND_NAMES, RUNNER_NAMES, SCICHECK_STEPS } from "@/lib/catalog";
import { STAGE_KINDS, type AgentNode, type OllamaModels } from "@/lib/convert";
import { readable } from "@/lib/placeholders";
import { portLabels } from "@/lib/names";
import { sessionKeys, splitKey } from "@/lib/selectors";
import { useGraphStore } from "@/store/graphStore";
import { ConnectLink } from "./ConnectLink";
import { SchemaEditor } from "./SchemaEditor";
import { TemplateBox } from "./TemplateBox";
import { AutoInput, Help, NumberInput, Row, SectionTitle, Select, TextArea, TextInput } from "./ui";

import { defaultModel } from "@/lib/defaults";
import { inputOf, InputFields } from "./InputFields";
import { ko } from "../copy/ko";
const CLAUDE_MODELS = ["sonnet", "opus", "haiku"];
const API_MODELS = ["openai/gpt-4o", "openai/gpt-4o-mini", "gemini/gemini-2.5-flash", "gemini/gemini-2.5-pro", "anthropic/claude-sonnet-4-5"];

let ollamaCache: Promise<OllamaModels> | null = null;

/** Installed Ollama models, fetched once and re-fetched on demand. Never throws: failure is `available: false`. */
export function useOllamaModels(enabled: boolean) {
  const [data, setData] = useState<OllamaModels | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    ollamaCache ??= api
      .ollamaModels()
      .catch((): OllamaModels => ({ available: false, models: [], error: ko.nodeInspector.useOllamaModelsError }));
    void ollamaCache.then((d) => {
      if (!alive) return;
      if (!d.available) ollamaCache = null; // do not cache failures: Ollama may be started later
      setData(d);
    });
    return () => {
      alive = false;
    };
  }, [enabled, tick]);
  const refresh = useCallback(() => {
    ollamaCache = null;
    setData(null);
    setTick((t) => t + 1);
  }, []);
  return { data, refresh };
}

function OllamaModelField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { data, refresh } = useOllamaModels(true);
  const [manual, setManual] = useState(false);

  if (!data) return <p className="text-xs text-dim">{ko.nodeInspector.ollamaModelField}</p>;
  if (!data.available || manual) {
    return (
      <>
        <TextInput value={value} onChange={onChange} placeholder={ko.nodeInspector.ollamaModelFieldPlaceholder} mono testId="model-input" />
        <p className="mt-1 text-xs text-dim">
          {data.available ? ko.nodeInspector.ollamaModelField2 : ko.nodeInspector.ollamaModelField4(data.error ?? ko.nodeInspector.ollamaModelField3)}{" "}
          <button type="button" className="text-ink underline" onClick={() => { setManual(false); refresh(); }}>{ko.nodeInspector.ollamaModelField5}</button>
        </p>
      </>
    );
  }
  const options = data.models ?? [];
  const known = !value || options.includes(value);
  return (
    <>
      <select
        value={value}
        data-testid="model-select"
        title={readable(value) === value ? undefined : ko.nodeInspector.ollamaModelFieldTitle(value)}
        onChange={(e) => (e.target.value === "\u0000manual" ? setManual(true) : onChange(e.target.value))}
        className="w-full rounded-field border border-line bg-bg px-2 py-1.5 text-sm outline-none focus:border-ink"
      >
        <option value="">{ko.nodeInspector.ollamaModelField6}</option>
        {!known && <option value={value}>{readable(value) === value ? ko.nodeInspector.ollamaModelField7(value) : readable(value)}</option>}
        {options.map((m) => (
          <option key={m} value={m}>{m}</option>
        ))}
        <option value={"\u0000manual"}>{ko.nodeInspector.ollamaModelField8}</option>
      </select>
      {options.length === 0 && <p className="mt-1 text-xs text-dim">{ko.nodeInspector.ollamaModelField9}</p>}
    </>
  );
}

function SessionFields({ node }: { node: AgentNode }) {
  const id = node.id;
  const cfg = node.data.config;
  const patch = useGraphStore((s) => s.patchNodeConfig);
  const incoming = useGraphStore(
    useShallow((s) => s.edges.filter((e) => e.target === id).map((e) => {
      const name = String(e.data?.config.as || e.source);
      return `${name}\u0000${s.nodes.find((n) => n.id === e.source)?.data.label || e.source}`;
    })),
  );
  const labels = portLabels(incoming.map((x) => ({ name: x.split("\u0000")[0], source: x.split("\u0000")[1] })));
  const str = (k: string) => (typeof cfg[k] === "string" ? (cfg[k] as string) : "");
  const params = (cfg.params && typeof cfg.params === "object" ? cfg.params : {}) as Record<string, unknown>;
  const runner = str("runner") || "claude_code";
  const setParam = (key: string, value: number | undefined) => {
    const next = { ...params };
    if (value === undefined) delete next[key];
    else next[key] = value;
    patch(id, { params: next });
  };

  return (
    <>
      <Row label={ko.nodeInspector.sessionFieldsLabel}>
        <Select
          value={runner}
          testId="runner-select"
          onChange={(v) => patch(id, { runner: v, model: defaultModel(v) })}
          options={Object.entries(RUNNER_NAMES).map(([value, label]) => ({ value, label }))}
        />
      </Row>
      {runner === "ollama" && (
        <Row label={ko.nodeInspector.sessionFieldsLabel2}>
          <OllamaModelField value={str("model")} onChange={(v) => patch(id, { model: v })} />
        </Row>
      )}
      {runner === "claude_code" && (
        <Row label={ko.nodeInspector.sessionFieldsLabel2} hint={ko.nodeInspector.sessionFieldsHint}>
          <TextInput value={str("model")} onChange={(v) => patch(id, { model: v })} list="claude-models" mono testId="model-input" />
          <datalist id="claude-models">{CLAUDE_MODELS.map((m) => <option key={m} value={m} />)}</datalist>
        </Row>
      )}
      {runner === "api" && (
        <Row label={ko.nodeInspector.sessionFieldsLabel2} hint={ko.nodeInspector.sessionFieldsHint2}>
          <TextInput value={str("model")} onChange={(v) => patch(id, { model: v })} list="api-models" mono placeholder="openai/gpt-4o" testId="model-input" />
          <datalist id="api-models">{API_MODELS.map((m) => <option key={m} value={m} />)}</datalist>
        </Row>
      )}
      <ConnectLink runner={runner} model={str("model")} />
      {runner === "mock" && <p className="mb-3 text-xs text-dim">{ko.nodeInspector.sessionFields}</p>}


      <Row label={ko.nodeInspector.sessionFieldsLabel3} hint={ko.nodeInspector.sessionFieldsHint3}>
        <TextArea value={str("role")} onChange={(v) => patch(id, { role: v })} rows={4} testId="role-input" />
      </Row>
      <TemplateBox value={str("input_template")} labels={labels} rows={4} onChange={(v) => patch(id, { input_template: v })} />

      <Row label={ko.nodeInspector.sessionFieldsLabel4}>
        <Select
          value={str("output_format") || "text"}
          testId="output-format"
          onChange={(v) => patch(id, { output_format: v })}
          options={[{ value: "text", label: ko.nodeInspector.sessionFieldsLabel5 }, { value: "json", label: "JSON" }]}
        />
      </Row>
      {str("output_format") === "json" && (
        <div className="mb-3">
          <span className="mb-1 block text-[13px] font-bold">{ko.nodeInspector.sessionFields2}</span>
          <SchemaEditor key={id} schema={cfg.output_schema} onChange={(s) => patch(id, { output_schema: s })} />
        </div>
      )}

      <SectionTitle>{ko.nodeInspector.sessionFields3}</SectionTitle>
      <div className="grid grid-cols-2 gap-2">
        <Row label={ko.nodeInspector.sessionFieldsLabel6}>
          <NumberInput value={typeof params.temperature === "number" ? params.temperature : undefined}
            onChange={(v) => setParam("temperature", v)} min={0} step={0.1} placeholder={ko.nodeInspector.sessionFieldsPlaceholder} testId="param-temperature" />
        </Row>
        <Row label={ko.nodeInspector.sessionFieldsLabel7}>
          <NumberInput value={typeof params.seed === "number" ? params.seed : undefined}
            onChange={(v) => setParam("seed", v)} step={1} placeholder={ko.nodeInspector.sessionFieldsPlaceholder2} testId="param-seed" />
        </Row>
      </div>
      <Row label={ko.nodeInspector.sessionFieldsLabel8} hint={ko.nodeInspector.sessionFieldsHint4}>
        <TextInput value={str("workdir")} onChange={(v) => patch(id, { workdir: v || undefined })} placeholder="shared" mono />
      </Row>
    </>
  );
}

function SampleCopyButton() {
  const [state, setState] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const copy = async () => {
    setBusy(true);
    try {
      const r = await api.copySamplePapers();
      setState({
        ok: true,
        text: r.copied.length
          ? ko.nodeInspector.sampleCopyButtonText2(r.copied.length, r.path, r.skipped.length ? ko.nodeInspector.sampleCopyButtonText(r.skipped.length) : "")
          : ko.nodeInspector.sampleCopyButtonText3(r.path),
      });
    } catch (e) {
      setState({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mb-3 rounded-field border border-line bg-bg p-2">
      <button type="button" onClick={() => void copy()} disabled={busy} data-testid="copy-samples"
        className="rounded-field border border-ink px-3 py-1 text-xs text-ink hover:bg-tint-pass hover:text-on-tint-pass disabled:opacity-40">{ko.nodeInspector.sampleCopyButton}</button>
      <p className="mt-1.5 text-xs text-dim">{ko.nodeInspector.sampleCopyButton2}</p>
      {state && <p className={`mt-1 text-xs ${state.ok ? "text-ink" : "text-ink"}`} data-testid="copy-samples-result">{state.text}</p>}
    </div>
  );
}

function DatasetFields({ node }: { node: AgentNode }) {
  const id = node.id;
  const cfg = node.data.config;
  const patch = useGraphStore((s) => s.patchNodeConfig);
  const source = cfg.source === "jsonl" ? "jsonl" : "folder";
  return (
    <>
      <div className="mb-3"><Help about={ko.nodeInspector.datasetFieldsAbout}>{ko.nodeInspector.datasetFields}</Help></div>
      <Row label={ko.nodeInspector.datasetFieldsLabel}>
        <Select value={source} onChange={(v) => patch(id, { source: v })}
          options={[{ value: "folder", label: ko.nodeInspector.datasetFieldsLabel2 }, { value: "jsonl", label: ko.nodeInspector.datasetFieldsLabel3 }]} />
      </Row>
      <Row label={ko.nodeInspector.datasetFieldsLabel4} hint={ko.nodeInspector.datasetFieldsHint}>
        <TextInput value={typeof cfg.path === "string" ? cfg.path : ""} onChange={(v) => patch(id, { path: v })}
          placeholder="data/datasets/papers" mono testId="dataset-path" />
      </Row>
      {source === "folder" && (
        <Row label={ko.nodeInspector.datasetFieldsLabel5}>
          <TextInput value={typeof cfg.glob === "string" ? cfg.glob : ""} onChange={(v) => patch(id, { glob: v || undefined })} placeholder="*.md" mono />
        </Row>
      )}
      <Row label={ko.nodeInspector.datasetFieldsLabel6} hint={ko.nodeInspector.datasetFieldsHint2}>
        <NumberInput value={typeof cfg.limit === "number" ? cfg.limit : undefined} onChange={(v) => patch(id, { limit: v })} min={1} step={1} testId="dataset-limit" />
      </Row>
      <label className="mb-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={cfg.shuffle === true} onChange={(e) => patch(id, { shuffle: e.target.checked ? true : undefined })} data-testid="dataset-shuffle" />{ko.nodeInspector.datasetFields2}</label>
      {cfg.shuffle === true && (
        <Row label={ko.nodeInspector.datasetFieldsLabel7} hint={ko.nodeInspector.datasetFieldsHint3}>
          <NumberInput value={typeof cfg.seed === "number" ? cfg.seed : undefined} onChange={(v) => patch(id, { seed: v })} step={1} testId="dataset-seed" />
        </Row>
      )}
      <SampleCopyButton />
    </>
  );
}

function ExportFields({ node }: { node: AgentNode }) {
  const id = node.id;
  const cfg = node.data.config;
  const patch = useGraphStore((s) => s.patchNodeConfig);
  const sessions = useGraphStore(useShallow((s) => sessionKeys(s.nodes))).map(splitKey);
  const str = (k: string) => (typeof cfg[k] === "string" ? (cfg[k] as string) : "");
  const nodeOptions = [{ value: "", label: ko.nodeInspector.exportFieldsLabel }, ...sessions.map((s) => ({ value: s.id, label: `${s.label} (${s.id})` }))];
  const format = cfg.format === "pair" ? "pair" : "chat";
  return (
    <>
      <div className="mb-3"><Help about={ko.nodeInspector.exportFieldsAbout}>{ko.nodeInspector.exportFields}</Help></div>
      <Row label={ko.nodeInspector.exportFieldsLabel2} hint={ko.nodeInspector.exportFieldsHint}>
        <TextInput value={str("name")} onChange={(v) => patch(id, { name: v.trim() || undefined })} placeholder="export" mono testId="export-name" />
      </Row>
      <Row label={ko.nodeInspector.exportFieldsLabel3} hint={format === "chat" ? ko.nodeInspector.exportFieldsHint2 : "{input, output, score}"}>
        <Select value={format} testId="export-format" onChange={(v) => patch(id, { format: v })}
          options={[{ value: "chat", label: ko.nodeInspector.exportFieldsLabel4 }, { value: "pair", label: ko.nodeInspector.exportFieldsLabel5 }]} />
      </Row>
      <Row label={ko.nodeInspector.exportFieldsLabel6} hint={ko.nodeInspector.exportFieldsHint3}>
        <Select value={str("source_node")} testId="export-source" onChange={(v) => patch(id, { source_node: v })} options={nodeOptions} />
      </Row>
      <Row label={ko.nodeInspector.exportFieldsLabel7} hint={ko.nodeInspector.exportFieldsHint4}>
        <Select value={cfg.input_of === "last" ? "last" : "first"} testId="export-input-of" onChange={(v) => patch(id, { input_of: v })}
          options={[{ value: "first", label: ko.nodeInspector.exportFieldsLabel8 }, { value: "last", label: ko.nodeInspector.exportFieldsLabel9 }]} />
      </Row>
      <Row label={ko.nodeInspector.exportFieldsLabel10} hint={ko.nodeInspector.exportFieldsHint5}>
        <Select value={str("score_node")} testId="export-score" onChange={(v) => patch(id, { score_node: v })} options={nodeOptions} />
      </Row>
      <Row label={ko.nodeInspector.exportFieldsLabel11} hint={ko.nodeInspector.exportFieldsHint6}>
        <TextInput value={str("condition")} onChange={(v) => patch(id, { condition: v.trim() ? v : undefined })} placeholder={ko.nodeInspector.exportFieldsPlaceholder} mono testId="export-condition" />
      </Row>
    </>
  );
}

type Rule = { condition: string; edge: string; label?: string };

function RouterFields({ node }: { node: AgentNode }) {
  const id = node.id;
  const cfg = node.data.config;
  const patch = useGraphStore((s) => s.patchNodeConfig);
  // "<edge id>\u0000<target name>" strings: they compare by value, so this selector does not re-render on every store change
  const outs = useGraphStore(
    useShallow((s) =>
      s.edges.filter((e) => e.source === id && e.data?.kind !== "loop")
        .map((e) => `${e.id}\u0000${s.nodes.find((n) => n.id === e.target)?.data.label || ko.nodeInspector.routerFields}`),
    ),
  ).map((x) => { const [edgeId, target] = x.split("\u0000"); return { value: edgeId, label: `${edgeId} (${target})` }; });
  const rules = (Array.isArray(cfg.rules) ? cfg.rules : []) as Rule[];
  const setRule = (i: number, p: Partial<Rule>) => patch(id, { rules: rules.map((r, j) => (j === i ? { ...r, ...p } : r)) });
  const edgeOptions = [{ value: "", label: ko.nodeInspector.routerFieldsLabel }, ...outs];
  return (
    <>
      <div className="mb-3"><Help about={ko.nodeInspector.routerFieldsAbout}>{ko.nodeInspector.routerFields2}</Help></div>
      {rules.map((r, i) => (
        <div key={i} className="mb-2 rounded-field border border-line bg-bg p-2" data-testid={`router-rule-${i}`}>
          <div className="mb-1 flex items-center justify-between text-xs text-dim">
            <span>{ko.nodeInspector.routerFields3(i + 1)}</span>
            <button type="button" className="text-ink" onClick={() => patch(id, { rules: rules.filter((_, j) => j !== i) })} data-testid={`router-rule-remove-${i}`}>{ko.nodeInspector.routerFields4}</button>
          </div>
          <TextInput value={r.condition ?? ""} onChange={(v) => setRule(i, { condition: v })} placeholder={ko.nodeInspector.routerFieldsPlaceholder} mono testId={`router-condition-${i}`} />
          <div className="mt-1.5">
            <Select value={r.edge ?? ""} testId={`router-edge-${i}`} onChange={(v) => setRule(i, { edge: v })} options={edgeOptions} />
          </div>
        </div>
      ))}
      <button type="button" onClick={() => patch(id, { rules: [...rules, { condition: "", edge: outs[0]?.value ?? "" }] })} data-testid="router-add-rule"
        className="mb-3 rounded-field border border-ink px-3 py-1 text-xs text-ink hover:bg-tint-pass hover:text-on-tint-pass">{ko.nodeInspector.routerFields5}</button>
      <Row label={ko.nodeInspector.routerFieldsLabel2} hint={ko.nodeInspector.routerFieldsHint}>
        <Select value={typeof cfg.default_edge === "string" ? cfg.default_edge : ""} testId="router-default"
          onChange={(v) => patch(id, { default_edge: v })} options={[{ value: "", label: ko.nodeInspector.routerFieldsLabel3 }, ...outs]} />
      </Row>
    </>
  );
}

function HumanFields({ node }: { node: AgentNode }) {
  const id = node.id;
  const cfg = node.data.config;
  const patch = useGraphStore((s) => s.patchNodeConfig);
  return (
    <>
      <label className="mb-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={cfg.once_per_run !== false} onChange={(e) => patch(id, { once_per_run: e.target.checked })} />{ko.nodeInspector.humanFields}</label>
      <Row label={ko.nodeInspector.humanFieldsLabel}>
        <TextArea value={typeof cfg.message === "string" ? cfg.message : ""} onChange={(v) => patch(id, { message: v })} rows={3} />
      </Row>
      <div className="mb-3"><Help about={ko.nodeInspector.humanFieldsAbout}>{ko.nodeInspector.humanFields2}</Help></div>
    </>
  );
}

const STAGE_NOTE = ko.nodeInspector.stageNote;

function useStrField(node: AgentNode) {
  const patch = useGraphStore((s) => s.patchNodeConfig);
  const cfg = node.data.config;
  const str = (k: string) => (typeof cfg[k] === "string" ? (cfg[k] as string) : "");
  const set = (k: string, v: string) => patch(node.id, { [k]: v.trim() ? v : undefined });
  return { patch, cfg, str, set };
}

function TrainFields({ node }: { node: AgentNode }) {
  const { patch, cfg, str, set } = useStrField(node);
  const id = node.id;
  const preset = cfg.preset === "custom" ? "custom" : "scicheck-qlora";
  return (
    <>
      <div className="mb-3"><Help about={ko.nodeInspector.trainFieldsAbout}>{ko.nodeInspector.trainFields(STAGE_NOTE)}<b>{ko.nodeInspector.trainFields2}</b>{ko.nodeInspector.trainFields3}</Help></div>
      <Row label={ko.nodeInspector.trainFieldsLabel} hint={preset === "scicheck-qlora"
        ? ko.nodeInspector.trainFieldsHint
        : ko.nodeInspector.trainFieldsHint2}>
        <Select value={preset} testId="train-preset" onChange={(v) => patch(id, { preset: v })}
          options={[{ value: "scicheck-qlora", label: "scicheck-qlora (Intel XPU QLoRA)" }, { value: "custom", label: ko.nodeInspector.trainFieldsLabel2 }]} />
      </Row>
      <Row label={ko.nodeInspector.trainFieldsLabel3} hint={ko.nodeInspector.trainFieldsHint3}>
        <TextInput value={str("data")} onChange={(v) => set("data", v)} placeholder={ko.nodeInspector.trainFieldsPlaceholder} mono testId="train-data" />
      </Row>
      <Row label={ko.nodeInspector.trainFieldsLabel4} hint={ko.nodeInspector.trainFieldsHint4}>
        <TextInput value={str("model")} onChange={(v) => set("model", v)} placeholder={ko.nodeInspector.trainFieldsPlaceholder2} mono testId="train-model" />
      </Row>
      <Row label={ko.nodeInspector.trainFieldsLabel5} hint={ko.nodeInspector.trainFieldsHint5}>
        <NumberInput value={typeof cfg.max_steps === "number" ? cfg.max_steps : undefined} min={1} step={1} testId="train-max-steps"
          onChange={(v) => patch(id, { max_steps: v })} />
      </Row>
      <Row label={ko.nodeInspector.trainFieldsLabel6} hint={ko.nodeInspector.trainFieldsHint6}>
        <AutoInput value={str("init_adapter")} onChange={(v) => set("init_adapter", v)} placeholder={ko.nodeInspector.routerFieldsLabel3} mono testId="train-init-adapter" />
      </Row>
      <label className="mb-3 flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={cfg.convert !== false} data-testid="train-convert" onChange={(e) => patch(id, { convert: e.target.checked })} />
        <span>{ko.nodeInspector.trainFields4}<span className="block text-xs text-dim">{ko.nodeInspector.trainFields5}</span></span>
      </label>
      <Row label={ko.nodeInspector.trainFieldsLabel7} hint={ko.nodeInspector.trainFieldsHint7}>
        <TextInput value={str("base_dir")} onChange={(v) => set("base_dir", v)} placeholder={ko.nodeInspector.trainFieldsPlaceholder3} mono testId="train-base-dir" />
      </Row>
      <details className="mb-3">
        <summary className="cursor-pointer text-xs text-dim">{ko.nodeInspector.trainFields6}</summary>
        <div className="mt-2">
          {([["python", ko.nodeInspector.trainFields7], ["train_script", ko.nodeInspector.trainFields8], ["convert_script", ko.nodeInspector.trainFields9], ["config_file", ko.nodeInspector.trainFields10],
            ["workdir", ko.nodeInspector.trainFields11], ["vcvars", "vcvars64.bat"], ["ze_path", "ZE_PATH (Level Zero SDK)"], ["hf_home", ko.nodeInspector.trainFields12]] as const).map(([k, label]) => (
            <Row key={k} label={label}>
              <TextInput value={str(k)} onChange={(v) => set(k, v)} placeholder={preset === "custom" ? "" : ko.nodeInspector.trainFieldsPlaceholder4} mono testId={`train-${k}`} />
            </Row>
          ))}
          <Row label={ko.nodeInspector.trainFieldsLabel8} hint={ko.nodeInspector.trainFieldsHint8}>
            <NumberInput value={typeof cfg.timeout_min === "number" ? cfg.timeout_min : undefined} min={1} step={10} placeholder="720" onChange={(v) => patch(id, { timeout_min: v })} />
          </Row>
        </div>
      </details>
      <div className="mb-3"><Help about={ko.nodeInspector.trainFieldsAbout2}>{ko.nodeInspector.trainFields13}</Help></div>
    </>
  );
}

function RegisterFields({ node }: { node: AgentNode }) {
  const { patch, str, set } = useStrField(node);
  const id = node.id;
  return (
    <>
      <div className="mb-3"><Help about={ko.nodeInspector.registerFieldsAbout}>{ko.nodeInspector.registerFields(STAGE_NOTE)}<code className="">ollama create</code>{" "}{ko.nodeInspector.registerFields2}</Help></div>
      <Row label={ko.nodeInspector.registerFieldsLabel} hint={ko.nodeInspector.registerFieldsHint}>
        <AutoInput value={str("model_name")} onChange={(v) => patch(id, { model_name: v.trim() })} placeholder="ells-distill:v1" mono testId="register-name" />
      </Row>
      <Row label={ko.nodeInspector.registerFieldsLabel2} hint={ko.nodeInspector.registerFieldsHint2}>
        <OllamaModelField value={str("base_model")} onChange={(v) => patch(id, { base_model: v })} />
      </Row>
      <Row label={ko.nodeInspector.registerFieldsLabel3} hint={ko.nodeInspector.registerFieldsHint3}>
        <TextInput value={str("adapter")} onChange={(v) => set("adapter", v)} placeholder={ko.nodeInspector.registerFieldsPlaceholder} mono testId="register-adapter" />
      </Row>
      <Row label={ko.nodeInspector.registerFieldsLabel4}>
        <TextArea value={str("system")} onChange={(v) => set("system", v)} rows={3} />
      </Row>
    </>
  );
}

function EvalFields({ node }: { node: AgentNode }) {
  const { patch, cfg, str, set } = useStrField(node);
  const id = node.id;
  const scorer = typeof cfg.scorer === "string" ? cfg.scorer : "json_field";
  const think = cfg.think === true ? "on" : cfg.think === false ? "off" : "";
  const sci = cfg.preset === "scicheck-dev";
  return (
    <>
      <Row label={ko.nodeInspector.evalFieldsLabel} hint={sci
        ? ko.nodeInspector.evalFieldsHint
        : ko.nodeInspector.evalFieldsHint2}>
        <Select value={sci ? "scicheck-dev" : "custom"} testId="eval-preset"
          onChange={(v) => patch(id, v === "scicheck-dev" ? { preset: "scicheck-dev", scorer: "scicheck-f1" } : { preset: "custom", scorer: scorer === "scicheck-f1" ? "json_field" : scorer })}
          options={[{ value: "custom", label: ko.nodeInspector.evalFieldsLabel2 }, { value: "scicheck-dev", label: ko.nodeInspector.evalFieldsLabel3 }]} />
      </Row>
      <div className="mb-3"><Help about={ko.nodeInspector.evalFieldsAbout}>{ko.nodeInspector.evalFields(STAGE_NOTE)}<b>{ko.nodeInspector.evalFields2}</b>{ko.nodeInspector.evalFields3}</Help></div>
      <Row label={ko.nodeInspector.evalFieldsLabel4}>
        <OllamaModelField value={str("baseline_model")} onChange={(v) => patch(id, { baseline_model: v })} />
      </Row>
      <Row label={ko.nodeInspector.evalFieldsLabel5} hint={ko.nodeInspector.evalFieldsHint3}>
        <AutoInput value={str("model")} onChange={(v) => set("model", v)} placeholder={ko.nodeInspector.evalFieldsPlaceholder} mono testId="eval-model" />
      </Row>
      {!sci && <Row label={ko.nodeInspector.evalFieldsLabel6} hint={ko.nodeInspector.evalFieldsHint4}>
        <TextInput value={str("path")} onChange={(v) => set("path", v)} placeholder={ko.nodeInspector.evalFieldsPlaceholder2} mono testId="eval-path" />
      </Row>}
      <Row label={ko.nodeInspector.datasetFieldsLabel6} hint={sci ? ko.nodeInspector.evalFieldsHint5 : undefined}>
        <NumberInput value={typeof cfg.limit === "number" ? cfg.limit : undefined} min={1} step={1} onChange={(v) => patch(id, { limit: v })} />
      </Row>
      {!sci && <Row label={ko.nodeInspector.evalFieldsLabel7} hint={scorer === "json_field" ? ko.nodeInspector.evalFieldsHint6 : scorer === "json_equal" ? ko.nodeInspector.evalFieldsHint7 : scorer === "token_f1" ? ko.nodeInspector.evalFieldsHint8 : ko.nodeInspector.evalFieldsHint9}>
        <Select value={scorer} testId="eval-scorer" onChange={(v) => patch(id, { scorer: v })}
          options={[{ value: "json_field", label: ko.nodeInspector.evalFieldsLabel8 }, { value: "json_equal", label: ko.nodeInspector.evalFieldsLabel9 }, { value: "exact", label: ko.nodeInspector.evalFieldsLabel10 }, { value: "token_f1", label: ko.nodeInspector.evalFieldsLabel11 }]} />
      </Row>}
      {!sci && scorer === "json_field" && (
        <Row label={ko.nodeInspector.evalFieldsLabel12} hint={ko.nodeInspector.evalFieldsHint10}>
          <TextInput value={str("field")} onChange={(v) => patch(id, { field: v.trim() })} mono testId="eval-field" />
        </Row>
      )}
      {!sci && (
        <>
          <Row label={ko.nodeInspector.evalFieldsLabel13} hint={ko.nodeInspector.evalFieldsHint11}>
            <TextInput value={str("user_suffix")} onChange={(v) => patch(id, { user_suffix: v === "" ? undefined : v })} mono />
          </Row>
          <Row label={ko.nodeInspector.evalFieldsLabel14} hint={ko.nodeInspector.evalFieldsHint12}>
            <Select value={think} onChange={(v) => patch(id, { think: v === "on" ? true : v === "off" ? false : undefined })}
              options={[{ value: "", label: ko.nodeInspector.evalFieldsLabel15 }, { value: "off", label: ko.nodeInspector.evalFieldsLabel16 }, { value: "on", label: ko.nodeInspector.evalFieldsLabel17 }]} />
          </Row>
        </>
      )}
      <Row label={ko.nodeInspector.evalFieldsLabel18} hint={ko.nodeInspector.evalFieldsHint13}>
        <NumberInput value={typeof cfg.repeats === "number" ? cfg.repeats : 1} min={1} step={1} testId="eval-repeats" onChange={(v) => patch(id, { repeats: v === undefined || v <= 1 ? undefined : Math.min(10, Math.round(v)) })} />
      </Row>
      {sci && <div className="mb-3"><Help about={ko.nodeInspector.evalFieldsAbout2}>{ko.nodeInspector.evalFields4}</Help></div>}
    </>
  );
}

type PromotionRule = { metric?: string | null; min_delta?: number | null; fp_metric?: string | null; fp_slack?: number | null; big_gain?: number | null; big_fp_slack?: number | null; available?: boolean; error?: string | null };
const RULE_FIELDS = ["metric", "min_delta", "fp_metric", "fp_slack", "big_gain", "big_fp_slack"] as const;

function PromoteFields({ node }: { node: AgentNode }) {
  const patch = useGraphStore((s) => s.patchNodeConfig);
  const cfg = node.data.config;
  const id = node.id;
  const custom = cfg.preset === "custom";
  const [rule, setRule] = useState<PromotionRule | null>(null);
  useEffect(() => {
    let live = true;
    api.scicheckPromotion().then((r) => live && setRule(r), (e: unknown) => live && setRule({ available: false, error: String(e) }));
    return () => { live = false; };
  }, []);
  const show = (k: (typeof RULE_FIELDS)[number]) => (rule?.[k] ?? "-");
  const num = (k: string) => (typeof cfg[k] === "number" ? (cfg[k] as number) : undefined);
  const text = (k: string) => (typeof cfg[k] === "string" ? (cfg[k] as string) : "");
  const toCustom = () => patch(id, { preset: "custom", ...Object.fromEntries(RULE_FIELDS.map((k) => [k, cfg[k] ?? rule?.[k] ?? undefined])) });
  const toScicheck = () => patch(id, { preset: "scicheck", ...Object.fromEntries(RULE_FIELDS.map((k) => [k, undefined])) });
  return (
    <>
      <div className="mb-3"><Help about={ko.nodeInspector.promoteFieldsAbout}>{ko.nodeInspector.promoteFields(STAGE_NOTE)}<b>{ko.nodeInspector.evalFieldsLabel5}</b>{ko.nodeInspector.promoteFields2}{" "}<b>{ko.nodeInspector.promoteFields3}</b>{ko.nodeInspector.promoteFields4}</Help></div>
      <Row label={ko.nodeInspector.promoteFieldsLabel} hint={custom ? ko.nodeInspector.promoteFieldsHint : ko.nodeInspector.promoteFieldsHint2}>
        <Select value={custom ? "custom" : "scicheck"} testId="promote-preset" onChange={(v) => (v === "custom" ? toCustom() : toScicheck())}
          options={[{ value: "scicheck", label: ko.nodeInspector.promoteFieldsLabel2 }, { value: "custom", label: ko.nodeInspector.trainFieldsLabel2 }]} />
      </Row>
      {!custom && (rule?.available === false
        ? <p className="mb-3 rounded-field border border-line-2 bg-tint-out px-2 py-1 text-xs text-on-tint-out">{rule.error}</p>
        : <dl className="mb-3 grid grid-cols-[8rem_1fr] gap-x-2 text-xs text-dim" data-testid="promote-rule">
            {RULE_FIELDS.map((k) => (<div key={k} className="contents"><dt>{k}</dt><dd>{String(cfg[k] ?? show(k))}{cfg[k] !== undefined && cfg[k] !== null ? ko.nodeInspector.promoteFields5 : ""}</dd></div>))}
          </dl>)}
      {custom && (
        <>
          <Row label={ko.nodeInspector.promoteFieldsLabel3} hint={ko.nodeInspector.promoteFieldsHint3}>
            <TextInput value={text("metric")} onChange={(v) => patch(id, { metric: v.trim() || undefined })} mono testId="promote-metric" />
          </Row>
          <Row label={ko.nodeInspector.promoteFieldsLabel4}>
            <NumberInput value={num("min_delta")} min={0} step={0.01} testId="promote-min-delta" onChange={(v) => patch(id, { min_delta: v })} />
          </Row>
          <Row label={ko.nodeInspector.promoteFieldsLabel5} hint={ko.nodeInspector.promoteFieldsHint4}>
            <TextInput value={text("fp_metric")} onChange={(v) => patch(id, { fp_metric: v.trim() || undefined })} mono />
          </Row>
          <Row label={ko.nodeInspector.promoteFieldsLabel6}>
            <NumberInput value={num("fp_slack")} min={0} step={0.01} testId="promote-fp-slack" onChange={(v) => patch(id, { fp_slack: v })} />
          </Row>
          <Row label={ko.nodeInspector.promoteFieldsLabel7} hint={ko.nodeInspector.promoteFieldsHint5}>
            <NumberInput value={num("big_gain")} min={0} step={0.01} onChange={(v) => patch(id, { big_gain: v })} />
          </Row>
          <Row label={ko.nodeInspector.promoteFieldsLabel8}>
            <NumberInput value={num("big_fp_slack")} min={0} step={0.01} onChange={(v) => patch(id, { big_fp_slack: v })} />
          </Row>
        </>
      )}
      <div className="mb-3"><Help about={ko.nodeInspector.promoteFieldsAbout2}>{ko.nodeInspector.promoteFields6}{" "}<b>{ko.nodeInspector.promoteFields7}</b>{ko.nodeInspector.promoteFields8}{" "}<code className="">promote == true</code>{" "}{ko.nodeInspector.promoteFields9}</Help></div>
    </>
  );
}

function ScicheckFields({ node }: { node: AgentNode }) {
  const { patch, cfg, str, set } = useStrField(node);
  const id = node.id;
  const step = typeof cfg.step === "string" ? cfg.step : "prepare";
  const size = (k: string, label: string, hint: string) => (
    <Row label={label} hint={hint}>
      <NumberInput value={typeof cfg[k] === "number" ? (cfg[k] as number) : undefined} min={1} step={1} placeholder={ko.nodeInspector.scicheckFieldsPlaceholder} testId={`scicheck-${k}`} onChange={(v) => patch(id, { [k]: v })} />
    </Row>
  );
  return (
    <>
      <div className="mb-3"><Help about={ko.nodeInspector.scicheckFieldsAbout}>{ko.nodeInspector.scicheckFields(STAGE_NOTE)}<b>{ko.nodeInspector.scicheckFields2}</b>{ko.nodeInspector.scicheckFields3}</Help></div>
      <Row label={ko.nodeInspector.scicheckFieldsLabel}>
        <Select value={step} testId="scicheck-step" onChange={(v) => patch(id, { step: v })} options={SCICHECK_STEPS} />
      </Row>
      {step === "rollout" && size("rollout_size", ko.nodeInspector.scicheckFields4, ko.nodeInspector.scicheckFields5)}
      {step === "analyze" && size("targeted_items", ko.nodeInspector.scicheckFields6, ko.nodeInspector.scicheckFields7)}
      <Row label={ko.nodeInspector.scicheckFieldsLabel2} hint={ko.nodeInspector.scicheckFieldsHint}>
        <TextInput value={str("root")} onChange={(v) => set("root", v)} placeholder={ko.nodeInspector.scicheckFieldsPlaceholder2} mono />
      </Row>
    </>
  );
}

export function RemovableField({ node }: { node: AgentNode }) {
  const set = useGraphStore((s) => s.setNodeRemovable);
  if (node.data.kind === "router") return null; // the ablation takes out session, approval and checkpoint nodes only
  return (
    <label className="mb-3 flex items-start gap-2 text-sm" title={ko.nodeInspector.removableFieldTitle}>
      <input type="checkbox" className="mt-1" checked={node.data.removable === true} data-testid="removable"
        onChange={(e) => set(node.id, e.target.checked)} />
      <span>{ko.nodeInspector.removableField}<span className="block text-xs text-dim">{ko.nodeInspector.removableField2}</span>
      </span>
    </label>
  );
}

function InputNodeFields({ node }: { node: AgentNode }) {
  const patch = useGraphStore((s) => s.patchNodeConfig);
  return <InputFields value={inputOf(node.data.config)} onChange={(v) => patch(node.id, v)} />;
}

function OutputNodeFields({ node }: { node: AgentNode }) {
  const patch = useGraphStore((s) => s.patchNodeConfig);
  return (
    <Row label={ko.team.titleLabel} hint={ko.team.titleHint}>
      <TextInput value={String(node.data.config.title ?? "")} onChange={(v) => patch(node.id, { title: v })} testId="output-title" />
    </Row>
  );
}

/** `titled`: the name is edited in the screen's own title, so no name field here. */
export function NodeInspector({ node, titled }: { node: AgentNode; titled?: boolean }) {
  const setLabel = useGraphStore((s) => s.setNodeLabel);
  const kind = node.data.kind;
  return (
    <div data-testid="node-inspector">
      {!titled && (
        <>
          {kind !== "session" && <p className="mb-3 text-xs text-dim" title={node.id}>{KIND_NAMES[kind] ?? kind}</p>}
          <Row label={ko.nodeInspector.nodeInspectorLabel}>
            <TextInput value={node.data.label} onChange={(v) => setLabel(node.id, v)} testId="label-input" />
          </Row>
        </>
      )}
      {kind !== "dataset" && kind !== "export" && kind !== "input" && kind !== "output" && !STAGE_KINDS.includes(kind) && <RemovableField node={node} />}
      {kind === "session" && <SessionFields node={node} />}
      {kind === "dataset" && <DatasetFields node={node} />}
      {kind === "input" && <InputNodeFields node={node} />}
      {kind === "output" && <OutputNodeFields node={node} />}
      {kind === "human" && <HumanFields node={node} />}
      {kind === "export" && <ExportFields node={node} />}
      {kind === "router" && <RouterFields node={node} />}
      {kind === "checkpoint" && <p className="text-xs text-dim">{ko.nodeInspector.nodeInspector}</p>}
      {kind === "train" && <TrainFields node={node} />}
      {kind === "register" && <RegisterFields node={node} />}
      {kind === "eval" && <EvalFields node={node} />}
      {kind === "promote" && <PromoteFields node={node} />}
      {kind === "scicheck" && <ScicheckFields node={node} />}
    </div>
  );
}
