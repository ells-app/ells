"use client";

import { useSearchParams } from "next/navigation";
import { RunDetailView } from "@/components/RunDetail";

/** The id is in the query (lib/routes.ts), so this page can be exported as a static file. */
export function RunDetailPage() {
  const id = useSearchParams().get("id") ?? "";
  return <RunDetailView key={id} runId={id} />;
}
