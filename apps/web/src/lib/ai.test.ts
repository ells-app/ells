import { describe, expect, it } from "vitest";
import { adaptModels, companyReady, connectedAi } from "./ai";
import type { GraphBody, RunnerStatus } from "./convert";
import { helperFor } from "./connections";

const runners = (on: Record<string, boolean>, keys: Record<string, boolean> = {}): RunnerStatus[] =>
  ["claude_code", "codex", "gemini_cli", "api"].map((name) => ({
    name, message: "", available: name === "api" ? Object.values(keys).some(Boolean) : Boolean(on[name]), providers: name === "api" ? keys : null,
  }) as RunnerStatus);

const graph = {
  name: "g",
  nodes: [
    { id: "teacher", type: "session", config: { runner: "claude_code", model: "sonnet" } },
    { id: "student", type: "session", config: { runner: "ollama", model: "qwen3:4b" } },
  ],
  edges: [],
} as unknown as GraphBody;

const teacher = (g: GraphBody) => g.nodes![0].config as { runner: string; model: string };

describe("adaptModels", () => {
  it("leaves the graph alone while Claude Code is there, or when nothing is", () => {
    expect(adaptModels(graph, runners({ claude_code: true, codex: true })).swapped).toBeNull();
    expect(adaptModels(graph, runners({})).graph).toBe(graph);
    expect(adaptModels(graph, null).swapped).toBeNull();
  });

  it("renames the company in the graph and in the stations it moved, not in the others", () => {
    const named = {
      ...graph,
      name: "증류 루프 (티처 Claude, 학생 Ollama)",
      nodes: [{ ...graph.nodes![0], label: "Opus 검토" }, { ...graph.nodes![1], label: "Claude 흉내 학생" }],
    } as GraphBody;
    const gemini = adaptModels(named, runners({ gemini_cli: true })).graph;
    expect([gemini.name, gemini.nodes![0].label, gemini.nodes![1].label]).toEqual(["증류 루프 (티처 Gemini, 학생 Ollama)", "Gemini 검토", "Claude 흉내 학생"]);
    expect(adaptModels(named, runners({}, { anthropic: true })).graph.name).toBe(named.name);
  });

  it("moves the Claude stations to what is connected, and only those", () => {
    const gpt = adaptModels(graph, runners({ codex: true }));
    expect(gpt.swapped).toBe("openai");
    expect(teacher(gpt.graph)).toEqual({ runner: "codex", model: "default" });
    expect(gpt.graph.nodes![1]).toBe(graph.nodes![1]);
    expect(teacher(adaptModels(graph, runners({}, { gemini: true })).graph)).toEqual({ runner: "api", model: "gemini/gemini-2.5-flash" });
    expect(adaptModels(graph, runners({ codex: true }, { anthropic: true })).swapped).toBe("claude");
  });
});

describe("companies", () => {
  it("is ready through either way, and the header names the CLI first", () => {
    const found = runners({ gemini_cli: true }, { openai: true });
    expect([companyReady(found, "claude"), companyReady(found, "openai"), companyReady(found, "gemini")]).toEqual([false, true, true]);
    expect(connectedAi(found)).toBe("Gemini CLI");
    expect(connectedAi(runners({}))).toBeNull();
  });

  it("opens the right helper from the address", () => {
    expect([helperFor("openai"), helperFor("api_keys"), helperFor("key:gemini"), helperFor("ollama"), helperFor("nothing")]).toEqual(["codex", "key:anthropic", "key:gemini", "ollama", null]);
  });
});
