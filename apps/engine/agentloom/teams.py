"""Phase 20 endpoints: putting things in, getting documents out, "my tools" and measuring a team."""

import asyncio
import io
import json
import uuid
import zipfile
from datetime import datetime, timezone
from urllib.parse import quote

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from . import documents
from .experiments.compare import (
    CompareCreate,
    CompareDetail,
    CompareNotFound,
    CompareRefused,
    PickAnswer,
    PickRequest,
    PickView,
    Rubric,
    RubricRequest,
)
from .graph.schema import GraphRecord
from .helper import pick_helper
from .runners.base import RunnerError
from .services import Services


class Upload(BaseModel):
    path: str = ""  # under the data folder; empty when no words could be read
    name: str
    chars: int = 0
    error: str | None = None


class Document(BaseModel):
    item_index: int
    label: str = ""
    title: str
    text: str


class Tool(BaseModel):
    graph_id: str
    name: str = Field(min_length=1, max_length=200)
    created_at: str = ""


class ToolSave(BaseModel):
    name: str = Field(min_length=1, max_length=200)


def add_team_routes(app: FastAPI) -> None:
    def svc(request: Request) -> Services:
        return request.app.state.services

    # ------------------------------------------------------------------ putting in

    @app.post("/uploads", response_model=Upload, status_code=201)
    async def upload(name: str, request: Request):
        """The file's bytes as the body. Kept under data/uploads; a file without readable words is not kept."""
        data = bytearray()
        async for chunk in request.stream():
            data += chunk
            if len(data) > documents.MAX_BYTES:
                raise HTTPException(413, "file too large")
        safe = documents.safe_name(name)
        folder = request.app.state.data_dir / "uploads" / uuid.uuid4().hex[:12]
        folder.mkdir(parents=True)
        target = folder / safe
        target.write_bytes(bytes(data))
        try:
            text = await asyncio.to_thread(documents.extract_text, target)
        except documents.Unreadable as exc:
            target.unlink()
            folder.rmdir()
            return Upload(name=safe, error=str(exc))
        return Upload(path=f"uploads/{folder.name}/{safe}", name=safe, chars=len(text))

    # ------------------------------------------------------------------ getting out

    def results(s: Services, run_id: str) -> list[Document]:
        summary = s.runs.get_summary(run_id)
        if summary is None:
            raise HTTPException(404, "run not found")
        graph = s.graphs.get(summary.graph_id, summary.graph_version)
        sinks = {n.id: n for n in graph.nodes if n.type == "output"} if graph else {}
        labels = {i.item_index: i.label for i in s.runs.list_items(run_id)}
        latest = {}  # a loop may pass the output node again: the last pass is the result
        for record in s.runs.list_node_runs(run_id):
            if record.node_id in sinks and record.status == "completed":
                latest[(record.item_index, record.node_id)] = record
        return [Document(item_index=i, label=labels.get(i, ""), title=sinks[nid].config.title or graph.name, text=r.output_text or "")
                for (i, nid), r in sorted(latest.items(), key=lambda kv: kv[0])]

    @app.get("/runs/{run_id}/documents", response_model=list[Document])
    def run_documents(run_id: str, request: Request):
        return results(svc(request), run_id)

    @app.get("/runs/{run_id}/download")
    def download(run_id: str, request: Request, format: str = "md", item: int | None = None):
        """One document as md or docx; several (no `item`) as one zip."""
        if format not in ("md", "docx"):
            raise HTTPException(422, "unknown format")
        found = [d for d in results(svc(request), run_id) if item is None or d.item_index == item]
        if not found:
            raise HTTPException(404, "no document")

        def content(d: Document) -> bytes:
            return documents.to_docx(d.title, d.text) if format == "docx" else documents.to_markdown(d.title, d.text).encode("utf-8-sig")

        def file_name(d: Document) -> str:
            return documents.safe_name(f"{d.title} - {d.label}" if d.label else d.title)[:80]

        if len(found) == 1:
            name, body = f"{file_name(found[0])}.{format}", content(found[0])
            media = "text/markdown" if format == "md" else "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        else:
            out = io.BytesIO()
            with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
                for n, d in enumerate(found, start=1):
                    archive.writestr(f"{n:02d} {file_name(d)}.{format}", content(d))
            name, body, media = f"{documents.safe_name(found[0].title)}.zip", out.getvalue(), "application/zip"
        return Response(body, media_type=media, headers={"Content-Disposition": f"attachment; filename*=UTF-8''{quote(name)}"})

    # ------------------------------------------------------------------ my tools (this PC only)

    def load_tools(request: Request) -> list[Tool]:
        try:
            raw = (request.app.state.data_dir / "tools.json").read_text(encoding="utf-8")
            return [Tool(**t) for t in json.loads(raw)]
        except (OSError, ValueError, TypeError):
            return []

    def save_tools(request: Request, tools: list[Tool]) -> None:
        text = json.dumps([t.model_dump() for t in tools], ensure_ascii=False, indent=2)
        (request.app.state.data_dir / "tools.json").write_text(text, encoding="utf-8")

    @app.get("/tools", response_model=list[Tool])
    def list_tools(request: Request):
        alive = {g.id for g in svc(request).graphs.list()}  # a deleted graph takes its tool with it
        return [t for t in load_tools(request) if t.graph_id in alive]

    @app.put("/tools/{graph_id}", response_model=Tool)
    def save_tool(graph_id: str, body: ToolSave, request: Request):
        if svc(request).graphs.get(graph_id) is None:
            raise HTTPException(404, "graph not found")
        tools = load_tools(request)
        old = next((t for t in tools if t.graph_id == graph_id), None)
        tool = Tool(graph_id=graph_id, name=body.name, created_at=old.created_at if old else datetime.now(timezone.utc).isoformat())
        save_tools(request, [t for t in tools if t.graph_id != graph_id] + [tool])
        return tool

    @app.delete("/tools/{graph_id}", status_code=204, response_class=Response)
    def remove_tool(graph_id: str, request: Request):
        save_tools(request, [t for t in load_tools(request) if t.graph_id != graph_id])

    # ------------------------------------------------------------------ measuring

    def call(fn, *args):
        try:
            return fn(*args)
        except CompareNotFound:
            raise HTTPException(404, "not found") from None
        except CompareRefused as exc:
            raise HTTPException(422, str(exc)) from None

    @app.put("/graphs/{graph_id}/rubric", response_model=GraphRecord, response_model_exclude_none=True)
    def save_rubric(graph_id: str, body: Rubric, request: Request):
        graphs = svc(request).graphs
        rec = graphs.get(graph_id)
        if rec is None:
            raise HTTPException(404, "graph not found")
        return graphs.set_rubric(graph_id, body.rubric)

    @app.post("/compare/rubric", response_model=Rubric)
    async def suggest_rubric(body: RubricRequest, request: Request):
        """One recorded call to the helper AI."""
        s = svc(request)
        runner, model = body.runner, body.model
        if runner is None:
            found = await pick_helper(s.settings.get(), s.registry)
            if not found.ready:
                raise HTTPException(409, "no helper ai")
            runner, model = found.runner, found.model
        try:
            return Rubric(rubric=await s.compare.suggest_rubric(body, runner, model))
        except CompareNotFound:
            raise HTTPException(404, "not found") from None
        except RunnerError as exc:
            raise HTTPException(502, exc.message) from None

    @app.post("/compare", response_model=CompareDetail, status_code=201)
    async def create_compare(body: CompareCreate, request: Request):
        s = svc(request)
        return s.compare.detail(call(s.compare.create, body))

    @app.get("/compare/{cid}", response_model=CompareDetail)
    async def get_compare(cid: str, request: Request):
        return call(svc(request).compare.detail, cid)

    @app.post("/compare/{cid}/judge", response_model=CompareDetail)
    async def rejudge(cid: str, body: Rubric, request: Request):
        s = svc(request)
        if not body.rubric:
            raise HTTPException(422, "empty rubric")
        call(s.compare.rejudge, cid, body.rubric)
        return s.compare.detail(cid)

    @app.get("/compare/{cid}/pick", response_model=PickView)
    async def next_pick(cid: str, request: Request):
        return call(svc(request).compare.next_pick, cid)

    @app.post("/compare/{cid}/pick", response_model=PickAnswer)
    async def pick(cid: str, body: PickRequest, request: Request):
        return call(svc(request).compare.pick, cid, body)
