"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { Library } from "@/lib/convert";
import { Modal } from "./Modal";
import { ko } from "../copy/ko";

const t = ko.connections;
type Model = NonNullable<Library["models"]>[number];

const users = (names: string[]) =>
  !names.length ? t.unused : t.usedBy(names.length > 2 ? t.usedByMore(names.slice(0, 2).join(", "), names.length - 2) : names.join(", "));

/** The installed models by size. Nothing is removed without a dialog that names it; the best model asks twice. */
export function ModelLibrary({ onChanged }: { onChanged: () => void }) {
  const [library, setLibrary] = useState<Library | null>(null);
  const [asking, setAsking] = useState<{ model: Model; again: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    api.ollamaLibrary().then(setLibrary).catch(() => setFailed(true));
  }, []);

  const confirm = async () => {
    if (!asking) return;
    const { model, again } = asking;
    if (model.best && !again) return setAsking({ model, again: true });
    setBusy(true);
    setFailed(false);
    try {
      setLibrary(await api.deleteModel(model.name, again));
      onChanged();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      setAsking(null);
    }
  };

  const models = library?.models ?? [];
  return (
    <div className="border-t border-line py-3 text-sm" data-testid="model-library">
      <p className="text-[13px] text-dim">{t.modelsIntro}</p>
      {!library && !failed && <p className="mt-2">{t.checking}</p>}
      {library && !models.length && <p className="mt-2">{t.noModels}</p>}
      {failed && <p role="alert" className="mt-2 rounded-field bg-tint-out text-on-tint-out px-3 py-2 text-[13px]">{t.removeFailed}</p>}
      <ul className="mt-2 flex flex-col">
        {models.map((m) => (
          <li key={m.name} className="flex items-start gap-3 border-b border-line py-2.5" data-testid="library-model">
            <div className="min-w-0 flex-1">
              <p className="font-medium [overflow-wrap:anywhere]">{m.name}{m.best && <span className="ml-2 rounded-full bg-tint-pass text-on-tint-pass px-2 py-0.5 text-[12px]">{t.bestTag}</span>}</p>
              <p className="text-[13px] text-dim [overflow-wrap:anywhere]">{t.modelSize(m.size_gb)}, {users(m.graphs ?? [])}</p>
            </div>
            <button type="button" className="text-[13px] underline" data-testid={`remove-${m.name}`} onClick={() => setAsking({ model: m, again: false })}>{t.remove}</button>
          </li>
        ))}
      </ul>
      {asking && (
        <Modal testId="remove-dialog" onClose={() => setAsking(null)}
          title={asking.again ? t.removeBest(asking.model.name, asking.model.size_gb) : t.removeAsk(asking.model.name, asking.model.size_gb)}>
          {!!asking.model.graphs?.length && <p className="w-full text-sm text-dim">{t.removeUsed(asking.model.graphs.length)}</p>}
          <button type="button" className="btn-secondary" data-testid="remove-cancel" autoFocus onClick={() => setAsking(null)}>{t.cancel}</button>
          <button type="button" className="btn-primary" data-testid="remove-confirm" disabled={busy} onClick={() => void confirm()}>{asking.again ? t.removeForGood : t.removeNext}</button>
        </Modal>
      )}
    </div>
  );
}
