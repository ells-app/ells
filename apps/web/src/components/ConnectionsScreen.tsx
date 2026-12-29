"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { COMPANIES, WAYS, type Company } from "@/lib/ai";
import { CARDS, CONNECTION_IDS, detailLine, helperFor, needsConnecting, statusLabel, type ConnectionId, type HelperId } from "@/lib/connections";
import type { Connection } from "@/lib/convert";
import { useRunStore } from "@/store/runStore";
import { AppHeader } from "./AppHeader";
import { ConnectionHelper } from "./ConnectionHelper";
import { ko } from "../copy/ko";

/** A card's line: the dot, then what the check found. */
function State({ id, c, text }: { id: string; c: Connection | undefined; text: string }) {
  return (
    <p className="flex items-center gap-2 text-sm font-medium" data-testid="conn-state">
      {id !== "gpu" && <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: !c ? "var(--color-line)" : c.status === "ok" ? "var(--color-line-1)" : "var(--color-line-2)" }} />}
      {text}
    </p>
  );
}

/** Everything ells reaches outside itself, one card each. Each is checked on its own, so a slow one holds nobody up. */
export function ConnectionsScreen() {
  const [found, setFound] = useState<Partial<Record<ConnectionId, Connection>>>({});
  const [open, setOpen] = useState<HelperId | null>(null);
  const [menu, setMenu] = useState<ConnectionId | null>(null);
  const [tidy, setTidy] = useState(false); // the Ollama panel shows the model list
  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refreshRunners = useRunStore((s) => s.refreshRunners);

  const put = useCallback((id: ConnectionId, c: Connection) => {
    setFound((f) => ({ ...f, [id]: c }));
    void refreshRunners(); // the header's dots follow
  }, [refreshRunners]);

  const check = useCallback(async (id: ConnectionId) => {
    setFound((f) => ({ ...f, [id]: undefined }));
    try {
      const c = await api.connection(id);
      put(id, c);
      setError(null);
      // importing torch takes longer than a check may: the card is up already, the XPU answer follows
      if (id === "training" && c.xpu === null && c.version) put(id, await api.trainingXpu());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [put]);

  const checkAll = useCallback(() => CONNECTION_IDS.forEach((id) => void check(id)), [check]);

  useEffect(() => {
    // after the first paint: what to open comes from the address
    const timer = setTimeout(() => {
      checkAll();
      void api.connectionPaths().then((p) => setAutostart(Boolean(p.ollama_autostart))).catch(() => undefined);
      setOpen(helperFor(new URLSearchParams(window.location.search).get("open")));
    }, 0);
    return () => clearTimeout(timer);
  }, [checkAll]);

  const disconnect = async (id: ConnectionId) => {
    setMenu(null);
    const paths = await api.connectionPaths();
    await api.savePaths({ ...paths, [id === "project" ? "project_root" : "train_python"]: "" });
    await check(id);
  };
  const canDisconnect = (id: ConnectionId, c: Connection) => (id === "project" || id === "training") && !c.default_path;
  const show = (id: HelperId) => { setTidy(false); setOpen(id); };
  const loginCheck = async (id: "claude_code" | "codex" | "gemini_cli") => {
    setFound((f) => ({ ...f, [id]: undefined }));
    put(id, await (id === "claude_code" ? api.claudeLogin() : id === "codex" ? api.codexLogin() : api.geminiLogin()));
  };

  const companyCard = (company: Company) => {
    const { cli, provider } = WAYS[company];
    const c = found[cli];
    const keys = found.api_keys;
    const key = keys?.keys?.find((k) => k.provider === provider);
    const ready = c?.status === "ok" || Boolean(key?.set);
    const checking = !ready && (!c || !keys);
    return (
      <section key={company} className="card px-6 py-4" data-testid={`conn-${company}`} data-status={checking ? "checking" : ready ? "ok" : "off"}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 className="text-[15px] font-black">{ko.connections.names[company]}</h2>
          <span className="mr-auto text-[13px] text-dim">{ko.connections.uses[company]}</span>
          <p className="flex items-center gap-2 text-sm font-medium" data-testid="card-state">
            <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: checking ? "var(--color-line)" : ready ? "var(--color-line-1)" : "var(--color-line-2)" }} />
            {checking ? ko.connections.checking : ready ? ko.connections.status.ok : ko.connections.notConnected}
          </p>
          {!checking && !ready && <button type="button" className="btn-primary" data-testid="connect" onClick={() => show(cli)}>{ko.connections.connect}</button>}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3" data-testid={`line-${cli}`} data-status={c?.status ?? "checking"}>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-bold">{ko.connections.ways[cli]}</p>
            <State id={cli} c={c} text={statusLabel(cli, c)} />
            {c && <p className="mt-0.5 text-[13px] text-dim [overflow-wrap:anywhere]" data-testid="conn-detail">{detailLine(cli, c)}</p>}
          </div>
          {c && (needsConnecting(cli, c)
            ? <button type="button" className="btn-secondary" data-testid="connect-line" onClick={() => show(cli)}>{ko.connections.connect}</button>
            : (
              <div className="flex items-center gap-2">
                {(cli === "gemini_cli" || !c.logged_in) && <button type="button" className="btn-secondary" data-testid="login-check" onClick={() => void loginCheck(cli)}>{ko.connections.loginCheck}</button>}
                <button type="button" className="btn-secondary" data-testid="recheck" onClick={() => void check(cli)}>{ko.connections.recheck}</button>
              </div>
            ))}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3" data-testid={`line-key-${provider}`} data-status={!keys ? "checking" : key?.set ? "ok" : "no_key"}>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-bold">{ko.connections.keyWay(ko.connections.providers[provider])}</p>
            <p className="flex items-center gap-2 text-sm font-medium">
              <span aria-hidden className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: !keys ? "var(--color-line)" : key?.set ? "var(--color-line-1)" : "var(--color-line-2)" }} />
              {!keys ? ko.connections.checking : key?.set ? ko.connections.status.ok : ko.connections.status.no_key}
            </p>
            {key?.set && <p className="mt-0.5 text-[13px] text-dim">{ko.connections.keyHave(ko.connections.providers[provider], key.last4 ?? "")}</p>}
          </div>
          {keys && (key?.set
            ? <button type="button" className="btn-secondary" data-testid="key-manage" onClick={() => show(`key:${provider}`)}>{ko.connections.configure}</button>
            : <button type="button" className="btn-secondary" data-testid="connect-line" onClick={() => show(`key:${provider}`)}>{ko.connections.connect}</button>)}
        </div>
      </section>
    );
  };

  return (
    <div className="flex h-full flex-col">
      <AppHeader />
      <div className="flex min-h-0 flex-1">
        <main className="min-w-0 flex-1 overflow-auto" onClick={() => setMenu(null)}>
          <div className="page-column flex flex-col gap-3 px-8 py-9" data-testid="connections">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="text-2xl font-black">{ko.connections.title}</h1>
              <button type="button" className="btn-secondary ml-auto" data-testid="recheck-all" onClick={checkAll}>{ko.connections.recheckAll}</button>
            </div>
            <p className="mb-2 text-sm text-dim">{ko.connections.intro}</p>
            {error && <p role="alert" className="rounded-field border border-ink bg-tint-out text-on-tint-out px-3 py-2 text-sm">{ko.connections.loadError(error)}</p>}
            {CARDS.map((id) => {
              if ((COMPANIES as readonly string[]).includes(id)) return companyCard(id as Company);
              const what = id as "ollama" | "training" | "project" | "gpu";
              return otherCard(what);
            })}
          </div>
        </main>
        {open && <ConnectionHelper key={`${open}-${tidy}`} tidy={tidy} id={open} found={found[open.startsWith("key:") ? "api_keys" : (open as ConnectionId)]}
          onFound={(c) => put(open.startsWith("key:") ? "api_keys" : (open as ConnectionId), c)} onRecheck={() => check(open.startsWith("key:") ? "api_keys" : (open as ConnectionId))} onClose={() => setOpen(null)} />}
      </div>
    </div>
  );

  function otherCard(id: "ollama" | "training" | "project" | "gpu") {
              const c = found[id];
              const info = id === "gpu";
              return (
                <section key={id} className="card flex flex-wrap items-center gap-x-5 gap-y-2 px-6 py-4" data-testid={`conn-${id}`} data-status={c?.status ?? "checking"}>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-3">
                      <h2 className="text-[15px] font-black">{ko.connections.names[id]}</h2>
                      <span className="text-[13px] text-dim">{ko.connections.uses[id]}</span>
                    </div>
                    <div className="mt-1.5"><State id={id} c={c} text={statusLabel(id, c)} /></div>
                    {c && <p className="mt-0.5 text-[13px] text-dim [overflow-wrap:anywhere]" data-testid="conn-detail">{detailLine(id, c)}</p>}
                  </div>
                  {c && !info && (needsConnecting(id, c)
                    ? <button type="button" className="btn-primary" data-testid="connect" onClick={() => { setTidy(false); setOpen(id); }}>{ko.connections.connect}</button>
                    : (
                      <div className="relative flex items-center gap-2">
                        <button type="button" className="btn-secondary" data-testid="recheck" onClick={() => void check(id)}>{ko.connections.recheck}</button>
                        <button type="button" className="btn-secondary" aria-label={ko.connections.menu(ko.connections.names[id])} data-testid="conn-menu"
                          onClick={(e) => { e.stopPropagation(); setMenu(menu === id ? null : id); }}>⋯</button>
                        {menu === id && (
                          <div className="absolute right-0 top-full z-10 mt-1 flex w-36 flex-col rounded-panel border border-line bg-surface p-1 shadow-lg">
                            {id === "ollama"
                              ? <Link href="/settings" className="rounded-field px-3 py-1.5 text-sm hover:bg-bg">{ko.connections.configure}</Link>
                              : <button type="button" className="rounded-field px-3 py-1.5 text-left text-sm hover:bg-bg" onClick={() => setOpen(id)}>{ko.connections.configure}</button>}
                            {id === "ollama" && <button type="button" className="rounded-field px-3 py-1.5 text-left text-sm hover:bg-bg" data-testid="tidy-models" onClick={() => { setTidy(true); setOpen(id); }}>{ko.connections.models_title}</button>}
                            {canDisconnect(id, c) && <button type="button" className="rounded-field px-3 py-1.5 text-left text-sm hover:bg-bg" onClick={() => void disconnect(id)}>{ko.connections.disconnect}</button>}
                          </div>
                        )}
                      </div>
                    ))}
                  {id === "ollama" && autostart !== null && (
                    <label className="flex w-full items-center gap-2 text-[13px]">
                      <input type="checkbox" checked={autostart} data-testid="ollama-autostart" onChange={async (e) => {
                        const on = e.target.checked;
                        setAutostart(on);
                        try {
                          await api.savePaths({ ...(await api.connectionPaths()), ollama_autostart: on });
                        } catch (err) {
                          setAutostart(!on);
                          setError(err instanceof Error ? err.message : String(err));
                        }
                      }} />
                      {ko.connections.autostart}
                    </label>
                  )}
                </section>
              );
  }
}
