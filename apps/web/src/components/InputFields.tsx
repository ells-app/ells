"use client";

import { useRef, useState } from "react";
import { api } from "@/lib/api";
import type { Folders, InputConfig } from "@/lib/convert";
import { ko } from "../copy/ko";

export function inputOf(config: Record<string, unknown>): InputConfig {
  return {
    kind: (config.kind as InputConfig["kind"]) ?? "text",
    text: String(config.text ?? ""),
    files: Array.isArray(config.files) ? (config.files as string[]) : [],
    folder: String(config.folder ?? ""),
    csv: config.csv === true,
  };
}

/** Whether there is anything in the box to run on. */
export const hasInput = (v: InputConfig): boolean =>
  v.kind === "file" ? (v.files?.length ?? 0) > 0 : v.kind === "folder" ? v.folder.trim() !== "" : (v.text ?? "").trim() !== "";

const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path;
const ACCEPT = ".txt,.md,.pdf,.docx,.csv,.py,.js,.jsx,.ts,.tsx,.java,.c,.h,.cpp,.cs,.go,.rs,.rb,.php,.sql,.html,.css,.json,.yaml,.yml,.toml,.sh,.ps1";

function FolderBrowser({ start, onPick }: { start: string; onPick: (path: string) => void }) {
  const [at, setAt] = useState<Folders | null>(null);
  const [error, setError] = useState<string | null>(null);
  const go = (path: string) =>
    api.folders(path).then((f) => { setAt(f); setError(null); }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  if (!at) {
    return (
      <>
        <button type="button" className="btn-secondary mt-2" data-testid="folder-browse" onClick={() => void go(start)}>{ko.team.folderBrowse}</button>
        {error && <p role="alert" className="mt-1 text-sm text-alert">{error}</p>}
      </>
    );
  }
  const join = (name: string) => (at.path ? `${at.path.replace(/[\\/]$/, "")}\\${name}` : name);
  return (
    <div className="mt-2 rounded-field border border-line p-2 text-sm">
      <p className="mb-1 break-all text-xs text-dim">{at.path}</p>
      <ul className="max-h-48 overflow-y-auto">
        {at.parent !== null && <li><button type="button" className="w-full px-2 py-1 text-left hover:bg-bg" onClick={() => void go(at.parent ?? "")}>{ko.team.folderUp}</button></li>}
        {at.folders.map((name) => (
          <li key={name}><button type="button" className="w-full px-2 py-1 text-left hover:bg-bg" onClick={() => void go(join(name))}>{name}</button></li>
        ))}
      </ul>
      <button type="button" className="btn-secondary mt-2" disabled={!at.path} onClick={() => { onPick(at.path); setAt(null); }}>{ko.team.folderPick}</button>
    </div>
  );
}

/** What goes into the team: files, pasted text, a folder or a list. Used in the editor, the tool screen and measuring. */
export function InputFields({ value, onChange }: { value: InputConfig; onChange: (patch: Partial<InputConfig>) => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const files = value.files ?? [];

  const add = async (picked: File[]) => {
    setBusy(true);
    setProblems([]);
    const added: string[] = [];
    const failed: string[] = [];
    for (const file of picked) {
      try {
        const up = await api.upload(file);
        if (up.error) failed.push(`${up.name}: ${up.error}`);
        else added.push(up.path);
      } catch (e) {
        failed.push(`${file.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (added.length) onChange({ files: [...files, ...added.filter((p) => !files.includes(p))] });
    setProblems(failed);
    setBusy(false);
  };

  return (
    <div data-testid="input-fields">
      <div className="mb-2 flex flex-wrap gap-1.5" role="radiogroup" aria-label={ko.team.kind}>
        {(["file", "text", "folder", "list"] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={value.kind === k} data-testid={`input-kind-${k}`}
            className={`rounded-field border px-2.5 py-1 text-[13px] ${value.kind === k ? "border-ink font-bold text-ink" : "border-line text-dim hover:text-ink"}`}
            onClick={() => onChange({ kind: k })}>
            {ko.team.kinds[k]}
          </button>
        ))}
      </div>
      {value.kind === "file" && (
        <>
          <button type="button" className="btn-secondary" disabled={busy} data-testid="choose-files" onClick={() => picker.current?.click()}>
            {busy ? ko.team.uploading : ko.team.choose}
          </button>
          <input ref={picker} type="file" multiple hidden accept={ACCEPT} data-testid="file-input"
            onChange={(e) => {
              const picked = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (picked.length) void add(picked);
            }} />
          <p className="mt-1 text-xs leading-relaxed text-dim">{ko.team.fileHint}</p>
          <ul className="mt-2 flex flex-col gap-1">
            {files.map((path) => (
              <li key={path} className="flex items-center gap-2 rounded-field bg-bg px-2.5 py-1.5 text-sm">
                <span className="min-w-0 flex-1 truncate" title={path}>{fileName(path)}</span>
                <button type="button" className="text-dim hover:text-ink" aria-label={ko.team.remove(fileName(path))} onClick={() => onChange({ files: files.filter((p) => p !== path) })}>×</button>
              </li>
            ))}
          </ul>
        </>
      )}
      {(value.kind === "text" || value.kind === "list") && (
        <label className="block">
          <span className="mb-1 block text-xs text-dim">{value.kind === "text" ? ko.team.textLabel : ko.team.listLabel}</span>
          <textarea rows={6} className="field" data-testid="input-text" value={value.text ?? ""} onChange={(e) => onChange({ text: e.target.value })} />
        </label>
      )}
      {value.kind === "list" && (
        <div className="mt-1 flex flex-wrap items-center gap-3 text-[13px]">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={value.csv === true} data-testid="input-csv" onChange={(e) => onChange({ csv: e.target.checked })} />
            {ko.team.csvLabel}
          </label>
          <label className="cursor-pointer underline">
            {ko.team.csvFile}
            <input type="file" accept=".csv,text/csv" hidden onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void file.text().then((text) => onChange({ text, csv: true }));
            }} />
          </label>
        </div>
      )}
      {value.kind === "folder" && (
        <>
          <label className="block">
            <span className="mb-1 block text-xs text-dim">{ko.team.folderLabel}</span>
            <input className="field" data-testid="input-folder" value={value.folder} onChange={(e) => onChange({ folder: e.target.value })} />
          </label>
          <p className="mt-1 text-xs text-dim">{ko.team.folderHint}</p>
          <FolderBrowser start={value.folder} onPick={(folder) => onChange({ folder })} />
        </>
      )}
      {problems.map((p) => <p key={p} role="alert" className="mt-1 text-sm text-alert">{p}</p>)}
    </div>
  );
}
