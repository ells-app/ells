"""Run the Windows uninstaller hook for real, against a temporary folder.

The hook (apps/desktop/src-tauri/windows/hooks.nsh) is compiled into a tiny
silent program with NSIS. Skipped where NSIS is not installed: it arrives with
the first `npm run build:desktop`.
"""

import os
import shutil
import subprocess
from pathlib import Path

import pytest

HOOKS = Path(__file__).parents[2] / "desktop" / "src-tauri" / "windows" / "hooks.nsh"


def find_makensis() -> str | None:
    local = os.environ.get("LOCALAPPDATA", "")
    # The folder is "NSIS" or carries a version ("NSIS-3.13") depending on the CLI.
    bundled = sorted(Path(local).glob("tauri/NSIS*/makensis.exe")) if local else []
    return str(bundled[-1]) if bundled else shutil.which("makensis")


def run_hook(makensis: str, tmp_path: Path, *, checkbox: str, update: str) -> tuple[Path, Path]:
    data = tmp_path / "data"
    (data / "runs").mkdir(parents=True)
    (data / "runs" / "result.md").write_text("result", encoding="utf-8")
    (data / "agentloom.db").write_bytes(b"db")
    shortcut = tmp_path / "ells.lnk"
    shortcut.write_bytes(b"lnk")

    program = tmp_path / "hook.exe"
    script = tmp_path / "hook.nsi"
    script.write_text(
        "\n".join(
            [
                "Unicode true",
                "RequestExecutionLevel user",
                "SilentInstall silent",
                f'OutFile "{program}"',
                "!include LogicLib.nsh",
                "Var UpdateMode",
                "Var DeleteAppDataCheckboxState",
                f'!define ELLS_DATA_DIR "{data}"',
                f'!define ELLS_SHORTCUT "{shortcut}"',
                f'!include "{HOOKS}"',
                "Section",
                f'  StrCpy $UpdateMode "{update}"',
                f'  StrCpy $DeleteAppDataCheckboxState "{checkbox}"',
                "  !insertmacro NSIS_HOOK_POSTUNINSTALL",
                "SectionEnd",
            ]
        ),
        encoding="utf-8-sig",
    )
    built = subprocess.run([makensis, "/V2", str(script)], capture_output=True, timeout=120)
    assert program.is_file(), built.stdout.decode(errors="replace")
    subprocess.run([str(program)], check=True, timeout=60)
    return data, shortcut


@pytest.fixture
def makensis() -> str:
    found = find_makensis()
    if os.name != "nt" or not found:
        pytest.skip("NSIS is not installed")
    return found


# "" is what a silent (/S) uninstall leaves in the variable: no page was shown.
@pytest.mark.parametrize("checkbox", ["", "0"])
def test_data_stays_unless_the_box_is_checked(makensis: str, tmp_path: Path, checkbox: str):
    data, shortcut = run_hook(makensis, tmp_path, checkbox=checkbox, update="")
    assert (data / "agentloom.db").is_file()
    assert (data / "runs" / "result.md").is_file()
    assert not shortcut.exists()


def test_data_goes_when_the_box_is_checked(makensis: str, tmp_path: Path):
    data, shortcut = run_hook(makensis, tmp_path, checkbox="1", update="")
    assert not data.exists()
    assert not shortcut.exists()


def test_an_update_deletes_nothing(makensis: str, tmp_path: Path):
    data, shortcut = run_hook(makensis, tmp_path, checkbox="1", update="1")
    assert (data / "agentloom.db").is_file()
    assert shortcut.exists()
