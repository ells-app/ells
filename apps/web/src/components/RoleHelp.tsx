"use client";

import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { flowToApi, type AgentNode } from "@/lib/convert";
import { portName } from "@/lib/names";
import { BLANK, ROLES, roleConfig } from "@/lib/roles";
import { outputFields } from "@/lib/stationCards";
import { lang } from "@/lib/lang";
import { NAMES_RULE } from "@/lib/startScreen";
import { useGraphStore } from "@/store/graphStore";
import { NeedsAi, useHelperAi } from "./NeedsAi";
import { tx } from "../copy";

type Draft = { role: string; output_format: unknown; output_schema: unknown };

/** One sentence -> a role text and answer fields, through the same patch call as "말로 고치기", on this station alone. */
async function writeRole(node: AgentNode, sentence: string, inputs: string[]): Promise<Draft> {
  const graph = flowToApi("역할 초안", [{ ...node, data: { ...node.data, config: { ...node.data.config, role: "" } } }], []);
  const preview = await api.proposeEdit({
    instruction: lang === "en"
      ? `Using a single update_config, fill config.role, config.output_format("json") and config.output_schema of node '${node.id}'. Add no node or connection. ` +
        `The role is 3 to 5 sentences in English, in the order: who it is, what it receives and does, what it gives back and in what form. ` +
        (inputs.length ? `Write the received values as ${inputs.map((i) => `{${i}}`).join(", ")}. ` : "") +
        `${NAMES_RULE} Task: ${sentence}`
      : `update_config 하나만 써서 노드 '${node.id}' 의 config.role, config.output_format("json"), config.output_schema 를 채워. 노드나 연결은 더하지 마. ` +
      `role 은 한국어로 "누구인지 → 무엇을 받아서 무엇을 하는지 → 무엇을 어떤 형태로 내보내는지" 순서의 3~5문장이다. ` +
      (inputs.length ? `받는 값은 ${inputs.map((i) => `{${i}}`).join(", ")} 로 적는다. ` : "") +
      `${NAMES_RULE} 할 일: ${sentence}`,
    graph,
  });
  const config = preview.graph?.nodes?.[0]?.config as Draft | undefined;
  if (!preview.ok || !config?.role) throw new Error(preview.errors?.[0] ?? tx.roleHelp.writeRoleFailed);
  return { role: config.role, output_format: config.output_format, output_schema: config.output_schema };
}

/** Shown above an empty role box: examples with blanks, or one sentence for the helper AI to write it from. */
export function RoleStart({ node, inputs, onPicked, onFilled }: { node: AgentNode; inputs: string[]; onPicked: (text: string) => void; onFilled: () => void }) {
  const patch = useGraphStore((s) => s.patchNodeConfig);
  const helper = useHelperAi();
  const [sentence, setSentence] = useState("");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef("");

  const write = async (text: string) => {
    asked.current = text;
    setBusy(true);
    setError(null);
    setDraft(null);
    try {
      setDraft(await writeRole(node, text, inputs));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setBusy(false);
  };

  return (
    <div className="mb-3 rounded-field bg-bg p-3" data-testid="role-start">
      <p className="mb-1.5 text-[13px] font-bold">{tx.roleHelp.roleStart}</p>
      <div className="flex flex-wrap gap-1.5">
        {ROLES.map((r) => (
          <button key={r.id} type="button" className="btn-quiet" data-testid={`role-chip-${r.id}`}
            onClick={() => {
              const config = roleConfig(r, inputs);
              patch(node.id, config);
              onFilled();
              onPicked(config.role);
            }}>
            {r.name}
          </button>
        ))}
      </div>
      {helper && !helper.ready && <NeedsAi className="mt-2.5" />}
      {helper?.ready && (
        <div className="mt-2.5">
          <div className="flex gap-2">
            <input className="field !bg-surface" aria-label={tx.roleHelp.roleStartAriaLabel} data-testid="role-sentence" value={sentence} maxLength={300}
              placeholder={tx.roleHelp.roleStartPlaceholder} onChange={(e) => setSentence(e.target.value)} />
            <button type="button" className="btn-secondary shrink-0" data-testid="role-write" disabled={busy || !sentence.trim()} onClick={() => void write(sentence.trim())}>
              {busy ? tx.roleHelp.roleStart2 : tx.roleHelp.roleStart3}
            </button>
          </div>
          {error && <p role="alert" className="mt-1.5 text-[13px] text-alert">{error}</p>}
          {draft && (
            <div className="mt-2 rounded-field border border-ink bg-surface p-3" data-testid="role-draft">
              <p className="whitespace-pre-wrap text-sm leading-relaxed">{draft.role}</p>
              <p className="mt-1.5 text-[13px] text-dim">{tx.roleHelp.roleStart5(outputFields(draft).map((f) => portName(f)).join(", ") || tx.roleHelp.roleStart4)}
              </p>
              <div className="mt-2 flex gap-2">
                <button type="button" className="btn-primary" data-testid="role-accept" onClick={() => { patch(node.id, draft); onFilled(); }}>{tx.roleHelp.roleStart6}</button>
                <button type="button" className="btn-quiet" data-testid="role-again" onClick={() => void write(asked.current)}>{tx.roleHelp.roleStart7}</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** The role box with its blanks tinted: the same text drawn behind a see-through textarea. */
export function RoleBox({ value, onChange, boxRef }: { value: string; onChange: (v: string) => void; boxRef: React.RefObject<HTMLTextAreaElement | null> }) {
  const behind = useRef<HTMLDivElement>(null);
  return (
    <div className="relative rounded-field bg-bg">
      <div ref={behind} aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words px-3 py-2 text-sm leading-relaxed text-transparent">
        {value.split(BLANK).map((piece, i) => (
          <span key={i}>
            {i > 0 && <mark className="rounded bg-tint-out text-transparent" data-testid="role-blank">{BLANK}</mark>}
            {piece}
          </span>
        ))}
      </div>
      <textarea id="station-role" ref={boxRef} rows={11} className="field relative resize-y !bg-transparent leading-relaxed [scrollbar-gutter:stable]" value={value} data-testid="role-input"
        onChange={(e) => onChange(e.target.value)} onScroll={(e) => behind.current && (behind.current.scrollTop = e.currentTarget.scrollTop)} />
    </div>
  );
}

export function WritingGuide() {
  return (
    <details open className="mt-2 text-[12.5px] leading-relaxed text-dim" data-testid="role-guide">
      <summary className="cursor-pointer hover:text-ink">{tx.roleHelp.writingGuide}</summary>
      <ol className="mt-1 list-decimal pl-5">
        <li>{tx.roleHelp.writingGuide2}</li>
        <li>{tx.roleHelp.writingGuide3}</li>
        <li>{tx.roleHelp.writingGuide4}</li>
      </ol>
    </details>
  );
}
