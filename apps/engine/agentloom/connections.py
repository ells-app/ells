"""The outside things ells uses, checked one by one, and the few things it may do about them when a button is
pressed: start Ollama, pull a model, save an API key, send one tiny request to try a key, look at login state.
Nothing is ever installed from here."""

import asyncio
import json
import logging
import os
import shutil
import string
import subprocess
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

import httpx
from pydantic import BaseModel

from .keys import PROVIDERS, KeyStore
from .paths import PACKAGED, env
from .runners.base import RunnerError, RunnerInput
from .runners.claude_code import resolve_claude_command
from .runners.codex import CodexRunner
from .runners.gemini_cli import GeminiCliRunner
from .runners.process import ProcessTimeout, run_process
from .training import presets

log = logging.getLogger(__name__)

CHECK_TIMEOUT_S = 5.0
GIB = 1024**3
IDS = ("claude_code", "codex", "gemini_cli", "ollama", "api_keys", "training", "project", "gpu")
# name -> download size in GB, as ollama.com lists them
RECOMMENDED = {"qwen3:14b": 9.3, "qwen3:8b": 5.2, "qwen3:4b": 2.6, "qwen3:0.6b": 0.52}
CHEAPEST = {"anthropic": "anthropic/claude-haiku-5-5", "openai": "openai/gpt-4o-mini", "gemini": "gemini/gemini-2.5-flash-lite"}
PACKAGES = ("torch", "transformers", "peft", "bitsandbytes", "accelerate", "PyYAML")
PROJECT_FILES = ("config/config.yaml", "state.json", "metrics/rounds.csv", "data/items/dev.jsonl")

Status = Literal["ok", "off", "missing", "no_model", "no_key", "logged_out", "incomplete", "error"]


class LocalModel(BaseModel):
    name: str
    size_gb: float


class KeyInfo(BaseModel):
    provider: str
    set: bool
    last4: str | None = None
    source: str | None = None  # "file" (can be removed here) | "system"


class Connection(BaseModel):
    id: str
    status: Status
    version: str | None = None
    path: str | None = None
    name: str | None = None
    logged_in: bool | None = None
    api_login: bool = False  # Codex CLI is signed in with an API key: billed per call, so not used
    models: list[LocalModel] = []
    keys: list[KeyInfo] = []
    missing: list[str] = []
    xpu: bool | None = None
    memory_mb: int | None = None
    default_path: bool = True  # the folder is the one ells looks at by itself


class PullProgress(BaseModel):
    model: str = ""
    status: Literal["idle", "pulling", "done", "error"] = "idle"
    percent: int = 0


class PullState(BaseModel):
    progress: PullProgress
    recommended: list[LocalModel]
    disk_free_gb: float


class KeyTest(BaseModel):
    ok: bool
    reason: Literal["auth", "rate", "network", "other"] | None = None
    cost_usd: float | None = None


class Folders(BaseModel):
    path: str  # "" = the drive list
    parent: str | None
    folders: list[str]


class LibraryModel(BaseModel):
    name: str
    size_gb: float
    graphs: list[str] = []  # names of the graphs that use it
    best: bool = False  # the model the promotion rule holds as the best now


class Library(BaseModel):
    available: bool
    models: list[LibraryModel] = []  # largest first


class Paths(BaseModel):
    """What the person chose on the connections screen (data/connections.json)."""

    ollama_autostart: bool = False  # start Ollama when the engine starts
    project_root: str = ""  # empty = the default folder
    train_python: str = ""  # a python.exe or a venv folder; empty = the one in the project folder


# ------------------------------------------------------------------ paths the person chose


