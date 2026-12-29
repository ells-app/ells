"""What the settings screen's "about" part needs: the version, and opening the data folder on this PC."""

import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Literal

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import Response
from pydantic import BaseModel

from . import __version__


class About(BaseModel):
    version: str
    data_dir: str


# Asked only when the person presses the button; nothing else in the program goes to the internet by itself.
LATEST_RELEASE = "https://api.github.com/repos/ells-app/ells/releases/latest"
RELEASES_PAGE = "https://github.com/ells-app/ells/releases"
SEMVER = re.compile(r"v?(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?")


class Update(BaseModel):
    status: Literal["newer", "latest", "offline", "refused"]
    version: str = ""
    url: str = RELEASES_PAGE


def release_of(tag: str) -> tuple[int, int, int] | None:
    """The numbers of a final release tag; None for a prerelease or anything that is not a version."""
    m = SEMVER.fullmatch(tag.strip())
    return (int(m[1]), int(m[2]), int(m[3])) if m and not m[4] else None


def check_latest(current: str, transport: httpx.BaseTransport | None = None) -> Update:
    try:
        with httpx.Client(timeout=10, transport=transport, follow_redirects=True) as client:
            res = client.get(LATEST_RELEASE, headers={"accept": "application/vnd.github+json", "user-agent": "ells"})
    except httpx.HTTPError:
        return Update(status="offline")
    if res.status_code == 404:  # no release published yet
        return Update(status="latest", version=current)
    try:
        body = res.json() if res.status_code == 200 else None
        found = release_of(str(body["tag_name"])) if body else None
    except (ValueError, KeyError, TypeError):
        return Update(status="refused")
    if body is None:
        return Update(status="refused")
    if found is None or body.get("draft") or body.get("prerelease") or found <= (release_of(current) or (0, 0, 0)):
        return Update(status="latest", version=current)
    page = str(body.get("html_url") or "")
    return Update(status="newer", version=".".join(map(str, found)),
                  url=page if page.startswith(RELEASES_PAGE + "/") else RELEASES_PAGE)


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

    @app.post("/about/check-update", response_model=Update)
    def check_update(request: Request):
        return check_latest(__version__, getattr(request.app.state, "update_transport", None))

    @app.post("/about/open-data-folder", status_code=204, response_class=Response)
    def open_data_folder(request: Request):
        open_folder(request.app.state.data_dir)
