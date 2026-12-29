"""Tidying up the run history: put away, take back, delete and export (the zip itself: export.py) runs.

A run of an experiment is never handled alone (the experiment's numbers are made of all of them), a run that is still
working is left alone, and the database is copied before anything is deleted.
"""

import shutil
import sqlite3
import uuid
from contextlib import closing
from datetime import datetime
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlmodel import Session, delete, select
from starlette.background import BackgroundTask

from .export import ExportInfo, export_info, write_export
from .storage.models import ExperimentRow, ExperimentRunRow, RunRow
from .storage.runs import STOPPED


class ManageRequest(BaseModel):
    action: Literal["archive", "restore", "delete"]
    runs: list[str] = Field(default_factory=list, max_length=500)
    experiments: list[str] = Field(default_factory=list, max_length=100)
    delete_files: bool = False  # delete only: also the run's folder (node texts, checkpoints, exported data)


class ManageResult(BaseModel):
    runs: int
    experiments: int
    backup: str | None = None  # delete only: the copy of the database made first, relative to the data folder


def backup_database(data_dir: Path, keep: int) -> str:
    """Copies the database and drops the oldest copies beyond `keep` (only files this function names)."""
    folder = data_dir / "backups"
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / f"agentloom-{datetime.now():%Y%m%d-%H%M%S-%f}.db"
    with closing(sqlite3.connect(data_dir / "agentloom.db")) as source, closing(sqlite3.connect(target)) as copy:
        source.backup(copy)
    for old in sorted(folder.glob("agentloom-????????-??????-??????.db"))[:-keep]:  # the name sorts by time
        old.unlink(missing_ok=True)
    return target.relative_to(data_dir).as_posix()


def manage(s: Any, req: ManageRequest) -> ManageResult:
    """Everything is checked before anything changes: a refused request leaves all records as they were."""
    wanted = list(dict.fromkeys(req.runs))
    experiments = list(dict.fromkeys(req.experiments))
    with Session(s.engine) as db:
        linked = dict(db.exec(select(ExperimentRunRow.run_id, ExperimentRunRow.experiment_id)).all())
        for run_id in wanted:
            if db.get(RunRow, run_id) is None:
                raise HTTPException(404, "run not found")
            if run_id in linked:
                raise HTTPException(409, "실험에 묶인 실행은 따로 보관하거나 지울 수 없어요. 실험 묶음째로 해 주세요.")
        for exp_id in experiments:
            row = db.get(ExperimentRow, exp_id)
            if row is None:
                raise HTTPException(404, "experiment not found")
            if row.status in ("queued", "running"):
                raise HTTPException(409, "진행 중인 실험이에요. 멈춘 뒤에 다시 해 주세요.")
        units = [run_id for run_id, exp_id in linked.items() if exp_id in experiments]
        runs = list(dict.fromkeys(wanted + units))
        for run_id in runs:
            row = db.get(RunRow, run_id)
            if row is not None and row.status not in STOPPED:
                raise HTTPException(409, "실행 중인 기록이 있어요. 멈춘 뒤에 다시 해 주세요.")

    if req.action != "delete":
        with Session(s.engine) as db:
            for model, ids in ((RunRow, runs), (ExperimentRow, experiments)):
                for key in ids:
                    row = db.get(model, key)
                    if row is not None:
                        row.archived = req.action == "archive"
                        db.add(row)
            db.commit()
        return ManageResult(runs=len(runs), experiments=len(experiments))

    backup = backup_database(s.data_dir, s.settings.get().backup_keep) if runs or experiments else None
    with Session(s.engine) as db:
        db.exec(delete(ExperimentRunRow).where(ExperimentRunRow.experiment_id.in_(experiments)))  # type: ignore[attr-defined]
        db.commit()
    for run_id in runs:
        s.runs.delete_run(run_id, files=req.delete_files)
    with Session(s.engine) as db:
        for exp_id in experiments:
            row = db.get(ExperimentRow, exp_id)
            if row is not None:
                db.delete(row)
        db.commit()
    if req.delete_files:
        for exp_id in experiments:
            shutil.rmtree(s.data_dir / "experiments" / exp_id, ignore_errors=True)
    return ManageResult(runs=len(runs), experiments=len(experiments), backup=backup)


