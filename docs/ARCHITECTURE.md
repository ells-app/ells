# Technical design

Assumes the stack and folder layout in `CLAUDE.md`. This document is the reference for what is built and in what shape. Changes are recorded in the decision log at the bottom. Text in Korean is what the screen or the engine actually says.

## 1. Overall structure

```
[apps/web]  Next.js + React Flow
   │  REST  (graph CRUD, start/stop runs, read records)
   │  WS    (/ws/runs/{run_id} : run event stream)
[apps/engine]  FastAPI
   ├─ graph/      schema and validation
   ├─ runtime/    executor + scheduler + event bus
   ├─ runners/    mock / ollama / claude_code
   └─ storage/    SQLite (data/agentloom.db) + files (data/runs/…)
```

Only the engine executes. The web app edits graphs and shows events.

## 2. Graph schema (`graph/schema.py`, pydantic v2)

```json
{
  "id": "g_distill",
  "name": "Distillation loop v1",
  "version": 3,
  "nodes": [
    {
      "id": "student",
      "type": "session",
      "label": "Student",
      "position": {"x": 300, "y": 250},
      "config": {
        "runner": "ollama",
        "model": "qwen3:8b",
        "role": "Read the paper and write a summary and an analysis of its scientific errors.",
        "input_template": "{{inputs.dataset}}\n\nPrevious feedback:\n{{inputs.feedback}}",
        "output_format": "text",
        "params": {"temperature": 0.7, "seed": 42},
        "workdir": "shared",
        "allowed_tools": []
      }
    },
    {
      "id": "grader",
      "type": "session",
      "label": "Grading",
      "config": {
        "runner": "claude_code",
        "model": "sonnet",
        "role": "Check the student's answer against the source, score it out of 100 and give grounded feedback.",
        "output_format": "json",
        "output_schema": {"type": "object", "properties": {"score": {"type": "number"}, "feedback": {"type": "string"}}, "required": ["score", "feedback"]}
      }
    },
    {"id": "approve", "type": "human", "label": "Human approval", "config": {"once_per_run": true}},
    {"id": "ckpt", "type": "checkpoint", "label": "Checkpoint", "config": {}},
    {"id": "papers", "type": "dataset", "label": "Dataset", "config": {"source": "folder", "path": "data/datasets/papers", "glob": "*.md"}}
  ],
  "edges": [
    {"id": "e1", "source": "papers", "target": "student", "type": "handoff", "config": {"as": "dataset", "mode": "full"}},
    {"id": "e2", "source": "student", "target": "grader", "type": "handoff", "config": {"as": "answer", "mode": "full"}},
    {"id": "e3", "source": "grader", "target": "student", "type": "loop",
     "config": {"as": "feedback", "field": "feedback", "condition": "score < 85", "max_iterations": 5}},
    {"id": "e4", "source": "grader", "target": "approve", "type": "handoff", "config": {"condition": "score >= 85"}}
  ]
}
```

### Node types
| type | What it does | Main config |
| --- | --- | --- |
| `session` | Calls a model once through a runner | runner, model, role, input_template, output_format(`text`/`json`), output_schema, params, workdir, allowed_tools |
| `dataset` | Emits a list of items; the graph below runs once per item (fan-out) | source(`folder`/`jsonl`), path, glob, limit |
| `human` | Stops the run and waits for approval or rejection in the web app | once_per_run, message |
| `checkpoint` | Saves the run state so far to disk | none |
| `export` | Collects inputs and outputs of chosen nodes as training JSONL (Phase 4) | source_nodes, format(`chat`/`pair`), condition, name |
| `router` | Picks one outgoing edge by condition (Phase 7) | rules |
| `train`, `eval` | Training and re-evaluation (Phase 8) | — |

### Edge types
| type | Meaning |
| --- | --- |
| `handoff` | When the source finishes, its output goes to the target input `inputs.<as>`. `mode`: `full` (all of it), `field` (one JSON field), `file` (a file path) |
| `loop` | An edge going back. If `condition` is true and the count is below `max_iterations`, the target runs again; otherwise ignored |
| `parallel` | Phase 7. Hands over to several targets at once; the receiver starts when all have finished |

### Conditions
- Syntax: `<field> <op> <number|string>` joined with `and`/`or`. op is one of `< <= > >= == !=`.
- `field` is a field of the source node's JSON output. No `eval()`; a small parser of our own.
- A condition on a node without JSON output is a validation error.

### Validation (`graph/validate.py`)
- Duplicate node ids, dangling edges, a cycle made by edges other than `loop` → error.
- A `loop` edge without `max_iterations` → error (prevents endless loops).
- A `session` node with no input at all gets a warning.

## 3. Execution semantics (`runtime/`)

- **Run**: one execution of one graph version. With a `dataset` node, each item gets an **item run**.
- **Scheduler**: topological order of the graph without `loop` edges. A node can run when the sources of all its incoming edges are done. Within one run, one node at a time. Model calls of different runs and items are admitted by a global `ResourceGate` according to the concurrency setting (default 2) and the local model memory budget (Phase 6).
- **Loops**: after the target node finishes, its outgoing `loop` edges are evaluated. If true, execution restarts from the loop target and the count is kept in `node_runs.iteration`.
- **Human approval**: the run stops in `waiting_human`. `POST /runs/{id}/human/{node_id}` with `approve`/`reject` lets it continue. With `once_per_run`, the remaining items of the same run pass automatically after the first approval.
- **Pause and resume**: a pause takes effect after the current node finishes. Resume continues from the saved state (Phase 3).
- **Input rendering**: `{{inputs.<as>}}` in `input_template` is replaced by the incoming value. Without a template the incoming values are joined under `## <as>` headings.

### Run events (WebSocket messages, JSON)
`run_started`, `node_started`, `node_output_delta` (optional), `node_finished` (output, usage, duration_ms), `node_failed` (error), `loop_iteration` (edge_id, iteration), `waiting_human`, `checkpoint_saved`, `run_paused`, `run_finished`, `run_failed`. Every message has `run_id`, `item_index`, `ts`.

## 4. Runners (`runners/`)

```python
class RunnerInput(BaseModel):
    model: str
    system: str          # role
    prompt: str          # rendered input
    output_format: Literal["text", "json"]
    output_schema: dict | None
    params: dict
    workdir: Path
    allowed_tools: list[str]
    timeout_s: int = 600

class RunnerOutput(BaseModel):
    text: str
    json_: dict | None   # parsed result when output_format == "json"
    usage: Usage         # input_tokens, output_tokens, cost_usd (None if unknown)
    duration_ms: int
    raw: dict            # raw response for debugging

class Runner(Protocol):
    name: str
    async def run(self, inp: RunnerInput) -> RunnerOutput: ...
    async def health(self) -> RunnerHealth: ...   # availability and a message
```

- **mock**: returns `params.mock_responses` (a list) in order. For tests and UI work.
- **ollama**: `POST http://localhost:11434/api/chat`, `stream: false`, temperature and seed in `options`. `format: "json"` for JSON output. Model list from `GET /api/tags`.
- **claude_code**: runs the `claude` CLI as a subprocess (headless `-p` mode, JSON output). Exact flags are checked against `claude --help` before implementing and recorded in the decision log. The system text goes through the append-system-prompt option, the work folder is `workdir` (cwd), tool limits go through the allowed-tools option. Result text, tokens and cost are read from the output JSON. With `output_format == "json"` the schema is appended to the prompt, the first JSON object is extracted and validated, and one retry follows a failure.
- All runners: timeouts, and errors normalised to `RunnerError(kind=...)`. kind: `unavailable`, `rate_limited`, `timeout`, `bad_output`, `other`. `rate_limited` is used by the Phase 6 scheduler.

## 5. Storage (`storage/`, SQLite `data/agentloom.db`)

| Table | Key columns |
| --- | --- |
| `graphs` | id, name, created_at, updated_at |
| `graph_versions` | graph_id, version, json, created_at (every save makes a new, immutable version) |
| `runs` | id, graph_id, graph_version, status, started_at, finished_at, seed, notes, config_json, totals (calls, tokens, cost), kind, parent_run_id, parent_node_id, parent_node_run_id, repro_json |
| `node_runs` | id, run_id, item_index, node_id, iteration, status, input_text, output_text, output_json, tokens_in, tokens_out, cost_usd, duration_ms, error |
| `human_decisions` | run_id, node_id, decision, decided_at |
| `checkpoints` | id, run_id, created_at, path, reason, node_id (Phase 3) |
| `experiments` (Phase 5) | id, kind(`ab`/`aa`), name, status, config_json, result_json, error, paused_reason |
| `experiment_runs` (Phase 5) | experiment_id, arm, item_index, epoch, run_id, position |
| `runs.resume_at` (Phase 6) | When a `waiting_quota` run expects to resume (UTC) |

