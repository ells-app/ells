"use client";

import { useEffect, useState } from "react";
import { useLinkStore } from "@/store/linkStore";
import { ko } from "../copy/ko";

/** While a line waits for its other end: a few words beside the pointer. Esc gives up. */
export function LinkHint() {
  const linking = useLinkStore((s) => s.linking);
  if (!linking) return null;
  return <Following key={`${linking.from} ${linking.x} ${linking.y}`} x={linking.x} y={linking.y} />;
}

function Following({ x, y }: { x: number; y: number }) {
  const [at, setAt] = useState({ x, y });
  useEffect(() => {
    const move = (e: PointerEvent) => setAt({ x: e.clientX, y: e.clientY });
    const key = (e: KeyboardEvent) => e.key === "Escape" && useLinkStore.getState().cancel();
    window.addEventListener("pointermove", move);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("keydown", key);
    };
  }, []);
  return (
    <p role="status" data-testid="link-hint" className="pointer-events-none fixed z-50 whitespace-nowrap rounded-field bg-ink px-3 py-1.5 text-[13px] text-on-ink" style={{ left: at.x + 16, top: at.y + 16 }}>
      {ko.canvas.linkHint}
    </p>
  );
}
