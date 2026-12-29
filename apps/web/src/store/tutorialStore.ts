/** Which step of the first-run tutorial is shown; whether it was ever seen is kept in the engine's settings. */
import { create } from "zustand";
import { api } from "@/lib/api";

type TutorialState = {
  /** null = not running. 0..6 are the steps, 7 is the closing note on the result screen. */
  step: number | null;
  start: () => void;
  go: (step: number) => void;
  /** Finished or skipped: it does not open by itself again. */
  close: () => void;
};

export const useTutorialStore = create<TutorialState>((set) => ({
  step: null,
  start: () => set({ step: 0 }),
  go: (step) => set({ step }),
  close() {
    set({ step: null });
    void api.getSettings().then((s) => api.putSettings({ ...s, tutorial_seen: true })).catch(() => {});
  },
}));
