"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { Helper } from "@/lib/convert";
import { ko } from "../copy/ko";

/** The AI that writes drafts and edits right now. Null until the engine has answered (or when it cannot). */
export function useHelperAi(): Helper | null {
  const [helper, setHelper] = useState<Helper | null>(null);
  useEffect(() => {
    api.helper().then(setHelper).catch(() => setHelper(null));
  }, []);
  return helper;
}

/** In place of a feature that needs an AI when none is connected. A new tab, so unsaved edits stay as they are. */
export function NeedsAi({ className = "" }: { className?: string }) {
  return (
    <p className={`text-[13px] text-dim ${className}`} data-testid="needs-ai">
      {ko.ai.needs}{" "}
      <Link href="/connections" target="_blank" className="font-bold text-ink underline">{ko.connections.connect}</Link>
    </p>
  );
}
