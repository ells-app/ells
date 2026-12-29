"use client";

import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { isCli, type HelperId, type Provider } from "@/lib/connections";
import type { Connection, Folders, KeyTest, PullState } from "@/lib/convert";
import { ModelLibrary } from "./ModelLibrary";
import { ko } from "../copy/ko";

type Props = { id: HelperId; found: Connection | undefined; onFound: (c: Connection) => void; onRecheck: () => Promise<void>; onClose: () => void; tidy?: boolean };

const t = ko.connections;
const CLI = {
  claude_code: { install: "npm install -g @anthropic-ai/claude-code", installText: t.claudeInstall, loginText: t.claudeLogin, login: "claude", errorText: t.claudeError, version: "claude --version", check: () => api.claudeLogin() },
  codex: { install: "npm install -g @openai/codex", installText: t.codexInstall, loginText: t.codexLogin, login: "codex login", errorText: t.codexError, version: "codex --version", check: () => api.codexLogin() },
  gemini_cli: { install: "npm install -g @google/gemini-cli", installText: t.geminiInstall, loginText: t.geminiLogin, login: "gemini", errorText: t.geminiError, version: "gemini --version", check: () => api.geminiLogin() },
} as const;

function Command({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 flex items-start gap-2 rounded-field border border-line bg-bg p-2">
      <code className="min-w-0 flex-1 text-[12.5px] [overflow-wrap:anywhere]">{text}</code>
      <button type="button" className="shrink-0 text-[12.5px] underline" onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true))}>{copied ? t.copied : t.copy}</button>
    </div>
  );
}

const Step = ({ children }: { children: ReactNode }) => <div className="border-t border-line py-3 text-sm leading-relaxed" data-testid="helper-step">{children}</div>;

/** The panel on the right: only the steps the present state still needs. */
export function ConnectionHelper({ id, found, onFound, onRecheck, onClose, tidy }: Props) {
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setTried(true);
    }
  };
  const confirm = (check: () => Promise<void> = onRecheck) => (
    <button type="button" className="btn-secondary mt-3" data-testid="helper-check" disabled={busy} onClick={() => void run(check)}>{t.check}</button>
  );

  const status = found?.status;
  const provider = id.startsWith("key:") ? (id.slice(4) as Provider) : null;
  const cli = isCli(id) ? CLI[id] : null;
  const title = provider ? t.keyWay(t.providers[provider]) : t.names[id as keyof typeof t.names];
  const done = status === "ok" && !tidy && !provider && id !== "project" && id !== "training";
  return (
    <aside className="flex w-[380px] shrink-0 flex-col overflow-auto border-l border-line bg-surface px-5 py-4" data-testid="helper" aria-label={title}>
      <div className="flex items-center">
        <h2 className="mr-auto text-lg font-black">{title}</h2>
        <button type="button" className="text-[13px] underline" data-testid="helper-close" onClick={onClose}>{t.close}</button>
      </div>
      <p className="mb-3 mt-1 text-[13px] text-dim">{t.uses[provider ? "api_keys" : (id as keyof typeof t.uses)]}</p>

      {!found && <Step>{t.checking}</Step>}
      {done && <Step><span data-testid="helper-done">{t.done}</span></Step>}

      {cli && found && !done && (
        <Step>
          {status === "missing" ? <><p>{cli.installText}</p><Command text={cli.install} /></>
            : status === "logged_out" ? <><p>{found.api_login ? t.codexApiLogin : cli.loginText}</p><Command text={cli.login} />{id === "gemini_cli" && <p className="mt-2 text-[13px] text-dim">{t.geminiCheckNote}</p>}</>
              : <><p>{cli.errorText}</p><Command text={cli.version} /></>}
          {confirm(status === "logged_out" ? async () => onFound(await cli.check()) : onRecheck)}
        </Step>
      )}

      {id === "ollama" && status === "missing" && (
        <Step>
          <p>{t.ollamaInstall}</p>
          <a href="https://ollama.com/download" target="_blank" rel="noreferrer" className="font-bold underline">{t.ollamaDownload}</a>
          <div>{confirm()}</div>
        </Step>
      )}
      {id === "ollama" && status === "off" && (
        <Step>
          <p>{t.ollamaOff}</p>
          <button type="button" className="btn-primary mt-3" data-testid="start-ollama" disabled={busy} onClick={() => void run(async () => onFound(await api.startOllama()))}>{busy ? t.ollamaStarting : t.ollamaStart}</button>
          {tried && !busy && <p className="mt-2 text-[13px]">{t.ollamaFailed}</p>}
          <div>{confirm()}</div>
        </Step>
      )}
      {id === "ollama" && tidy && <ModelLibrary onChanged={() => void onRecheck()} />}
      {id === "ollama" && status === "no_model" && <Pull onDone={onRecheck} />}

      {provider && found && <Keys provider={provider} found={found} onFound={onFound} />}

      {(id === "project" || id === "training") && found && <Folder id={id} found={found} onRecheck={onRecheck} />}

      {tried && !busy && !done && cli && <p className="text-[13px]" role="status">{t.stillNot}</p>}
      {error && <p role="alert" className="mt-2 rounded-field bg-tint-out text-on-tint-out px-3 py-2 text-[13px]">{error}</p>}
    </aside>
  );
}

