"use client";

import { isQuiet } from "@/lib/quiet";
import { useTutorialStore } from "@/store/tutorialStore";
import { useViewStore } from "@/store/viewStore";

/** Whether the warning about this station or line waits (lib/quiet.ts). */
export function useQuiet(level: string | undefined, id: string): boolean {
  const fresh = useViewStore((s) => s.fresh);
  const step = useTutorialStore((s) => s.step);
  return isQuiet(level, id, fresh, step);
}