class GraphChoice(BaseModel):
    graphs: list[str] = Field(min_length=1, max_length=500)


class GraphUsage(BaseModel):
    """What deleting these graphs would touch."""

    run_ids: list[str]  # every run of these graphs, the archived ones included
    working: bool  # one of them is still running: the graphs cannot be deleted now
    experiments: int = 0  # experiments that go as a whole because a run of these graphs is in them
    other_runs: int = 0  # runs of other graphs inside those experiments, which go with them


class DeleteGraphs(GraphChoice):
    with_runs: bool = False
    delete_files: bool = False


def _linked(s: Any, choice: GraphChoice) -> tuple[list[str], list[str], GraphUsage]:
    """The runs handled by themselves, the experiments handled whole, and the sum of both for the question."""
    for graph_id in choice.graphs:
        if s.graphs.get(graph_id) is None:
            raise HTTPException(404, "graph not found")
    with Session(s.engine) as db:
        own = dict(db.exec(select(RunRow.id, RunRow.status).where(RunRow.graph_id.in_(choice.graphs))).all())  # type: ignore[attr-defined]
        linked = dict(db.exec(select(ExperimentRunRow.run_id, ExperimentRunRow.experiment_id)).all())
        experiments = list(dict.fromkeys(linked[r] for r in own if r in linked))
        units = [run_id for run_id, exp_id in linked.items() if exp_id in experiments]
        working = any(status not in STOPPED for status in own.values()) or any(
            row is not None and row.status in ("queued", "running") for row in (db.get(ExperimentRow, e) for e in experiments))
    usage = GraphUsage(run_ids=list(dict.fromkeys([*own, *units])), working=working, experiments=len(experiments),
                       other_runs=len([r for r in units if r not in own]))
    return [r for r in own if r not in linked], experiments, usage


def delete_graphs(s: Any, req: DeleteGraphs) -> ManageResult:
    runs, experiments, usage = _linked(s, req)
    if usage.working:
        raise HTTPException(409, "이 그래프로 돌리는 실행이 있어요. 멈춘 뒤에 지워 주세요.")
    if usage.run_ids and not req.with_runs:
        raise HTTPException(409, "실행 기록이 있는 그래프예요. 기록도 같이 지우거나 보관해 주세요.")
    if usage.run_ids:
        done = manage(s, ManageRequest.model_construct(action="delete", runs=runs, experiments=experiments, delete_files=req.delete_files))
    else:
        done = ManageResult(runs=0, experiments=0, backup=backup_database(s.data_dir, s.settings.get().backup_keep))
    for graph_id in req.graphs:
        s.graphs.hide(graph_id)  # the versions stay: a run of another graph may still open them
    return done


def add_record_routes(app: FastAPI) -> None:
    @app.post("/graphs/usage", response_model=GraphUsage)
    def graph_usage(body: GraphChoice, request: Request):
        return _linked(request.app.state.services, body)[2]

    @app.post("/graphs/delete", response_model=ManageResult)
    def remove_graphs(body: DeleteGraphs, request: Request):
        return delete_graphs(request.app.state.services, body)

    @app.post("/records/manage", response_model=ManageResult)
    def manage_records(body: ManageRequest, request: Request):
        return manage(request.app.state.services, body)

    @app.get("/runs/{run_id}/export/info", response_model=ExportInfo)
    def export_sizes(run_id: str, request: Request):
        try:
            return export_info(request.app.state.services, run_id)
        except LookupError:
            raise HTTPException(404, "run not found") from None

    @app.get("/runs/{run_id}/export")
    def export_run(run_id: str, request: Request, large: bool = False, share: bool = False):
        s = request.app.state.services
        target = s.data_dir / "tmp" / f"export-{uuid.uuid4().hex}.zip"  # models do not fit in memory
        try:
            name = write_export(s, run_id, target, large=large, share=share)
        except LookupError:
            raise HTTPException(404, "run not found") from None
        except BaseException:
            target.unlink(missing_ok=True)
            raise
        return FileResponse(target, media_type="application/zip", filename=name,
                            background=BackgroundTask(target.unlink, missing_ok=True))