Long outputs and files live under `data/runs/<run_id>/`; the database keeps only paths. The work folder is `data/runs/<run_id>/shared/`.

### Changing the tables (every update follows this)
People install a new version over the old one and keep their data, so a new version must open any older database.
1. Only add: a new table, or a new column that is nullable or has a `server_default`. `storage/db.py` adds them on start (`create_all`, then `add_missing_columns`).
2. Never rename, delete or change the meaning of a column or table. Add a new one and keep reading the old.
3. A change that needs rows rewritten gets its own step in `make_engine` that runs once, copies `agentloom.db` into the backups folder first, and has a test that starts from a database of the older shape.
4. `tests/test_upgrade.py` covers rule 1. The same goes for `settings.json` and exported graph files: a missing key takes its default.

## 6. REST API (summary; served under `/api`)
- `GET/POST /graphs`, `GET/PUT /graphs/{id}` (PUT makes a new version), `GET /graphs/{id}/versions`
- `POST /graphs/{id}/validate`
- `GET /runners` (health and available models of each runner)
- `POST /runs` {graph_id, version?, item_limit?, max_calls?, max_tokens?, max_cost_usd?, seed?}, `POST /runs/{id}/pause`, `POST /runs/{id}/resume` {max_*?}, `POST /runs/{id}/cancel`, `POST /runs/{id}/checkpoint`, `POST /runs/{id}/rerun` {node_run_id, force}, `POST /runs/{id}/branch` {node_id, force}
- `POST /runs/{id}/human/{node_id}` {decision}
- `GET /runs`, `GET /runs/{id}` (with node_runs)
- `WS /ws/runs/{id}`
- `POST /experiments`, `GET /experiments`, `GET /experiments/{id}`, `POST /experiments/{id}/cancel`, `POST /experiments/{id}/resume` (Phase 5)
- `GET/PUT /settings` (VRAM total, budget ratio, concurrency, limit retry interval, default model per runner, `data/settings.json`), `GET /resources` (total, budget, usage, loaded models, running and waiting calls) (Phase 6)
- `GET /templates`, `POST /templates/{name}/instantiate`

## 7. Web screens
The first UI mockup: three columns. Left a palette (session nodes: Claude, GPT, Gemini, Ollama, auto / control nodes / arrow legend), a canvas in the middle (dot grid, running node outlined, loop edges orange), an inspector on the right (model, how it runs, role text, connection conditions, folder permissions, past scores, retries and tokens). Top bar: project name, run state badge, pause, save checkpoint, run. Bottom: the edit-by-sentence box (shown disabled until Phase 7).
- Dark theme by default. Background #0F1115, panel #13161C, border #262A33, text #E6E8EE, secondary #9AA1AE, accent #7AA2FF, loop #F0A35E, success #5BC08A.
- Fonts: Noto Sans KR; JetBrains Mono for numbers and paths.

(Since Phase 11 the look is defined by [design/DESIGN_SYSTEM.md](design/DESIGN_SYSTEM.md).)

