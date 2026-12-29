"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { tx } from "../copy";

export const RELEASES_URL = "https://github.com/ells-app/ells/releases";

/** Which version this is, where new ones appear, and the folder everything is kept in. */
export function AboutSection() {
  const [about, setAbout] = useState<{ version: string; data_dir: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [update, setUpdate] = useState<Awaited<ReturnType<typeof api.checkUpdate>> | "checking" | null>(null);
  const check = () => {
    setUpdate("checking");
    api.checkUpdate().then(setUpdate, () => setUpdate({ status: "offline", version: "", url: RELEASES_URL }));
  };
  useEffect(() => void api.about().then(setAbout).catch(() => undefined), []);
  return (
    <section className="rounded-card border border-line p-4" data-testid="about">
      <h2 className="mb-2 text-xs font-semibold text-dim">{tx.about.title}</h2>
      {about && (
        <div className="flex flex-col items-start gap-2 text-sm">
          <p data-testid="about-version">{tx.about.version(about.version)}</p>
          <p className="text-xs text-dim">{tx.about.meaning}</p>
          <button type="button" className="btn-secondary" data-testid="check-update" disabled={update === "checking"} onClick={check}>
            {update === "checking" ? tx.about.checking : tx.about.check}
          </button>
          {update && update !== "checking" && (
            <p role="status" className="text-sm" data-testid="update-result">
              {update.status === "newer" ? tx.about.newer(update.version) : update.status === "latest" ? tx.about.latest : update.status === "offline" ? tx.about.offline : tx.about.refused}
            </p>
          )}
          {update && update !== "checking" && update.status === "newer" && (
            <a href={update.url} target="_blank" rel="noreferrer" className="btn-primary">{tx.about.openRelease}</a>
          )}
          <a href={RELEASES_URL} target="_blank" rel="noreferrer" className="text-ink underline">{tx.about.releases}</a>
          <p className="break-all text-xs text-dim">{tx.about.folder(about.data_dir)}</p>
          <button type="button" className="btn-secondary" data-testid="open-data-folder"
            onClick={() => { setFailed(false); api.openDataFolder().catch(() => setFailed(true)); }}>{tx.about.openFolder}</button>
          {failed && <p className="text-xs text-dim">{tx.about.openFailed}</p>}
        </div>
      )}
    </section>
  );
}
