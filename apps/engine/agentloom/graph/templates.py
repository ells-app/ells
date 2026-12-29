"""Built-in graph templates: plain graph JSON files in <repo>/templates (same format as export)."""

import json
from pathlib import Path

from pydantic import ValidationError

from ..i18n import language
from ..training.presets import SCICHECK_ROOT, project_root
from .schema import GraphBody, TemplateInfo


# Which tab of the start screen an example belongs to (Phase 20). Anything else is a training example.
CATEGORY = {
    "research-report-review": "research", "research-paper-summary": "research", "study-quiz": "study",
    "writing-polish": "writing", "work-minutes": "work", "dev-code-review": "dev", "coding-team": "dev", "blank": "",
}


def list_templates(directory: Path) -> list[TemplateInfo]:
    out: list[TemplateInfo] = []
    if language() == "en":
        directory = directory / "en"
    if not directory.is_dir():
        return out
    for path in sorted(directory.glob("*.json")):
        try:
            body = GraphBody.model_validate(json.loads(path.read_text(encoding="utf-8")))
        except (OSError, ValueError, ValidationError):
            continue  # a broken template must not take the whole list down
        out.append(
            TemplateInfo(
                id=path.stem, name=body.name, node_count=len(body.nodes), edge_count=len(body.edges), graph=body,
                category=CATEGORY.get(path.stem, "training"),
                project_missing=path.stem.startswith("scicheck-") and not project_root(SCICHECK_ROOT).is_dir(),
            )
        )
    # "blank" first, the rest alphabetical
    out.sort(key=lambda t: (t.id != "blank", t.id))
    return out
