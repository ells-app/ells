import { ko } from "../copy/ko";

/** What a station's prompt will look like: the engine's template rule (runtime/render.py), with long values folded. */

export const LONG_VALUE = 120;

export type PreviewInput = { name: string; label: string; value?: string };

const fold = (label: string, value: string) => (value.length > LONG_VALUE ? ko.preview.fold(label, value.length.toLocaleString("ko-KR")) : value);

/** A value nobody has yet says whose result will stand there. */
const stand = (input: PreviewInput) => (input.value === undefined ? ko.preview.stand(input.label) : fold(input.label, input.value));

export function fillTemplate(template: string, inputs: PreviewInput[]): string {
  const by = new Map(inputs.map((i) => [i.name, i]));
  if (!template.trim()) return inputs.map((i) => `## ${i.name}\n${stand(i)}`).join("\n\n");
  return template.replace(/\{\{\s*inputs\.([\p{L}_][\p{L}\p{N}_]*)\s*\}\}/gu, (_, name) => {
    const input = by.get(name);
    return input ? stand(input) : "";
  });
}

/** A recorded prompt with the values that flowed in (the run's record of them, as JSON) folded away. */
export function foldRecorded(prompt: string, inputText: string | null | undefined): string {
  let values: unknown;
  try {
    values = JSON.parse(inputText ?? "");
  } catch {
    return prompt;
  }
  if (!values || typeof values !== "object") return prompt;
  return Object.entries(values).reduce(
    (text, [name, value]) => (typeof value === "string" && value.length > LONG_VALUE ? text.split(value).join(fold(name, value)) : text),
    prompt,
  );
}

/** `{{inputs.name}}` put in at the caret. */
export function insertAt(text: string, piece: string, from: number, to = from): { text: string; caret: number } {
  return { text: text.slice(0, from) + piece + text.slice(to), caret: from + piece.length };
}
