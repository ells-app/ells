import { Suspense } from "react";
import { ExperimentForm } from "@/components/ExperimentForm";
import { ko } from "../../../copy/ko";

export default function NewExperimentPage() {
  // useSearchParams() (the graphs to start from) needs a Suspense boundary.
  return (
    <Suspense fallback={<p className="p-6 text-dim">{ko.experimentsNewPage.newExperimentPageFallback}</p>}>
      <ExperimentForm />
    </Suspense>
  );
}