# ells — rules for Claude Code

## The project in one line

A local-first web app where you place AI session nodes on a canvas, connect them with arrows into **research loops** such as teacher–student distillation, run them, and measure them like experiments. The output is not code but datasets, trained models and evaluation results.

Documents are in English. `docs/design/COPY_KO.md` is in Korean.

- Product plan: `docs/PLAN.md`
- Technical design and decision record: `docs/ARCHITECTURE.md`
- Phases and completion conditions: `docs/ROADMAP.md`
- Design rules: `docs/design/DESIGN_SYSTEM.md`; screen text: `docs/design/COPY_KO.md`
- What changed: `CHANGELOG.md`

## How to work

1. Before working, read the related parts of `docs/ARCHITECTURE.md` and `CHANGELOG.md`.
2. Check completion conditions by **running things yourself** (tests, commands, HTTP requests where possible). Report what you could not check as unverified.
3. Note visible changes in `CHANGELOG.md`.
4. If the design departs from `docs/ARCHITECTURE.md`, add the date, change and reason to the decision record at the bottom of that file.
5. Ask the user first before: deleting user files, calling paid APIs, global (-g) installs, writing outside the repository folder.

## Environment

- Windows, PowerShell. Handle paths with `pathlib` (Python) and `path` (Node). No bash-only scripts, `rm -rf`, or npm scripts that rely on `&&`.
- Do not write GPU resource detection for NVIDIA only. Use the interface and the manual settings.
- Python is pinned to 3.12 with `uv`. Ollama's default address is `http://localhost:11434`.
- **No server costs**: no cloud deployment, paid database or external SaaS dependency. All data is local SQLite and local files.

## Stack (changing it requires a decision record)

- `apps/web`: Next.js (App Router), TypeScript, `@xyflow/react`, Tailwind CSS, zustand.
- `apps/engine`: Python 3.12, FastAPI, uvicorn, managed with `uv`. Storage is SQLite with SQLModel.
- `apps/desktop`: the installed Windows app. A Tauri window around the engine packaged with PyInstaller; the web app is exported as static files and served by the engine.
- The engine's API is under `/api` in every way of running. Record pages are `/runs/view?id=…` and `/experiments/view?id=…` (`apps/web/src/lib/routes.ts`); a static export has no dynamic routes.
- Communication: REST for editing and reading, WebSocket for run events. Web types are generated from the engine's OpenAPI with `openapi-typescript`.
- Runners implement the `Runner` interface in `runners/base.py`.
- Tests: `pytest` for the engine, `vitest` for the web.
- Ports: web 3000, engine 8765.

## Commands

- `npm run setup` — install web dependencies and `uv sync`
- `npm run dev` — run engine and web together
- `npm test` — engine pytest and web vitest
- `npm run build:desktop` — the Windows installer (needs Rust and the C++ build tools)
- `npm run gen:types` — engine OpenAPI to `apps/web/src/types/api.ts`

## Code rules

- Code, comments, commit messages and documents are in English. Screen text is Korean; Korean versions of documents are `*.ko.md`.
- Commits written with Claude end with the line `Co-Authored-By: Claude <noreply@anthropic.com>`.
- Screen text follows `docs/design/COPY_KO.md` and lives only in `apps/web/src/copy/ko.ts`.
- The graph schema's single source is `apps/engine/agentloom/graph/schema.py`. After changing it, run `npm run gen:types`.
- Secrets go only in `.env`. `.env` and `data/` are never committed.
- Tests that call real models are marked `@pytest.mark.live` and excluded by default.
- Files created while running go under `data/`.
- **Observability**: every place that calls a model records the prompt, raw response, tokens, cost and retry reason in `node_runs`.
- **Replay**: resumed and branched runs reuse recorded outputs and human approval decisions.
- Graph JSON keeps a fixed key order so git diffs stay readable. Output schemas are a subset of JSON Schema that allows nesting.
- React Flow: custom nodes and edges use `React.memo`, `nodeTypes`/`edgeTypes` are declared at module level, and nothing subscribes to all of `nodes`/`edges`.
- Statistics: never compare means alone. Use paired differences, bootstrap confidence intervals and sample size warnings.
- Each run has a budget limit for calls, tokens and cost. Going over it pauses the run instead of failing it.

## Out of scope

- Coding-only features (parallel git worktrees, pull request integration, diff review screens).
- Login and accounts, cloud sync, payment, telemetry.
- Mobile layouts (the target is desktop, 1280px and wider).
