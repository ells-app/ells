"""Where the training commands live. The `scicheck-qlora` preset points at the scicheck-distill project folder chosen
on the connections screen (read and run only: nothing in that folder is written by ells except what its own scripts cache, see the
decision log) and follows its settings (`config/config.yaml`, `training:`)."""

from dataclasses import dataclass, field
from pathlib import Path

from ..graph.schema import TrainConfig

# Nothing until a folder is chosen on the connections screen: a relative name that is not a folder anywhere.
SCICHECK_ROOT = Path("no-project-folder-set")
OFFLINE_ENV = {"HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1"}
SCICHECK_VCVARS = "C:/Program Files (x86)/Microsoft Visual Studio/2022/BuildTools/VC/Auxiliary/Build/vcvars64.bat"

_chosen = {"project": "", "python": ""}  # what was picked on the connections screen


def set_paths(project: str, python: str) -> None:
    _chosen.update(project=project.strip(), python=python.strip())


def project_root(default: Path | None = None) -> Path:
    return Path(_chosen["project"]) if _chosen["project"] else default or SCICHECK_ROOT


def train_python(root: Path) -> str:
    return _chosen["python"] or str(root / ".venv-train290" / "Scripts" / "python.exe")


@dataclass
class ResolvedTrain:
    python: str
    train_script: str
    convert_script: str
    config_file: str
    workdir: Path | None
    vcvars: str = ""
    ze_path: str = ""
    hf_home: str = ""
    env: dict[str, str] = field(default_factory=dict)


def _pick(value: str, default: str) -> str:
    return value.strip() or default


def _abs(value: str, base: Path | None) -> str:
    """A relative path is relative to the command's working folder."""
    if not value:
        return value
    p = Path(value)
    return str(p if p.is_absolute() or base is None else base / p)


def resolve_train(cfg: TrainConfig) -> ResolvedTrain:
    if cfg.preset == "scicheck-qlora":
        root = Path(cfg.workdir.strip()) if cfg.workdir.strip() else project_root()
        r = ResolvedTrain(
            python=_pick(cfg.python, train_python(root)),
            train_script=_pick(cfg.train_script, str(root / "train" / "train_sft.py")),
            convert_script=_pick(cfg.convert_script, str(root / "train" / "export_adapter.py")),
            config_file=_pick(cfg.config_file, str(root / "config" / "config.yaml")),
            workdir=root,
            vcvars=_pick(cfg.vcvars, SCICHECK_VCVARS),
            ze_path=_pick(cfg.ze_path, str(root / "tools" / "level-zero" / "sdk")),
            hf_home=_pick(cfg.hf_home, str(root / "models" / "hf_cache")),
            # no __pycache__ in scicheck's folder, and nothing fetched into its model cache: a missing file fails the step
            env={"PYTHONUTF8": "1", "PYTHONDONTWRITEBYTECODE": "1", **OFFLINE_ENV, **cfg.env},
        )
    else:
        root = Path(cfg.workdir.strip()) if cfg.workdir.strip() else None
        r = ResolvedTrain(
            python=cfg.python.strip(), train_script=cfg.train_script.strip(), convert_script=cfg.convert_script.strip(),
            config_file=cfg.config_file.strip(), workdir=root, vcvars=cfg.vcvars.strip(), ze_path=cfg.ze_path.strip(),
            hf_home=cfg.hf_home.strip(), env={"PYTHONUTF8": "1", **cfg.env},
        )
    r.train_script = _abs(r.train_script, r.workdir)
    r.convert_script = _abs(r.convert_script, r.workdir)
    r.config_file = _abs(r.config_file, r.workdir)
    return r