def load_paths(data_dir: Path) -> Paths:
    try:
        return Paths.model_validate_json((data_dir / "connections.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return Paths()


def save_paths(data_dir: Path, paths: Paths) -> None:
    data_dir.mkdir(parents=True, exist_ok=True)
    (data_dir / "connections.json").write_text(paths.model_dump_json(indent=2), encoding="utf-8")
    apply_paths(paths)


def apply_paths(paths: Paths) -> None:
    presets.set_paths(paths.project_root, find_python(paths.train_python))


def find_python(value: str) -> str:
    """A venv (or a folder holding one) stands for the python inside it."""
    value = value.strip()
    if not value or not Path(value).is_dir():
        return value
    tail = Path("Scripts/python.exe") if os.name == "nt" else Path("bin/python")
    found = [p for p in [Path(value) / tail, *sorted(Path(value).glob(f".venv*/{tail.as_posix()}"), reverse=True)] if p.is_file()]
    return str(found[0]) if found else str(Path(value) / tail)


def folders(path: str) -> Folders:
    if not path:
        if os.name == "nt":
            return Folders(path="", parent=None, folders=[f"{d}:\\" for d in string.ascii_uppercase if Path(f"{d}:\\").exists()])
        path = "/"
    here = Path(path)
    try:
        names = sorted((p.name for p in here.iterdir() if p.is_dir() and not p.name.startswith("$")), key=str.lower)
    except OSError:
        names = []
    return Folders(path=str(here), parent=str(here.parent) if here.parent != here else "", folders=names)


# ------------------------------------------------------------------ Ollama


def find_ollama() -> str | None:
    override = env("OLLAMA_BIN")
    if override:
        return override if Path(override).is_file() else None
    found = shutil.which("ollama")
    if found:
        return found
    local = Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "Ollama" / "ollama.exe"
    return str(local) if local.is_file() else None


async def ollama_tags(url: str, transport: httpx.AsyncBaseTransport | None, timeout: float = 2.0) -> list[LocalModel] | None:
    """The installed models, or None when Ollama does not answer."""
    try:
        async with httpx.AsyncClient(base_url=url, transport=transport, timeout=timeout) as client:
            res = await client.get("/api/tags")
            res.raise_for_status()
            return sorted((LocalModel(name=m["name"], size_gb=round(m.get("size", 0) / 1e9, 1)) for m in res.json().get("models", [])),
                          key=lambda m: m.name)
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        return None


def spawn_ollama(exe: str, url: str) -> None:
    """`ollama serve` on the address ells talks to. On Windows it is started through `start`, so it does not
    belong to the engine's process tree and stays up when the engine is stopped."""
    address = httpx.URL(url)
    env = {**os.environ, "OLLAMA_HOST": f"{address.host}:{address.port or 11434}"}
    quiet: dict[str, Any] = {"env": env, "stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if os.name == "nt":
        flags = subprocess.CREATE_NO_WINDOW
        if PACKAGED:  # the app closes everything it started with it; Ollama is the person's own program and stays
            flags |= subprocess.CREATE_BREAKAWAY_FROM_JOB
        subprocess.run(["cmd", "/d", "/c", "start", "", "/b", exe, "serve"], creationflags=flags, check=False, **quiet)
    else:
        subprocess.Popen([exe, "serve"], start_new_session=True, **quiet)


async def start_ollama(url: str, transport: httpx.AsyncBaseTransport | None, wait_s: float = 12.0) -> None:
    exe = find_ollama()
    if exe is None or await ollama_tags(url, transport) is not None:
        return
    try:
        await asyncio.to_thread(spawn_ollama, exe, url)
    except OSError as exc:
        log.warning("could not start ollama: %s", exc)
        return
    for _ in range(int(wait_s * 2)):
        if await ollama_tags(url, transport, 1.0) is not None:
            return
        await asyncio.sleep(0.5)


def models_dir() -> Path:
    return Path(os.environ.get("OLLAMA_MODELS") or Path.home() / ".ollama" / "models")


def pull_state(progress: PullProgress) -> PullState:
    at = models_dir()
    while not at.exists() and at != at.parent:
        at = at.parent
    return PullState(progress=progress, recommended=[LocalModel(name=n, size_gb=s) for n, s in RECOMMENDED.items()],
                     disk_free_gb=round(shutil.disk_usage(at).free / GIB, 1))


async def pull_model(model: str, url: str, transport: httpx.AsyncBaseTransport | None, progress: PullProgress) -> None:
    layers: dict[str, tuple[int, int]] = {}  # digest -> (done, total)
    try:
        async with httpx.AsyncClient(base_url=url, transport=transport, timeout=httpx.Timeout(30.0, read=None)) as client:
            async with client.stream("POST", "/api/pull", json={"model": model, "stream": True}) as res:
                res.raise_for_status()
                async for line in res.aiter_lines():
                    if not line.strip():
                        continue
                    row = json.loads(line)
                    if row.get("error"):
                        raise ValueError(row["error"])
                    if row.get("digest") and row.get("total"):
                        layers[row["digest"]] = (row.get("completed", 0), row["total"])
                        total = sum(t for _, t in layers.values())
                        progress.percent = min(99, int(100 * sum(d for d, _ in layers.values()) / total))
                    if row.get("status") == "success":
                        progress.percent, progress.status = 100, "done"
        if progress.status != "done":
            progress.status = "error"
    except (httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
        log.warning("pull of %s failed: %s", model, exc)
        progress.status = "error"


def model_key(name: str) -> str:
    """Ollama's "name" and "name:latest" are the same model."""
    return name.strip().removesuffix(":latest")


def _config_models(node: dict[str, Any]) -> list[str]:
    config = node.get("config") or {}
    if node.get("type") == "session":
        return [config.get("model", "")] if config.get("runner") == "ollama" else []
    fields = {"register": ("base_model", "model_name"), "eval": ("baseline_model", "model")}.get(node.get("type", ""), ())
    return [config.get(f, "") for f in fields]


def library(installed: list[LocalModel], graphs: list[tuple[str, list[dict[str, Any]]]], best: str | None) -> list[LibraryModel]:
    """`graphs`: (name, nodes) of each graph's latest version. A round graph uses whatever is best when it runs."""
    users: dict[str, list[str]] = {}
    for name, nodes in graphs:
        used = {model_key(m) for node in nodes for m in _config_models(node) if m}
        prepares = any(n.get("type") == "scicheck" and (n.get("config") or {}).get("step") == "prepare" for n in nodes)
        if best and (prepares or "{best_model}" in used):
            used.add(model_key(best))
        for key in used:
            users.setdefault(key, []).append(name)
    out = [LibraryModel(name=m.name, size_gb=m.size_gb, graphs=users.get(model_key(m.name), []),
                        best=bool(best) and model_key(m.name) == model_key(best or "")) for m in installed]
    return sorted(out, key=lambda m: (-m.size_gb, m.name))


async def delete_model(model: str, url: str, transport: httpx.AsyncBaseTransport | None) -> bool:
    try:
        async with httpx.AsyncClient(base_url=url, transport=transport, timeout=30.0) as client:
            res = await client.request("DELETE", "/api/delete", json={"model": model, "name": model})
            return res.status_code == 200
    except httpx.HTTPError as exc:
        log.warning("delete of %s failed: %s", model, exc)
        return False


# ------------------------------------------------------------------ the checks


async def _claude(ctx: "Context") -> Connection:
    runner = ctx.claude
    command = runner.command if runner is not None else resolve_claude_command()
    if command is None or not (Path(command[0]).exists() or shutil.which(command[0])):
        return Connection(id="claude_code", status="missing")
    try:
        result = await run_process([*command, "--version"], b"", Path(tempfile.gettempdir()), CHECK_TIMEOUT_S)
    except (ProcessTimeout, OSError):
        return Connection(id="claude_code", status="error", path=command[0])
    text = result.stdout.decode("utf-8", errors="replace").split()
    ok = result.returncode == 0 and bool(text)
    return Connection(id="claude_code", status="ok" if ok else "error", path=command[0], version=text[0] if ok else None)


async def claude_login(ctx: "Context") -> Connection:
    """`claude auth status`: no model is called. Only whether someone is logged in is kept, nothing about who."""
    found = await _claude(ctx)
    if found.status != "ok" or found.path is None:
        return found
    command = (ctx.claude.command if ctx.claude is not None else None) or [found.path]
    try:
        result = await run_process([*command, "auth", "status"], b"", Path(tempfile.gettempdir()), 20.0)
        logged_in = bool(json.loads(result.stdout.decode("utf-8", errors="replace"))["loggedIn"])
    except (ProcessTimeout, OSError, ValueError, KeyError, TypeError):
        return found  # unknown is not "logged out"
    return found.model_copy(update={"logged_in": logged_in, "status": "ok" if logged_in else "logged_out"})


async def _cli(ctx: "Context", runner: Any) -> Connection:
    """Installed, its version, and whether it is signed in. No model is called."""
    command = runner.command
    if command is None or not (Path(command[0]).exists() or shutil.which(command[0])):
        return Connection(id=runner.name, status="missing")
    version = await runner.version()
    if version == "unknown":
        return Connection(id=runner.name, status="error", path=command[-1])
    state = await runner.login_state()
    status: Status = "ok" if state == "ok" else "error" if state == "unknown" else "logged_out"
    return Connection(id=runner.name, status=status, path=command[-1], version=version,
                      logged_in=None if state == "unknown" else state == "ok", api_login=state == "api_key")


async def _codex(ctx: "Context") -> Connection:
    return await _cli(ctx, ctx.codex)


async def _gemini_cli(ctx: "Context") -> Connection:
    return await _cli(ctx, ctx.gemini)


async def gemini_login(ctx: "Context") -> Connection:
    """Gemini CLI has no status command, so when the person presses the button one very short request is made with
    their Google account, recorded like every model call."""
    found = await _cli(ctx, ctx.gemini)
    if found.status != "ok":
        return found
    record: dict[str, Any] = {"at": datetime.now(timezone.utc).isoformat(), "runner": "gemini_cli", "prompt": "Reply with OK."}
    try:
        out = await ctx.gemini.run(RunnerInput(model="default", system="", prompt=record["prompt"], timeout_s=60,
                                               workdir=ctx.data_dir))
        record.update(response=out.text, tokens_in=out.usage.input_tokens, tokens_out=out.usage.output_tokens)
        result = found
    except RunnerError as exc:
        record["error"] = str(exc)
        if exc.kind == "unavailable":
            result = found.model_copy(update={"status": "logged_out", "logged_in": False})
        else:  # a usage limit or a network failure does not say the login is wrong
            result = found if exc.kind == "rate_limited" else found.model_copy(update={"status": "error", "logged_in": None})
    _record(ctx, record)
    return result


def _record(ctx: "Context", record: dict[str, Any], secret: str = "") -> None:
    ctx.data_dir.mkdir(parents=True, exist_ok=True)
    line = json.dumps(record, ensure_ascii=False)
    with (ctx.data_dir / "connection_checks.jsonl").open("a", encoding="utf-8") as fh:
        fh.write((line.replace(secret, "***") if secret else line) + "\n")


async def _ollama(ctx: "Context") -> Connection:
    exe = find_ollama()
    models = await ollama_tags(ctx.ollama_url, ctx.ollama_transport)
    if models is None:
        return Connection(id="ollama", status="off" if exe else "missing", path=exe)
    version = None
    try:
        async with httpx.AsyncClient(base_url=ctx.ollama_url, transport=ctx.ollama_transport, timeout=2.0) as client:
            version = str((await client.get("/api/version")).json().get("version") or "") or None
    except (httpx.HTTPError, ValueError, AttributeError):
        pass
    return Connection(id="ollama", status="ok" if models else "no_model", path=exe, models=models, version=version)


async def _api_keys(ctx: "Context") -> Connection:
    keys = [KeyInfo.model_validate(ctx.keys.describe(p)) for p in PROVIDERS]
    return Connection(id="api_keys", status="ok" if any(k.set for k in keys) else "no_key", keys=keys)


def _quiet_env() -> dict[str, str]:
    return {**os.environ, "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1"}  # nothing written into the project's venv


async def _training(ctx: "Context") -> Connection:
    """Which packages the training python has, read from their metadata (importing torch takes longer than the limit)."""
    python = presets.train_python(presets.project_root(ctx.project_default))
    base = {"id": "training", "path": python, "default_path": not ctx.paths().train_python}
    if not Path(python).is_file():
        if not (ctx.paths().train_python or ctx.paths().project_root or Path(python).is_absolute()):
            base["path"] = None  # nothing chosen yet: there is no path to show
        return Connection(status="missing", **base)
    code = ("import json,sys\nfrom importlib import metadata as m\nout={}\n"
            "for n in sys.argv[1:]:\n    try: out[n]=m.version(n)\n    except m.PackageNotFoundError: out[n]=None\n"
            "print(json.dumps(out))")
    try:
        result = await run_process([python, "-X", "utf8", "-B", "-I", "-c", code, *PACKAGES], b"", Path(tempfile.gettempdir()), CHECK_TIMEOUT_S, _quiet_env())
        versions = json.loads(result.stdout)
    except (ProcessTimeout, OSError, ValueError):
        return Connection(status="error", **base)
    missing = [n for n in PACKAGES if not versions.get(n)]
    return Connection(status="incomplete" if missing else "ok", missing=missing, version=versions.get("torch"), xpu=ctx.xpu.get(python), **base)


async def check_xpu(ctx: "Context") -> Connection:
    """The slow half of the training check: import torch and ask for the Intel GPU. Kept until the engine restarts."""
    found = await _training(ctx)
    if found.path is None or found.status in ("missing", "error") or "torch" in found.missing:
        return found
    try:
        result = await run_process([found.path, "-X", "utf8", "-B", "-I", "-c", "import torch; print(torch.xpu.is_available())"], b"",
                                   Path(tempfile.gettempdir()), 90.0, _quiet_env())
    except (ProcessTimeout, OSError):
        return found
    if result.returncode == 0:
        ctx.xpu[found.path] = result.stdout.decode(errors="replace").strip().endswith("True")
    return found.model_copy(update={"xpu": ctx.xpu.get(found.path)})


async def _project(ctx: "Context") -> Connection:
    root = presets.project_root(ctx.project_default)
    base = {"id": "project", "path": str(root), "default_path": not ctx.paths().project_root}
    if not root.is_dir():
        if not (ctx.paths().project_root or root.is_absolute()):
            base["path"] = None
        return Connection(status="missing", **base)
    python = ".venv/Scripts/python.exe" if os.name == "nt" else ".venv/bin/python"
    missing = [f for f in (*PROJECT_FILES, python) if not (root / f).is_file()]
    return Connection(status="incomplete" if missing else "ok", missing=missing, **base)


def _gpu_name() -> str | None:
    if os.name != "nt":
        return None
    done = subprocess.run(["powershell", "-NoProfile", "-Command", "(Get-CimInstance Win32_VideoController).Name"],
                          capture_output=True, timeout=CHECK_TIMEOUT_S, creationflags=subprocess.CREATE_NO_WINDOW, check=False)
    names = [n.strip() for n in done.stdout.decode("utf-8", errors="replace").splitlines() if n.strip()]
    return ", ".join(names) or None


async def _gpu(ctx: "Context") -> Connection:
    try:
        name = await asyncio.to_thread(_gpu_name)
    except (OSError, subprocess.SubprocessError):
        name = None
    return Connection(id="gpu", status="ok", name=name, memory_mb=ctx.memory_mb() or None)


_CHECKS = {"claude_code": _claude, "codex": _codex, "gemini_cli": _gemini_cli, "ollama": _ollama, "api_keys": _api_keys, "training": _training, "project": _project, "gpu": _gpu}


class Context:
    """What the checks look at. One per engine."""

    def __init__(self, data_dir: Path, *, ollama_url: str, ollama_transport: httpx.AsyncBaseTransport | None, claude: Any, project_default, memory_mb,
                 codex: Any = None, gemini: Any = None):
        self.data_dir = data_dir
        self.ollama_url = ollama_url
        self.ollama_transport = ollama_transport
        self.claude = claude  # the registry's claude_code runner (tests may have another)
        self.codex = codex or CodexRunner()
        self.gemini = gemini or GeminiCliRunner()
        self._project_default = project_default
        self.memory_mb = memory_mb
        self.keys = KeyStore()
        self.pull = PullProgress()
        self.pull_task: asyncio.Task | None = None
        self.xpu: dict[str, bool] = {}

    @property
    def project_default(self) -> Path:
        return self._project_default()

    def paths(self) -> Paths:
        return load_paths(self.data_dir)


async def check(ctx: Context, what: str) -> Connection:
    try:
        return await asyncio.wait_for(_CHECKS[what](ctx), CHECK_TIMEOUT_S + 0.5)
    except asyncio.TimeoutError:
        return Connection(id=what, status="error")


# ------------------------------------------------------------------ trying a key


async def test_key(ctx: Context, provider: str, completion: Any = None) -> KeyTest:
    """One very short request to the provider's cheapest model, recorded (without the key) like every model call."""
    key = next((ctx.keys[n] for n in PROVIDERS[provider] if n in ctx.keys), None)
    if key is None:
        return KeyTest(ok=False, reason="auth")
    model, prompt = CHEAPEST[provider], "Reply with OK."
    record: dict[str, Any] = {"at": datetime.now(timezone.utc).isoformat(), "model": model, "prompt": prompt}
    try:
        if completion is None:
            from .runners.api import _litellm

            completion = (await asyncio.to_thread(_litellm)).acompletion
        resp = await completion(model=model, messages=[{"role": "user", "content": prompt}], api_key=key, max_tokens=8, timeout=20)
        usage = getattr(resp, "usage", None)
        hidden = getattr(resp, "_hidden_params", None)
        cost = hidden.get("response_cost") if isinstance(hidden, dict) else None
        result = KeyTest(ok=True, cost_usd=cost)
        record.update(response=str(resp.choices[0].message.content or ""), tokens_in=getattr(usage, "prompt_tokens", None),
                      tokens_out=getattr(usage, "completion_tokens", None), cost_usd=cost)
    except Exception as exc:  # the providers' own messages can quote the key: only the kind of failure is kept
        name = type(exc).__name__
        reason = ("auth" if name in ("AuthenticationError", "PermissionDeniedError") else "rate" if name == "RateLimitError"
                  else "network" if name in ("APIConnectionError", "Timeout", "APITimeoutError", "TimeoutError") else "other")
        result = KeyTest(ok=False, reason=reason)
        record["error"] = name
    _record(ctx, record, key)
    return result
