"""The three stage nodes (Phase 8), independent of the executor: each function takes plain arguments and returns a
`StageOutcome` or raises `StageError` (message in Korean, shown to the user as it is)."""

import asyncio
import json
import os
import re
import subprocess
import time
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

import httpx

from ..experiments.stats import paired_stats, sample_level, verdict_of
from ..graph.josa import josa
from ..graph.schema import EvalConfig, PromoteConfig, RegisterConfig, TrainConfig
from ..runners.base import RunnerError, RunnerInput, RunnerRegistry
from ..runners.json_output import extract_first_json_object
from ..runners.ollama_models import DEFAULT_OLLAMA_URL
from .command import CommandTimeout, run_external, tail
from . import scicheck
from .presets import SCICHECK_ROOT, project_root, resolve_train


class StageError(Exception):
    def __init__(self, message: str, kind: str = "other"):
        super().__init__(message)
        self.kind = kind
        self.totals: dict[str, Any] = {}  # calls / tokens / cost the failed attempt still used
        self.detail = ""  # the raw message of a usage limit, to read the reset time from


@dataclass
class StageOutcome:
    status: Literal["completed", "paused"]
    text: str
    obj: dict[str, Any] = field(default_factory=dict)


# --------------------------------------------------------------------------------------------- helpers


def count_lines(path: Path) -> int:
    with path.open("r", encoding="utf-8", errors="replace") as fh:
        return sum(1 for ln in fh if ln.strip())


def _vcvars_env(vcvars: str) -> dict[str, str]:
    """The environment `vcvars64.bat` sets up (Triton for XPU needs cl.exe). Empty when it cannot be read."""
    try:
        out = subprocess.run(f'"{vcvars}" >nul 2>&1 && set', shell=True, capture_output=True, text=True,  # noqa: S602
                             encoding="utf-8", errors="replace", timeout=120).stdout
    except (OSError, subprocess.SubprocessError):
        return {}
    env: dict[str, str] = {}
    for line in out.splitlines():
        k, sep, v = line.partition("=")
        if sep and k:
            env[k.upper() if os.name == "nt" else k] = v  # Windows names are case-insensitive: one spelling only
    return env


async def build_env(vcvars: str, ze_path: str, hf_home: str, extra: dict[str, str]) -> dict[str, str]:
    env = dict(os.environ)
    if vcvars and Path(vcvars).exists():
        env.update(await asyncio.to_thread(_vcvars_env, vcvars))
    env.update(extra)
    if ze_path:
        env["ZE_PATH"] = ze_path
    if hf_home:
        env["HF_HOME"] = hf_home
    return env


def ollama_client(base_url: str | None, timeout: float) -> httpx.AsyncClient:
    """The one place the stages open a connection to Ollama (tests replace it with a fake transport)."""
    return httpx.AsyncClient(base_url=base_url or os.environ.get("OLLAMA_URL", DEFAULT_OLLAMA_URL), timeout=timeout)


async def unload_ollama_models(base_url: str | None = None, wait_s: float = 20.0) -> list[str]:
    """Takes every loaded Ollama model out of memory (`keep_alive: 0`) and waits until none is left: the training
    needs the GPU memory for itself. Returns the names that were loaded."""
    names: list[str] = []
    try:
        async with ollama_client(base_url, 10.0) as client:
            for m in (await client.get("/api/ps")).json().get("models", []):
                name = m.get("name") or m.get("model")
                if name:
                    names.append(name)
                    await client.post("/api/generate", json={"model": name, "keep_alive": 0})
            deadline = time.monotonic() + wait_s
            while names and time.monotonic() < deadline:
                if not (await client.get("/api/ps")).json().get("models"):
                    break
                await asyncio.sleep(0.5)
    except (httpx.HTTPError, ValueError):
        pass  # Ollama is not running: nothing is loaded
    return names


_LOSS = re.compile(r"""['"]loss['"]\s*:\s*([0-9]+(?:\.[0-9]+)?(?:[eE][-+]?[0-9]+)?|nan)""")


def loss_curve(out_dir: Path) -> list[list[float]]:
    """[[step, loss], ...] of the training: the Trainer state of the newest checkpoint when there is one,
    else the `{'loss': ...}` lines of the log (one per logged step)."""
    states = sorted((out_dir / "checkpoints").glob("checkpoint-*/trainer_state.json"),
                    key=lambda p: int(p.parent.name.rsplit("-", 1)[-1]) if p.parent.name.rsplit("-", 1)[-1].isdigit() else 0)
    if states:
        try:
            hist = json.loads(states[-1].read_text(encoding="utf-8")).get("log_history", [])
            pts = [[float(h["step"]), float(h["loss"])] for h in hist if "loss" in h and "step" in h]
            if pts:
                return pts
        except (OSError, ValueError, KeyError, TypeError):
            pass
    try:
        text = (out_dir / "train.log").read_text(encoding="utf-8", errors="replace")
    except OSError:
        return []
    return [[float(i + 1), float(m.group(1))] for i, m in enumerate(_LOSS.finditer(text)) if m.group(1) != "nan"]


