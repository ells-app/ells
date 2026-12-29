"use client";

import { useSyncExternalStore } from "react";

const never = () => () => {};

/**
 * The exported HTML is written in one language before anyone's choice is known. So it holds no sentences: the page
 * is drawn in the browser, where the language is settled, and English never flashes Korean first.
 */
export function LangGate({ children }: { children: React.ReactNode }) {
  const inBrowser = useSyncExternalStore(never, () => true, () => false);
  return inBrowser ? <>{children}</> : null;
}
