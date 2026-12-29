"use client";

import { useRef, useState } from "react";
import { fromTokens, templateParts, toTokens } from "@/lib/names";
import { insertAt } from "@/lib/preview";
import { ko } from "../copy/ko";

/**
 * "보낼 내용": inputs are drawn as chips (the stored syntax in the tooltip). While typing, the box is plain text and an
 * input reads 〔논문〕. What is saved is always the engine's own syntax.
 */
export function TemplateBox({ value, labels, rows, onChange }: { value: string; labels: Map<string, string>; rows: number; onChange: (v: string) => void }) {
  const [editing, setEditing] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const placed = useRef(false); // until the box has been in use, a value goes to the end

  const show = () => {
    setEditing(true);
    // Opened by a click, the caret goes to the end, so an inserted value lands there unless it is moved.
    requestAnimationFrame(() => {
      const el = box.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    });
  };
  const insert = (label: string) => {
    const text = toTokens(value, labels);
    const at = placed.current ? box.current : null;
    const next = insertAt(text, `〔${label}〕`, at?.selectionStart ?? text.length, at?.selectionEnd ?? text.length);
    onChange(fromTokens(next.text, labels));
    requestAnimationFrame(() => box.current?.setSelectionRange(next.caret, next.caret));
  };

  return (
    <div className="mb-3">
      <span className="mb-1 block text-[13px] font-bold">{ko.templateBox.templateBox}</span>
      {editing ? (
        <textarea ref={box} className="field resize-y" rows={rows} value={toTokens(value, labels)} data-testid="template-input" aria-label={ko.templateBox.templateBox}
          onFocus={() => (placed.current = true)}
          onBlur={(e) => e.relatedTarget?.getAttribute("data-insert") == null && (setEditing(false), (placed.current = false))}
          onChange={(e) => onChange(fromTokens(e.target.value, labels))} />
      ) : (
        <div role="button" tabIndex={0} aria-label={ko.templateBox.templateBoxAriaLabel} data-testid="template-view" onClick={show}
          onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), show())}
          className="field cursor-text overflow-auto whitespace-pre-wrap break-words leading-7"
          style={{ minHeight: rows * 24, maxHeight: rows * 40 }}>
          {value
            ? templateParts(value, labels).map((p, i) => ("chip" in p ? <span key={i} className="chip-in !bg-tint-pass !text-on-tint-pass font-bold">{p.chip}</span> : <span key={i}>{p.text}</span>))
            : <span className="text-dim">{ko.templateBox.templateBox2}</span>}
        </div>
      )}
      {labels.size > 0 ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-dim">{ko.templateBox.templateBox3}</span>
          {[...labels].map(([name, label]) => (
            <button key={name} type="button" className="btn-quiet" data-insert data-testid={`insert-${name}`}
              onMouseDown={(e) => e.preventDefault()} onClick={() => insert(label)}>
              {label}
            </button>
          ))}
        </div>
      ) : (
        <p className="mt-1 text-xs text-dim">{ko.templateBox.templateBox4}</p>
      )}
    </div>
  );
}