def last_log_line(path: Path) -> str:
    try:
        with path.open("rb") as fh:
            fh.seek(0, os.SEEK_END)
            fh.seek(max(0, fh.tell() - 1500))
            chunk = fh.read().decode("utf-8", errors="replace")
    except OSError:
        return ""
    parts = [p.strip() for p in re.split(r"[\r\n]+", chunk) if p.strip()]
    return parts[-1][:240] if parts else ""


# --------------------------------------------------------------------------------------------- train


OFFLINE_MARKERS = ("LocalEntryNotFoundError", "OfflineModeIsEnabled", "offline mode", "local_files_only",
                   "We couldn't connect to", "Cannot find the requested files", "outgoing traffic has been disabled")


def offline_hint(env: dict[str, str], log_tail: str) -> str:
    """In offline mode a file that is not in the cache is not downloaded; say so when that is why a command failed."""
    if env.get("HF_HUB_OFFLINE") != "1" or not any(m.lower() in log_tail.lower() for m in OFFLINE_MARKERS):
        return ""
    return "오프라인 모드(HF_HUB_OFFLINE=1)인데 캐시에 없는 파일이 필요합니다. 받지 않고 실패로 처리했습니다.\n"


async def run_train(cfg: TrainConfig, *, data: Path, out_dir: Path, control_dir: Path, ollama_url: str | None,
                    should_pause: Callable[[], bool], progress: Callable[[str], None]) -> StageOutcome:
    """Trains (and converts the adapter to GGUF). `paused`: the command stopped at a checkpoint because of a pause;
    running the node again continues from that checkpoint (the scripts resume by themselves)."""
    r = resolve_train(cfg)
    for what, path in (("python", r.python), ("학습 스크립트", r.train_script), ("설정 파일", r.config_file)):
        if not path or not Path(path).exists():
            raise StageError(f"{what} 경로를 찾을 수 없습니다: {path or '(비어 있음)'}", "unavailable")
    if cfg.convert and not (r.convert_script and Path(r.convert_script).exists()):
        raise StageError(f"변환 스크립트를 찾을 수 없습니다: {r.convert_script or '(비어 있음)'}", "unavailable")
    if not data.is_file() or count_lines(data) == 0:
        raise StageError(f"학습 데이터가 없거나 비어 있습니다: {data}", "other")
    examples = count_lines(data)

    out_dir.mkdir(parents=True, exist_ok=True)
    control_dir.mkdir(parents=True, exist_ok=True)
    stop_file = control_dir / "STOP"
    stop_file.unlink(missing_ok=True)
    unloaded = await unload_ollama_models(ollama_url)  # the GPU memory is the training's now
    env = await build_env(r.vcvars, r.ze_path, r.hf_home, r.env)
    log_path = out_dir / "train.log"
    cmd = [r.python, r.train_script, "--config", r.config_file, "--data", str(data), "--out", str(out_dir),
           "--control-dir", str(control_dir)]
    if cfg.init_adapter.strip():
        cmd += ["--init-adapter", cfg.init_adapter.strip()]
    if cfg.model.strip():
        cmd += ["--model", cfg.model.strip()]
    if cfg.max_steps:
        cmd += ["--max-steps", str(cfg.max_steps)]
    cmd += cfg.train_args
    started = time.perf_counter()
    try:
        rc = await run_external(
            cmd, cwd=r.workdir, env=env, log_path=log_path, timeout_s=cfg.timeout_min * 60.0, should_stop=should_pause,
            request_stop=lambda: stop_file.write_text("pause", encoding="utf-8"),
            on_tick=lambda: progress(last_log_line(log_path)),
        )
    except CommandTimeout:
        raise StageError(f"학습이 {cfg.timeout_min}분 안에 끝나지 않아 중단했습니다 (로그: {log_path}).", "timeout") from None
    except OSError as exc:
        raise StageError(f"학습 명령을 시작할 수 없습니다: {exc}", "unavailable") from exc
    finally:
        stop_file.unlink(missing_ok=True)
    curve = loss_curve(out_dir)
    if rc == 3:
        if should_pause():
            return StageOutcome("paused", "학습을 일시정지했습니다. 체크포인트를 저장했고 이어하면 거기서 계속합니다.",
                                {"returncode": 3, "log": str(log_path), "loss": curve})
        raise StageError(f"학습이 STOP 신호로 멈췄습니다 (이 노드가 만든 신호가 아닙니다). 로그: {log_path}", "other")
    if rc != 0:
        raise StageError(f"학습이 실패했습니다 (종료 코드 {rc}). {offline_hint(env, tail(log_path))}로그 끝부분:\n{tail(log_path)}", "other")
    adapter = out_dir / "adapter"
    if not (adapter / "adapter_model.safetensors").exists():
        raise StageError(f"학습은 끝났지만 어댑터 파일이 없습니다: {adapter}", "other")

    gguf: Path | None = None
    if cfg.convert:
        gguf = out_dir / "adapter.gguf"
        ccmd = [r.python, r.convert_script, "--config", r.config_file, "--adapter", str(adapter), "--out", str(gguf)]
        if cfg.base_dir.strip():
            ccmd += ["--base-dir", cfg.base_dir.strip()]
        ccmd += cfg.convert_args
        try:
            crc = await run_external(ccmd, cwd=r.workdir, env=env, log_path=out_dir / "convert.log",
                                     timeout_s=cfg.timeout_min * 60.0, on_tick=lambda: progress("어댑터를 GGUF 로 변환 중"))
        except CommandTimeout:
            raise StageError("어댑터 변환이 시간 안에 끝나지 않았습니다.", "timeout") from None
        except OSError as exc:
            raise StageError(f"변환 명령을 시작할 수 없습니다: {exc}", "unavailable") from exc
        if crc != 0 or not gguf.exists():
            log_end = tail(out_dir / "convert.log")
            raise StageError(f"어댑터 변환이 실패했습니다 (종료 코드 {crc}). {offline_hint(env, log_end)}로그 끝부분:\n{log_end}", "other")
    seconds = round(time.perf_counter() - started, 1)
    final = curve[-1][1] if curve else None
    obj = {"adapter": str(adapter), "gguf": str(gguf) if gguf else None, "log": str(log_path), "data": str(data),
           "examples": examples, "steps": int(curve[-1][0]) if curve else None, "loss": curve, "final_loss": final,
           "seconds": seconds, "unloaded_models": unloaded, "returncode": 0}
    text = (f"학습 완료: 예시 {examples}개, {len(curve)}스텝 기록" + (f", 마지막 loss {final:.4f}" if final is not None else "")
            + f", {seconds}초. 어댑터: {adapter}" + (f" · GGUF: {gguf}" if gguf else ""))
    return StageOutcome("completed", text, obj)


