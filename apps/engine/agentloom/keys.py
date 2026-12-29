"""API keys: kept in `.env` files only, never in the database, a log or an answer.

The api runner reads them through `KeyStore` at the moment of a call. They are deliberately NOT put into the process
environment, so programs the engine starts (claude, training scripts) do not inherit them: a key saved for the `api`
runner must not silently switch Claude Code from the subscription to paid API billing.
"""

import os
from collections.abc import Iterator, Mapping
from pathlib import Path

from .paths import PACKAGED, REPO_ROOT, env, env_file, read_env_file

# provider -> environment variables that may hold its key; the first name is the one written
PROVIDERS: dict[str, tuple[str, ...]] = {
    "anthropic": ("ANTHROPIC_API_KEY",),
    "openai": ("OPENAI_API_KEY",),
    "gemini": ("GEMINI_API_KEY", "GOOGLE_API_KEY"),
}
KEY_NAMES = frozenset(name for names in PROVIDERS.values() for name in names)


def env_files() -> list[Path]:
    """Where keys are looked for; the first one is where they are saved."""
    override = env("ENV_FILE")
    if override:
        return [Path(override)]
    if PACKAGED:
        return [env_file()]
    return [REPO_ROOT / "apps" / "engine" / ".env", REPO_ROOT / ".env"]


class KeyStore(Mapping[str, str]):
    """The keys as a read-only mapping: what the system environment already has wins over the files. Read every time."""

    def __init__(self, files: list[Path] | None = None):
        self._files = files

    @property
    def files(self) -> list[Path]:
        return self._files if self._files is not None else env_files()

    def _values(self) -> dict[str, str]:
        out: dict[str, str] = {}
        for file in reversed(self.files):
            out.update({k: v for k, v in read_env_file(file).items() if k in KEY_NAMES})
        out.update({k: os.environ[k] for k in KEY_NAMES if os.environ.get(k, "").strip()})
        return out

    def __getitem__(self, name: str) -> str:
        return self._values()[name]

    def __iter__(self) -> Iterator[str]:
        return iter(self._values())

    def __len__(self) -> int:
        return len(self._values())

    def describe(self, provider: str) -> dict[str, object]:
        """Whether there is a key, its last four characters, and whether it comes from a file (removable) or the system."""
        values = self._values()
        for name in PROVIDERS[provider]:
            if values.get(name, "").strip():
                return {"provider": provider, "set": True, "last4": values[name].strip()[-4:],
                        "source": "system" if os.environ.get(name, "").strip() else "file"}
        return {"provider": provider, "set": False, "last4": None, "source": None}

    def save(self, provider: str, key: str) -> None:
        self._rewrite(self.files[0], PROVIDERS[provider], f"{PROVIDERS[provider][0]}={key}")

    def remove(self, provider: str) -> None:
        for file in self.files:
            if file.is_file():
                self._rewrite(file, PROVIDERS[provider], None)

    @staticmethod
    def _rewrite(file: Path, names: tuple[str, ...], line: str | None) -> None:
        try:
            lines = file.read_text(encoding="utf-8-sig").splitlines()
        except FileNotFoundError:
            lines = []
        kept = [raw for raw in lines if raw.partition("=")[0].strip().removeprefix("export ") not in names]
        if line:
            kept.append(line)
        file.parent.mkdir(parents=True, exist_ok=True)
        temp = file.with_name(file.name + ".tmp.env")
        temp.write_text("".join(f"{raw}\n" for raw in kept), encoding="utf-8")
        temp.replace(file)


def ensure_ignored(root: Path = REPO_ROOT) -> None:
    """A saved key must never reach git: `.gitignore` has to name `.env` before anything is written."""
    if PACKAGED:  # the key goes to %APPDATA%, which is no repository
        return
    ignore = root / ".gitignore"
    try:
        text = ignore.read_text(encoding="utf-8")
    except FileNotFoundError:
        text = ""
    if ".env" not in [line.strip() for line in text.splitlines()]:
        ignore.write_text(text + ("" if not text or text.endswith("\n") else "\n") + ".env\n", encoding="utf-8")
