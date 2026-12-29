"""Natural-language editing (Phase 7d): one model call that turns a sentence into a patch, and the preview of it.

The call is not a node of a run, so it is recorded under `data/edits/` instead (prompt, raw answer, tokens, cost,
the patch and why it was refused): a model call without a record is not allowed (RESEARCH L3).
"""

import json
import time
import uuid
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, Field

from ..graph.schema import GraphBody
from ..runners.base import RunnerError, RunnerInput, RunnerRegistry
from ..runners.json_output import extract_first_json_object
from .patch import PATCH_SCHEMA, SYSTEM, GraphPatch, PatchDiff, apply_patch, build_prompt, parse_patch

MAX_INSTRUCTION = 2000


class EditProposeRequest(BaseModel):
    instruction: str = Field(min_length=1, max_length=MAX_INSTRUCTION)
    graph: GraphBody  # the graph as it is on the canvas (it may be unsaved)
    runner: Literal["claude_code", "codex", "gemini_cli", "ollama", "api", "mock"] | None = None  # None = the helper AI
    model: str = ""


class EditApplyRequest(BaseModel):
    graph: GraphBody
    patch: GraphPatch


class EditPreview(BaseModel):
    """A checked patch: `ok` means `graph` is the result and can replace the canvas; otherwise `errors` say why not."""

    ok: bool
    edit_id: str = ""
    summary: str = ""
    title: str = ""
    errors: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    patch: GraphPatch | None = None
    graph: GraphBody | None = None
    diff: PatchDiff = Field(default_factory=PatchDiff)
    cost_usd: float | None = None


class EditService:
    def __init__(self, registry: RunnerRegistry, data_dir: Path):
        self.registry = registry
        self.dir = data_dir / "edits"

    def apply(self, req: EditApplyRequest) -> EditPreview:
        out = apply_patch(req.graph, req.patch)
        return EditPreview(ok=out.ok, summary=req.patch.summary, errors=out.errors, warnings=out.warnings, patch=req.patch,
                           graph=out.graph, diff=out.diff)

    async def propose(self, req: EditProposeRequest) -> EditPreview:
        edit_id = f"ed_{uuid.uuid4().hex[:10]}"
        prompt = build_prompt(req.instruction, req.graph)
        record: dict[str, Any] = {"id": edit_id, "instruction": req.instruction, "runner": req.runner, "model": req.model,
                                  "system": SYSTEM, "prompt": prompt}
        started = time.monotonic()

        def finish(preview: EditPreview) -> EditPreview:
            record.update(ok=preview.ok, errors=preview.errors, patch=preview.patch.model_dump(mode="json") if preview.patch else None,
                          duration_ms=int((time.monotonic() - started) * 1000))
            self._write(edit_id, record)
            preview.edit_id = edit_id
            return preview

        try:
            runner = self.registry.get(req.runner or "claude_code")
            workdir = self.dir / edit_id
            workdir.mkdir(parents=True, exist_ok=True)
            out = await runner.run(RunnerInput(model=req.model, system=SYSTEM, prompt=prompt, output_format="json",
                                               output_schema=PATCH_SCHEMA, workdir=workdir, timeout_s=300))
        except RunnerError as exc:
            record["error"] = str(exc)
            return finish(EditPreview(ok=False, errors=[f"모델을 부르지 못했습니다: {exc.message}"]))
        record.update(raw_text=out.text, tokens_in=out.usage.input_tokens, tokens_out=out.usage.output_tokens, cost_usd=out.usage.cost_usd,
                      attempts=out.attempts, retry_reasons=out.retry_reasons)

        data = out.json_ if out.json_ is not None else extract_first_json_object(out.text)
        patch, why = parse_patch(data) if data is not None else (None, "응답에서 JSON 을 찾지 못했습니다.")
        if patch is None:
            return finish(EditPreview(ok=False, errors=[why], cost_usd=out.usage.cost_usd))
        res = apply_patch(req.graph, patch)
        errors = list(res.errors) or ([] if res.ok else ["패치를 적용할 수 없습니다."])
        return finish(EditPreview(ok=res.ok, summary=patch.summary, title=patch.title, errors=errors, warnings=res.warnings, patch=patch, graph=res.graph,
                                  diff=res.diff, cost_usd=out.usage.cost_usd))

    def _write(self, edit_id: str, record: dict[str, Any]) -> None:
        self.dir.mkdir(parents=True, exist_ok=True)
        (self.dir / f"{edit_id}.json").write_text(json.dumps(record, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