# --------------------------------------------------------------------------------------------- register


async def run_register(cfg: RegisterConfig, *, adapter: Path | None, work_dir: Path, ollama_url: str | None,
                       progress: Callable[[str], None]) -> StageOutcome:
    name, base = cfg.model_name.strip(), cfg.base_model.strip()
    if adapter is None or not adapter.is_file():
        raise StageError(f"등록할 GGUF 어댑터 파일이 없습니다: {adapter or '(경로 없음)'}", "other")
    work_dir.mkdir(parents=True, exist_ok=True)
    lines = [f"FROM {base}", f"ADAPTER {adapter.resolve().as_posix()}"]
    if cfg.system.strip():
        lines.append('SYSTEM """' + cfg.system.replace('"""', "'''") + '"""')
    lines += [f"PARAMETER {k} {v}" for k, v in cfg.parameters.items()]
    modelfile = work_dir / "Modelfile"
    modelfile.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    log_path = work_dir / "create.log"
    try:
        rc = await run_external([cfg.ollama.strip() or "ollama", "create", name, "-f", str(modelfile)], cwd=work_dir,
                                env=dict(os.environ), log_path=log_path, timeout_s=900.0, on_tick=lambda: progress("ollama create 실행 중"))
    except FileNotFoundError:
        raise StageError(f"'{cfg.ollama}' 프로그램을 찾을 수 없습니다. Ollama 가 설치되어 PATH 에 있는지 확인하세요.", "unavailable") from None
    except CommandTimeout:
        raise StageError("ollama create 가 15분 안에 끝나지 않았습니다.", "timeout") from None
    except OSError as exc:
        raise StageError(f"ollama create 를 시작할 수 없습니다: {exc}", "unavailable") from exc
    if rc != 0:
        raise StageError(f"ollama create 가 실패했습니다 (종료 코드 {rc}):\n{tail(log_path)}", "other")
    # The proof that it is there: the model list of Ollama itself.
    listed = False
    try:
        async with ollama_client(ollama_url, 10.0) as client:
            tags = (await client.get("/api/tags")).json().get("models", [])
        wanted = {name, name if ":" in name else f"{name}:latest"}
        listed = any((m.get("name") in wanted or m.get("model") in wanted) for m in tags)
    except (httpx.HTTPError, ValueError):
        pass
    if not listed:
        raise StageError(f"ollama create 는 끝났지만 모델 목록에 {josa(name, '이/가')} 보이지 않습니다.", "other")
    obj = {"model": name, "base_model": base, "adapter": str(adapter), "modelfile": str(modelfile)}
    return StageOutcome("completed", f"Ollama에 {josa(name, '을/를')} 등록했습니다 (기반 {base} + 어댑터).", obj)


