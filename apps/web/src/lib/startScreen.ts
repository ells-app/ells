/** What the empty editor offers: example graphs, a small drawing of their line, and drafting from a sentence. */
import type { GraphBody } from "./convert";
import { LINE_COLORS, NO_GROUP_COLOR } from "./map";
import { KNOWN_FIELDS } from "./names";
import { lineOrder } from "./strip";
import { tx } from "../copy";
import { lang } from "./lang";

type Example = { id: string; name: string; what: string; leaves: string };

/** The one list of examples (the coding team template is left out: not a research loop). */
export const EXAMPLES: Example[] = [
  { id: "quiz-loop", name: tx.startScreen2.examplesName2, what: tx.startScreen2.examplesWhat2, leaves: tx.startScreen2.leavesData },
  { id: "distill-loop", name: tx.startScreen2.examplesDistill, what: tx.startScreen2.examplesDistillWhat, leaves: tx.startScreen2.leavesData },
  { id: "distill-parallel", name: tx.startScreen2.examplesName, what: tx.startScreen2.examplesWhat, leaves: tx.startScreen2.leavesData },
  { id: "distill-train-eval", name: tx.startScreen2.examplesTrain, what: tx.startScreen2.examplesTrainWhat, leaves: tx.startScreen2.leavesModel },
];

/** Teams that do a job (Phase 20), each under its own tab of the start screen. */
export const TEAM_EXAMPLES: { id: string; what: string }[] = [
  { id: "research-report-review", what: tx.team.examples.report },
  { id: "research-paper-summary", what: tx.team.examples.paper },
  { id: "study-quiz", what: tx.team.examples.quiz },
  { id: "writing-polish", what: tx.team.examples.polish },
  { id: "work-minutes", what: tx.team.examples.minutes },
  { id: "dev-code-review", what: tx.team.examples.review },
];
export const TABS = ["writing", "work", "study", "research", "dev", "training"] as const;
export type Tab = (typeof TABS)[number];

/** Templates of the person's own project: a group apart, shown only where the project's folder is. */
export const PROJECT_EXAMPLES: Example[] = [
  { id: "scicheck-round", name: tx.startScreen2.examplesName3, what: tx.startScreen2.examplesWhat3, leaves: tx.startScreen2.leavesModel },
  { id: "scicheck-eval", name: tx.startScreen2.examplesEval, what: tx.startScreen2.examplesEvalWhat, leaves: tx.startScreen2.leavesEval },
];

/** The project examples to offer: none when the engine says the project's folder is not on this PC. */
export const projectExamples = (templates: { id: string; project_missing?: boolean }[]) =>
  PROJECT_EXAMPLES.filter((e) => templates.some((t) => t.id === e.id && !t.project_missing));

export const SENTENCES = [
  tx.startScreen2.sentences,
  tx.startScreen2.sentences2,
  tx.startScreen2.sentences3,
];

export const MAX_SENTENCE = 1500;

/** How generated names have to be written so that the screen shows them in its own language. */
export const NAMES_RULE = lang === "en"
  ? `Everything shown on screen is written in English: a connection's "as" and the {name} inside a role are plain English words (for example item, question, answer). Choose output_schema field names only from ${KNOWN_FIELDS.join(", ")}.`
  : `화면에 보이는 이름은 한국어로 쓴다: 연결의 as 와 role 안의 {이름} 은 한국어 낱말로 적어(예: 항목, 문제, 학생 답). role 글에서 출력 칸도 점수, 피드백처럼 한국어로 부른다. ` +
  `output_schema 의 필드 이름은 ${KNOWN_FIELDS.join(", ")} 중에서만 고른다(화면에는 한국어로 보인다).`;

