"""The installed app's engine: it picks its own port, serves the pages beside the API, and ends with the window.

The window (apps/desktop) starts this program, reads `ELLS_PORT=<n>` from its output and opens that address.
It closes our standard input to say goodbye; the same happens by itself when the window dies.
"""

import logging
import os
import socket
import sys
import tempfile
import threading
from logging.handlers import RotatingFileHandler
from pathlib import Path

import uvicorn

from .keys import KEY_NAMES
from .paths import PACKAGED, REPO_ROOT, app_data_dir, default_data_dir, env, load_env_file, move_old_data, old_app_data_dir

HOST = "127.0.0.1"
# Kept while it is free: the browser stores view choices per address, so a new port each time would forget them.
PREFERRED_PORT = 47831


def bind(preferred: int = PREFERRED_PORT) -> socket.socket:
    """A listening-ready socket on this PC only: the preferred port, or any free one when that is taken."""
    for port in (preferred, 0):
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            sock.bind((HOST, port))
            return sock
        except OSError:
            sock.close()
            if port == 0:
                raise
    raise AssertionError("unreachable")


def watch_input(server: uvicorn.Server) -> None:
    """Stops the server when the other end of standard input closes.

    The pipe is moved away from handle 0 first: on Windows a program started while a thread waits on the inherited
    standard input can hang.
    """
    pipe = os.dup(0)
    null = os.open(os.devnull, os.O_RDONLY)
    os.dup2(null, 0)

    def wait() -> None:
        while os.read(pipe, 1024):
            pass
        server.should_exit = True

    threading.Thread(target=wait, daemon=True).start()


def log_to_file(data_dir: Path) -> None:
    folder = data_dir / "logs"
    folder.mkdir(parents=True, exist_ok=True)
    handler = RotatingFileHandler(folder / "engine.log", maxBytes=1_000_000, backupCount=3, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
    logging.basicConfig(level=logging.INFO, handlers=[handler], force=True)


def take_over_old_data() -> tuple[int, str]:
    """Returns the log line about the folder of the old name (level, text). If copying fails, this run stays in the
    old folder so that nothing looks lost."""
    if not PACKAGED or env("DATA_DIR"):
        return logging.DEBUG, ""
    new, old = app_data_dir(), old_app_data_dir()
    try:
        moved = move_old_data(new, old)
    except OSError as error:
        os.environ["ELLS_DATA_DIR"] = str(old)
        os.environ["ELLS_ENV_FILE"] = str(old / ".env")
        return logging.WARNING, f"could not copy {old} to {new}, using the old folder this time: {error}"
    return (logging.INFO, f"copied the data of the old name from {old} to {new}; the old folder is left as it is") if moved else (logging.DEBUG, "")


def self_check() -> None:
    """Run by the build: what is only imported when used must have been packed."""
    import docx  # noqa: F401
    import litellm
    import pypdf  # noqa: F401

    from .app import create_app
    from .messages import catalog

    litellm.encode(model="gpt-4o-mini", text="check")
    assert catalog(), "screen message catalog is empty"
    assert (REPO_ROOT / "web" / "index.html").is_file() and (REPO_ROOT / "templates").is_dir()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        create_app(Path(folder))
    print("self-check ok", flush=True)


def main() -> None:
    if "--self-check" in sys.argv:
        return self_check()
    level, note = take_over_old_data()
    data_dir = default_data_dir()
    data_dir.mkdir(parents=True, exist_ok=True)
    log_to_file(data_dir)
    if note:
        logging.getLogger(__name__).log(level, note)
    load_env_file(skip=KEY_NAMES)
    try:
        from .app import create_app
        from .web import serve
        from .winloop import keep_listening

        keep_listening()
        app = serve(create_app(), REPO_ROOT / "web")
        sock = bind()
        # no access log: addresses carry folder names, and nothing reads it
        server = uvicorn.Server(uvicorn.Config(app, log_config=None, access_log=False, timeout_graceful_shutdown=3))
        watch_input(server)
        print(f"ELLS_PORT={sock.getsockname()[1]}", flush=True)
        server.run(sockets=[sock])
    except Exception:
        logging.getLogger(__name__).exception("the engine could not start")
        sys.exit(1)


if __name__ == "__main__":
    main()
