"""The tests themselves must not point at this PC's data or settings (see conftest.py)."""

from conftest import REAL_APPDATA

from agentloom import paths
from agentloom.keys import env_files


def test_tests_never_point_at_this_pcs_data_or_env_files():
    real = [
        REAL_APPDATA / "ells", REAL_APPDATA / "AgentLoom",
        paths.REPO_ROOT / "data", paths.REPO_ROOT / ".env", paths.REPO_ROOT / "apps" / "engine" / ".env",
    ]
    used = [
        paths.default_data_dir(), paths.default_data_dir(packaged=True), paths.app_data_dir(), paths.old_app_data_dir(),
        paths.env_file(), paths.env_file(packaged=True), *env_files(),
    ]
    assert not [(u, r) for u in used for r in real if u == r or r in u.parents]
