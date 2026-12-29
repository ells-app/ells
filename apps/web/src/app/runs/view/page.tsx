import { Suspense } from "react";
import { RunDetailPage } from "./RunDetailPage";
import { ko } from "../../../copy/ko";

export default function Page() {
  // useSearchParams() reads the URL at request time, so Next wants it inside a Suspense boundary.
  return (
    <Suspense fallback={<p className="p-6 text-dim">{ko.runsOnePage.pageFallback}</p>}>
      <RunDetailPage />
    </Suspense>
  );
}