# --------------------------------------------------------------------------------------------- eval


@dataclass
class Example:
    system: str
    user: str
    reference: str


def load_examples(path: Path, limit: int | None) -> tuple[list[Example], int]:
    """(examples, skipped lines). A usable line is {"messages": [... , {"role": "user"}, {"role": "assistant"}]}."""
    out: list[Example] = []
    skipped = 0
    with path.open("r", encoding="utf-8", errors="replace") as fh:
        for raw in fh:
            if not raw.strip():
                continue
            try:
                msgs = json.loads(raw)["messages"]
                if msgs[-1]["role"] != "assistant":
                    raise ValueError
                user = next(m["content"] for m in reversed(msgs[:-1]) if m["role"] == "user")
            except (ValueError, KeyError, TypeError, StopIteration, IndexError):
                skipped += 1
                continue
            system = next((m["content"] for m in msgs if m.get("role") == "system"), "")
            out.append(Example(str(system), str(user), str(msgs[-1]["content"])))
            if limit and len(out) >= limit:
                break
    return out, skipped


_THINK = re.compile(r"<think>.*?</think>", re.S)


_WORD = re.compile(r"\w+", re.UNICODE)


def token_f1(answer: str, reference: str) -> float:
    """F1 of the shared words (as multisets, lower case): 1.0 = the same words, 0.0 = nothing in common."""
    a, r = _WORD.findall(answer.lower()), _WORD.findall(reference.lower())
    if not a or not r:
        return 1.0 if not a and not r else 0.0
    counts: dict[str, int] = {}
    for w in r:
        counts[w] = counts.get(w, 0) + 1
    common = 0
    for w in a:
        if counts.get(w, 0) > 0:
            counts[w] -= 1
            common += 1
    if common == 0:
        return 0.0
    p, q = common / len(a), common / len(r)
    return 2 * p * q / (p + q)


def score_answer(cfg: EvalConfig, answer: str, reference: str) -> float:
    answer = _THINK.sub("", answer).strip()
    if cfg.scorer == "exact":
        return 1.0 if answer == reference.strip() else 0.0
    if cfg.scorer == "token_f1":
        return token_f1(answer, reference)
    got, want = extract_first_json_object(answer), extract_first_json_object(reference)
    if got is None or want is None:
        return 0.0
    if cfg.scorer == "json_equal":
        return 1.0 if got == want else 0.0
    key = cfg.field.strip()
    return 1.0 if key in want and key in got and got[key] == want[key] else 0.0


