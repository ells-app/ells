# PyInstaller: the engine, its templates and the exported web pages in one folder (scripts/build-desktop.mjs).
# A folder, not a single file: a single file unpacks itself at every start and runs as two processes.
from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files, collect_submodules, copy_metadata

root = Path(SPECPATH).parents[1]
package = root / "apps" / "engine" / "agentloom"

datas = [(str(root / "templates"), "templates"), (str(root / "apps" / "web" / "out"), "web")]
# messages.py reads the Korean sentences out of the sources, and scicheck_bridge.py is run by another Python.
datas += [(str(f), str(Path("agentloom") / f.relative_to(package).parent)) for f in package.rglob("*.py")]
# litellm's proxy server (its web pages included) is not used: the engine only calls models.
datas += [d for d in collect_data_files("litellm") if "litellm/proxy/" not in d[0].replace("\\", "/")] + copy_metadata("litellm")

hidden = collect_submodules("agentloom") + collect_submodules("uvicorn")
hidden += collect_submodules("litellm", filter=lambda name: not name.startswith("litellm.proxy"))
hidden += ["tiktoken_ext", "tiktoken_ext.openai_public"]

a = Analysis(
    [str(Path(SPECPATH) / "engine_entry.py")],
    pathex=[str(root / "apps" / "engine")],
    datas=datas,
    hiddenimports=hidden,
    # cloud SDKs and a download accelerator that no runner uses
    excludes=["tkinter", "pytest", "PyInstaller", "boto3", "botocore", "s3transfer", "hf_xet"],
)
pyz = PYZ(a.pure)
exe = EXE(pyz, a.scripts, exclude_binaries=True, name="ells-engine", console=True, upx=False)
COLLECT(exe, a.binaries, a.datas, name="ells-engine", upx=False)
