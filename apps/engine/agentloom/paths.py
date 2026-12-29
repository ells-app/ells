"""Filesystem locations. Everything the engine writes lives under the data dir.

Two ways of running: from the source tree (data/ and .env beside the code) and as the installed app (a frozen exe;
templates and pages come inside it, data and .env live in %APPDATA%\\ells).

The program was called AgentLoom before; the Python package keeps that name.
"""

import logging
import os
import shutil
import sys
from pathlib import Path

log = logging.getLogger(__name__)
_warned: set[str] = set()

PACKAGED = bool(getattr(sys, "frozen", False))
# The read-only files that ship with the program. apps/engine/agentloom/paths.py -> repository root is parents[3].
REPO_ROOT = Path(sys._MEIPASS) if PACKAGED else Path(__file__).resolve().parents[3]  # type: ignore[attr-defined]


def app_data_dir() -> Path:
    """The installed app's own folder: kept when the program is updated or removed."""
    return _roaming() / "ells"


def _roaming() -> Path:
    return Path(os.environ.get("APPDATA") or Path.home() / "AppData" / "Roaming")


def env(name: str) -> str | None:
    """`ELLS_<name>`. The old `AGENTLOOM_<name>` is still read for a while, with one warning."""
    value = os.environ.get(f"ELLS_{name}")
    if value is None:
        value = os.environ.get(f"AGENTLOOM_{name}")
        if value is not None and name not in _warned:
            _warned.add(name)
            log.warning("AGENTLOOM_%s is the old name, use ELLS_%s", name, name)
    return value


def old_app_data_dir() -> Path:
    return _roaming() / "AgentLoom"


def move_old_data(new: Path, old: Path) -> bool:
    """First start under the new name: copies the old folder to the new one and leaves the old one as it is.
    The new folder appears only after every file arrived, so a failure is tried again at the next start."""
    if new.exists() or not old.is_dir():
        return False
    staging = new.with_name(new.name + ".moving")
    shutil.rmtree(staging, ignore_errors=True)
    shutil.copytree(old, staging)
    for source in old.rglob("*"):
        copy = staging / source.relative_to(old)
        if source.is_file() and (not copy.is_file() or copy.stat().st_size != source.stat().st_size):
            raise OSError(f"copy differs: {source.relative_to(old)}")
    staging.rename(new)
    return True


def load_env_file(path: Path | None = None, skip: frozenset[str] = frozenset()) -> None:
    """Puts KEY=VALUE lines of `.env` into the environment (what is already set wins). Missing file: nothing happens.
    `skip`: names that stay out of the environment (API keys are read by `keys.KeyStore` when they are needed)."""
    for key, value in read_env_file(path or env_file()).items():
        if key not in skip:
            os.environ.setdefault(key, value)


def read_env_file(target: Path) -> dict[str, str]:
    try:
        lines = target.read_text(encoding="utf-8-sig").splitlines()
    except OSError:
        return {}
    out: dict[str, str] = {}
    for raw in lines:
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key, value = key.strip().removeprefix("export "), value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        if key and value:
            out.setdefault(key, value)
    return out


def env_file(packaged: bool = PACKAGED) -> Path:
    """The settings file. `ELLS_ENV_FILE` names another one: tests use it, and a start that could not copy the old folder."""
    override = env("ENV_FILE")
    if override:
        return Path(override)
    return (app_data_dir() if packaged else REPO_ROOT) / ".env"


def default_data_dir(packaged: bool = PACKAGED) -> Path:
    override = env("DATA_DIR")
    if override:
        return Path(override).expanduser().resolve()
    return app_data_dir() if packaged else REPO_ROOT / "data"


def default_templates_dir() -> Path:
    """Templates ship with the repository (read-only), they are not user data."""
    return REPO_ROOT / "templates"
