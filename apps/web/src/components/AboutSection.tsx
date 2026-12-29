"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { ko } from "../copy/ko";

export const RELEASES_URL = "https://github.com/ells-app/ells/releases";

/** Which version this is, where new ones appear, and the folder everything is kept in. */
export function AboutSection() {
  const [about, setAbout] = useState<{ version: string; data_dir: string } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => void api.about().then(setAbout).catch(() => undefined), []);
  return (
    <section className="rounded-card border border-line p-4" data-testid="about">
      <h2 className="mb-2 text-xs font-semibold text-dim">{ko.about.title}</h2>
      {about && (
        <div className="flex flex-col items-start gap-2 text-sm">
          <p data-testid="about-version">{ko.about.version(about.version)}</p>
          <p className="text-xs text-dim">{ko.about.meaning}</p>
          <a href={RELEASES_URL} target="_blank" rel="noreferrer" className="text-ink underline">{ko.about.releases}</a>
          <p className="break-all text-xs text-dim">{ko.about.folder(about.data_dir)}</p>
          <button type="button" className="btn-secondary" data-testid="open-data-folder"
            onClick={() => { setFailed(false); api.openDataFolder().catch(() => setFailed(true)); }}>{ko.about.openFolder}</button>
          {failed && <p className="text-xs text-dim">{ko.about.openFailed}</p>}
        </div>
      )}
    </section>
  );
}
