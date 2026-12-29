import { Suspense } from "react";
import { CompareScreen } from "@/components/CompareScreen";

export default function Page() {
  // useSearchParams() needs a Suspense boundary.
  return (
    <Suspense>
      <CompareScreen />
    </Suspense>
  );
}