async def run_eval(cfg: EvalConfig, *, registry: RunnerRegistry, data: Path, baseline: str, model: str, out_file: Path,
                   work_dir: Path, progress: Callable[[str], None], warnings: list[str],
                   scicheck_root: Path | None = None) -> StageOutcome:
    if not baseline.strip() or not model.strip():
        raise StageError("평가하려면 학습 전 모델과 새 모델이 모두 필요합니다.", "other")
    if cfg.preset == "scicheck-dev":
        return await _run_scicheck_eval(cfg, registry=registry, baseline=baseline.strip(), model=model.strip(), out_file=out_file,
                                        work_dir=work_dir, progress=progress, warnings=warnings, root=scicheck_root or project_root(SCICHECK_ROOT))
    if cfg.scorer == "scicheck-f1":
        raise StageError("scorer scicheck-f1 은 평가 세트 프리셋 scicheck-dev 에서만 쓸 수 있습니다.", "other")
    if not data.is_file():
        raise StageError(f"평가 세트 파일이 없습니다: {data}", "other")
    examples, skipped = load_examples(data, cfg.limit)
    if skipped:
        warnings.append(f"평가 세트에서 읽을 수 없는 줄 {skipped}개를 건너뛰었습니다.")
    if not examples:
        raise StageError("평가 세트에 쓸 수 있는 예시가 없습니다 ({\"messages\": [... user, assistant]} 형식의 줄).", "other")
    runner = registry.get("ollama")
    work_dir.mkdir(parents=True, exist_ok=True)
    out_file.parent.mkdir(parents=True, exist_ok=True)
    scores: dict[str, list[float]] = {baseline: [], model: []}
    errors: dict[str, int] = {baseline: 0, model: 0}
    params: dict[str, Any] = {"temperature": cfg.temperature, "seed": cfg.seed, "num_predict": cfg.num_predict}
    if cfg.think is not None:
        params["think"] = cfg.think
    seen: dict[str, dict[str, list[str | None]]] = {baseline: {}, model: {}}
    with out_file.open("w", encoding="utf-8", newline="\n") as rec:
        for which, rep in ((m, r) for m in (baseline, model) for r in range(cfg.repeats)):  # one model at a time
            for i, ex in enumerate(examples):
                progress(f"{which}: {i + 1}/{len(examples)}" + (f" (반복 {rep + 1}/{cfg.repeats})" if cfg.repeats > 1 else ""))
                prompt = ex.user + cfg.user_suffix
                row: dict[str, Any] = {"model": which, "item": i, "repeat": rep, "system": ex.system, "prompt": prompt, "reference": ex.reference}
                try:
                    out = await runner.run(RunnerInput(model=which, system=ex.system, prompt=prompt, params=params,
                                                       workdir=work_dir, timeout_s=cfg.timeout_s))
                except RunnerError as exc:
                    if exc.kind == "unavailable":
                        raise StageError(str(exc), "unavailable") from exc
                    errors[which] += 1
                    if rep == 0:
                        scores[which].append(0.0)
                    seen[which].setdefault(str(i), []).append(None)
                    row.update(answer=None, error=str(exc), score=0.0)
                else:
                    s = score_answer(cfg, out.text, ex.reference)
                    if rep == 0:
                        scores[which].append(s)
                    seen[which].setdefault(str(i), []).append(_canonical(out.text))
                    row.update(answer=out.text, score=s, tokens_in=out.usage.input_tokens, tokens_out=out.usage.output_tokens,
                               duration_ms=out.duration_ms)
                rec.write(json.dumps(row, ensure_ascii=False) + "\n")
            unload = getattr(runner, "unload", None)
            if unload is not None and rep == cfg.repeats - 1:
                await unload(which)
    repeats: dict[str, Any] = {"k": cfg.repeats}
    if cfg.repeats > 1:
        repeats["agreement"] = {which: agreement(seen[which]) for which in (baseline, model)}
        warnings.append(_agreement_note(repeats["agreement"], cfg.repeats) + ". 점수는 1회차 값입니다.")
    for who, n in errors.items():
        if n:
            warnings.append(f"'{who}' 에서 {n}개 문항의 호출이 실패해 0점으로 셈했습니다.")
    res = paired_stats(scores[baseline], scores[model], seed=cfg.seed)
    if res.sample_note:
        warnings.append(res.sample_note)
    obj = {
        "baseline_model": baseline, "model": model, "n": res.n, "scorer": cfg.scorer, "field": cfg.field or None,
        "mean_baseline": res.mean_a, "mean_model": res.mean_b, "mean_diff": res.mean_diff, "ci_low": res.ci_low,
        "ci_high": res.ci_high, "verdict": res.verdict, "sample_level": res.sample_level, "warnings": warnings,
        "items_file": str(out_file), "data": str(data), "repeats": repeats,
    }
    def pct(v: float | None) -> str:
        return "-" if v is None else f"{v * 100:.1f}%"
    ci = "" if res.ci_low is None else f" (95% 구간 {res.ci_low * 100:+.1f}p ~ {res.ci_high * 100:+.1f}p)"
    text = (f"{baseline}: {pct(res.mean_a)} → {model}: {pct(res.mean_b)} · 차이 {'-' if res.mean_diff is None else f'{res.mean_diff * 100:+.1f}p'}"
            f"{ci} · 항목 {res.n}개 · 판정 {res.verdict}")
    return StageOutcome("completed", text, obj)


def agreement(answers: dict[str, list[str | None]]) -> dict[str, Any]:
    """How often each item got the same answer over its repeats: the share of the most common answer (1.0 = always the
    same). `answers`: item id -> the canonical answer of every pass."""
    rates = {i: max(a.count(x) for x in a) / len(a) for i, a in answers.items() if a}
    if not rates:
        return {"mean": None, "items": 0, "differing": 0, "rates": {}}
    return {"mean": round(sum(rates.values()) / len(rates), 4), "items": len(rates),
            "differing": sum(1 for r in rates.values() if r < 1.0), "rates": {i: round(r, 4) for i, r in rates.items()}}


def _canonical(answer: str | None) -> str | None:
    """Two answers that parse to the same JSON value are the same answer (spacing and key order do not count)."""
    obj = scicheck.parse_student_output(answer or "")
    return (answer or "").strip() if obj is None else json.dumps(obj, ensure_ascii=False, sort_keys=True)


def _agreement_note(by_model: dict[str, dict[str, Any]], k: int) -> str:
    return "반복 " + str(k) + "회 답 일치율: " + ", ".join(
        f"{m} {a['mean'] * 100:.1f}% (문항 {a['differing']}/{a['items']}개에서 답이 갈림)" for m, a in by_model.items() if a["mean"] is not None)


# --------------------------------------------------------------------------------------------- eval: scicheck-dev

_TRANSIENT = re.compile(r"connection|timed? ?out|reset|aborted|refused|device.?lost|ur_result_error|level_zero|vulkan|runner|terminated|unexpectedly|EOF|ggml|gpu", re.I)
_RETRY_WAITS = (10, 30, 60)  # seconds, for errors that look like a hiccup of the GPU or of Ollama (scicheck waits like this too)

