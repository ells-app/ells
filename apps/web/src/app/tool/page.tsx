import { Suspense } from "react";
import { ToolScreen } from "@/components/ToolScreen";

export default function Page() {
  // useSearchParams() needs a Suspense boundary.
  return (
    <Suspense>
      <ToolScreen />
    </Suspense>
  );
}
