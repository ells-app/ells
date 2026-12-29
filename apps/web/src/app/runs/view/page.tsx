import { Suspense } from "react";
import { RunDetailPage } from "./RunDetailPage";
import { tx } from "../../../copy";

export default function Page() {
  // useSearchParams() reads the URL at request time, so Next wants it inside a Suspense boundary.
  return (
    <Suspense fallback={<p className="p-6 text-dim">{tx.runsOnePage.pageFallback}</p>}>
      <RunDetailPage />
    </Suspense>
  );
}