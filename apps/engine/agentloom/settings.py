"""User settings for the scheduler (Phase 6), kept as one JSON file under data/ (no secrets here)."""

import json
import logging
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field, ValidationError

log = logging.getLogger(__name__)

DEFAULT_MODELS = {"claude_code": "sonnet", "codex": "default", "gemini_cli": "default", "ollama": "", "mock": ""}


class Settings(BaseModel):
    # Total memory the local models may use. This PC has an Intel Arc 140V that shares system RAM and shows 16 GB
    # (WMI `AdapterRAM` wrongly says 2 GB, RESEARCH L12), so the default is what the user confirmed. An NVIDIA GPU
    # found by `nvidia-smi` overrides it.
    vram_total_mb: int = Field(default=16384, ge=0, le=4_194_304)
    vram_budget_ratio: float = Field(default=0.9, gt=0, le=1)  # local models together may use this share of the total
    max_concurrent: int = Field(default=2, ge=1, le=16)  # model calls at the same time (all runs together)
    quota_retry_minutes: int = Field(default=15, ge=1, le=240)  # health-check interval while waiting for a usage limit
    default_models: dict[str, str] = Field(default_factory=lambda: dict(DEFAULT_MODELS))  # runner -> model of a new node
    tutorial_seen: bool = False  # the first-run tutorial was finished or skipped (Phase 12)
    theme: Literal["system", "light", "dark"] = "system"  # colour set of the web screen (Phase 18)
    language: Literal["auto", "ko", "en"] = "auto"  # screen and prompt language; "auto" follows Windows (Phase 27)

    backup_keep: int = Field(default=10, ge=1, le=200)  # copies of the database kept in data/backups (Phase 21)

    helper_ai: Literal["", "claude_code", "codex", "gemini_cli", "api"] = ""  # who writes drafts and edits; "" = the first connected

    @property
    def budget_mb(self) -> int:
        return int(self.vram_total_mb * self.vram_budget_ratio)


class SettingsStore:
    """Reads and writes `data/settings.json`. A missing or broken file means the defaults (never a crash)."""

    def __init__(self, data_dir: Path):
        self.path = data_dir / "settings.json"
        self._cache: Settings | None = None

    def get(self) -> Settings:
        if self._cache is None:
            try:
                self._cache = Settings.model_validate(json.loads(self.path.read_text(encoding="utf-8")))
            except FileNotFoundError:
                self._cache = Settings()
            except (ValueError, ValidationError, OSError):
                log.warning("settings file %s is unreadable; using the defaults", self.path)
                self._cache = Settings()
        return self._cache

    def put(self, settings: Settings) -> Settings:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(settings.model_dump(), ensure_ascii=False, indent=2, sort_keys=True), encoding="utf-8")
        self._cache = settings
        return settings
