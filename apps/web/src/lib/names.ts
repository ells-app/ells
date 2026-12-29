import { ko } from "../copy/ko";

/** What the screen calls the names the engine works with. Display only: stored graphs and records keep the originals. */

const METRICS: [RegExp, string][] = [
  [/(delta\.)?f1_strict/g, "f1"],
  [/(delta\.)?clean_fp_rate/g, ko.names.metrics],
];

export const plain = (text: string): string => METRICS.reduce((t, [from, to]) => t.replace(from, to), text);

/** The hand-over names the templates use. */
const PORTS: Record<string, string> = {
  paper: ko.names.portsPaper,
  answer: ko.names.portsAnswer,
  feedback: ko.names.portsFeedback,
  grade: ko.names.portsGrade,
  verdict: ko.names.portsVerdict,
  approved: ko.names.portsApproved,
  score: ko.names.portsScore,
  errors: ko.names.portsErrors,
  ok: ko.names.portsOk,
  reason: ko.names.portsReason,
  plan: ko.names.portsPlan,
  code: ko.names.portsCode,
  review: ko.names.portsReview,
  item: ko.names.portsItem,
  question: ko.names.portsQuestion,
  problem: ko.names.portsProblem,
  student: ko.names.portsStudent,
  graded: ko.names.portsGraded,
  correct: ko.names.portsCorrect,
  explanation: ko.names.portsExplanation,
  summary: ko.names.portsSummary,
  category: ko.names.portsCategory,
  result: ko.names.portsResult,
  draft: ko.names.portsDraft,
  title: ko.names.portsTitle,
  topic: ko.names.portsTopic,
  solution: ko.names.portsSolution,
  comment: ko.names.portsComment,
};

/** The field names a model is asked to use, so that the screen always has a Korean word for them. */
export const KNOWN_FIELDS = Object.keys(PORTS);

// Whole words only, outside quoted text ("verdict != 'pass'" keeps 'pass').
const word = (w: string) => new RegExp(`(?<![\\p{L}\\p{N}_.])${w}(?![\\p{L}\\p{N}_])`, "gu");
const outsideQuotes = (text: string, swap: (part: string) => string) =>
  text.split(/('[^']*'|"[^"]*")/).map((part, i) => (i % 2 ? part : swap(part))).join("");

/** A name, or an expression using names, as the screen writes it: "score < 85" reads "점수 < 85". */
export const shownNames = (text: string): string =>
  outsideQuotes(text, (part) => Object.entries(PORTS).reduce((t, [key, label]) => t.replace(word(key), label), part));

/** And back to what is stored. Longer labels first: "학생 답" before "답". */
export const storedNames = (text: string): string =>
  outsideQuotes(text, (part) =>
    Object.entries(PORTS).sort((a, b) => b[1].length - a[1].length).reduce((t, [key, label]) => t.replace(word(label), key), part));

/** A known name in Korean, a Korean name as it is, otherwise the fallback (the sending station's label). */
export const portName = (name: string, fallback = name): string => PORTS[name] ?? (/[가-힣]/.test(name) ? name : fallback);

/** One label per input name of a node; two names that would read the same keep their own name beside it. */
export function portLabels(inputs: { name: string; source: string }[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const { name, source } of inputs) {
    if (out.has(name)) continue;
    let label = portName(name, source);
    if (used.has(label)) label = `${label} (${name})`;
    used.add(label);
    out.set(name, label);
  }
  return out;
}

/**
 * Every name an incoming connection can be written under -> the name the engine works with: the input name itself and
 * what the screen calls it. A screen name that two connections would share stands for neither. Mirrors the engine's
 * graph/names.py.
 */
export function inputAliases(inputs: { name: string; source: string }[]): Map<string, string> {
  const keys = new Set(inputs.map((i) => i.name));
  const shown = new Map<string, Set<string>>();
  for (const { name, source } of inputs) {
    const label = portName(name, source);
    shown.set(label, (shown.get(label) ?? new Set()).add(name));
  }
  const out = new Map([...keys].map((k) => [k, k]));
  for (const [label, names] of shown) if (names.size === 1 && !keys.has(label)) out.set(label, [...names][0]);
  return out;
}

/** A role text cut at its placeholders (`{답}`, `{answer}`, `{{inputs.paper}}`) that a connection fills. */
export function placeholderParts(text: string, aliases: Record<string, string>): (string | { name: string })[] {
  return text
    .split(/(\{\{\s*inputs\.[^{}]+?\s*\}\}|\{[^{}\n]+\})/)
    .map((piece) => {
      const name = piece.match(/^\{\{\s*inputs\.([^{}]+?)\s*\}\}$/)?.[1] ?? piece.match(/^\{([^{}\n]+)\}$/)?.[1];
      return name !== undefined && Object.hasOwn(aliases, name) ? { name: aliases[name] } : piece;
    })
    .filter((part) => part !== "");
}

const REF = /\{\{\s*inputs\.([\p{L}_](?:[\p{L}\p{N}_ ]*[\p{L}\p{N}_])?)\s*\}\}/gu;
const TOKEN = /〔([^〔〕]+)〕/g;

/** Stored template -> what the edit box shows: `{{inputs.paper}}` reads 〔논문〕. */
export const toTokens = (template: string, labels: Map<string, string>): string =>
  template.replace(REF, (raw, name) => (labels.has(name) ? `〔${labels.get(name)}〕` : raw));

/** And back. A token nobody sends stays as typed. */
export function fromTokens(text: string, labels: Map<string, string>): string {
  const names = new Map([...labels].map(([name, label]) => [label, name]));
  return text.replace(TOKEN, (token, label) => (names.has(label) ? `{{inputs.${names.get(label)}}}` : token));
}

/** The template cut into plain text and inputs, for drawing the inputs as chips. */
export function templateParts(template: string, labels: Map<string, string>): ({ text: string } | { chip: string; raw: string })[] {
  const out: ({ text: string } | { chip: string; raw: string })[] = [];
  let at = 0;
  for (const m of template.matchAll(REF)) {
    if (m.index > at) out.push({ text: template.slice(at, m.index) });
    out.push({ chip: labels.get(m[1]) ?? m[1], raw: m[0] });
    at = m.index + m[0].length;
  }
  if (at < template.length) out.push({ text: template.slice(at) });
  return out;
}
