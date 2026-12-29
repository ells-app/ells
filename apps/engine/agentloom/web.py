"""The server both ways of running use: the API under /api and, in the installed app, the exported web pages beside it."""

import mimetypes
import re
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import RedirectResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.staticfiles import StaticFiles

API_PREFIX = "/api"
# `/runs/<id>` was the address of a record before it moved into the query (apps/web/src/lib/routes.ts).
OLD_ADDRESS = re.compile(r"^(runs|experiments)/(?!view$|new$)([^/.]+)/?$")


class Pages(StaticFiles):
    """A Next.js static export: `/editor` is `editor.html`, anything unknown is `404.html`."""

    async def get_response(self, path: str, scope):
        path = path.replace("\\", "/")
        old = OLD_ADDRESS.match(path)
        if old:
            return RedirectResponse(f"/{old[1]}/view?id={old[2]}")
        names = ["index.html"] if path in (".", "") else [path, f"{path}.html"]
        for name in names:
            try:
                response = await super().get_response(name, scope)
            except StarletteHTTPException as exc:
                if exc.status_code != 404:
                    raise
                continue
            if response.status_code != 404:
                break
        else:
            response = await super().get_response("404.html", scope)
            response.status_code = 404
        if response.headers.get("content-type", "").startswith("text/html"):
            response.headers["cache-control"] = "no-cache"  # an updated app must not show the pages of the old one
        return response


def serve(api: FastAPI, web_dir: Path | None = None) -> FastAPI:
    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        async with api.router.lifespan_context(api):  # a mounted app's own lifespan is not run for it
            yield

    root = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    # A page elsewhere cannot reach the engine by pointing its own host name at 127.0.0.1.
    root.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])
    root.state.api = api
    root.mount(API_PREFIX, api)
    if web_dir is not None:
        mimetypes.add_type("text/javascript", ".js")  # the Windows registry may say text/plain
        mimetypes.add_type("text/css", ".css")
        mimetypes.add_type("image/svg+xml", ".svg")
        root.mount("/", Pages(directory=web_dir))
    return root
