"""Run an external program with stdin text, a timeout and cancellation that kills the child.

`asyncio.create_subprocess_exec` needs the Proactor event loop on Windows, but `uvicorn --reload`
(what `npm run dev` uses) runs the app on a Selector loop where it raises NotImplementedError.
So there is a fallback that runs `subprocess.Popen` in a worker thread.
"""

import asyncio
import os
import subprocess
from dataclasses import dataclass
from pathlib import Path


@dataclass
class ProcessResult:
    returncode: int
    stdout: bytes
    stderr: bytes


class ProcessTimeout(Exception):
    pass


def utf8_env(env: dict[str, str] | None = None) -> dict[str, str]:
    """`env` (None: ours) with a Python child told to read and write UTF-8. Without this a child on Korean Windows
    reads its pipes as cp949, and whatever the parent shell had set would decide."""
    return {**(os.environ if env is None else env), "PYTHONUTF8": "1", "PYTHONIOENCODING": "utf-8"}

async def run_process(
    argv: list[str], stdin: bytes, cwd: Path, timeout_s: float, env: dict[str, str] | None = None
) -> ProcessResult:
    """argv is a list (never a shell string). Raises FileNotFoundError/OSError if the program cannot start.
    The child talks UTF-8 whatever the environment says."""
    env = utf8_env(env)
    try:
        proc = await asyncio.create_subprocess_exec(
            *argv,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=str(cwd),
            env=env,
        )
    except NotImplementedError:
        return await _run_in_thread(argv, stdin, cwd, timeout_s, env)

    try:
        out, err = await asyncio.wait_for(proc.communicate(stdin), timeout=timeout_s)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()
        raise ProcessTimeout() from None
    except asyncio.CancelledError:
        proc.kill()
        await proc.wait()
        raise
    return ProcessResult(proc.returncode or 0, out, err)


async def _run_in_thread(
    argv: list[str], stdin: bytes, cwd: Path, timeout_s: float, env: dict[str, str] | None
) -> ProcessResult:
    proc = subprocess.Popen(  # noqa: S603 - argv list, no shell
        argv,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        cwd=str(cwd),
        env=env,
    )

    def communicate() -> ProcessResult:
        try:
            out, err = proc.communicate(stdin, timeout=timeout_s)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.communicate()
            raise ProcessTimeout() from None
        return ProcessResult(proc.returncode or 0, out, err)

    try:
        return await asyncio.to_thread(communicate)
    except asyncio.CancelledError:
        proc.kill()  # unblocks the worker thread's communicate()
        raise
