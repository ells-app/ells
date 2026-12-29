"""The language in force: what the screens, the examples and the prompts are written in (Phase 27).

The choice is kept in the settings; "auto" follows the Windows display language: Korean for a Korean Windows,
English for every other one. ELLS_LANG=ko|en wins over both (tests and tools).
"""

import ctypes
import os
from collections.abc import Callable
from typing import Literal

Lang = Literal["ko", "en"]

_choice: Callable[[], str] = lambda: "auto"


def system_language() -> Lang:
    try:
        primary = ctypes.windll.kernel32.GetUserDefaultUILanguage() & 0x3FF
    except (AttributeError, OSError):  # not Windows
        return "ko" if os.environ.get("LANG", "").lower().startswith("ko") else "en"
    return "ko" if primary == 0x12 else "en"


def use_choice(source: Callable[[], str]) -> None:
    """The app says where the saved choice is read from."""
    global _choice
    _choice = source


def language() -> Lang:
    forced = os.environ.get("ELLS_LANG", "")
    if forced in ("ko", "en"):
        return forced
    chosen = _choice()
    return chosen if chosen in ("ko", "en") else system_language()


def pick(ko: str, en: str) -> str:
    """One of two texts written side by side."""
    return en if language() == "en" else ko
