"use client";

import { useState } from "react";
import {
  FIELD_TYPES,
  SCALARS,
  fieldsToSchema,
  newField,
  schemaToFields,
  type Field,
  type FieldType,
  type ItemType,
  type Schema,
} from "@/lib/schemaFields";
import { NamedInput } from "./NamedInput";
import { inputCls } from "./ui";
import { tx } from "../copy";

const TYPE_NAMES: Record<string, string> = { string: tx.schemaEditor.typeNamesString, number: tx.schemaEditor.typeNamesNumber, integer: tx.schemaEditor.typeNamesInteger, boolean: tx.schemaEditor.typeNamesBoolean, array: tx.schemaEditor.typeNamesArray, object: tx.schemaEditor.typeNamesObject, enum: tx.schemaEditor.typeNamesEnum };
const typeOptions = FIELD_TYPES.map((t) => <option key={t} value={t}>{TYPE_NAMES[t] ?? t}</option>);
const itemOptions = [...SCALARS, "object"].map((t) => <option key={t} value={t}>{TYPE_NAMES[t] ?? t}</option>);

function FieldRows({ fields, onChange, depth = 0, compact }: { fields: Field[]; onChange: (next: Field[]) => void; depth?: number; compact?: boolean }) {
  const patch = (i: number, p: Partial<Field>) => onChange(fields.map((f, j) => (j === i ? { ...f, ...p } : f)));
  return (
    <div className={depth ? "ml-3 border-l border-line pl-2" : ""}>
      {fields.map((f, i) => (
        <div key={i} className="mb-2">
          <div className="flex items-center gap-1">
            <NamedInput
              value={f.name}
              placeholder={tx.schemaEditor.fieldRowsPlaceholder}
              aria-label={tx.schemaEditor.fieldRowsPlaceholder}
              data-testid="schema-field-name"
              onChange={(name) => patch(i, { name })}
              className={`${inputCls} min-w-0 flex-1`}
            />
            <select
              value={f.type}
              aria-label={tx.schemaEditor.fieldRowsAriaLabel}
              onChange={(e) => patch(i, { type: e.target.value as FieldType })}
              className={`${inputCls} w-24 shrink-0`}
            >
              {typeOptions}
            </select>
            {!compact && (
              <label className="flex shrink-0 items-center gap-0.5 text-xs text-dim" title={tx.schemaEditor.fieldRowsTitle}>
                <input type="checkbox" checked={f.required} onChange={(e) => patch(i, { required: e.target.checked })} />{tx.schemaEditor.fieldRows}</label>
            )}
            <button
              type="button"
              aria-label={tx.schemaEditor.fieldRowsAriaLabel2}
              onClick={() => onChange(fields.filter((_, j) => j !== i))}
              className="shrink-0 rounded px-1.5 text-dim hover:bg-line hover:text-ink"
            >
              ×
            </button>
          </div>
          {f.type === "enum" && (
            <input
              // defaultValue + blur: the comma-separated text must stay as typed while editing
              key={f.values.join("\u0000")}
              defaultValue={f.values.join(", ")}
              placeholder={tx.schemaEditor.fieldRowsPlaceholder2}
              aria-label={tx.schemaEditor.fieldRowsAriaLabel3}
              onBlur={(e) => patch(i, { values: e.target.value.split(",").map((v) => v.trim()).filter(Boolean) })}
              className={`${inputCls} mt-1 text-xs`}
            />
          )}
          {f.type === "array" && (
            <div className="mt-1 flex items-center gap-1 text-xs text-dim">{tx.schemaEditor.fieldRows2}<select
                value={f.itemType}
                aria-label={tx.schemaEditor.fieldRowsAriaLabel4}
                onChange={(e) => patch(i, { itemType: e.target.value as ItemType })}
                className={`${inputCls} w-24`}
              >
                {itemOptions}
              </select>
            </div>
          )}
          {(f.type === "object" || (f.type === "array" && f.itemType === "object")) && (
            <div className="mt-1">
              <FieldRows fields={f.children} onChange={(children) => patch(i, { children })} depth={depth + 1} compact={compact} />
              <AddButton onClick={() => patch(i, { children: [...f.children, newField()] })} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function AddButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-field border border-dashed border-line px-2 py-1 text-xs text-dim hover:border-ink hover:text-ink"
    >{tx.schemaEditor.addButton}</button>
  );
}

/**
 * Edits `output_schema` as rows ("필드") or as raw JSON ("원본 JSON"). Both write the same stored form:
 * a nested JSON Schema subset. Mount with `key={nodeId}` so the local row state resets per node.
 */
export function SchemaEditor({ schema, onChange, compact }: { schema: unknown; onChange: (s: Schema | undefined) => void; compact?: boolean }) {
  const [fields, setFields] = useState<Field[] | null>(() => schemaToFields(schema));
  const [tab, setTab] = useState<"rows" | "raw">(() => (schemaToFields(schema) === null ? "raw" : "rows"));
  const [rawText, setRawText] = useState("");
  const [rawError, setRawError] = useState<string | null>(null);

  const editRows = (next: Field[]) => {
    setFields(next);
    onChange(fieldsToSchema(next));
  };

  const openTab = (next: "rows" | "raw") => {
    if (next === "raw") {
      setRawText(schema ? JSON.stringify(schema, null, 2) : "");
      setRawError(null);
    } else {
      setFields(schemaToFields(schema));
    }
    setTab(next);
  };

  const editRaw = (text: string) => {
    setRawText(text);
    if (!text.trim()) {
      setRawError(null);
      return onChange(undefined);
    }
    try {
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error(tx.schemaEditor.schemaEditor);
      setRawError(null);
      onChange(parsed as Schema);
    } catch (e) {
      setRawError(e instanceof Error ? e.message : String(e));
    }
  };

  const tabCls = (active: boolean) =>
    `rounded-t-md px-3 py-1 text-xs ${active ? "bg-bg text-ink" : "text-dim hover:text-ink"}`;

  return (
    <div data-testid="schema-editor">
      {/* The station editor shows the field rows alone; the raw form stays for schemas rows cannot show. */}
      {(!compact || fields === null) && (
      <div className="flex gap-1 border-b border-line">
        <button type="button" className={tabCls(tab === "rows")} onClick={() => openTab("rows")}>{tx.schemaEditor.schemaEditor2}</button>
        <button type="button" className={tabCls(tab === "raw")} onClick={() => openTab("raw")}>{tx.schemaEditor.schemaEditor3}</button>
      </div>
      )}
      <div className="pt-2">
        {tab === "rows" && fields === null && (
          <p className="text-xs text-ink">{tx.schemaEditor.schemaEditor4}</p>
        )}
        {tab === "rows" && fields !== null && (
          <>
            {fields.length === 0 && !compact && <p className="mb-2 text-xs text-dim">{tx.schemaEditor.schemaEditor5}</p>}
            <FieldRows compact={compact} fields={fields} onChange={editRows} />
            <AddButton onClick={() => editRows([...fields, newField()])} />
          </>
        )}
        {tab === "raw" && (
          <>
            <textarea
              value={rawText}
              rows={10}
              spellCheck={false}
              aria-label={tx.schemaEditor.schemaEditorAriaLabel}
              data-testid="schema-raw"
              onChange={(e) => editRaw(e.target.value)}
              className={`${inputCls} resize-y text-xs`}
            />
            {rawError ? (
              <p className="mt-1 text-xs text-ink">{tx.schemaEditor.schemaEditor6(rawError)}</p>
            ) : (
              <p className="mt-1 text-xs text-dim">{tx.schemaEditor.schemaEditor7}</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
