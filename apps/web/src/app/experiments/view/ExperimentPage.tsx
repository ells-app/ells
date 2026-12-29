"use client";

import { useSearchParams } from "next/navigation";
import { ExperimentResultView } from "@/components/ExperimentResultView";

/** The id is in the query (lib/routes.ts), so this page can be exported as a static file. */
export function ExperimentPage() {
  const id = useSearchParams().get("id") ?? "";
  return <ExperimentResultView key={id} expId={id} />;
}
