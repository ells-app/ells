import asyncio
import os
from contextlib import aclosing, asynccontextmanager
from pathlib import Path

import json

import httpx
from fastapi import FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.exceptions import RequestValidationError
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.responses import JSONResponse, Response

from pydantic import BaseModel, Field

from .graph.schema import DatasetConfig
from .messages import annotate
from .runtime.items import DatasetError, plan_items, read_item
from . import __version__, i18n
from . import connections
from .keys import PROVIDERS, ensure_ignored
from .editing.service import EditApplyRequest, EditPreview, EditProposeRequest
from .experiments.models import ExperimentCreate, ExperimentDetail, ExperimentResume, ExperimentSummary
from .experiments.service import ExperimentConflict, ExperimentNotFound, ExperimentRefused
from .graph.schema import ArchiveRequest, GraphBody, GraphRecord, GraphSummary, Issue, OllamaModels, PromotionPreset, TemplateInfo
from .graph.templates import list_templates
from .practice import can_practise, practice_body
from .helper import Helper, pick_helper
from .home import HomePc, HomeRounds, disk_free_gb, merge_points, run_point, scicheck_points
from .graph.validate import validate_graph
from .paths import default_data_dir, default_templates_dir
from .runners.base import RunnerRegistry, default_registry
from .runners.ollama_models import DEFAULT_OLLAMA_URL, list_ollama_models
from .runtime.models import (
    BranchRequest,
    HumanDecisionRequest,
    RerunRequest,
    ResumeRequest,
    RunConfig,
    RunCreate,
    RunDetail,
    RunnerStatus,
    RunSummary,
)
from .runtime.service import GraphInvalid, GraphNotFound, RunConflict, RunNotFound, RunRefused
from .runtime.clock import Clock
from .runtime.determinism import may_vary
from .runtime.resources import ResourceProbe, ResourcesOut
from .services import Services, build_services
from .settings import Settings
from .training.presets import SCICHECK_ROOT, project_root
from .training.scicheck import SciCheckError, promotion_rule
from .records import DeleteGraphs, add_record_routes, delete_graphs
from .about import add_about_routes
from .teams import add_team_routes


PREVIEW_CHARS = 20_000
ORIGINS = ("http://localhost:3000", "http://127.0.0.1:3000")


def inner_path(request: Request) -> str:
    """The path without the prefix the API is mounted under (web.py)."""
    return request.url.path.removeprefix(request.scope.get("root_path", ""))


def own_origin(request: Request, origin: str | None) -> bool:
    """No origin (not a browser), the development web server, or a page this engine served itself."""
    return origin is None or origin in ORIGINS or origin == f"http://{request.headers.get('host')}"


class RunRename(BaseModel):
    name: str = Field(max_length=120)


class RunDigest(BaseModel):
    nodes: dict[str, str]  # node id -> status of its last record
    promote: bool | None
    experiment_id: str | None
    active_ms: int = 0  # time something was working: waiting for a person or between resumes does not count


class KeySave(BaseModel):
    provider: str
    key: str


class PullRequest(BaseModel):
    model: str


class DeleteRequest(BaseModel):
    model: str
    confirm_best: bool = False  # the second warning for the best model was accepted


class DatasetFirst(BaseModel):
    label: str
    text: str  # cut at PREVIEW_CHARS
    length: int  # of the whole item