_AGG_KEYS = ("precision", "recall", "f1_strict", "f1_lenient", "clean_fp_rate", "json_valid_rate", "perfect_rate")


def _raw_text(exc: RunnerError) -> str:
    """The reply text kept inside a `bad_output` error: scicheck scores a reply that is not valid by its own rules as an invalid one."""
    raw = exc.raw
    if isinstance(raw, dict):
        msg = raw.get("message")
        if isinstance(msg, dict) and isinstance(msg.get("content"), str):
            return msg["content"]
    return ""


async def _ask_student(runner: Any, which: str, item: dict, dev: "scicheck.DevSet", work_dir: Path, params: dict[str, Any]) -> dict[str, Any]:
    """One paragraph, asked as scicheck's `Student.check` does. Returns {answer, error, tokens_in, tokens_out, duration_ms}."""
    st = dev.settings
    for attempt in range(len(_RETRY_WAITS) + 1):
        try:
            out = await runner.run(RunnerInput(model=which, system=dev.system, prompt=item["text"], params=params, workdir=work_dir,
                                               output_format="json", output_schema=scicheck.STUDENT_SCHEMA,
                                               timeout_s=int(st["request_timeout_sec"])))
            return {"answer": out.text, "error": None, "tokens_in": out.usage.input_tokens, "tokens_out": out.usage.output_tokens,
                    "duration_ms": out.duration_ms}
        except RunnerError as exc:
            if exc.kind == "unavailable":
                raise StageError(str(exc), "unavailable") from exc
            if exc.kind == "bad_output":  # a reply, just not a valid one: it is judged by scicheck's rules below
                return {"answer": _raw_text(exc), "error": None, "tokens_in": None, "tokens_out": None, "duration_ms": None}
            if exc.kind == "timeout":  # scicheck: no output for this item
                return {"answer": None, "error": str(exc), "tokens_in": None, "tokens_out": None, "duration_ms": None}
            if attempt < len(_RETRY_WAITS) and _TRANSIENT.search(str(exc)):
                await asyncio.sleep(_RETRY_WAITS[attempt])
                continue
            return {"answer": None, "error": str(exc), "tokens_in": None, "tokens_out": None, "duration_ms": None}
    raise AssertionError("unreachable")


def _read_done(path: Path) -> dict[tuple[str, str, int], dict[str, Any]]:
    """Answers a previous attempt of this node already wrote (an interrupted run goes on instead of asking again)."""
    done: dict[tuple[str, str, int], dict[str, Any]] = {}
    if not path.is_file():
        return done
    with path.open("r", encoding="utf-8", errors="replace") as fh:
        for line in fh:
            try:
                row = json.loads(line)
                done[(row["model"], row["item_id"], row.get("repeat", 0))] = row
            except (ValueError, KeyError, TypeError):
                continue
    return done