function Pull({ onDone }: { onDone: () => Promise<void> }) {
  const [state, setState] = useState<PullState | null>(null);
  const pulling = state?.progress.status === "pulling";
  useEffect(() => {
    void api.pullState().then(setState).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!pulling) return;
    const timer = setInterval(() => void api.pullState().then((s) => {
      setState(s);
      if (s.progress.status === "done") void onDone();
    }).catch(() => undefined), 1000);
    return () => clearInterval(timer);
  }, [pulling, onDone]);
  if (!state) return <Step>{t.checking}</Step>;
  return (
    <Step>
      <p>{t.pullIntro}</p>
      <p className="text-[13px] text-dim">{t.diskFree(state.disk_free_gb)}</p>
      <ul className="mt-2 flex flex-col gap-2">
        {state.recommended.map((m) => {
          const short = state.disk_free_gb < m.size_gb * 1.1;
          return (
            <li key={m.name} className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{m.name}</span>
              <span className="mr-auto text-[13px] text-dim">{t.pullSize(m.size_gb)}</span>
              <button type="button" className="btn-secondary" data-testid={`pull-${m.name}`} disabled={pulling || short} onClick={() => void api.pullModel(m.name).then(setState)}>{t.pull}</button>
              {short && <span className="w-full text-[13px]">{t.diskShort(state.disk_free_gb)}</span>}
            </li>
          );
        })}
      </ul>
      {pulling && <p className="mt-2" role="status">{t.pulling(state.progress.model, state.progress.percent)}</p>}
      {state.progress.status === "error" && <p className="mt-2" role="alert">{t.pullFailed}</p>}
    </Step>
  );
}

function Keys({ provider, found, onFound }: { provider: Provider; found: Connection; onFound: (c: Connection) => void }) {
  const [key, setKey] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [tests, setTests] = useState<Record<string, KeyTest | "busy">>({});
  const save = async () => {
    try {
      onFound(await api.saveKey(provider, key));
      setInvalid(false);
      setTests((x) => ({ ...x, [provider]: undefined as unknown as KeyTest }));
    } catch {
      setInvalid(true);
    } finally {
      setKey(""); // the value does not stay on the screen
    }
  };
  const saved = (found.keys ?? []).filter((k) => k.set && k.provider === provider);
  return (
    <>
      <Step>
        <label className="mt-2 block text-[13px] font-bold">{t.keyInput}
          <input type="password" autoComplete="off" className="field mt-1" value={key} placeholder={t.keyPlaceholder} data-testid="key-input" onChange={(e) => setKey(e.target.value)} />
        </label>
        <p className="mt-1 text-[13px] text-dim">{t.keyWhere}</p>
        {invalid && <p className="mt-1 text-[13px]" role="alert">{t.keyInvalid}</p>}
        <button type="button" className="btn-primary mt-3" data-testid="key-save" disabled={!key.trim()} onClick={() => void save()}>{t.keySave}</button>
      </Step>
      {saved.length > 0 && (
        <Step>
          <p className="text-[13px] text-dim">{t.keyTestCost}</p>
          {saved.map((k) => {
            const test = tests[k.provider];
            return (
              <div key={k.provider} className="mt-2 flex flex-wrap items-center gap-2">
                <span className="mr-auto">{t.keyHave(t.providers[provider], k.last4 ?? "")}</span>
                <button type="button" className="btn-secondary" data-testid={`key-test-${k.provider}`} disabled={test === "busy"}
                  onClick={async () => { setTests((x) => ({ ...x, [k.provider]: "busy" })); const r = await api.testKey(k.provider); setTests((x) => ({ ...x, [k.provider]: r })); }}>
                  {test === "busy" ? t.keyTesting : t.keyTest}
                </button>
                {k.source === "file"
                  ? <button type="button" className="text-[13px] underline" onClick={async () => onFound(await api.removeKey(k.provider))}>{t.keyRemove}</button>
                  : <span className="w-full text-[13px] text-dim">{t.keySystem}</span>}
                {test && test !== "busy" && <span className="w-full text-[13px]" role="status">{test.ok ? t.keyOk : t.keyFail[test.reason ?? "other"]}</span>}
              </div>
            );
          })}
        </Step>
      )}
    </>
  );
}

