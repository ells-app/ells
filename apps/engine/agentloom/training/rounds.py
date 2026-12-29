"""The `scicheck` stage node: one step of a scicheck-distill round, run by `scicheck_bridge.py` in scicheck's Python."""

import json
import os
from collections.abc import Callable
from pathlib import Path
from typing import Any

from ..graph.schema import ScicheckConfig
from .command import CommandTimeout, run_external, tail
from .presets import SCICHECK_ROOT, project_root
from .stages import StageError, StageOutcome, last_log_line, unload_ollama_models

BRIDGE = Path(__file__).with_name("scicheck_bridge.py")


def scicheck_python(root: Path) -> Path:
    return root / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def call_count(work: Path) -> int:
    try:
        return len((work / "calls.jsonl").read_text(encoding="utf-8").splitlines())
    except OSError:
        return 0


def call_totals(work: Path, step: str, skip: int = 0) -> dict[str, Any]:
    """Calls / tokens / cost of one attempt at a step, from the record the bridge keeps of every model call.
    `skip`: lines written before this attempt (a resumed or retried step has earlier ones)."""
    out: dict[str, Any] = {"calls": 0, "tokens_in": 0, "tokens_out": 0, "cost_usd": 0.0}
    try:
        lines = (work / "calls.jsonl").read_text(encoding="utf-8").splitlines()
    except OSError:
        return out
    for line in lines[skip:]:
        try:
            row = json.loads(line)
        except ValueError:
            continue
        if row.get("step") != step:
            continue
        out["calls"] += 1
        for k in ("tokens_in", "tokens_out", "cost_usd"):
            out[k] += row.get(k) or 0
    out["cost_usd"] = round(out["cost_usd"], 6)
    return out


async def run_scicheck_step(cfg: ScicheckConfig, *, work: Path, promotion: dict[str, Any] | None, should_pause: Callable[[], bool],
                            progress: Callable[[str], None], python: Path | None = None) -> StageOutcome:
    root = Path(cfg.root.strip()) if cfg.root.strip() else project_root(SCICHECK_ROOT)
    py = python or scicheck_python(root)
    if not root.is_dir() or not py.is_file():
        raise StageError(f"scicheck-distill 또는 그 파이썬(.venv)을 찾을 수 없습니다: {py}", "unavailable")
    step_dir = work / "steps"
    step_dir.mkdir(parents=True, exist_ok=True)
    stop_file = work / "control" / "STOP"
    stop_file.parent.mkdir(parents=True, exist_ok=True)
    stop_file.unlink(missing_ok=True)
    out_file, log_path = step_dir / f"{cfg.step}.json", step_dir / f"{cfg.step}.log"
    out_file.unlink(missing_ok=True)
    params = {"rollout_size": cfg.rollout_size, "targeted_items": cfg.targeted_items, "promotion": promotion}
    params_file = step_dir / f"{cfg.step}.params.json"
    params_file.write_text(json.dumps(params, ensure_ascii=False), encoding="utf-8")
    if cfg.step == "rollout":
        await unload_ollama_models()  # only the student model should be in memory
    cmd = [str(py), "-B", str(BRIDGE), "--root", str(root), "--work", str(work), "--step", cfg.step, "--out", str(out_file),
           "--params", str(params_file)]
    env = {**os.environ, "PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1"}
    seen = call_count(work)
    try:
        rc = await run_external(cmd, cwd=work, env=env, log_path=log_path, timeout_s=cfg.timeout_min * 60.0, should_stop=should_pause,
                                request_stop=lambda: stop_file.write_text("pause", encoding="utf-8"),
                                on_tick=lambda: progress(last_log_line(log_path)))
    except CommandTimeout:
        raise StageError(f"'{cfg.step}' 단계가 {cfg.timeout_min}분 안에 끝나지 않아 중단했습니다 (로그: {log_path}).", "timeout") from None
    except OSError as exc:
        raise StageError(f"'{cfg.step}' 단계를 시작할 수 없습니다: {exc}", "unavailable") from exc
    finally:
        stop_file.unlink(missing_ok=True)
    totals = call_totals(work, cfg.step, seen)
    if rc == 3 and should_pause():
        return StageOutcome("paused", f"'{cfg.step}' 단계를 일시정지했습니다. 이어하면 한 일은 건너뛰고 계속합니다.", {"step": cfg.step, **totals})
    try:
        result = json.loads(out_file.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        result = {}
    if rc != 0:
        why = result.get("error") or tail(log_path)
        if rc == 5:
            error = StageError(f"'{cfg.step}' 단계에서 티처가 사용량 한도에 걸렸습니다: {why}", "rate_limited")
            error.detail = str(why)
        else:
            error = StageError(f"'{cfg.step}' 단계 실패 (종료 코드 {rc}): {why}\n로그: {log_path}", "unavailable" if rc == 4 else "other")
        error.totals = totals  # the calls of a failed attempt were made all the same
        raise error
    text = str(result.pop("text", "") or cfg.step)
    return StageOutcome("completed", text, {"step": cfg.step, **result, **totals, "work": str(work), "log": str(log_path)})