async def _run_scicheck_eval(cfg: EvalConfig, *, registry: RunnerRegistry, baseline: str, model: str, out_file: Path, work_dir: Path,
                             progress: Callable[[str], None], warnings: list[str], root: Path) -> StageOutcome:
    try:
        dev = scicheck.load_dev(root, cfg.limit)
    except (scicheck.SciCheckError, OSError, ValueError) as exc:
        raise StageError(str(exc), "other") from exc
    if dev.info["note"]:
        warnings.append(dev.info["note"])
    if cfg.limit:
        warnings.append(f"항목을 {dev.info['items_used']}개로 제한해 scicheck 의 dev 전체({dev.info['items_total']}개)와 수치가 다릅니다.")
    st = dev.settings
    # Asked exactly as scicheck asks (its own settings win over this node's temperature / seed / num_predict).
    params: dict[str, Any] = {"temperature": st["temperature"], "seed": st["seed"], "num_predict": st["max_new_tokens"],
                              "num_ctx": st["num_ctx"], "think": st["think"]}
    runner = registry.get("ollama")
    work_dir.mkdir(parents=True, exist_ok=True)
    out_file.parent.mkdir(parents=True, exist_ok=True)
    done = _read_done(out_file)
    k = cfg.repeats
    models = list(dict.fromkeys((baseline, model)))
    answers: dict[str, list[dict[str, dict[str, Any]]]] = {m: [{} for _ in range(k)] for m in models}
    errors = dict.fromkeys(models, 0)
    with out_file.open("a", encoding="utf-8", newline="\n") as rec:
        for which in models:  # one model at a time: only one of them has to fit in memory
            for rep in range(k):  # whole passes: a repeat right after the first ask would just hit the same prompt cache
                for i, item in enumerate(dev.items):
                    progress(f"{which}: {i + 1}/{len(dev.items)}" + (f" (반복 {rep + 1}/{k})" if k > 1 else ""))
                    row = done.get((which, item["item_id"], rep))
                    if row is None:
                        res = await _ask_student(runner, which, item, dev, work_dir, params)
                        row = {"model": which, "item_id": item["item_id"], "repeat": rep, "answer": res["answer"], "error": res["error"],
                               "tokens_in": res["tokens_in"], "tokens_out": res["tokens_out"], "duration_ms": res["duration_ms"]}
                        rec.write(json.dumps(row, ensure_ascii=False) + "\n")
                        rec.flush()
                    answers[which][rep][item["item_id"]] = row
                    if row.get("error"):
                        errors[which] += 1
            unload = getattr(runner, "unload", None)
            if unload is not None:
                await unload(which)

    def score_pass(which: str, rep: int) -> list[dict]:
        return [scicheck.score_item(json.loads(json.dumps(it)), scicheck.parse_student_output(answers[which][rep][it["item_id"]]["answer"] or ""))
                for it in dev.items]

    scores = {which: score_pass(which, 0) for which in models}  # the first pass decides; repeats only measure the wobble
    for who, n in errors.items():
        if n:
            warnings.append(f"'{who}' 에서 {n}번의 호출이 실패해 출력 없음(무효)으로 셈했습니다 (scicheck 도 같게 셈합니다).")
    repeats: dict[str, Any] = {"k": k}
    if k > 1:
        repeats["agreement"] = {which: agreement({it["item_id"]: [_canonical(answers[which][r][it["item_id"]]["answer"]) for r in range(k)]
                                                  for it in dev.items}) for which in models}
        repeats["metrics"] = {which: [{m: v for m, v in scicheck.aggregate(score_pass(which, r)).items() if m in _AGG_KEYS} for r in range(k)]
                              for which in models}
        warnings.append(_agreement_note(repeats["agreement"], k) + ". 지표와 판정은 1회차 값입니다.")
    a, b = scicheck.aggregate(scores[baseline]), scicheck.aggregate(scores[model])
    delta = {k: round(b[k] - a[k], 4) for k in _AGG_KEYS}
    ci = scicheck.paired_bootstrap(scores[baseline], scores[model], seed=st["seed"])
    n_items = len(dev.items)
    n_clean = dev.info["clean_items"]
    lo, hi = ci["f1_strict"] if ci else (None, None)
    verdict = verdict_of(lo, hi, None) if ci else "no_data"
    level = sample_level(n_items)
    if n_clean < 100:
        warnings.append(f"오류 없는 문단이 {n_clean}개뿐이라 오탐률의 신뢰구간이 넓습니다 (오탐률 차이 구간 "
                        f"{ci['clean_fp_rate'][0] * 100:+.1f}p ~ {ci['clean_fp_rate'][1] * 100:+.1f}p). 승격 규칙의 +0.05 안에 들어도 우연일 수 있습니다." if ci else "오류 없는 문단이 적습니다.")
    obj = {
        "baseline_model": baseline, "model": model, "n": n_items, "scorer": "scicheck-f1", "preset": "scicheck-dev",
        "mean_baseline": a["f1_strict"], "mean_model": b["f1_strict"], "mean_diff": delta["f1_strict"],
        "ci_low": lo, "ci_high": hi, "verdict": verdict, "sample_level": level, "warnings": warnings,
        "metrics": {"baseline": a, "model": b}, "delta": delta, "ci": ci,
        "repeats": repeats, "dev": dev.info, "student_settings": {k: st[k] for k in ("num_ctx", "temperature", "think", "max_new_tokens", "seed")},
        "items_file": str(out_file), "data": dev.info["file"],
    }
    pc = lambda v: f"{v * 100:.1f}%"  # noqa: E731
    text = (f"{baseline}: f1 {a['f1_strict']:.4f} · 오탐률 {pc(a['clean_fp_rate'])} → {model}: f1 {b['f1_strict']:.4f} · 오탐률 {pc(b['clean_fp_rate'])} "
            f"· 차이 f1 {delta['f1_strict']:+.4f}, 오탐률 {delta['clean_fp_rate'] * 100:+.1f}p · 항목 {n_items}개")
    return StageOutcome("completed", text, obj)


# --------------------------------------------------------------------------------------------- promote


def resolve_promotion(cfg: PromoteConfig, root: Path | None = None) -> dict[str, Any]:
    """The rule with every value filled in (see PromoteConfig). Raises StageError when it cannot be."""
    keys = ("metric", "min_delta", "fp_metric", "fp_slack", "big_gain", "big_fp_slack")
    if cfg.preset == "scicheck":
        try:
            rule = scicheck.promotion_rule(root or project_root(SCICHECK_ROOT))
        except scicheck.SciCheckError as exc:
            raise StageError(str(exc), "unavailable") from exc
    else:
        rule = dict.fromkeys(keys)
        rule["source"] = "이 노드의 설정"
    rule.update({k: getattr(cfg, k) for k in keys if getattr(cfg, k) is not None})
    missing = [k for k in ("metric", "min_delta", "fp_metric", "fp_slack") if rule[k] is None]
    if missing:
        raise StageError(f"승격 규칙에 {', '.join(missing)} 값이 없습니다 (preset 을 scicheck 로 하거나 값을 채우세요).", "other")
    return rule


