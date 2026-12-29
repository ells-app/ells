# AI research loop builder — product plan

Written 2026-12-19, before the product had its name (ells).

## Definition and positioning
A local-first builder where you place AI sessions on a canvas and connect them with arrows into loops that produce **datasets, trained models and evaluation results**, then measure and improve those loops like experiments.

- Existing visual orchestrators are for coding teams: what comes out is **code**.
- This one is for research: what comes out is **data and models**. The typical case is a distillation loop with a Claude teacher and a local Ollama student.
- In one line: "Run the graph and the model gets better, and you can see in numbers how much each node contributed."
- AIO (model routing and evaluation infrastructure) is to be reused later as the router and evaluation engine.

## Building blocks
A role belongs to a node, not to a model. The same model can appear in several nodes with different roles.

| Element | Content |
| --- | --- |
| Session node | Model + how it runs (API, headless Claude Code, local) + role text (becomes the system prompt) + permissions (folders, tools) |
| Control nodes | Human approval, checkpoint, dataset, router |
| Arrows | Hand-off (full output, summary or files), parallel branches, loops (score condition, at most N times), feedback |
| Run control | Pause and resume, re-run a single node, live tokens, cost and score per node |
| Editing by sentence | Draft or change a graph with sentences such as "add a reviewer" |

The typical flow (distillation loop):
collect papers (Sonnet) → dataset → student (Ollama) → grading and analysis (Sonnet) ─ below 85 points go back to the student with feedback, at most 5 times ─ pass → interim check (Opus) → human approval (once for the whole run) → checkpoint → training and re-evaluation

## Existing tools
Opaal, claude-studio, Orc, AgentsRoom, Argo and others already have a canvas, edge types, loops, human approval, export to Claude Code and local execution. All of them are for coding. Research loops whose output is data and models were an open space.

## What sets it apart
1. **Training pipeline nodes** — after the loop: JSONL generation, LoRA fine-tuning and re-evaluation.
2. **The graph itself is the subject of experiments** — A/B comparison of two graphs (score and cost difference with error ranges) and ablation (what each node contributes).
3. **Automatic graph tuning (with AIO)** — given a target score and a budget, search over the model of each node.
4. **A resource-aware scheduler** — sequential placement within a VRAM budget; checkpoint, stop and resume near a usage limit.
5. **Reproducible run records** — every run keeps graph version, models, prompts, seed and scores together, and can branch from any node.

## Out of scope
Coding-only features (parallel git worktrees, pull request integration, diff review). A coding team can be drawn with ordinary nodes, but no time goes into features made only for it.

## The demo to aim for (numbers are made up)
Copy the distillation loop and remove the reviewer from one side → run both on the same 50 papers → "removing the reviewer: score −1.2 ± 2.0 (no difference), cost −38%" → the auto tuner suggests removing it, applied in one click.

## Open questions at the time
- Sharing state between sessions: a shared folder or a memo document → the MVP starts with a work folder per run (`data/runs/<run>/shared/`)
- When to add fine-tuning nodes and with which tool → decided in Phase 8
- Desktop app (Tauri) or local server with a web UI → the MVP is a local server with a web UI
- Minimum sample size and statistics for A/B → start with bootstrap confidence intervals in Phase 5
- How to detect usage limits → Phase 6
- How to connect AIO (shared code or an API) → Phase 7
