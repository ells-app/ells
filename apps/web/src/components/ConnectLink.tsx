"use client";

import Link from "next/link";
import { useRunStore } from "@/store/runStore";
import { ko } from "../copy/ko";

const OPEN: Record<string, string> = { claude_code: "claude_code", codex: "codex", gemini_cli: "gemini_cli", ollama: "ollama", api: "api_keys" };
const KEYS: Record<string, string> = { anthropic: "key:anthropic", openai: "key:openai", gemini: "key:gemini" };

/** Next to the model of a station, when that model cannot be used yet. A new tab, so unsaved edits stay as they are. */
export function ConnectLink({ runner, model }: { runner: string; model: string }) {
  const status = useRunStore((s) => s.runners?.find((r) => r.name === runner));
  if (!status || !OPEN[runner]) return null;
  const provider = runner === "api" && model.includes("/") ? model.split("/")[0] : "";
  if (status.available && (!provider || status.providers?.[provider])) return null;
  return (
    <p className="-mt-1 mb-3">
      <Link href={`/connections?open=${KEYS[provider] ?? OPEN[runner]}`} target="_blank" className="text-[13px] font-bold underline" data-testid="connect-model">{ko.connections.connectModel}</Link>
    </p>
  );
}