/** `students`: the Ollama models installed on this PC. */
export const draftInstruction = (sentence: string, students: string[] = []): string =>
  lang === "en"
    ? `Make a new graph in the empty graph that does the task below. Only as many nodes as needed (usually 2 to 6), labels in English, and the teacher uses runner claude_code. ` +
      (students.length
        ? `Students use runner ollama and model is one of: ${students.join(", ")}. `
        : `This PC has no local model, so students use runner mock with model "". `) +
      `Give every node a one-line ui.memo in English saying why the station is there. Write session roles in English too. ${NAMES_RULE} ` +
      `Do not invent data file paths. If the task gives no path, leave config.path as "". ` +
      `Write a short graph name of at most 40 characters in the patch title.\nTask: ${sentence}`
    : `빈 그래프에 다음 일을 하는 새 그래프를 만들어. 노드는 필요한 만큼만(보통 2~6개), label 은 한국어로, 티처는 runner claude_code 를 쓴다. ` +
  (students.length
    ? `학생은 runner ollama 를 쓰고 model 은 다음 중 하나다: ${students.join(", ")}. `
    : `이 PC에는 로컬 모델이 없으니 학생은 runner mock, model "" 로 둔다. `) +
  `모든 노드에 ui.memo 로 "왜 이 정거장이 있는지"를 한국어 한 줄로 적어. 세션의 role 도 한국어로 쓴다. ${NAMES_RULE} ` +
  `데이터 파일 경로는 지어내지 마. 할 일에 적힌 경로가 없으면 config.path 는 "" 로 둔다. ` +
  `패치의 title 에 20자 안의 짧은 그래프 이름을 적어.\n할 일: ${sentence}`;

export const MAX_NAME = lang === "en" ? 40 : 20;

/** The draft's graph name: the title the model gave, else the sentence cut short. */
export function draftName(title: string | undefined, sentence: string): string {
  const name = title?.trim() || sentence.trim();
  return [...name].length > MAX_NAME ? `${[...name].slice(0, MAX_NAME - 1).join("").trim()}…` : name;
}

/** Whatever the model wrote, a student runs on an installed model, or only pretends. */
export function installedStudents(graph: GraphBody, students: string[]): GraphBody {
  return {
    ...graph,
    nodes: (graph.nodes ?? []).map((n) => {
      const config = (n.config ?? {}) as Record<string, unknown>;
      if (config.runner !== "ollama" || students.includes(String(config.model))) return n;
      return { ...n, config: { ...config, runner: students.length ? "ollama" : "mock", model: students[0] ?? "" } } as typeof n;
    }),
  };
}

/** The model cannot know the files on this PC: a data path the sentence did not give is left for the person to set. */
export function withoutInventedPaths(graph: GraphBody, sentence: string): GraphBody {
  return {
    ...graph,
    nodes: (graph.nodes ?? []).map((n) => {
      const config = (n.config ?? {}) as Record<string, unknown>;
      const path = String(config.path ?? "");
      const reads = n.type === "dataset" || (n.type === "eval" && config.preset !== "scicheck-dev");
      return reads && path && !sentence.includes(path) ? ({ ...n, config: { ...config, path: "" } } as typeof n) : n;
    }),
  };
}

const WHY: Record<string, string> = {
  dataset: tx.startScreen2.whyDataset,
  session: tx.startScreen2.whySession,
  human: tx.startScreen2.whyHuman,
  export: tx.startScreen2.whyExport,
  router: tx.startScreen2.whyRouter,
  checkpoint: tx.startScreen2.whyCheckpoint,
};

/** A draft always says why each station is there, even when the model left a memo out. */
export function withMemos(graph: GraphBody): GraphBody {
  return { ...graph, nodes: (graph.nodes ?? []).map((n) => (n.ui?.memo?.trim() ? n : { ...n, ui: { ...n.ui, memo: WHY[n.type ?? "session"] ?? tx.startScreen2.withMemosMemo } })) };
}

export const MAX_DOTS = 12;

/** The stations of a graph in the order a run reaches them (12 at most), each as the colour of its section. */
export function picture(graph: Pick<GraphBody, "nodes" | "edges">): string[] {
  const nodes = (graph.nodes ?? []).map((n) => ({ id: n.id, group: n.group ?? "" }));
  const edges = (graph.edges ?? []).map((e) => ({ source: e.source, target: e.target, data: { kind: e.type ?? "handoff" } }));
  const colors = new Map<string, string>();
  for (const n of nodes) if (n.group && !colors.has(n.group)) colors.set(n.group, LINE_COLORS[colors.size % LINE_COLORS.length]);
  return lineOrder(nodes, edges).slice(0, MAX_DOTS).map((n) => colors.get(n.group) ?? NO_GROUP_COLOR);
}
