import { Suspense } from "react";
import { ExperimentPage } from "./ExperimentPage";
import { ko } from "../../../copy/ko";

export default function Page() {
  return (
    <Suspense fallback={<p className="p-6 text-dim">{ko.experimentsOnePage.pageFallback}</p>}>
      <ExperimentPage />
    </Suspense>
  );
}