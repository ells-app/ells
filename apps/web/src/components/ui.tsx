"use client";

import { useState, type ReactNode } from "react";
import { hasPlaceholder, readable } from "@/lib/placeholders";
import { ko } from "../copy/ko";

export const inputCls = "field";

/** A hint longer than this starts folded: the form stays scannable and the explanation is one click away. */
const FOLD_AT = 50;

export function Help({ about, children }: { about: string; children: ReactNode }) {
  return (
    <details className="mt-1 text-xs leading-relaxed text-dim">
      <summary className="cursor-pointer select-none hover:text-ink">{ko.ui.help(about)}</summary>
      <div className="mt-1">{children}</div>
    </details>
  );
}

export function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="mb-3 block">
      <span className="mb-1 block text-xs font-medium text-dim">{label}</span>
      {children}
      {typeof hint === "string" && hint.length > FOLD_AT
        ? <Help about={label.replace(/\s*\(.*\)$/, "")}>{hint}</Help>
        : hint && <span className="mt-1 block text-xs leading-relaxed text-dim">{hint}</span>}
    </label>
  );
}

export function TextInput(props: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  mono?: boolean;
  testId?: string;
  list?: string;
}) {
  return (
    <input
      type="text"
      value={props.value}
      list={props.list}
      placeholder={props.placeholder}
      data-testid={props.testId}
      onChange={(e) => props.onChange(e.target.value)}
      className={`${inputCls} ${props.mono ? "" : ""}`}
    />
  );
}

/** A setting the engine fills in at run time shows what it stands for; click to see and edit the raw text. */
export function AutoInput(props: Parameters<typeof TextInput>[0]) {
  const [editing, setEditing] = useState(false);
  if (editing || !hasPlaceholder(props.value)) {
    return <span className="block" onBlur={() => setEditing(false)}><TextInput {...props} /></span>;
  }
  return (
    <button type="button" className={`${inputCls} text-left`} title={ko.ui.autoInputTitle(props.value)} data-testid={props.testId} onClick={() => setEditing(true)}>
      {readable(props.value)}
    </button>
  );
}

export function TextArea(props: {
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  placeholder?: string;
  mono?: boolean;
  testId?: string;
}) {
  return (
    <textarea
      value={props.value}
      rows={props.rows ?? 3}
      placeholder={props.placeholder}
      data-testid={props.testId}
      onChange={(e) => props.onChange(e.target.value)}
      className={`${inputCls} resize-y ${props.mono ? " text-xs" : ""}`}
    />
  );
}

export function NumberInput(props: {
  value: number | undefined;
  onChange: (v: number | undefined) => void;
  placeholder?: string;
  min?: number;
  step?: number;
  testId?: string;
}) {
  return (
    <input
      type="number"
      value={props.value ?? ""}
      min={props.min}
      step={props.step}
      placeholder={props.placeholder}
      data-testid={props.testId}
      onChange={(e) => props.onChange(e.target.value === "" ? undefined : Number(e.target.value))}
      className={`${inputCls}`}
    />
  );
}

export function Select(props: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string; disabled?: boolean }[];
  testId?: string;
}) {
  return (
    <select
      value={props.value}
      data-testid={props.testId}
      onChange={(e) => props.onChange(e.target.value)}
      className={inputCls}
    >
      {props.options.map((o) => (
        <option key={o.value} value={o.value} disabled={o.disabled}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className="mb-2 mt-5 border-t border-line pt-3 text-xs font-semibold text-dim">{children}</h3>;
}
