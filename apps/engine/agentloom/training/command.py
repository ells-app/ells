"""Run an external command to the end, without pipes (output goes to a log file, so a chatty child never blocks).

`subprocess.Popen` polled from the event loop works on both Windows loops (the Selector loop of `uvicorn --reload`
cannot create asyncio subprocesses). A pause is a callback (the caller creates the STOP file); a cancel kills the
whole process tree, which is what gives the GPU memory back (the training child spawns compilers and workers).
"""

import asyncio
import os
import signal
import subprocess
import time
from collections.abc import Callable
from pathlib import Path

from ..runners.process import utf8_env


class CommandTimeout(Exception):
    pass


def kill_tree(proc: subprocess.Popen) -> None:
    if proc.poll() is not None:
        return
    if os.name == "nt":
        subprocess.run(["taskkill", "/T", "/F", "/PID", str(proc.pid)], capture_output=True, check=False)  # noqa: S603, S607
    else:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
        except OSError:
            proc.kill()
    try:
        proc.wait(timeout=15)
    except subprocess.TimeoutExpired:
        proc.kill()


async def run_external(
    argv: list[str], *, cwd: Path | None, env: dict[str, str], log_path: Path, timeout_s: float,
    should_stop: Callable[[], bool] | None = None, request_stop: Callable[[], None] | None = None,
    on_tick: Callable[[], None] | None = None, tick_s: float = 5.0, poll_s: float = 0.5,
) -> int:
    """argv is a list (never a shell string). Returns the exit code. Raises FileNotFoundError/OSError when the program
    cannot start, CommandTimeout after `timeout_s` (the tree is killed first)."""
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with log_path.open("ab") as log:
        log.write(("$ " + " ".join(argv) + "\n").encode("utf-8"))
        log.flush()
        proc = subprocess.Popen(  # noqa: S603 - argv list, no shell
            argv, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, cwd=str(cwd) if cwd else None, env=utf8_env(env),
            start_new_session=os.name != "nt",
        )
        started = last_tick = time.monotonic()
        stop_sent = False
        try:
            while True:
                rc = proc.poll()
                if rc is not None:
                    return rc
                now = time.monotonic()
                if not stop_sent and should_stop is not None and should_stop():
                    stop_sent = True
                    if request_stop is not None:
                        request_stop()
                if now - started > timeout_s:
                    kill_tree(proc)
                    raise CommandTimeout()
                if on_tick is not None and now - last_tick >= tick_s:
                    last_tick = now
                    on_tick()
                await asyncio.sleep(poll_s)
        except asyncio.CancelledError:
            kill_tree(proc)
            raise
        finally:
            if proc.poll() is None:
                kill_tree(proc)


def tail(path: Path, lines: int = 12, max_chars: int = 2500) -> str:
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""
    return "\n".join(text.strip().splitlines()[-lines:])[-max_chars:]
