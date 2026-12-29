import { create } from "zustand";
import { api } from "@/lib/api";
import { flowToApi, type EditPreview } from "@/lib/convert";
import { useGraphStore } from "./graphStore";

type EditState = {
  busy: boolean;
  /** The proposal being looked at (ok or not). Nothing of it is on the graph until `accept`. */
  preview: EditPreview | null;
  instruction: string;
  error: string | null;
  setInstruction: (text: string) => void;
  propose: () => Promise<void>;
  accept: () => void;
  cancel: () => void;
};

export const useEditStore = create<EditState>((set, get) => ({
  busy: false,
  preview: null,
  instruction: "",
  error: null,
  setInstruction: (instruction) => set({ instruction }),

  async propose() {
    const { instruction, busy } = get();
    if (busy || !instruction.trim()) return;
    const { name, nodes, edges } = useGraphStore.getState();
    set({ busy: true, error: null, preview: null });
    try {
      const preview = await api.proposeEdit({
        instruction: instruction.trim(),
        graph: flowToApi(name, nodes, edges),
      });
      set({ preview, busy: false });
    } catch (e) {
      set({ busy: false, error: e instanceof Error ? e.message : String(e) });
    }
  },

  accept() {
    const { preview } = get();
    if (!preview?.ok || !preview.graph) return;
    useGraphStore.getState().applyEdited(preview.graph);
    set({ preview: null, instruction: "", error: null });
  },

  cancel: () => set({ preview: null, error: null }),
}));