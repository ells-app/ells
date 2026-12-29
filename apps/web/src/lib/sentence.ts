/** A connection in one sentence: when it is taken, what it carries and where to. */
import { josa } from "./josa";
import { conditionText } from "./map";
import { portName } from "./names";
import { ko } from "../copy/ko";

type Edge = { data?: { kind: string; config: Record<string, unknown> } };

export const object = (word: string) => josa(word, "을/를");
export const toward = (word: string) => josa(word, "로/으로");

export function whenText(condition: string): string {
  if (/^score\s*[<>]=?\s*-?\d+(\.\d+)?$/.test(condition.trim())) return ko.sentence.whenText(conditionText(condition));
  if (/^ok\s*==\s*true$/.test(condition.trim())) return ko.sentence.whenText2;
  if (/^ok\s*==\s*false$/.test(condition.trim())) return ko.sentence.whenText3;
  return conditionText(condition);
}

export function edgeSentence(edge: Edge, sourceName: string, targetName: string): string {
  const config = edge.data?.config ?? {};
  const condition = typeof config.condition === "string" && config.condition.trim() ? whenText(config.condition) : "";
  const name = config.mode === "field" ? String(config.field ?? "") : String(config.as ?? "");
  const what = config.mode === "file" ? ko.sentence.edgeSentence : name ? portName(name, ko.sentence.edgeSentence2(sourceName)) : ko.sentence.edgeSentence3;
  const max = edge.data?.kind !== "loop" ? "" : typeof config.max_iterations === "number" ? ko.sentence.edgeSentence4(config.max_iterations) : ko.sentence.edgeSentence5;
  return ko.sentence.edgeSentence6(condition ? `${condition} ` : "", object(what), toward(targetName), max);
}
