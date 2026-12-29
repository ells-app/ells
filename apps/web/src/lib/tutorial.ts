import { ko } from "../copy/ko";

/**
 * The first-run tutorial: what each step says and when it counts as done. A step is done only by what is in the graph
 * (or what the run did), so it does not matter how the user got there.
 */
type Node = { id: string; data: { kind: string; label: string; config: Record<string, unknown> } };
type Edge = { source: string; target: string; data?: { kind: string; config: Record<string, unknown> } };
export type TutorialState = { nodes: Node[]; edges: Edge[]; editing: string | null; runStatus: string | null };

export const TUTORIAL_NAME = ko.tutorial2.tutorialName;

/** The graph an earlier tutorial left (`graphs` come newest first; one still in the list wins over an archived one). */
export function tutorialGraph<G extends { name: string; archived?: boolean }>(graphs: G[]): G | undefined {
  const mine = graphs.filter((g) => g.name === TUTORIAL_NAME);
  return mine.find((g) => !g.archived) ?? mine[0];
}

/** The two stations the tutorial builds: by name, else the first and second session. */
export function roles(nodes: Node[]): { student?: Node; grader?: Node } {
  const sessions = nodes.filter((n) => n.data.kind === "session");
  const named = (name: string) => sessions.find((n) => n.data.label.trim() === name);
  const student = named(ko.tutorial2.roles) ?? sessions[0];
  return { student, grader: named(ko.tutorial2.rolesGrader) ?? sessions.find((n) => n !== student) };
}

const joined = (s: TutorialState, from: Node | undefined, to: Node | undefined, loop: boolean) =>
  s.edges.find((e) => e.source === from?.id && e.target === to?.id && (e.data?.kind === "loop") === loop);

export type TutorialStep = { text: string; done: (s: TutorialState) => boolean };

export const STEPS: TutorialStep[] = [
  { text: ko.tutorial2.stepsText, done: () => false },
  {
    text: ko.tutorial2.stepsText2,
    done: (s) => s.nodes.some((n) => n.data.kind === "session" && n.data.label.trim() === ko.tutorial2.roles),
  },
  {
    text: ko.tutorial2.stepsText3,
    done: (s) => {
      const { student, grader } = roles(s.nodes);
      return Boolean(joined(s, student, grader, false));
    },
  },
  {
    text: ko.tutorial2.stepsText4,
    done: (s) => {
      const { student, grader } = roles(s.nodes);
      return grader?.data.label.trim() === ko.tutorial2.rolesGrader && Boolean(joined(s, student, grader, false));
    },
  },
  {
    text: ko.tutorial2.stepsText5,
    done: (s) => {
      const loop = joined(s, roles(s.nodes).grader, roles(s.nodes).student, true);
      return /^\s*score\s*<\s*85\s*$/.test(String(loop?.data?.config.condition ?? "")) && loop?.data?.config.max_iterations === 3;
    },
  },
  {
    text: ko.tutorial2.stepsText6,
    done: (s) => s.editing === null && String(roles(s.nodes).student?.data.config.role ?? "").trim().length > 0,
  },
  { text: ko.tutorial2.stepsText7, done: (s) => s.runStatus === "completed" },
];

export const LAST_TEXT = ko.tutorial2.lastText;
export const LAST_HINT = ko.tutorial2.lastHint;

/** What makes the pretend run show a loop: the grader fails the first answer and passes the second. */
export const GRADER_CONFIG = {
  output_format: "json",
  output_schema: { type: "object", properties: { score: { type: "number" }, feedback: { type: "string" } }, required: ["score", "feedback"] },
  params: { mock_delay_ms: 900, mock_responses: [{ score: 70, feedback: ko.tutorial2.graderConfigFeedback }, { score: 90, feedback: ko.tutorial2.graderConfigFeedback2 }] },
};
export const STUDENT_PARAMS = { mock_delay_ms: 1600 };
