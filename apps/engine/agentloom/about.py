"""What the settings screen's "about" part needs: the version, and opening the data folder on this PC."""

import os
import subprocess
import sys
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import Response
from pydantic import BaseModel

from . import __version__


class About(BaseModel):
    version: str
    data_dir: str


def open_folder(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True)
    if sys.platform == "win32":
        os.startfile(path)  # noqa: S606 - our own data folder, in the file manager
    else:
        subprocess.Popen(["open" if sys.platform == "darwin" else "xdg-open", str(path)])  # noqa: S603


def add_about_routes(app: FastAPI) -> None:
    @app.get("/about", response_model=About)
    def about(request: Request):
        return About(version=__version__, data_dir=str(request.app.state.data_dir))

    @app.post("/about/open-data-folder", status_code=204, response_class=Response)
    def open_data_folder(request: Request):
        open_folder(request.app.state.data_dir)
