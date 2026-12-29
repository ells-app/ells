/** A connection in one sentence: when it is taken, what it carries and where to. */
import { josa } from "./josa";
import { conditionText } from "./map";
import { portName } from "./names";
import { tx } from "../copy";

type Edge = { data?: { kind: string; config: Record<string, unknown> } };

export const object = (word: string) => josa(word, "을/를");
export const toward = (word: string) => josa(word, "로/으로");

export function whenText(condition: string): string {
  if (/^score\s*[<>]=?\s*-?\d+(\.\d+)?$/.test(condition.trim())) return tx.sentence.whenText(conditionText(condition));
  if (/^ok\s*==\s*true$/.test(condition.trim())) return tx.sentence.whenText2;
  if (/^ok\s*==\s*false$/.test(condition.trim())) return tx.sentence.whenText3;
  return tx.sentence.whenOther(conditionText(condition));
}

export function edgeSentence(edge: Edge, sourceName: string, targetName: string): string {
  const config = edge.data?.config ?? {};
  const condition = typeof config.condition === "string" && config.condition.trim() ? whenText(config.condition) : "";
  const name = config.mode === "field" ? String(config.field ?? "") : String(config.as ?? "");
  const what = config.mode === "file" ? tx.sentence.edgeSentence : name ? portName(name, tx.sentence.edgeSentence2(sourceName)) : tx.sentence.edgeSentence3;
  const max = edge.data?.kind !== "loop" ? "" : typeof config.max_iterations === "number" ? tx.sentence.edgeSentence4(config.max_iterations) : tx.sentence.edgeSentence5;
  return tx.sentence.edgeSentence6(condition ? `${condition} ` : "", object(what), toward(targetName), max);
}
