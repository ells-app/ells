import { Suspense } from "react";
import { ExperimentPage } from "./ExperimentPage";
import { tx } from "../../../copy";

export default function Page() {
  return (
    <Suspense fallback={<p className="p-6 text-dim">{tx.experimentsOnePage.pageFallback}</p>}>
      <ExperimentPage />
    </Suspense>
  );
}