def create_app(
    data_dir: Path | None = None,
    templates_dir: Path | None = None,
    ollama_url: str | None = None,
    ollama_transport: httpx.AsyncBaseTransport | None = None,
    registry: RunnerRegistry | None = None,
    clock: Clock | None = None,
    probes: list[ResourceProbe] | None = None,
) -> FastAPI:
    """App factory. Tests pass temp dirs / a mock Ollama transport / their own runners; production uses the defaults."""
    data_dir = data_dir or default_data_dir()
    url = ollama_url or os.environ.get("OLLAMA_URL", DEFAULT_OLLAMA_URL)
    services = build_services(data_dir, registry or default_registry(url, ollama_transport), clock=clock, probes=probes,
                              ollama_url=url, ollama_transport=ollama_transport)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        links = _app.state.connections
        starting = None
        if links.paths().ollama_autostart:  # not awaited: the engine answers while Ollama comes up
            starting = asyncio.create_task(connections.start_ollama(links.ollama_url, links.ollama_transport))
        yield
        if starting:
            starting.cancel()
        await services.compare.shutdown()
        await services.experiments.shutdown()  # first: an experiment must not start the next run while the runs are being stopped
        await services.run_service.shutdown()  # cancels runs that are still going

    # One schema per model (input == output) keeps the generated web types simple.
    app = FastAPI(title="ells Engine", version=__version__, separate_input_output_schemas=False, lifespan=lifespan)
    app.state.data_dir = data_dir
    app.state.templates_dir = templates_dir or default_templates_dir()
    app.state.ollama_url = url
    app.state.ollama_transport = ollama_transport
    app.state.services = services
    app.state.store = services.graphs  # kept for the Phase 0/1 tests and tools
    connections.apply_paths(connections.load_paths(data_dir))
    links = connections.Context(
        data_dir, ollama_url=url, ollama_transport=ollama_transport,
        claude=services.registry.get("claude_code") if "claude_code" in services.registry.names() else None,
        codex=services.registry.get("codex") if "codex" in services.registry.names() else None,
        gemini=services.registry.get("gemini_cli") if "gemini_cli" in services.registry.names() else None,
        project_default=lambda: SCICHECK_ROOT, memory_mb=lambda: services.settings.get().vram_total_mb)
    app.state.connections = links
    i18n.use_choice(lambda: services.settings.get().language)

    @app.middleware("http")
    async def coded_messages(request: Request, call_next):
        """Put `<field>_msg` (code and values) beside every engine sentence in a JSON answer."""
        response = await call_next(request)
        if not response.headers.get("content-type", "").startswith("application/json"):
            return response
        body = b"".join([chunk async for chunk in response.body_iterator])
        headers = {k: v for k, v in response.headers.items() if k.lower() != "content-length"}
        content = json.dumps(annotate(json.loads(body)), ensure_ascii=False, separators=(",", ":")).encode()
        return Response(content, status_code=response.status_code, headers=headers)

    @app.middleware("http")
    async def own_pages_only(request: Request, call_next):
        """What acts on this PC (starting Ollama, saving a key) is refused to other web pages, preflight or not."""
        origin = request.headers.get("origin")
        if inner_path(request).startswith(("/connections", "/uploads", "/about")) and request.method not in ("GET", "OPTIONS") and not own_origin(request, origin):
            return JSONResponse({"detail": "forbidden"}, status_code=403)
        return await call_next(request)

    @app.exception_handler(RequestValidationError)
    async def quiet_validation(request: Request, exc: RequestValidationError):
        if inner_path(request).startswith("/connections/keys"):  # the default answer quotes what was sent
            return JSONResponse({"detail": "invalid key request"}, status_code=422)
        return await request_validation_exception_handler(request, exc)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(ORIGINS),
        allow_methods=["*"],
        allow_headers=["*"],
    )

    def svc(request: Request) -> Services:
        return request.app.state.services

    # JSON for graphs omits null fields so stored/exported files stay small and stable.
    graph_kw = {"response_model_exclude_none": True}

    @app.get("/health")
    def health() -> dict[str, object]:
        return {"ok": True, "version": __version__}

    # ------------------------------------------------------------------ graphs

    @app.get("/graphs", response_model=list[GraphSummary])
    def list_graphs(request: Request):
        return svc(request).graphs.list()

    @app.post("/graphs", response_model=GraphRecord, status_code=201, **graph_kw)
    def create_graph(body: GraphBody, request: Request):
        return svc(request).graphs.create(body)

    @app.get("/graphs/{graph_id}", response_model=GraphRecord, **graph_kw)
    def get_graph(graph_id: str, request: Request, version: int | None = Query(default=None, ge=1)):
        rec = svc(request).graphs.get(graph_id, version)
        if rec is None:
            raise HTTPException(404, "graph not found")
        return rec

    @app.put("/graphs/{graph_id}", response_model=GraphRecord, **graph_kw)
    def update_graph(graph_id: str, body: GraphBody, request: Request):
        """Saves a new immutable version; the previous one stays readable."""
        rec = svc(request).graphs.update(graph_id, body)
        if rec is None:
            raise HTTPException(404, "graph not found")
        return rec

    @app.delete("/graphs/{graph_id}", status_code=204, response_class=Response)
    def delete_graph(graph_id: str, request: Request):
        """Takes a graph without run records out of the list (with records: POST /graphs/delete)."""
        delete_graphs(svc(request), DeleteGraphs(graphs=[graph_id]))

    @app.put("/graphs/{graph_id}/archived", status_code=204, response_class=Response)
    def archive_graph(graph_id: str, body: ArchiveRequest, request: Request):
        if not svc(request).graphs.archive(graph_id, body.archived):
            raise HTTPException(404, "graph not found")

    @app.post("/validate", response_model=list[Issue], response_model_exclude_none=True)
    def validate_body(body: GraphBody):
        """Validates a graph that is not stored (yet): unsaved edits, imports."""
        return validate_graph(body)

    @app.post("/graphs/{graph_id}/validate", response_model=list[Issue], response_model_exclude_none=True)
    def validate_stored(graph_id: str, request: Request, body: GraphBody | None = None):
        """Validates the posted body (the editor's unsaved state) or, with no body, the latest saved version."""
        graphs = svc(request).graphs
        if body is None:
            rec = graphs.get(graph_id)
            if rec is None:
                raise HTTPException(404, "graph not found")
            body = GraphBody(name=rec.name, nodes=rec.nodes, edges=rec.edges)
        elif graphs.get(graph_id) is None:
            raise HTTPException(404, "graph not found")
        return validate_graph(body)

    # ------------------------------------------------------------------ runners

    @app.get("/runners/ollama/models", response_model=OllamaModels)
    async def ollama_models(request: Request):
        """Installed Ollama models. When Ollama is down this still answers 200 with available=false."""
        return await list_ollama_models(request.app.state.ollama_url, request.app.state.ollama_transport)

    # ------------------------------------------------------------------ scheduler settings and resources (Phase 6)

    @app.get("/settings", response_model=Settings)
    def get_settings(request: Request):
        return svc(request).settings.get()

    @app.put("/settings", response_model=Settings)
    async def put_settings(body: Settings, request: Request):
        """Takes effect for the next model call (the scheduler reads the settings every time)."""
        s = svc(request)
        saved = s.settings.put(body)
        await s.resources.wake()  # calls that wait for a free slot look again: the limit may have grown
        return saved

    @app.get("/language")
    def language(request: Request) -> dict[str, str]:
        """The saved choice and the language it means on this PC. The web asks before it draws anything."""
        return {"choice": svc(request).settings.get().language, "language": i18n.language()}

    @app.get("/resources", response_model=ResourcesOut)
    async def resources(request: Request):
        """Memory total/budget/used, loaded models, the calls running and waiting. Works without any GPU tool."""
        return await svc(request).resources.snapshot()

    @app.get("/runners", response_model=list[RunnerStatus])
    async def runners(request: Request):
        """Health of every runner (`claude --version`, Ollama /api/tags, mock)."""
        reg = svc(request).registry

        async def one(name: str) -> RunnerStatus:
            h = await reg.get(name).health()
            models = None
            if name == "ollama" and h.available:
                models = (await list_ollama_models(request.app.state.ollama_url, request.app.state.ollama_transport)).models
            return RunnerStatus(name=name, available=h.available, message=h.message, version=h.version, models=models, providers=h.providers)

        return await asyncio.gather(*(one(n) for n in reg.names()))

    @app.get("/presets/scicheck-promotion", response_model=PromotionPreset)
    def scicheck_promotion():
        """The values the promote node's `scicheck` preset takes right now (read from scicheck-distill's config)."""
        try:
            return PromotionPreset(available=True, **promotion_rule(project_root(SCICHECK_ROOT)))
        except SciCheckError as exc:
            return PromotionPreset(available=False, error=str(exc))

    @app.get("/templates", response_model=list[TemplateInfo], response_model_exclude_none=True)
    def templates(request: Request):
        return list_templates(request.app.state.templates_dir)

    @app.post("/templates/{template_id}/practice", response_model=RunSummary, status_code=201)
    async def practise_template(template_id: str, request: Request):
        """A copy of the example team, every model replaced by the mock runner, run to the end at once. Human
        stations approve by themselves. Nothing that uses an account or money is called."""
        found = next((t for t in list_templates(request.app.state.templates_dir) if t.id == template_id), None)
        if found is None or not can_practise(found.graph):
            raise HTTPException(404, "모의 실행으로 돌릴 수 있는 예시가 아닙니다.")
        if any(n.type == "dataset" for n in found.graph.nodes):
            copy_sample_papers(request)
        body = practice_body(found.graph)
        body.name = f"{body.name} {i18n.pick('(모의 실행)', '(practice)')}"
        s = svc(request)
        record = s.graphs.create(body)
        run_id = s.run_service.start(record.id, record.version, RunConfig(auto_approve=True))
        summary = s.runs.get_summary(run_id)
        assert summary is not None
        return summary

    # ------------------------------------------------------------------ connections (Phase 17)

    def provider_or_404(provider: str) -> str:
        if provider not in PROVIDERS:
            raise HTTPException(404, "unknown provider")
        return provider

    @app.get("/connections/folders", response_model=connections.Folders)
    def list_folders(path: str = ""):
        """Sub-folders, for picking the project folder or the training environment."""
        return connections.folders(path)

    @app.put("/connections/paths", response_model=connections.Paths)
    def put_paths(body: connections.Paths):
        connections.save_paths(links.data_dir, body)
        return body

    @app.get("/connections/paths", response_model=connections.Paths)
    def get_paths():
        return links.paths()

    @app.post("/connections/claude_code/login", response_model=connections.Connection)
    async def claude_login():
        return await connections.claude_login(links)

    @app.post("/connections/codex/login", response_model=connections.Connection)
    async def codex_login():
        return await connections.check(links, "codex")  # `codex login status`: free

    @app.post("/connections/gemini_cli/login", response_model=connections.Connection)
    async def gemini_login():
        return await connections.gemini_login(links)

    @app.post("/connections/training/xpu", response_model=connections.Connection)
    async def training_xpu():
        return await connections.check_xpu(links)

    @app.post("/connections/ollama/start", response_model=connections.Connection)
    async def start_ollama():
        await connections.start_ollama(links.ollama_url, links.ollama_transport)
        return await connections.check(links, "ollama")

    @app.get("/connections/ollama/pull", response_model=connections.PullState)
    def pull_status():
        return connections.pull_state(links.pull)

    @app.post("/connections/ollama/pull", response_model=connections.PullState, status_code=202)
    async def pull_model(body: PullRequest):
        if body.model not in connections.RECOMMENDED:
            raise HTTPException(422, "not a recommended model")
        if links.pull.status != "pulling":
            links.pull = connections.PullProgress(model=body.model, status="pulling")
            links.pull_task = asyncio.create_task(
                connections.pull_model(body.model, links.ollama_url, links.ollama_transport, links.pull))
        return connections.pull_state(links.pull)

    async def model_library() -> connections.Library:
        installed = await connections.ollama_tags(links.ollama_url, links.ollama_transport)
        if installed is None:
            return connections.Library(available=False)
        s = app.state.services
        graphs = []
        for g in s.graphs.list():
            rec = s.graphs.get(g.id)
            if rec:
                graphs.append((g.name, [n.model_dump(mode="json") for n in rec.nodes]))
        rounds = await asyncio.to_thread(rounds_of, s)
        best = next((p.model for p in reversed(rounds.points) if p.promoted), None)
        return connections.Library(available=True, models=connections.library(installed, graphs, best))

    @app.get("/connections/ollama/library", response_model=connections.Library)
    async def ollama_library():
        """Installed models, largest first, with who uses each."""
        return await model_library()

    @app.post("/connections/ollama/delete", response_model=connections.Library)
    async def delete_ollama_model(body: DeleteRequest):
        """Removes one installed model. The best model needs the second confirmation."""
        found = next((x for x in (await model_library()).models if x.name == body.model), None)
        if found is None:
            raise HTTPException(404, "model not installed")
        if found.best and not body.confirm_best:
            raise HTTPException(409, "best model")
        if not await connections.delete_model(found.name, links.ollama_url, links.ollama_transport):
            raise HTTPException(502, "Ollama did not delete the model")
        return await model_library()

    @app.post("/connections/keys", response_model=connections.Connection)
    async def save_key(body: KeySave):
        provider = provider_or_404(body.provider)
        key = body.key.strip()
        if not (10 <= len(key) <= 400 and key.isascii() and key.isprintable() and " " not in key):
            raise HTTPException(422, "invalid key request")
        ensure_ignored()
        links.keys.save(provider, key)
        return await connections.check(links, "api_keys")

    @app.delete("/connections/keys/{provider}", response_model=connections.Connection)
    async def remove_key(provider: str):
        links.keys.remove(provider_or_404(provider))
        return await connections.check(links, "api_keys")

    @app.post("/connections/keys/{provider}/test", response_model=connections.KeyTest)
    async def try_key(provider: str):
        """Sends one very short paid request: only when the person presses the button."""
        return await connections.test_key(links, provider_or_404(provider))

    @app.get("/connections/{what}", response_model=connections.Connection)
    async def one_connection(what: str):
        if what not in connections.IDS:
            raise HTTPException(404, "unknown connection")
        return await connections.check(links, what)

    # ------------------------------------------------------------------ home (read only)

    @app.get("/home/rounds", response_model=HomeRounds)
    def home_rounds(request: Request):
        """f1 and false-alarm rate round by round: finished rounds run here, plus the scicheck folder's records."""
        return rounds_of(svc(request))

    def rounds_of(s: Services) -> HomeRounds:
        done = [r for r in s.runs.list_runs(None, 500) if r.status == "completed"]
        outputs = s.runs.stage_outputs([r.id for r in done])
        own = []
        for run in done:
            found = outputs.get(run.id, {})
            if "eval" not in found or "promote" not in found:
                continue
            graph = s.graphs.get(run.graph_id, run.graph_version)
            point = run_point(run.id, found["eval"], found["promote"])
            if point and graph and {"train", "promote"} <= {n.type for n in graph.nodes}:  # a round, not an evaluation
                own.append((run.started_at, point))
        project = scicheck_points(project_root(SCICHECK_ROOT))
        return HomeRounds(points=merge_points(own, project), project=bool(project))

    @app.get("/home/pc", response_model=HomePc)
    def home_pc(request: Request):
        return HomePc(disk_free_gb=disk_free_gb(request.app.state.data_dir))

    # ------------------------------------------------------------------ runs

    @app.post("/runs", response_model=RunSummary, status_code=201)
    async def create_run(body: RunCreate, request: Request):
        s = svc(request)
        try:
            run_id = s.run_service.start(body.graph_id, body.version, RunConfig(**body.model_dump(exclude={"graph_id", "version"})))
        except GraphNotFound:
            raise HTTPException(404, "graph not found") from None
        except GraphInvalid as exc:
            raise HTTPException(
                422, detail={"message": str(exc), "issues": [i.model_dump(exclude_none=True) for i in exc.issues]}
            ) from None
        summary = s.runs.get_summary(run_id)
        assert summary is not None
        return summary

    @app.get("/runs", response_model=list[RunSummary])
    def list_runs(request: Request, graph_id: str | None = None, limit: int = Query(default=50, ge=1, le=500), archived: bool = False):
        return svc(request).runs.list_runs(graph_id, limit, archived)

    @app.get("/run-digests", response_model=dict[str, RunDigest])
    def run_digests(request: Request, limit: int = Query(default=200, ge=1, le=500)):
        store = svc(request).runs
        runs = store.list_runs(None, limit)
        humans: dict[tuple[str, int], set[str]] = {}  # per graph version: the nodes that only wait for a person
        for run in runs:
            key = (run.graph_id, run.graph_version)
            if key not in humans:
                rec = svc(request).graphs.get(*key)
                humans[key] = {n.id for n in rec.nodes if n.type == "human"} if rec else set()
        return store.digests([r.id for r in runs], {r.id: humans[(r.graph_id, r.graph_version)] for r in runs})

    @app.get("/runs/{run_id}", response_model=RunDetail)
    def get_run(run_id: str, request: Request):
        s = svc(request)
        detail = s.runs.get_detail(run_id)
        if detail is None:
            raise HTTPException(404, "run not found")
        detail.pending_human = s.run_service.pending_human(run_id)
        graph = s.graphs.get(detail.graph_id, detail.graph_version)
        if graph is not None:
            why = {n.id: may_vary(n) for n in graph.nodes}
            for nr in detail.node_runs:
                nr.nondeterministic = why.get(nr.node_id)
        return detail

    @app.patch("/runs/{run_id}", response_model=RunSummary)
    def rename_run(run_id: str, body: RunRename, request: Request):
        summary = svc(request).runs.rename(run_id, body.name.strip())
        if summary is None:
            raise HTTPException(404, "run not found")
        return summary

    @app.post("/runs/{run_id}/cancel", response_model=RunSummary)
    async def cancel_run(run_id: str, request: Request):
        s = svc(request)
        if s.runs.get_summary(run_id) is None:
            raise HTTPException(404, "run not found")
        if not s.run_service.cancel(run_id):
            raise HTTPException(409, "실행 중인 run 이 아닙니다.")
        await s.run_service.wait(run_id)
        summary = s.runs.get_summary(run_id)
        assert summary is not None
        return summary

    def run_call(fn, *args):
        """Runs a RunService action and maps its refusals to HTTP errors."""
        try:
            return fn(*args)
        except (RunNotFound, GraphNotFound):
            raise HTTPException(404, "run not found") from None
        except RunConflict as exc:
            raise HTTPException(409, str(exc)) from None
        except RunRefused as exc:
            raise HTTPException(422, str(exc)) from None

    def summary_of(s: Services, run_id: str) -> RunSummary:
        summary = s.runs.get_summary(run_id)
        assert summary is not None
        return summary

    @app.post("/runs/{run_id}/pause", response_model=RunSummary)
    def pause_run(run_id: str, request: Request):
        """Stops after the node that is running now (state is saved; `resume` continues)."""
        s = svc(request)
        if s.runs.get_summary(run_id) is None:
            raise HTTPException(404, "run not found")
        if not s.run_service.pause(run_id):
            raise HTTPException(409, "실행 중인 run 이 아닙니다.")
        return summary_of(s, run_id)

    @app.post("/runs/{run_id}/resume", response_model=RunSummary)
    async def resume_run(run_id: str, request: Request, body: ResumeRequest | None = None):
        """Continues a paused / budget-paused / interrupted run from its saved state (recorded outputs are reused)."""
        s = svc(request)
        run_call(s.run_service.resume, run_id, body)
        return summary_of(s, run_id)

    @app.post("/runs/{run_id}/checkpoint")
    def checkpoint_run(run_id: str, request: Request):
        """Saves a checkpoint now (a running run saves right after its current node)."""
        return {"result": run_call(svc(request).run_service.checkpoint, run_id)}

    @app.post("/runs/{run_id}/rerun", response_model=RunSummary, status_code=201)
    async def rerun_node(run_id: str, body: RerunRequest, request: Request):
        """One recorded node execution again on exactly its recorded input (new run, kind `node_rerun`). Needs force=true."""
        s = svc(request)
        new_id = run_call(s.run_service.rerun, run_id, body)
        return summary_of(s, new_id)

    @app.post("/runs/{run_id}/branch", response_model=RunSummary, status_code=201)
    async def branch_run(run_id: str, body: BranchRequest, request: Request):
        """From a node on again, earlier outputs reused (new run, kind `branch`). Needs force=true."""
        s = svc(request)
        new_id = run_call(s.run_service.branch, run_id, body)
        return summary_of(s, new_id)

    @app.post("/runs/{run_id}/human/{node_id}", response_model=RunSummary)
    def decide_human(run_id: str, node_id: str, body: HumanDecisionRequest, request: Request):
        """Approve or reject at a `human` node that is waiting. The run goes on (a rejected item ends, the next one starts)."""
        s = svc(request)
        run_call(s.run_service.decide, run_id, node_id, body)
        return summary_of(s, run_id)

    # ------------------------------------------------------------------ experiments

    def exp_call(fn, *args):
        try:
            return fn(*args)
        except (ExperimentNotFound, GraphNotFound):
            raise HTTPException(404, "experiment or graph not found") from None
        except ExperimentConflict as exc:
            raise HTTPException(409, str(exc)) from None
        except ExperimentRefused as exc:
            raise HTTPException(422, str(exc)) from None

    @app.post("/experiments", response_model=ExperimentDetail, status_code=201)
    async def create_experiment(body: ExperimentCreate, request: Request):
        """A/B (or A/A) over the same items, A and B alternating. Starts at once and runs in the background."""
        s = svc(request)
        exp_id = exp_call(s.experiments.create, body)
        return s.experiments.detail(exp_id)

    @app.get("/experiments", response_model=list[ExperimentSummary])
    def list_experiments(request: Request, limit: int = Query(default=100, ge=1, le=500)):
        return svc(request).experiments.list_all(limit)

    @app.get("/experiments/{exp_id}", response_model=ExperimentDetail)
    def get_experiment(exp_id: str, request: Request):
        return exp_call(svc(request).experiments.detail, exp_id)

    @app.post("/experiments/{exp_id}/cancel", response_model=ExperimentDetail)
    async def cancel_experiment(exp_id: str, request: Request):
        s = svc(request)
        exp_call(s.experiments.cancel, exp_id)
        await asyncio.sleep(0)  # let the cancellation land before the state is read
        return s.experiments.detail(exp_id)

    @app.post("/experiments/{exp_id}/apply", response_model=ExperimentDetail)
    async def apply_experiment(exp_id: str, request: Request):
        """Tuning: save the adopted models as a new version of the tuned graph."""
        s = svc(request)
        exp_call(s.experiments.apply, exp_id)
        return s.experiments.detail(exp_id)

    @app.post("/experiments/{exp_id}/resume", response_model=ExperimentDetail)
    async def resume_experiment(exp_id: str, request: Request, body: ExperimentResume | None = None):
        s = svc(request)
        exp_call(s.experiments.resume, exp_id, body.max_cost_usd if body else None)
        return s.experiments.detail(exp_id)

    # ------------------------------------------------------------------ natural-language editing

    @app.get("/helper", response_model=Helper)
    async def helper(request: Request):
        """Which AI writes drafts and edits right now."""
        s = svc(request)
        return await pick_helper(s.settings.get(), s.registry)

    @app.post("/edit/propose", response_model=EditPreview, response_model_exclude_none=True)
    async def propose_edit(body: EditProposeRequest, request: Request):
        """One model call: a sentence + the graph on the canvas -> a checked patch and the graph it would give. Nothing is saved."""
        s = svc(request)
        if body.runner is None:
            found = await pick_helper(s.settings.get(), s.registry)
            if not found.ready:
                raise HTTPException(409, "no helper ai")
            body = body.model_copy(update={"runner": found.runner, "model": found.model})
        return await s.editor.propose(body)

    @app.post("/edit/apply", response_model=EditPreview, response_model_exclude_none=True)
    def apply_edit(body: EditApplyRequest, request: Request):
        """Checks a patch against a graph and returns the result (the same answer as a proposal, without the model call)."""
        return svc(request).editor.apply(body)

    # ------------------------------------------------------------------ preview

    @app.post("/datasets/first", response_model=DatasetFirst)
    def first_dataset_item(cfg: DatasetConfig, request: Request):
        """The item a run would start with, for the editor's prompt preview. Reads only; nothing is run or recorded."""
        try:
            specs = plan_items(cfg, request.app.state.data_dir, 1, None)
            text, _ = read_item(specs[0])
        except (DatasetError, IndexError) as exc:
            raise HTTPException(400, str(exc) or "데이터셋에 항목이 없습니다.") from exc
        return DatasetFirst(label=specs[0].label, text=text[:PREVIEW_CHARS], length=len(text))

    # ------------------------------------------------------------------ sample data

    @app.post("/samples/papers")
    def copy_sample_papers(request: Request):
        """Copies the sample papers into data/datasets/ (never overwrites a file that is there). English ones keep to
        their own folders, so that they never mix with Korean copies made earlier."""
        folder = i18n.pick("papers", "papers-en")
        src_dir = request.app.state.templates_dir / "sample-data" / folder
        if not src_dir.is_dir():
            raise HTTPException(404, "샘플 데이터 폴더를 찾을 수 없습니다.")
        dest = request.app.state.data_dir / "datasets" / folder
        dest.mkdir(parents=True, exist_ok=True)
        copied, skipped = [], []
        for f in sorted(src_dir.glob("*.md")):
            target = dest / f.name
            if target.exists():
                skipped.append(f.name)
            else:
                target.write_bytes(f.read_bytes())
                copied.append(f.name)
        return {"copied": copied, "skipped": skipped, "path": f"data/datasets/{folder}"}

    @app.websocket("/ws/runs/{run_id}")
    async def ws_run(ws: WebSocket, run_id: str):
        """Streams the run's events (history first, then live) and closes when the run ends."""
        s: Services = ws.app.state.services
        if s.runs.get_summary(run_id) is None:
            await ws.close(code=4404)
            return
        await ws.accept()
        try:
            if s.bus.known(run_id):
                async with aclosing(s.bus.subscribe(run_id)) as events:
                    async for event in events:
                        await ws.send_json(annotate(event))
            else:
                # Finished before this engine started: no event history, send where it ended up.
                detail = s.runs.get_detail(run_id)
                assert detail is not None
                await ws.send_json(annotate({"type": "run_snapshot", "run_id": run_id, "item_index": 0, **detail.model_dump(mode="json")}))
            await ws.close()
        except (WebSocketDisconnect, RuntimeError):
            return

    add_team_routes(app)
    add_record_routes(app)
    add_about_routes(app)
    return app
