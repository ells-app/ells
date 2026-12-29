import { ko } from "../copy/ko";

/** "어떤 역할이야?": example role texts with blanks, and the answer fields that go with each. */
export const BLANK = "___";

type Field = "number" | "string" | "boolean";
export type Role = { id: string; name: string; text: (input: string) => string; fields: Record<string, Field> };

export const ROLES: Role[] = [
  {
    id: "writer",
    name: ko.roles.rolesName,
    text: (x) => ko.roles.rolesText(x),
    fields: { answer: "string" },
  },
  {
    id: "grader",
    name: ko.roles.rolesName2,
    text: (x) => ko.roles.rolesText2(x),
    fields: { score: "number", feedback: "string" },
  },
  {
    id: "reviewer",
    name: ko.roles.rolesName3,
    text: (x) => ko.roles.rolesText3(x),
    fields: { errors: "string", score: "number" },
  },
  {
    id: "summarizer",
    name: ko.roles.rolesName4,
    text: (x) => ko.roles.rolesText4(x),
    fields: { summary: "string" },
  },
  {
    id: "classifier",
    name: ko.roles.rolesName5,
    text: (x) => ko.roles.rolesText5(x),
    fields: { category: "string", reason: "string" },
  },
  {
    id: "quizzer",
    name: ko.roles.rolesName6,
    text: (x) => ko.roles.rolesText6(x),
    fields: { question: "string", answer: "string" },
  },
  {
    id: "rule",
    name: ko.roles.rolesName7,
    text: (x) => ko.roles.rolesText7(x),
    fields: { ok: "boolean", reason: "string" },
  },
];

/** `inputs` = the names this station can write in its role, first the most useful one. */
export function roleConfig(role: Role, inputs: string[]) {
  const names = Object.keys(role.fields);
  return {
    // Nothing comes in yet: the blank asks what will be read.
    role: role.text(inputs.length ? `{${inputs[0]}}` : "___"),
    output_format: "json",
    output_schema: { type: "object", properties: Object.fromEntries(names.map((n) => [n, { type: role.fields[n] }])), required: names },
  };
}
