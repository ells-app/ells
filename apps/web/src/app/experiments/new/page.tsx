import { Suspense } from "react";
import { ExperimentForm } from "@/components/ExperimentForm";
import { tx } from "../../../copy";

export default function NewExperimentPage() {
  // useSearchParams() (the graphs to start from) needs a Suspense boundary.
  return (
    <Suspense fallback={<p className="p-6 text-dim">{tx.experimentsNewPage.newExperimentPageFallback}</p>}>
      <ExperimentForm />
    </Suspense>
  );
}