## 8. Decision log
| Date | Decision | Reason |
| --- | --- | --- |
| 2026-12-19 | Start with a local server and web UI; desktop packaging later | Speed of development, no server costs |
| 2026-12-19 | State shared between sessions is a work folder per run | Simplest, and fits Claude Code's file work |
| 2026-12-19 | Python for the engine | Ecosystem for Ollama, training tools and statistics |
| 2026-12-19 | Took in a survey of similar tools (`docs/RESEARCH.md` L1–L13). The six rows below change the design | To avoid from the start the weaknesses of competing tools (observability, schemas, replay rules, statistics) |
| 2026-12-19 | ① `output_schema` is a JSON Schema subset (object/array/string/number/boolean/enum, nesting allowed), not a flat field list. claude_code uses `--json-schema` | Avoids the complaint about Dify-like tools with weak nested schemas (L4) |
| 2026-12-19 | ② `node_runs` gains `input_hash` (rendered prompt, system, model, params, runner version), `rendered_prompt`, `raw_response`, `retry_reason`, `attempt` | Avoids ComfyUI's trap of leaving linked inputs out of the cache key; observability (L3, L5) |
| 2026-12-19 | ③ Resume and branch reuse recorded outputs and `human_decisions`. The LLM is called again only with `force=true` | Avoids LangGraph's re-firing of interrupts and LLM calls on replay (L6) |
| 2026-12-19 | ④ Graph import/export (`*.ells.json`, sorted keys) and a headless `agentloom run` CLI | Portability and git friendliness of Orc and Rivet (L2) |
| 2026-12-19 | ⑤ Budget caps on `runs` (`max_calls`, `max_tokens`, `max_cost_usd`) and a `paused_budget` state | Prevents runaway cost (L13) |
| 2026-12-19 | Phase 0: call `uv` only through `scripts/uv.mjs` and keep Python in `<repo>/.uv-python`. Engine commands use `--directory apps/engine` (so pytest and uvicorn use the engine's pyproject) | A shell inside a desktop app showed `%APPDATA%` as a private copy and uv's junction broke ("Missing expected target directory"). Inside the repository the same `.venv` works from any shell |
| 2026-12-19 | Phase 0: pin `@xyflow/react` to 12.x | 13.x has few docs and examples for its changed API (`NodeChangeset`, `applyNodeChanges` moved to the system package) |
| 2026-12-19 | Phase 0: system font stack (Noto Sans KR → Malgun Gothic), no `next/font/google` | No network needed for dev or build (local first) |
| 2026-12-19 | Phase 0: times are stored as naive UTC and made UTC-aware at the API boundary. The `json` column of `graph_versions` has the attribute name `json_text` | SQLite has no time zones; avoids a clash with SQLModel's `json()` |
| 2026-12-19 | ⑥ Resources are read through a `ResourceProbe` interface (`nvidia_smi`, `ollama_ps`, `manual`). This PC has Intel Arc, so `manual`/`ollama_ps` are the default | No nvidia-smi on this PC (L12) |
| 2026-12-19 | Phase 1: nodes and edges are discriminated unions on `type`. Session, dataset, human and checkpoint configs are `extra="forbid"`; router, train and eval only reserve the type. The edge's `as` is the Python attribute `as_` with an alias. Stored and returned JSON omits nulls (`exclude_none`) | Typos do not vanish silently; stored files stay small and stable (L2) |
| 2026-12-19 | Phase 1: FastAPI `separate_input_output_schemas=False` | One schema per model keeps the generated web types simple |
| 2026-12-19 | Phase 1: validation is `POST /graphs/{id}/validate` (the body if given, else the latest saved version) plus `POST /validate` for unsaved graphs. Result: `[{level, node_id?, edge_id?, message}]` | The editor must validate unsaved state, and an import has no id |
| 2026-12-19 | Phase 1: conditions accept `true`/`false` literals, no brackets. Ordering comparisons are for numbers only. `and` binds before `or` | The coding team template needs `approved == false`. Keep the grammar minimal |
| 2026-12-19 | Phase 1: errors are structural problems that break a run (duplicate ids, dangling edges, a non-loop cycle, missing or ≤0 max_iterations, bad condition syntax, a condition on a non-JSON node, a field not in the schema, a bad output_schema). Warnings are unfinished or suspicious things (no model, no dataset path, no input, loop without condition, loop not going back, duplicate input names, template naming a missing input, reserved node type) | So the "errors N" badge counts only real structural errors |
| 2026-12-19 | Phase 1: the "session without input" warning applies only with no incoming edge and an empty `input_template`. The coding team's planning node holds its request in `input_template` | A first node can be a proper starting point |
| 2026-12-19 | Phase 1: `output_schema` is stored as a JSON Schema subset (object/array/string/number/integer/boolean/enum, nested). The inspector's field rows produce only this form; schemas that rows cannot express (description and the like) are edited in the raw JSON tab | L4. Both views edit the same value without loss |
| 2026-12-19 | Phase 1: templates are `templates/*.json`, the same graph JSON as exports. `GET /templates` returns the graphs too. No `POST /templates/{name}/instantiate` (the web app opens a new unsaved graph with `loadGraph`) | Simple. Saving happens when the user saves |
| 2026-12-19 | Phase 1: one web node component (`agent`) branches on `data.kind`; two edge components `handoff`/`loop` (`edge.type = data.kind`). View-only properties such as arrow shape and selection are not stored | Keeps the module-level `nodeTypes`/`edgeTypes` and memo rules; simpler round trip |
| 2026-12-19 | Phase 1: export sorts keys recursively in the web app and saves `<name>.ells.json` (array order kept); import checks the shape and opens only when the engine's `POST /validate` reports no errors | L2 |
| 2026-12-19 | Phase 2 / claude_code: checked `claude --help` (2.1.330). Options used: `-p --output-format json --no-session-persistence --permission-prompts none [--model M] [--append-system-prompt ROLE] --tools "<base names of allowed tools, or empty>" [--allowedTools patterns,…] [--json-schema JSON] [--max-budget-usd params.max_budget_usd]`. This version has no `--max-turns`. The prompt goes on stdin (no command line length or quoting problems), cwd is the node's workdir, `exec` without a shell string. `--bare` needs API key auth, so it cannot be used with a subscription (OAuth) | Confirmed with real calls. Nodes with no allowed tools get `--tools ""`, which turns tools off |
| 2026-12-19 | Phase 2 / claude_code output: from the one result JSON take `result` (text), `structured_output` (parsed object with `--json-schema`), `total_cost_usd`, `usage` (input/cache_creation/cache_read/output). tokens_in = input + cache_creation + cache_read (everything the model read), cost as the CLI reports it. Even on a subscription the first call has about 66k input tokens because of the default system prompt | Tokens and cost are recorded in `node_runs`, not hidden (L3). The `max_tokens` budget uses this value |
| 2026-12-19 | Phase 2 / `--json-schema`: `structured_output` really returns an object matching the schema. A schema note is still appended to the prompt; without `structured_output` the first JSON object in the text is extracted and validated. On failure one retry with a correction note, then `bad_output`. If the CLI reports a structured-output error (`error_*structured*`), retry without `--json-schema` | Schema support can differ between CLI versions; two safety nets |
| 2026-12-19 | Phase 2 / on Windows `claude` is an npm shim (`claude.cmd`) that breaks the quoting of JSON arguments → run `node_modules/@anthropic-ai/claude-code/bin/claude.exe` next to the shim directly (override with `ELLS_CLAUDE_BIN`) | A trap found first hand |
| 2026-12-19 | Phase 2 / `uvicorn --reload` uses a Selector event loop on Windows, where `asyncio.create_subprocess_exec` raises NotImplementedError. `runners/process.py` then falls back to `Popen` in a thread (the child is ended on cancel and timeout). Both loops are tested | Keeps claude_code from dying under the dev server |
| 2026-12-19 | Phase 2 / error classes: limits and 429 → `rate_limited`; login, 401/403, missing executable, Ollama unreachable or model missing → `unavailable`; time limit → `timeout`; JSON or schema mismatch → `bad_output`; anything else `other`. A failed node fails the whole run (retry and skip policies come later) | ARCH §4 |
| 2026-12-19 | Phase 2 / scheduler: topological order of non-loop edges, concurrency 1. A node is a candidate when all incoming edges are settled (source done or skipped). With no active edge (source done and condition true or absent) it is `node_skipped` (new event). With no incoming edge it always runs | One rule also handles branches (`score >= 85` / `< 85`) |
| 2026-12-19 | Phase 2 / loop semantics: right after a node finishes, its outgoing loop edges are evaluated. If the condition is true (or absent) and `count < max_iterations`: `loop_iteration`, clear only the done marks of the stretch from the loop target to the loop source (both included), keep outputs, run again. At the limit: `loop_limit` event and normal end (not a failure). Only one loop fires at a time. On the first pass the loop input is an empty string. The web shows "시도 n/(max_iterations+1)" | First pass plus at most N returns = N+1 runs |
| 2026-12-19 | Phase 2 / edge values: `full` = whole output, `field` = a JSON field (strings as they are, others as JSON text, empty if missing), `file` = the output as text. Conditions are evaluated on the output JSON; a missing field or type mismatch is false (numbers and booleans differ) | A condition error must not kill a run halfway |
| 2026-12-19 | Phase 2 / budget: after each node, if calls, tokens or cost are at or above (`>=`) the cap and nodes remain, `paused_budget` (not a failure; `run_paused` event and reason). Calls include retries (`RunnerOutput.attempts`); a failed call counts once. Resume comes in Phase 3 | `>=` rather than `>` to stop before going over |
| 2026-12-19 | Phase 2 / large `node_runs` text (over 10KB) goes to `data/runs/<run_id>/node_runs/nr<id>_<field>.txt`, the DB holds only `*_path`; the API reads the file. `input_hash` = sha256 of sorted JSON {rendered prompt, system, model, params, runner, runner version, output_format, output_schema} (decision ② made concrete) | L3, L5 |
| 2026-12-19 | Phase 2 / events: `run_started`, `node_started`, `node_finished` (first 4000 characters of output), `node_failed`, `node_skipped`*, `loop_iteration`, `loop_limit`*, `run_paused`, `run_finished`, `run_failed`, `run_cancelled`* (* added to the list in ARCH §3). All carry run_id, item_index, ts. The WebSocket replays the run from the start, then follows live and closes on the final event. Opened after an engine restart it sends one `run_snapshot`. The web polls every second if the socket drops | A late connection sees the same screen |
| 2026-12-19 | Phase 2 / `POST /runs` validates the saved graph version and returns 422 with `issues` on errors. Cancel cancels the asyncio task (child processes end) and answers afterwards. After an engine restart `queued/running` runs are set to `failed`. router/train/eval cannot run yet, `dataset` passes one item (fan-out in Phase 4), `human`/`checkpoint` pass the input through (approval and saving in Phase 3), `--item-limit` is accepted and applies from Phase 4. The web saves before running | Keep each phase's scope |
| 2026-12-19 | Phase 2 / workdir `shared` = `data/runs/<run_id>/shared/`; other values must be relative paths inside the run folder (otherwise the node fails) | Never write outside the folder |
| 2026-12-19 | Phase 2 / CLI `agentloom run <file> [--item-limit N --max-calls N --max-tokens N --max-cost-usd X --data-dir D --quiet]` uses the same `RunService`, `RunExecutor` and `RunStore` as the web, saving the graph to the DB first. Exit codes: 0 done, 1 failed, 2 usage or validation error, 3 paused on budget | L2 |
| 2026-12-19 | Phase 3 / `state.json` (`data/runs/<run_id>/state.json`): done, skipped and pending node ids, run counts per node, loop counts per edge, active edges, the latest finished node_run id per node, item_index. No output bodies; it points to node_runs rows (or their files). Saved after every node (write a temp file, then replace) | Resume only reads recorded outputs and never recomputes (L5, L6). State is saved only at node boundaries, where the next step is settled |
| 2026-12-19 | Phase 3 / `checkpoints` table = named copies of the state (`runs/<id>/checkpoints/cpNNN_<reason>.json`). reason: `checkpoint_node`, `manual` (top button; while running, right after the current node), `pause`, `budget`. The per-node autosave only overwrites `state.json`, adds no row and sends no `checkpoint_saved` | Rows for every autosave would make the list useless |
| 2026-12-19 | Phase 3 / states: `paused` (user), `paused_budget` and `interrupted` can be resumed; ended `failed`/`cancelled` cannot. At engine start `queued/running` → `interrupted` (the node_run in progress too). On a normal shutdown (Ctrl+C, uvicorn reload) runs stay `running` so the next start marks them `interrupted`. Resume continues the same run id from `state.json`, or from the start without it. The interrupted node runs again with the same iteration number (one more row). Resuming `paused_budget` can give new `max_*`; unchanged, it stops again after one node | Replaces Phase 2's "failed on restart" |
| 2026-12-19 | Phase 3 / WebSocket: subscribers to a resumed run get only events **after the resume** (`EventBus.reopen`); earlier parts are read from the DB. The web builds the canvas from the record (`GET /runs/{id}`) and then applies events. New events `run_resumed`, `checkpoint_saved`; `run_paused` has `reason: user|budget` | Replaying an old `run_paused` would make a resumed run look stopped |
| 2026-12-19 | Phase 3 / reproduction info `runs.repro_json`: graph version, seed, runner versions (`claude --version`, Ollama, mock), Ollama model digest (`/api/tags`), time. The graph is the immutable JSON in `graph_versions`, rendered prompts are in node_runs. `RunConfig.seed` is passed to Ollama when the node sets none (other runners have no seed). The runner interface gains `deterministic(params)` and `fingerprint(model)` | Claiming "same input → same output" needs the versions on record |
| 2026-12-19 | Phase 3 / `node_runs.replayable`: mock always true, Ollama with a `seed` or `temperature == 0`, claude_code always false (the CLI has no seed or temperature). The screen says "재생 가능" or "결과가 달라질 수 있음". `input_hash` uses the params after the seed is injected | The instruction's replay criterion |
| 2026-12-19 | Phase 3 / re-running a node, `POST /runs/{id}/rerun {node_run_id, force}`: a new run (`kind=node_rerun`, `parent_run_id`, `parent_node_id`, `parent_node_run_id`) calls only that node with the recorded `rendered_prompt` and `input_text` (same iteration number, so mock answers the same). Works on successful and failed records of session nodes. **It calls a model again, so without `force=true` it is 422** (replay rule). The button sends force after a confirmation | L5, L6: call the LLM again only when asked explicitly |
| 2026-12-19 | Phase 3 / branch, `POST /runs/{id}/branch {node_id, force}`: a new run (`kind=branch`). Only the chosen node and what follows it (over non-loop edges) run again; other nodes reuse the parent's **latest finished output**, copied as `status=reused` node_runs (tokens and cost 0, files copied). Skipped nodes stay skipped; earlier nodes the parent never reached run in the new run. Loop counts restart at 0. 409 while the parent is running. Same graph version and budget. Needs `force=true` | The new run shows everything from its own records and survives deleting the parent |
| 2026-12-19 | Phase 3 / no `human_decisions` table yet: the real approval wait arrives in Phase 4, so there is no decision to reuse | Do not create unused tables |
| 2026-12-19 | Phase 3 / DB upgrades: `create_all` cannot add columns, so at start `add_missing_columns` runs `ALTER TABLE ADD COLUMN` for columns in the model but not the DB (NOT NULL needs server_default). A Phase 2 database opens as it is (tested) | Evolve the schema without deleting the user's DB |
| 2026-12-19 | Phase 3 / `agentloom prune --older-than 30d|12h|2w [--dry-run] [--yes]`: only **stopped** runs older than that (completed, failed, cancelled, paused*, interrupted), never queued or running. Rows (runs, node_runs, checkpoints) and `data/runs/<id>/` are deleted only with `--yes` and without `--dry-run`; otherwise it lists them with sizes | CLAUDE.md: delete user files only when asked explicitly |
| 2026-12-19 | Phase 3 / web: `/runs` (list, refreshed every 2s while something runs), `/runs/[id]` (read-only canvas, per-node iteration timeline, re-run and branch, compare originals, reproduction info and checkpoints). The detail page polls every second instead of using the socket. The editor restores the last run's state if it is running or resumable. In Next 16 `useParams()` must be inside Suspense | Simplicity |
| 2026-12-20 | Phase 4 / fan-out: with a `dataset` node (only one; validation error otherwise) **the whole graph runs once per item, in order**, each with a fresh `ExecState` (loop counts from 0). The item list is fixed at start and saved to `runs/<id>/items.json` (paths and line numbers only); bodies are read when their turn comes and recorded as the dataset node's output. folder = sorted files, jsonl = non-empty lines, shuffle uses `random.Random(seed)` (node → run seed → 0); the limit is the smaller of the node's `limit` and the run's `item_limit`. Relative paths resolve to `REPO_ROOT/<path>` if it exists, else `data/<path>`. Graphs without a dataset run once as before | Resume and branch must continue exactly per item, without putting a large dataset into state |
| 2026-12-20 | Phase 4 / `run_items` table (run_id, item_index, label, status pending/running/completed/failed/rejected, passed, score, attempts, error, calls, tokens, cost), computed from node_runs when an item ends: score = the numeric `score` of the last finished row, attempts = the largest finished count of any node. `passed` = a sink node (no outgoing non-loop edge) ran, and an export sink really wrote. Changes are `item_started`/`item_finished` events | The "item n/N" and run summary can be rebuilt from records |
| 2026-12-20 | Phase 4 / item failure rule (dataset runs): a node failure or rejection fails only that item. 3 failures in a row → run `failed`; all failed → `failed`; otherwise `completed`. Without a dataset a failure fails the run. Pause and budget stops happen between items or at node boundaries | One item's model error should not stop dozens, but a persistent model or login problem should stop quickly |
| 2026-12-20 | Phase 4 / `human` node = `HumanGate` (one open question per run). The executor sets node_run and run to `waiting_human`, sends the event and waits. `POST /runs/{id}/human/{node_id} {decision: approve\|reject, note}` (409 if not waiting or another node, 422 for bad values). The decision is stored in `human_decisions` (run, node, item, iteration) first. Reuse (L6): the same key is reused on resume and branch; with `once_per_run` an earlier **approval** passes automatically (`source: auto`; rejections are not reused). Output passes the input through, `output_json={decision, source, note}`. Reject → node_run `rejected`, item `rejected` (dataset) or run `failed` (single). `GET /runs/{id}` has `pending_human`. `waiting_human` counts as in progress | One question at a time, and never ask a person twice after restarts and branches |
| 2026-12-20 | Phase 4 / `export` node (`ExportConfig`): `name` (`[\w\-]+`), `format` chat\|pair, `source_node`, `input_of` first\|last, `score_node`, `condition`. Appends to `data/runs/<id>/export/<name>.jsonl` (UTF-8, `\n`). chat = `{"messages":[system,user,assistant]}` (no system if the source role is empty), pair = `{"input","output","score"}`. user/input is by default the first prompt without feedback, the answer is always the final passing output. The condition uses the score node's latest JSON; on failure the node completes with `output_json={exported:false, reason}`. `<name>.manifest.json` records item numbers so an item is written once. `RunStore.list_exports` returns files and line counts | Training examples need the original input without feedback and the passing answer, and resume must not duplicate lines |
| 2026-12-20 | Phase 4 / edge `required: bool\|None`: if a conditional incoming edge is `required` and inactive, the node is skipped even when other inputs are active (default stays OR-join). Lets the distillation template's check and approval nodes run only when `score >= 85`/`ok == true` while still receiving paper and answer. Validation: a JSONL dataset allows field hand-off and conditions like a JSON session | The schema has no "AND", so a node ran on other inputs when one condition was false |
| 2026-12-20 | Phase 4 / branch `item_index` (default 0): a branch of a dataset run holds only that item (original number kept in `items.json`) and copies the parent's decisions as `source: reused`. Unknown item → 422. Sample: `POST /samples/papers` copies `templates/sample-data/papers/*.md` to `data/datasets/papers/` (no overwrite, `{copied, skipped, path}`). `agentloom run --auto-approve` answers human nodes | Keeps branch, sample and CLI in line with the item model |
| 2026-12-20 | Phase 4 / `write_state` retries `os.replace` up to 10 times on Windows `PermissionError` (WinError 5, a virus scanner or indexer briefly holding state.json) | An intermittent failure that happened in testing |
| 2026-12-20 | Phase 4 / loop `max_iterations` counts returns, so the distillation template's `max 5` lets the student try up to 6 times. The student's model is left empty (`model: ""`) to be chosen from installed models | The instruction's "at most 5" read as retries; installed models differ per PC |
| 2026-12-20 | Phase 5 / experiment execution: the item list is fixed once (`data/experiments/<id>/items.json`, from A's dataset node or `dataset_override`, `n` items, shuffled by seed) and shared by both arms. A unit (item, epoch, arm) is **an ordinary one-item run**, and `experiment_runs` links (experiment, arm, item, epoch) → run. Order A1,B1,A2,B2… Existing records, replay and branching apply and the runs appear in the history | Reuse existing run records; time-dependent bias (rate limits, warm-up) hits both arms alike |
| 2026-12-20 | Phase 5 / experiment runs have `RunConfig.auto_approve=true` and run seed = experiment seed + epoch (A and B of one item share it, controlling Ollama sampling; epochs differ). **In A/A only, B's seed gets +10000** (with the same seed a seeded model repeats itself and noise looks zero). Per-run budgets apply to each run; reaching the experiment's `max_cost_usd` pauses before the next run (`paused_budget`, continue with `POST /experiments/{id}/resume {max_cost_usd}`) | An experiment cannot wait for a person. L13: over budget means pause |
| 2026-12-20 | Phase 5 / metrics: per-item value = `output_json[field]` (numbers only) of the **last finished row** of `metric.node_id`. Also pass rate (`run_items.passed`), mean attempts, tokens (in + out), cost, time (sum of node durations). Unfinished items are all None and drop out (`items_paired`). With epochs, the item value is the mean. The metric node must exist in both A and B (422) | Instruction: "final iteration value per item" |
| 2026-12-20 | Phase 5 / statistics (`experiments/stats.py`, numpy): mean of paired differences d = B − A, percentile bootstrap 95% interval (10,000 resamples, `numpy.random.default_rng(seed)` with the experiment seed, so the same input gives the same interval), paired Cohen's d = mean(d)/sd(d, ddof=1). Verdict: interval contains 0 = `no_difference`, else `different`; with `min_effect`, inside (−m, m) = `equivalent`, entirely outside = `meaningful`; n<2 = `insufficient`. Sample level: <10 too_small, <30 weak, <50 fair, ≥50 good (L8). `min_effect` applies only to the main metric (score, else pass rate) | Instruction, L8, L9. Never compare means alone |
| 2026-12-20 | Phase 5 / A/A: the same graph version run twice as A and B measures run-to-run noise. "noise ±x" on an A/B result is the half-width of the main metric's interval in the **latest completed A/A** of the same graph, version and metric (a hint if none). Orange band in the chart. `epochs` = repeats per item | Instruction 3, L8 |
| 2026-12-20 | Phase 5 / API: `POST /experiments` (ExperimentCreate: kind ab\|aa, a, b?, n, epochs, seed, metric?, dataset_override?, min_effect?, run budgets, max_cost_usd?; 422 for validation errors or missing dataset or metric node, 404 for a missing graph), `GET /experiments`, `GET /experiments/{id}` (progress, units, result: stored `result_json` when finished, computed on the fly while running), `POST …/cancel`, `…/resume`. States: queued/running/completed/failed/cancelled/paused_budget/interrupted. Tables `experiments`, `experiment_runs`. On shutdown experiments stop before runs | Makes §5's `experiments` table concrete |
| 2026-12-20 | Phase 5 / web: `/experiments` (list), `/experiments/new` (graph and two versions, kind, metric node and field, N, epochs, seed, smallest meaningful difference, budget, "clone a version to make B": opens a copy of A on the canvas with a "back to the experiment" button; an empty B version means the latest saved), `/experiments/[id]` (headline, metric table, dot and error bar chart, per-item table, sample warning, noise band). "A/B with this graph" on the canvas for saved versions. numpy added to the engine's dependencies | Instructions 4 and 5 |
| 2026-12-20 | Phase 6 / the scheduler is **a global gate for calls (`ResourceGate`), not parallel nodes inside a run**. A run still executes one node at a time (loop, state.json and resume untouched); **model calls** of all runs, experiments and items pass the gate: (1) concurrent calls ≤ `max_concurrent` (default 2, all runners together); (2) models of local runners (`local = True`, now Ollama) run together only while the sum of distinct model sizes ≤ **total × budget ratio (default 90%)**; the same model counts once, otherwise calls wait (`node_waiting` event with the reason), a model larger than the budget runs alone, remote runners count 0 | Instruction 2. Parallel nodes would change the whole execution state model, and on this PC the bottleneck is local model memory, so gating calls is enough |
| 2026-12-20 | Phase 6 / model swap: when local model A is no longer used and another local model B arrives, A is unloaded with `POST /api/generate {model, keep_alive: 0}` (the gate tracks what it loaded and never touches a model in use). Size from Ollama `/api/ps` if loaded, else installed size from `/api/tags` × 1.1, else 0. The instruction's `/api/show` estimate is not used | Instruction 2 |
| 2026-12-20 | Phase 6 / `ResourceProbe`: `nvidia_smi` (only if present), `ollama_ps` (sum of loaded model sizes = usage), `manual` (total from settings, default 16 GB as the user confirmed; WMI `AdapterRAM` is not used). Total: nvidia → manual; usage: nvidia → ollama_ps. `GET /resources` returns the three probes and the combined value with the note that shared memory competes with system RAM | Instruction 1, L12 |
| 2026-12-20 | Phase 6 / waiting on limits: when a runner raises `rate_limited` the call is recorded as `failed` (`retry_reason=rate_limited`), then checkpoint (`reason=quota`) → run state `waiting_quota` (with `resume_at`, `paused_reason`) → wait → the same call again as a **new node run**. The resume time is read from the message (`runtime/quota.py`: epoch seconds, ISO time, "in 5 minutes", retry-after, "resets 9:40pm"; all +30s). If unreadable, check `runner.health()` every `quota_retry_minutes` (default 15). `waiting_quota` counts as in progress (cancellable), not resumable; if the engine stops it becomes `interrupted`. The clock is a `Clock` interface (`SystemClock`, `ManualClock` for tests) | Instruction 3: long runs can be left alone. Before, `rate_limited` failed the run |
| 2026-12-20 | Phase 6 / settings live in `data/settings.json` (not the DB, no secrets). Defaults if missing or broken. The scheduler reads it on every call, so saving applies from the next call (waiting calls are woken). The default model per runner fills new nodes | Instruction 4 |
| 2026-12-20 | Phase 6 / web: `/settings` (memory total, budget %, concurrency, retry interval, default models, live resource panel), a VRAM gauge in the top bar (yellow over 80%, red over budget; click for settings, hover for source and loaded models), model size on running local nodes, "waiting for resources" and "waiting for limit · resumes 21:40" badges | Instructions 4 and 5 |
| 2026-12-20 | Phase 7a / `parallel` edge: passes values and conditions like a handoff; the targets of one node's parallel edges run **together as soon as ready** (`asyncio.gather`). The receiver waits for all incoming edges as usual. If one sibling fails, wait for the others, **record what finished**, then fail the run. Cancel marks all running node runs `cancelled` (`_live` set). The `ResourceGate` still limits calls | Instruction 7a. State and resume stay as they are (autosave after the batch) |
| 2026-12-20 | Phase 7a / `router` config = `{rules:[{condition, edge, label}], default_edge}`. The incoming JSON is checked rule by rule and **only the first true rule's edge** is active (other targets are skipped). With no match and no default, nothing is sent. Input text passes through; the recorded output is `{edge, rule, target, reason}`. Edges named by rules must leave that router (validation error) | Instruction 7a |
| 2026-12-20 | Phase 7a / `api` runner: LiteLLM `acompletion`, models as `provider/model`, keys from environment variables, `.env` read at start (already set values win; never committed). `GET /runners` exposes only whether each provider has a key; key values are never logged or returned. LiteLLM is imported on first use, with `LITELLM_LOCAL_MODEL_COST_MAP=True` to stop price table downloads. Unknown price = null, not 0. Models without JSON mode are retried once without `response_format` | Instruction 7a. GPT and Gemini in the palette are `api` nodes, disabled with "no API key" |
| 2026-12-20 | Phase 7b / ablation (`kind:"ablation"`): the graph without one node is saved as a **hidden graph** (`GraphRow.hidden`), so every execution is an ordinary (graph_id, version) run with the same replay and observability rules. Arms are `a` (baseline) and `x:<node_id>`, alternating per item (the baseline runs once and pairs with all variants) | Generalising `ExperimentService` to a list of arms keeps resume, budget and cancel without a new execution path |
| 2026-12-20 | Phase 7b / bypass rule: a node is removed only when marked `removable` and is a session, human approval or checkpoint (never datasets, metric nodes, nodes referenced by export, loop ends, routers). The incoming edge id is reused so router rules stay valid. Cases with several edges both ways, start nodes, conditions or partial hand-off (mode≠full) on outgoing edges, or validation errors after bypass are skipped with the reason shown | Guessing at ambiguous bypasses would make the result something other than "that node's effect" |
| 2026-12-20 | Phase 7b / statistics (L9): items are shuffled by seed into exploration and confirmation sets (`holdout_ratio` 0.5; no split with a warning if a side would be under 2). Candidates for removal (upper bound ≥ 0 on exploration and at least 15% cheaper) are chosen on exploration, the numbers shown come from confirmation. Comparing k nodes widens intervals to 1−0.05/k (Bonferroni) with a "selected out of k comparisons" warning | Choosing and judging on the same items is optimistic. Bonferroni is the simplest correction |
| 2026-12-20 | Phase 7c / tuning is a `kind:"tune"` experiment. The search is the `Tuner` interface in `experiments/tuner.py` (`tune(ctx) -> TuneOutcome`), swappable through `ExperimentService.tuner`. The default `GreedyTuner` goes node by node, tries cheaper candidates from the cheapest, and takes the first with mean exploration score ≥ target and lower cost; that graph is the base for the next node. Candidates run only on exploration items | A simple greedy search is enough without AIO; the service only offers `measure` and `can_afford` |
| 2026-12-20 | Phase 7c / the cost cap is the experiment's `max_cost_usd` (paused_budget, resumable), the total run budget is `tune.max_runs` (stop searching before it, completed with a note). Price order: explicit `cost_rank` > guess from the name (ollama 0, haiku/mini/flash 1, default 2, opus/pro 3). Resume follows the same decisions, reusing finished runs | The simplest way to order "cheap first" without a price table |
| 2026-12-20 | Phase 7c / "apply" (`POST /experiments/{id}/apply`) writes only the chosen (node, runner, model) onto the **latest version** of the graph as a new version. 409 if already applied or the node is gone. Final numbers compare original and tuned on confirmation items (on exploration items with a warning if no split) | Edits made after tuning are not lost |
| 2026-12-20 | Phase 7d / editing by sentence: `POST /edit/propose` (sentence + current canvas graph → one claude_code call → patch JSON → checked and applied graph with diff) and `POST /edit/apply` (patch only, no model call). Patch operations: `add_nodes, remove_nodes, add_edges, update_config` plus `remove_edges`. The server always checks and returns the graph, so the web has no patch logic and just shows `preview.graph`. Failures list the reasons. Errors the graph already had are not blamed on the patch. No automatic re-asking | Model output is not trusted and is read in one place (`editing/patch.py`). Re-asking doubles cost, so the user rewrites the sentence |
| 2026-12-20 | Phase 7d / the model call of editing by sentence is not a run node, so it cannot go into `node_runs`. Instead `data/edits/<edit_id>.json` keeps the sentence, rendered prompt, raw response, tokens, cost, patch and rejection reasons (observability, L3). Accept changes the canvas only and does not save (Ctrl+S saves; a reload discards). During preview the canvas is read-only: added nodes and lines dashed, removals faded, config changes outlined yellow | Looking at a preview and cancelling must not change the saved graph |
| 2026-12-22 | Phase 8 / **stage nodes** (`train`, `register`, `eval`, `STAGE_NODE_TYPES`) run **once after all items**, not per dataset item. They are left out of the per-item execution, `_order` and passed values; node runs have `item_index = -1`, and only `data/adapter/gguf/model/base_model` of an earlier stage passes on. Resume reuses finished stage node runs (L5, L6); paused training stays `interrupted` and runs the same command again. Stage nodes take input only from stage nodes or export; stage → ordinary node or loop edges are validation errors | Training, registering and evaluating happen once when the data is complete; per item they make no sense |
| 2026-12-22 | Phase 8 / training is an **external command** (subprocess), not inside the engine. config = python, training script, conversion script, config file, work folder, vcvars, ZE_PATH, HF_HOME, env; the preset `scicheck-qlora` points at `.venv-train290`, `train/train_sft.py` and `train/export_adapter.py` in `%USERPROFILE%/scicheck-distill` (read and run only; output under `data/runs/<run>/train/<node>/`, the STOP control folder on the agentloom side). Exit 0 done, 3 checkpoint saved after STOP (= pause), anything else failed (log tail in the error). All models loaded in Ollama are unloaded first. Cancel kills the process tree (`taskkill /T /F`) to free GPU memory | Reuses a stack that had already been used for training on this PC instead of installing or copying it. The script resumes from its checkpoint, so re-running the same command is enough |
| 2026-12-22 | Phase 8 / `register` is separate from training: it writes `register/<node>/Modelfile` (`FROM <base>`, absolute `ADAPTER`, optional SYSTEM and PARAMETER), runs `ollama create` and checks `/api/tags`. A GGUF adapter trained elsewhere can be registered by the same node | Registration stays the same when the training tool changes, and supports handing the export JSONL to an outside trainer |
| 2026-12-22 | Phase 8 / `eval` uses a **chat-format JSONL evaluation set** (the last assistant message is the answer) rather than an experiment graph: the model before training and the new one answer the same items in turn (one model at a time), reusing `paired_stats`. Scorers `exact`, `json_field`, `json_equal`, `token_f1` (after removing `<think>`). Every call goes to `data/runs/<run>/eval/<node>.jsonl` (L3). Without a set it evaluates on the training data with a warning. `OllamaRunner` passes Ollama's `think` as a top-level field | Comparing two models on the same data needs no two-graph A/B. The statistics rules (L8, L9) stay |
| 2026-12-22 | Phase 8 / `RunConfig.skip_stages`: per-item unit runs of experiments skip stage nodes (`ExperimentService` sets True); web `startRun` uses False | An experiment must not train for every item |
| 2026-12-22 | Phase 9 / eval preset `scicheck-dev`: **only reads** scicheck-distill's `data/items/dev.jsonl` (105 items). No new evaluation set; on every read it checks that each item's paper (`doc_id`) is in `dev` of `data/splits.json` (18 paper ids; refused if train or test papers are mixed in) and that the file's SHA-256 equals `evalset_sha256.dev` in `state.json`. The `test` split is never opened (scicheck's rule: not before FINAL_TEST) | Instruction: use the frozen dev split read-only |
| 2026-12-22 | Phase 9 / questions are asked as the research project asks them (system prompt, user = the paragraph, its output schema, `think:false`, temperature, context and token limits and seed from its config, read only, with dated fallback values). Answers that miss the schema are scored as they are (invalid output), timeouts count as no output, temporary GPU or connection errors are retried after 10/30/60s. One model at a time with `keep_alive:0` in between. Responses are saved line by line to `eval/<node>.jsonl`; a re-run does not ask (model, item) pairs again | Same input, same value is what makes it reproducible; a run takes about 90 minutes and must survive interruption |
| 2026-12-22 | Phase 9 / scorer `scicheck-f1` (`training/scicheck.py`): the research project's scoring code (`scoring.py`: `span_match`, `validate_output`, `score_item`, `aggregate`) **read and ported, not imported** (strict = type and position, lenient = position, micro precision/recall/f1_strict, false positive rate on clean paragraphs `clean_fp_rate`, `json_valid_rate`, `perfect_rate`, recall by type). `tests/test_scicheck.py` runs their source text in a separate namespace and checks that per-item scores and totals are **identical** on real outputs, and re-scores the student outputs recorded in round 1 (`runs/round_00/*.jsonl`) to the recorded metrics (f1 0.3100 / 0.3496, false positive rate 0.2500 / 0.3846 and others); on a PC without those files the tests are skipped | "Same value from same input", as a test |
| 2026-12-22 | Phase 9 / confidence intervals: these are totals (micro averages), not item means, so `paired_stats` does not apply. A **paired bootstrap** (10,000) resampling the same items for both models gives 95% intervals of the f1_strict and false positive differences (`paired_bootstrap`). With fewer than 100 clean paragraphs a "wide interval" warning is added (dev has 52) | RESEARCH L8, L9 |
| 2026-12-22 | Phase 9 / **promotion node** `promote` (stage node): compares the previous eval's `metrics.baseline` (current best) with `metrics.model` (candidate): the metric rises by at least `min_delta` and the false positive metric stays within `baseline + fp_slack`. Defaults 0.01 / 0.05. A looser rule for large gains (`big_gain`, `big_fp_slack`) that scicheck added on 2026-11-21 (approved by the user) is an **option**, off by default. Result: `promote`, `best_model`, a reason sentence, `condition`. **The same rule works as an edge condition**: eval results include `delta.<metric>`, so `delta.f1_strict >= 0.01 and delta.clean_fp_rate <= 0.05` gives the same answer as the node (tested on random pairs) | Instruction 3 |
| 2026-12-22 | Phase 9 / **conditions between stage nodes are now evaluated** (before: "ignored" warning). An edge into a stage node evaluates its condition on the source's result JSON (`promote == true`); if the source was skipped or all incoming edges are closed, the stage is `skipped` (not a failure). Conditions on edges from export are still ignored (warning) | Needed to open or block the next stage by the promotion result |
| 2026-12-22 | Phase 10 / the research project's rounds (rollout, grading, analysis, generation, verification, audit, export, stop decision) are run by a bridge script (`training/scicheck_bridge.py`) that **executes that project's own code with its own `.venv` Python**, shown in the graph as `scicheck` stage nodes (step field). This is the exception where teacher and student calls do not go through a `Runner`. Every call (full prompt, raw response, tokens, cost) goes to `data/runs/<run>/scicheck/calls.jsonl`, totals are added to node_run and run | Instruction 3 "same order, same values". A re-implementation would drift |
| 2026-12-22 | Phase 10 / protecting the original: the bridge makes **copies** of what it needs (train paragraphs, pools, manifest, taxonomy, prompts, earlier rounds' data) in `data/runs/<run>/scicheck/` and writes only there. Dev and test items are not copied. `python -B` so no `__pycache__`. The behaviour of killing and restarting the Ollama server is turned off. A failed safety check (battery, disk) fails the stage instead of waiting (resume retries) | Instruction 4 |
| 2026-12-22 | Phase 10 / the `scicheck` preset of `promote` reads the rules from that project's config at run time (including the relaxed case). No default numbers in code; failure if unreadable. Only values written on the node override. An interval containing 0 adds an "uncertain at this sample size" warning without changing the verdict | Instructions 1 and 2 |
| 2026-12-22 | Phase 10 / eval `repeats` (k) runs the whole evaluation k times and gives the share of the most common answer per item. **Metrics and verdict use the first pass.** The "may be non-deterministic" mark is computed from the graph when read, not stored (`runtime/determinism.py`) | Changing k must not change the judging basis |
| 2026-12-22 | Phase 10 / the round template's eval **re-evaluates** the best model in the same run for a paired comparison instead of using its stored score. Promotion does not change the research project's state file | Paired comparison needs per-item answers, and that project is read-only |
| 2026-12-24 | Phase 10 / the training and conversion subprocesses of `scicheck-qlora` default to `HF_HUB_OFFLINE=1` and `TRANSFORMERS_OFFLINE=1` (overridable by the node's `env`). A file missing from the cache fails the stage with that reason | The user's instruction. A rehearsal showed the cache check touching a file in the research folder |
| 2026-12-24 | Phase 10 / the research project's teacher retries CLI errors for a long time by itself, so the bridge intercepts usage-limit responses and exits with 5; the engine waits in Phase 6's `waiting_quota` and runs the stage again. Usage of finished calls stays in the totals | Use the engine's limit waiting and resume |
| 2026-12-24 | Phase 10 / stage nodes restored on resume also pass on what they received (round, best model, adapter) | Without it the training node of a resumed round failed |
| 2026-12-24 | UI / a display-only node field `group` (string, omitted when empty). The canvas **computes** a React Flow group node behind nodes of the same name (no `parentId`, so coordinates stay absolute; the box cannot be dragged). Execution never reads it | Groups needed a place in the schema; the smallest change to the coordinate system |
| 2026-12-24 | UI / "top to bottom" in the two templates stacks **groups** top to bottom, left to right inside a group. Lines wrapping to the next row are elbows | One column of nodes does not fit 1440×900 legibly |
| 2026-12-24 | UI / fit-to-screen does not zoom below 0.6 (by hand down to 0.25). Below 0.6 node detail lines and line labels are hidden (`lib/zoom.ts`) | Everything is readable at fit |
| 2026-12-24 | UI / the "sample size" threshold of A/B row verdicts is the engine's `too_small` (under 10 items) | The engine's text already says "direction only" in that range |
| 2026-12-24 | UI / "actual working time" is the length of the union of node [start, start+duration] intervals (without approval waits and reused records). No engine change | Removes pauses and sleep from records alone |
| 2026-12-24 | Result sentences say "direction only" under 10 items. Old stored results rebuild only the sentence when read (DB unchanged) | Screen and API must agree, without changing records |
| 2026-12-24 | Runs recorded before groups existed borrow groups and positions from a template with identical node ids and types, on screen only | Old graph versions have no group information |
| 2026-12-24 | Node cards 192px wide, names up to two lines. The train result line shows the mean loss of the first and last 10% | Clipped names, noise of single-step values |
| 2026-12-24 | Phase 11 / lines are drawn by our own orthogonal router (`lib/route.ts`). ELK is used only for "tidy up" and the map view layout | ELK cannot route between fixed positions |
| 2026-12-24 | Phase 11 / line colour = the sending node's group (in order of appearance, repeating after 5), blue without a group. Outer cycles and collapsed groups are not drawn since there is no data for them; the help says so | Do not invent what the schema lacks |
| 2026-12-24 | Phase 11 / `position` stays; `ui.free_pos`, `map_pos`, `pinned`, `memo` are written only when set. Execution and input_hash do not read them | Old graphs must open unchanged |
| 2026-12-24 | Phase 11 / station editing is a full panel over the editor, not a separate route. Saving works as in the inspector | Simplest |
| 2026-12-24 | Phase 11 / added read-only `POST /datasets/first` (preview) and `GET /run-digests` (line and verdict for the history list) | The web app cannot read dataset files, and fetching every run's detail is heavy |
| 2026-12-24 | Phase 11 / the filled range on metric cards is the "improved direction" (from 0); the promotion rule's margin is not applied | The web app does not recompute rules |
| 2026-12-24 | Phase 11 / run kinds in the list: runs of experiments = "experiment", graphs with a promotion stage = "round", others = "check" | Records have no kind field |
| 2026-12-25 | UI / only parallel edges share a trunk. Other lines overlap only within 40px of a shared station and are otherwise at least 18px apart | Overlapping lines cannot be followed |
| 2026-12-25 | UI / "what is sent" shows inputs as chips normally and as 〔name〕 while editing. The stored value stays `{{inputs.x}}` | Chips cannot live inside a text box |
| 2026-12-25 | UI / Korean names for metrics and inputs are applied at display time only (`lib/names.ts`) | Stored graphs and records keep the engine's names |
| 2026-12-25 | UI / zoom of 120% and up is a card view mode. Card positions are computed with elk each time, not stored, not draggable. Scale 1 is shown as 140%; below 119% it returns to the map (`lib/cards.ts`) | Text must not grow with zoom, and stored layout is left alone |
| 2026-12-25 | UI / card lines have their own router (rectangular obstacles, side ports) | Stations are points, cards are areas |
| 2026-12-25 | UI / "sent" on a card is the output field names for JSON output, else the edge's input name | Shows what the station produces, as in the mockup |
| 2026-12-25 | UI / the station editor's hint says braces are "passed through as written" instead of the mockup's "replaced by the value". The preview shows role and prompt separately | The engine did not substitute braces in the role, and execution logic was not to change |
| 2026-12-25 | UI / the filled range on metric cards starts at the promotion rule's threshold (replaces the "from 0" decision of 2026-12-24), read from the promotion node's record | Mockup and instruction: the blue area is the passing range |
| 2026-12-25 | Storage / `runs.name` column and `PATCH /runs/{id}`. Empty shows the graph name | Renaming runs without changing execution |
| 2026-12-25 | UI / card view wraps rows to the length that fits largest on screen regardless of groups, and folds the side panels | Cards are not cut off at the screen edge |
| 2026-12-25 | Execution / `{name}` in the role (system) text is replaced only when it equals the name of an incoming edge (empty if no value yet). Only changed text is kept in `node_runs.rendered_system`; input hash, re-run and export use it. Replaces "passed through as written" | Instruction. Other braces and `{{inputs.x}}` behave as before |
| 2026-12-25 | UI / removed the palette and the side settings form: an add list and floating cards instead. Detailed settings only in the station editor | Mockup and instruction |
| 2026-12-25 | UI / parallel branches are centred by column alignment in the row wrapping step, not by an ELK option | The wrapping does not use ELK's heights |
| 2026-12-25 | UI / a "round" is a run of a graph with both training and a promotion rule. Evaluation-only runs are "evaluation only" | Mockup |
| 2026-12-25 | Storage / run summaries (`/run-digests`) gain `active_ms` (overlaps once; reused records and approval nodes excluded) | Shows actual working time in the list |
| 2026-12-25 | UI / line colour: hand-off and parallel take the receiver's section, loops the sender's. No section names on the canvas, only in the legend | Mockup and instruction |
| 2026-12-25 | Execution / `{name}` in the role and `{{inputs.name}}` in input_template accept both the input name and the Korean name shown on screen (`graph/names.py`, same table as web `lib/names.ts`). Duplicate Korean names are not substituted (warning). Replaces "only the exact input name" | The value to insert shows as `{답}` and must work that way |
| 2026-12-25 | UI / error badges use a state colour (`--color-alert`) | Instruction: red badge only on errors; an exception to "state is not shown by colour" |
| 2026-12-25 | UI / "how to read the map" is folded inside the "line drawing" card | The right side has the mockup's three cards and the help must remain |
| 2026-12-25 | UI / check runs in the history are grouped by the same day and same node ids and types. "live" in experiment names is hidden on screen only | Their graphs are different copies; stored names stay |
| 2026-12-25 | UI / card view does not fit everything: it opens at 140% centred on one station and returns to the dot form below 140% (replaces the fit-to-screen part of the 2026-12-25 card view decision; row wrapping stays) | Instruction: cards from 120%, text at least 12px. The smallest card text is 12px, so it cannot shrink below actual size |
| 2026-12-25 | UI / under a dot station only the one-line note | Instruction: runner information only on cards |
| 2026-12-25 | UI / dot station text is scaled by the inverse of the zoom so its screen size is fixed (name 13px, note 12px) | Same size as the mockup. The scale is a CSS variable, so nodes do not re-render |
| 2026-12-25 | UI / name overlaps are judged by measuring the drawn text boxes. Places are given in line order, the last station being the end of that order. Two always-visible names that overlap both stay | Text width is only known once drawn. Overlap with station marks and lines is not considered |
| 2026-12-25 | Run / a small admin page to start and stop the servers (port 3999, this PC only). It stops only servers it started | User's request. Inside the web app it could not start a web server that is off |
| 2026-12-25 | UI / the editor is cards by default; the line map is for viewing and results. Card positions are `ui.card_pos`; the small station coordinates (`position`, `ui.free_pos`) are kept | Dots turning into boxes on zoom was confusing. The map keeps using the original coordinates |
| 2026-12-25 | UI / a graph without card positions is tidied on first open without being marked "unsaved" | Just looking must not ask to save |
| 2026-12-25 | UI / connecting against an existing direction makes a returning line (at most 3) right away | With forward lines only, a cycle is an error |
| 2026-12-25 | Tutorial / seen state is the engine setting `tutorial_seen`. Its sessions are fixed to mock, with grading answers of 70 then 90 so the loop runs once | Shows the return without money or installed models |
| 2026-12-25 | Template / added "distillation loop, parallel grading" (distill-parallel) | Named in the instruction as an empty-screen example but missing |
| 2026-12-25 | UI / connecting is mainly the card's "+" and "send next to" in the side panel. Impossible lines (to itself, duplicate, into a dataset, stage rules) are not drawn and the reason is shown. Dragging dots stays | First-time users got stuck on connecting. The engine's validation rules are mirrored in the web |
| 2026-12-25 | UI / "go back if the result is not good enough" adds a threshold field (score) and feedback to the sender's output if missing, and the returning line carries only feedback | A condition needs a value to read |
| 2026-12-25 | Editing / the start screen draft and "one sentence → role text" use `/edit/propose` (Claude Code), no new engine API. Only one `ui.memo` line was added to the patch description. Stations without a note get a default per type | Instruction not to change execution logic; model call records (data/edits) stay |
| 2026-12-25 | UI / a card with a note shows it as the first description line and the role as the second. A draft opens at 100% | Between 70 and 100% the description was hidden and the note unreadable |
| 2026-12-25 | Tutorial / seven steps kept; step 3 is now "+" to place and connect, step 4 naming it 'grading' | "+" places and connects in one action |
| 2026-12-25 | Template / added "write questions → solve → grade" (quiz-loop) | Start screen example |
| 2026-12-25 | Input and output names are shown in Korean, stored in English. Drafting and role generation write `as` in Korean and pick output fields from known English names | Grading, export and experiments read `score`, and Claude's structured output needs Latin field names to be safe |
| 2026-12-25 | Patches gain `title` (short graph name); warnings for a just-placed station wait until you leave it or run | phase-12c |
| 2026-12-25 | Engine sentences stay; API responses add a code and values. The code list is read from the sentences in the engine source and a test fails if web `ko.engine` misses one | Fix wording in one place without changing execution or storage. Applies to past records too |
| 2026-12-25 | Card layout picks, among candidates at zoom 0.7 or more, the one with the fewest backward lines. Data paths in a draft are cleared by the web if not in the sentence | Wrapped rows tangled lines, and a model cannot know this PC's files; instructions alone guarantee nothing |
| 2026-12-26 | Removed "experiments" from the top menu; reached only by "check whether the change helped" in the graph menu. Phase 14 (experiment form) is not done | User's instruction |
| 2026-12-26 | Deleting a graph only sets `graphs.hidden` | Run records point to graph versions; deleting rows would break past results |
| 2026-12-26 | The card's outgoing dot is for dragging and clicking (connect) only; "+" (new station) sits just outside it | The instruction overlapped both, and a covered dot cannot be clicked |
| 2026-12-26 | Renaming saves a new version. Recently opened order lives in the browser (localStorage) | Simplest way without changing storage |
| 2026-12-26 | Development does not use `uvicorn --reload`; `scripts/dev-engine.mjs` ends the process tree and restarts | On Windows reload sends Ctrl+C to the whole console and kills the web server too |
| 2026-12-26 | The archive is one flag, `graphs.archived` | Unlike deletion (`hidden`), it must be reversible |
| 2026-12-26 | `/` is home, the editor is `/editor` | The logo goes home |
| 2026-12-26 | Whether a scicheck round was promoted is read from the promotion history in `state.json` | `rounds.csv` has no such column, and the rules changed midway, so recomputing would differ from the record |
| 2026-12-26 | The web dev server listens on `127.0.0.1` only, with `NEXT_TELEMETRY_DISABLED=1` | No reason to open it to the network; no telemetry |
| 2026-12-26 | API keys are stored in `apps/engine/.env` (the repository `.env` is read too) and not put into the process environment | If the claude command inherited a saved Anthropic key it would switch from the subscription to the paid API |
| 2026-12-26 | The folder chosen on the connections screen goes in `data/connections.json` | So saving settings does not overwrite it |
| 2026-12-26 | Claude Code and Ollama have no [disconnect] | The app must not log you out or stop an Ollama it does not own |
| 2026-12-26 | An Ollama started by the app runs outside the engine's process tree | It stays when the server stops or the engine restarts |
| 2026-12-26 | The brightness choice is the engine setting `theme`; browser storage holds only a copy for first paint. Without it, `<head>` asks the engine once, synchronously | No bright flash in a new browser |
| 2026-12-26 | Stations and sections not reached use the outer colour instead of line; light outer is #878E96 | 3:1 contrast for lines and icons |
| 2026-12-27 | AI usage always goes to the account of the person using that PC | Distributing the app must not use its maker's account or keys |
| 2026-12-27 | API key and billing environment variables are removed when starting any CLI (claude, codex, gemini). Codex is not called if signed in with an API key; Gemini is fixed to Google account sign-in | No paid API billing instead of the subscription |
| 2026-12-27 | `codex exec` runs read-only, tools off, in a temporary folder, without `--output-schema`. Gemini is called with a policy file that denies all tools | One answer, without touching the PC. Format checking as for other runners |
| 2026-12-27 | A helper AI you pick yourself is not swapped for another when it is not connected. The Gemini sign-in check sends one short, recorded call | No usage on an account other than the chosen one. Gemini CLI has no status command |
| 2026-12-27 | General teams use `input` and `output` nodes. Several items run one by one like a dataset. One dataset or input per graph | Reuses the execution structure |
| 2026-12-27 | A rubric lives in the graph's `rubric`. Saving it overwrites the latest version instead of making one; saving in the editor keeps the existing rubric | A new version would make the two latest versions to compare the same graph |
| 2026-12-27 | Judge calls are recorded in the node_runs of `kind="judge"` runs; comparisons and my tools live in `data/compare/`, `data/tools.json` | No unrecorded calls, no new tables |
| 2026-12-27 | Text sent to the judge is collected in `experiments/judge_prompts.py` and left out of the screen wording list | The model reads it; it is not shown |
| 2026-12-27 | PDF and docx are read and written in the engine with `pypdf` and `python-docx` | Instruction; no server costs |
| 2026-12-27 | On Windows, dropped connections (WinError 64, 1236) are accepted again without closing the listening socket (`winloop.py`) | CPython's proactor stopped the engine from accepting connections |
| 2026-12-27 | Archiving (`runs.archived`, `experiments.archived`) and deleting records happen in `records.py` only. An experiment's runs go as a whole; the DB is copied to `data/backups/` before deleting | Experiment numbers come from all its runs. Deletion cannot be undone |
| 2026-12-27 | `export.py` builds the result zip in a temporary file. Model files over 100MB only on request; no training checkpoints | Model files do not fit in memory, and checkpoints are not results |
| 2026-12-27 | Deleting a graph hides it from lists and keeps versions. With run records it can be deleted only together with them (otherwise archive) | Another graph's run may open that version; no records without a home |
| 2026-12-28 | Phase 21: the public copy is made by copying tracked files without history. There is no default project folder, only the one set on the connections screen | History and development notes hold personal information, and other PCs lack that folder |
| 2026-12-28 | Phase 22 / detail addresses use `?id=`; the engine API is under `/api` in every way of running | A static export cannot build unknown paths, and screen and API addresses collided. Different addresses per mode are confusing (confirmed by the user) |
| 2026-12-28 | Phase 22 / the engine is bundled as a PyInstaller folder (onedir) in Tauri resources and started by the window (instead of a one-file Tauri sidecar) | One file unpacks on every start and runs two processes, which is hard to end |
| 2026-12-28 | Phase 22 / port 47831 first, otherwise a free one. Closing the window closes stdin to end the engine, and a Job Object removes it even on a forced kill | Browser storage is per origin, so a changing port would forget view settings |
| 2026-12-28 | Phase 23 / the product name is ells. The Python module, database file name and browser storage keys stay `agentloom` | Changing them risks losing records and settings, and they are not visible |
| 2026-12-28 | Phase 23 / the old data folder is copied, not moved. The new folder appears only after everything is copied | Nothing is lost on failure, and it retries next time |
| 2026-12-28 | Encoding / every child process gets `PYTHONUTF8=1` and `PYTHONIOENCODING=utf-8` (`runners/process.py` `utf8_env`; `-I` children get `-X utf8`) | On a Korean Windows a child read stdin as cp949 and garbled text. Tests had passed only because the shell set the variable |
| 2026-12-28 | Phase 23b / public documents and code comments are in English; screen text and `COPY_KO.md` stay Korean. Public commits carry `Co-Authored-By: Claude <noreply@anthropic.com>` | Readers of the repository; honest about how it was made |
| 2026-12-28 | Uninstaller / the wizard is moved to the monitor under the pointer, and Tauri's NSIS strings are copied into `windows/Korean.nsh` and `English.nsh` with one label changed | It opened on the primary monitor and was missed. Tauri can only replace a whole language file, so check these two against Tauri's after upgrading it |
| 2026-12-30 | Phase 27 / the screen language is fixed when a page loads; changing it saves the setting and reloads the page | Words are read at module load in many places. A reload is instant and needs no restart |
| 2026-12-30 | Phase 27 / the engine keeps its Korean sentences and the web words them in English from `<field>_msg`; templates, samples, prompts and exported files are picked by language in the engine | One catalog for screen messages; old records can be read in either language |
| 2026-12-30 | Phase 27b / the only request the app makes by itself is the update check, and only on the button; tables change by adding only (section 5); the export build flattens Next's prefetch folders | Privacy, safe upgrades over an installed version, and 404s in the installed app on Windows builds |