function Folder({ id, found, onRecheck }: { id: "project" | "training"; found: Connection; onRecheck: () => Promise<void> }) {
  const [browse, setBrowse] = useState<Folders | null>(null);
  const key = id === "project" ? "project_root" : "train_python";
  const go = (path: string) => void api.folders(path).then(setBrowse);
  const choose = async (path: string) => {
    await api.savePaths({ ...(await api.connectionPaths()), [key]: path });
    setBrowse(null);
    await onRecheck();
  };
  const join = (base: string, name: string) => (!base ? name : `${base.replace(/[\\/]$/, "")}\\${name}`);
  const missing = found.missing ?? [];
  return (
    <>
      <Step>
        <p>{id === "project" ? t.pickProject : t.pickTraining}</p>
        <p className="mt-2 text-[13px] text-dim">{id === "project" ? t.folderNow : t.pythonNow}</p>
        <p className="text-[13px] [overflow-wrap:anywhere]">{found.path}</p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" className="btn-secondary" data-testid="pick-folder" onClick={() => go((found.path ?? "").replace(/[\\/](Scripts[\\/]python\.exe|bin[\\/]python)$/, ""))}>{t.pick}</button>
          {!found.default_path && <button type="button" className="text-[13px] underline" onClick={() => void choose("")}>{t.useDefault}</button>}
        </div>
        {browse && (
          <div className="mt-3 rounded-field border border-line" data-testid="folder-browser">
            <p className="border-b border-line px-2 py-1.5 text-[12.5px] [overflow-wrap:anywhere]">{browse.path || "PC"}</p>
            <ul className="max-h-56 overflow-auto py-1">
              {browse.parent !== null && <li><button type="button" className="w-full px-2 py-1 text-left text-[13px] font-bold hover:bg-bg" onClick={() => go(browse.parent ?? "")}>{t.pickUp}</button></li>}
              {browse.folders.map((name) => <li key={name}><button type="button" className="w-full px-2 py-1 text-left text-[13px] hover:bg-bg" onClick={() => go(join(browse.path, name))}>{name}</button></li>)}
              {!browse.folders.length && <li className="px-2 py-1 text-[13px] text-dim">{t.pickEmpty}</li>}
            </ul>
            {browse.path && <button type="button" className="btn-primary m-2" data-testid="pick-this" onClick={() => void choose(browse.path)}>{t.pickThis}</button>}
          </div>
        )}
      </Step>
      {missing.length > 0 && (
        <Step>
          <p>{id === "training" ? t.installHint : t.filesMissing}</p>
          {id === "training" ? <Command text={`& "${found.path}" -m pip install ${missing.join(" ")}`} /> : <ul className="mt-1 list-disc pl-5 text-[13px]">{missing.map((m) => <li key={m}>{m}</li>)}</ul>}
        </Step>
      )}
      <Step>
        {found.status === "ok" ? <p data-testid="helper-done">{t.done}</p> : <p className="text-[13px]">{t.stillNot}</p>}
        <button type="button" className="btn-secondary mt-3" data-testid="helper-check" onClick={() => void onRecheck()}>{t.check}</button>
      </Step>
    </>
  );
}
