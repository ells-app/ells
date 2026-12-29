import { api } from "./api";

/** Model a new node of each runner starts with (the "기본 모델" of the settings screen). Starts with the built-in
 *  defaults; `refreshDefaultModels` reads the saved ones from the engine, and the settings screen calls it after saving. */
const builtin: Record<string, string> = { claude_code: "sonnet", ollama: "", mock: "" };
let models: Record<string, string> = { ...builtin };

export const defaultModel = (runner: string): string => models[runner] ?? "";

export function setDefaultModels(saved: Record<string, string> | undefined): void {
  models = { ...builtin, ...(saved ?? {}) };
}

export async function refreshDefaultModels(): Promise<void> {
  try {
    setDefaultModels((await api.getSettings()).default_models);
  } catch {
    // engine not reachable: the built-in defaults stay
  }
}