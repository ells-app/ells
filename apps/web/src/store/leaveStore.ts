/** Leaving a graph with changes that would be lost asks first (the dialog is components/LeaveGuard). */
import { create } from "zustand";
import { useGraphStore } from "./graphStore";

/** Whether going away now would lose something: an untouched empty graph has nothing to lose. */
export function hasUnsaved(): boolean {
  const s = useGraphStore.getState();
  return s.status === "ready" && s.dirty && (s.nodes.length > 0 || s.graphId !== null);
}

type LeaveState = {
  /** What to do once the person has answered; null = no question is open. */
  pending: (() => void) | null;
  saveAndGo: () => Promise<void>;
  discardAndGo: () => void;
  cancel: () => void;
};

export const useLeaveStore = create<LeaveState>((set, get) => ({
  pending: null,
  async saveAndGo() {
    const go = get().pending;
    set({ pending: null });
    await useGraphStore.getState().save();
    if (!useGraphStore.getState().dirty) go?.(); // a failed save stays here; the editor shows why
  },
  discardAndGo() {
    const go = get().pending;
    set({ pending: null });
    go?.();
  },
  cancel: () => set({ pending: null }),
}));

/** Goes ahead at once when nothing would be lost, else asks. */
export function askLeave(go: () => void): void {
  if (hasUnsaved()) useLeaveStore.setState({ pending: go });
  else go();
}