def promotion_condition(rule: dict[str, Any]) -> str:
    """The rule as an edge condition on the eval node's output (`delta` holds the differences, rounded to 4 decimals)."""
    metric, fp = rule["metric"], rule["fp_metric"]
    base = f"delta.{metric} >= {rule['min_delta']:g} and delta.{fp} <= {rule['fp_slack']:g}"
    if rule.get("big_gain") is not None and rule.get("big_fp_slack") is not None:
        base += f" or delta.{metric} >= {rule['big_gain']:g} and delta.{fp} <= {rule['big_fp_slack']:g}"
    return base


def run_promote(cfg: PromoteConfig, ev: dict[str, Any] | None, scicheck_root: Path | None = None) -> StageOutcome:
    rule = resolve_promotion(cfg, scicheck_root)
    metric, fp_metric, min_delta = rule["metric"], rule["fp_metric"], rule["min_delta"]
    metrics = (ev or {}).get("metrics")
    if not isinstance(metrics, dict) or "baseline" not in metrics or "model" not in metrics:
        raise StageError("승격 규칙은 scicheck-f1 로 채점한 eval 노드의 결과(metrics)가 앞에 있어야 합니다.", "other")
    best, cand = metrics["baseline"], metrics["model"]
    for k in (metric, fp_metric):
        if k not in best or k not in cand:
            raise StageError(f"eval 결과에 지표 '{k}' 가 없습니다 (있는 지표: {', '.join(sorted(k for k, v in cand.items() if isinstance(v, (int, float))))}).", "other")
    d = scicheck.promotion(cand, best, metric=metric, min_delta=min_delta, fp_metric=fp_metric, fp_slack=rule["fp_slack"],
                           big_gain=rule["big_gain"], big_fp_slack=rule["big_fp_slack"])
    cond = promotion_condition(rule)
    won = d["promote"]
    cand_name, base_name = str(ev.get("model") or ""), str(ev.get("baseline_model") or "")
    fp_note = f"허용 +{d['fp_slack_used']:g}" + (" (큰 개선이라 완화)" if d["relaxed"] else "")
    reasons = [
        f"{metric} {best[metric]:.4f} → {cand[metric]:.4f} ({d['gain']:+.4f}, 기준 +{min_delta:g} 이상 {'충족' if d['gain_ok'] else '미달'})",
        f"{fp_metric} {best[fp_metric]:.4f} → {cand[fp_metric]:.4f} ({d['fp_delta']:+.4f}, {fp_note} {'이내' if d['fp_ok'] else '초과'})",
    ]
    # The rule above decides on the point values. The intervals only say how much to trust them.
    ci = ev.get("ci") or {}
    intervals = {k: ci[k] for k in (metric, fp_metric) if isinstance(ci.get(k), list)}
    unsure = [k for k, (lo, hi) in intervals.items() if lo <= 0 <= hi]
    warnings = []
    if unsure:
        warnings.append(f"표본상 판단 불확실: {', '.join(unsure)} 차이의 95% 구간이 0을 포함합니다. 판정은 규칙대로이지만 다시 재면 뒤집힐 수 있습니다.")
    elif not intervals:
        warnings.append("표본상 판단 불확실: 차이의 95% 구간이 없어 흔들림을 확인할 수 없습니다.")
    interval_text = "; ".join(f"{k} 95% 구간 {lo:+.4f} ~ {hi:+.4f}" for k, (lo, hi) in intervals.items())
    text = (("승격: " if won else "미승격(롤백): ") + f"{cand_name} — " + "; ".join(reasons)
            + (f" · {interval_text}" if interval_text else "") + (" · " + warnings[0] if warnings else ""))
    obj = {"promote": won, "model": cand_name, "baseline_model": base_name, "best_model": cand_name if won else base_name,
           "metric": metric, "gain": d["gain"], "fp_delta": d["fp_delta"], "gain_ok": d["gain_ok"], "fp_ok": d["fp_ok"],
           "fp_slack_used": d["fp_slack_used"], "relaxed": d["relaxed"], "condition": cond, "reasons": reasons,
           "rule": rule, "ci": intervals, "uncertain": bool(unsure) or not intervals, "warnings": warnings,
           "candidate": {k: cand[k] for k in (metric, fp_metric)}, "best": {k: best[k] for k in (metric, fp_metric)}}
    return StageOutcome("completed", text, obj)
