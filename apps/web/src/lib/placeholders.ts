import { ko } from "../copy/ko";

/**
 * The engine fills these into a stage node's settings when it runs (`runtime/executor.py`). Shown as written they
 * read like an error, so the editor says what they stand for; the raw text stays in a tooltip and in the saved graph.
 */
const NAMES: Record<string, string> = {
  "{best_adapter}": ko.placeholders.names,
  "{best_model}": ko.placeholders.names2,
  "{round}": ko.placeholders.names3,
};

export const hasPlaceholder = (value: string): boolean => Object.keys(NAMES).some((k) => value.includes(k));

export function readable(value: string): string {
  return Object.entries(NAMES).reduce((text, [key, name]) => text.split(key).join(name), value);
}
