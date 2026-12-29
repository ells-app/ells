"""A run as a folder to take away (the "결과 내보내기" zip).

    요약.md      what happened, for a person
    결과/        training data, evaluation results, result documents, what each station got and answered
    로그/        one log per station, and the log files the training programs wrote
    모델/        the trained adapter and GGUF (over 100 MB only when asked for)
    run.json     the record as the API gives it, with file paths turned into paths inside the zip

The Korean here is file content, not screen messages (this file is left out of the message catalog).
"""

import json
import re
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any

from pydantic import BaseModel

from . import documents
from .i18n import pick

LARGE = 100 * 1024 * 1024
TEXT_SUFFIXES = {".json", ".jsonl", ".md", ".txt", ".log", ".csv", ".jinja", ".yaml", ".yml", ""}
# An absolute Windows path, also as it is escaped inside JSON text. Folder names may hold spaces; the last part stops at one.
PATH = re.compile(r'(?<![A-Za-z])[A-Za-z]:(?:\\+|/)(?:[^\\/:*?"<>|\r\n·]+(?:\\+|/))*[^\\/:*?"<>|\r\n\s,;·()\[\]{}]*')
COST_FIELD = re.compile(r'(\\*")[A-Za-z_]*cost[A-Za-z_]*\\*"\s*:\s*(?:[-0-9.eE+]+|null)\s*,?\s*', re.IGNORECASE)
MONEY = re.compile(r"\$\s?\d+(?:\.\d+)?")


class ExportInfo(BaseModel):
    """What the export dialog shows before the zip is made. Sizes are of the files before compression."""

    bytes: int
    large_bytes: int
    large_files: list[str]


class Entry:
    """One file of the zip: either text made here or a file on disk."""

    def __init__(self, name: str, *, text: str | None = None, data: bytes | None = None, path: Path | None = None, large: bool = False):
        self.name, self.text, self.data, self.path, self.large = name, text, data, path, large

    @property
    def size(self) -> int:
        if self.path is not None:
            return self.path.stat().st_size
        return len(self.data) if self.data is not None else len((self.text or "").encode("utf-8"))


def _files(folder: Path, pattern: str = "**/*") -> list[Path]:
    return sorted(f for f in folder.glob(pattern) if f.is_file()) if folder.is_dir() else []


def _one_line(text: str, limit: int = 120) -> str:
    line = next((x.strip() for x in text.splitlines() if x.strip()), "")
    line = line.lstrip("#>*- ").replace("**", "")
    return line if len(line) <= limit else line[: limit - 1] + "…"


def _took(start: datetime, end: datetime | None) -> str:
    if end is None:
        return pick("아직 끝나지 않음", "not finished yet")
    seconds = max(1, round((end - start).total_seconds()))
    hours, rest = divmod(seconds, 3600)
    minutes, seconds = divmod(rest, 60)
    units = pick(("시간", "분", "초"), (" h", " min", " s"))
    parts = [f"{n}{unit}" if n else "" for n, unit in zip((hours, minutes, 0 if hours else seconds), units)]
    return " ".join(p for p in parts if p)


STATUS = {"completed": ("완료", "Done"), "failed": ("실패", "Failed"), "cancelled": ("취소", "Cancelled"), "running": ("실행 중", "Running"),
          "paused": ("일시정지", "Paused"), "paused_budget": ("예산 초과로 일시정지", "Paused at the budget limit"),
          "interrupted": ("중단", "Interrupted"), "queued": ("대기", "Waiting"), "waiting_human": ("사람 확인 대기", "Needs approval"),
          "waiting_quota": ("사용량 한도 대기", "Waiting for limit"), "skipped": ("건너뜀", "Skipped")}


def _status(status: str) -> str:
    return pick(*STATUS[status]) if status in STATUS else status


def _folders() -> tuple[str, str, str]:
    """The names of the results, logs and models folders inside the zip."""
    return pick(("결과", "로그", "모델"), ("results", "logs", "models"))


class Export:
    def __init__(self, s: Any, run_id: str):
        self.s = s
        self.detail = s.runs.get_detail(run_id)
        if self.detail is None:
            raise LookupError(run_id)
        self.folder: Path = s.runs.run_dir(run_id)
        self.graph = s.graphs.get(self.detail.graph_id, self.detail.graph_version)
        self.nodes = {n.id: n for n in self.graph.nodes} if self.graph else {}
        self.title = self.detail.name or self.detail.graph_name or run_id
        # stations in the order they first ran
        self.records: dict[str, list[Any]] = {}
        for record in sorted(self.detail.node_runs, key=lambda r: r.id):
            self.records.setdefault(record.node_id, []).append(record)

    def station(self, node_id: str) -> str:
        node = self.nodes.get(node_id)
        number = list(self.records).index(node_id) + 1
        return f"{number:02d} {documents.safe_name((node.label if node else '') or node_id)[:40]}"

    def result_of(self, kind: str) -> dict[str, Any] | None:
        """The JSON the last completed station of this type left."""
        for node_id, records in self.records.items():
            node = self.nodes.get(node_id)
            if node and node.type == kind:
                for record in reversed(records):
                    if record.status == "completed" and isinstance(record.output_json, dict):
                        return record.output_json
        return None

    # ------------------------------------------------------------------ summary

    def verdict(self) -> list[str]:
        promote = self.result_of("promote")
        if promote and isinstance(promote.get("promote"), bool):
            head = (pick("승격", "Promoted") if promote["promote"] else pick("미승격", "Not promoted")) + f": {promote.get('model', '')}"
            return [head, *(f"- {reason}" for reason in promote.get("reasons") or [])]
        for file in _files(self.s.data_dir / "compare", "c_*.json"):
            state = json.loads(file.read_text(encoding="utf-8"))
            if self.detail.id in (state.get("run_a"), state.get("run_b"), state.get("judge_run")):
                got = self.s.compare.detail(state["id"])
                if got.winner is None:
                    continue
                number = 1 if got.winner == "a" else 2
                if got.winner == "same":
                    words = pick("두 버전이 비슷해요", "The two versions are about the same")
                else:
                    words = pick(f"버전 {number}{'이' if number == 1 else '가'} 더 나아요", f"Version {number} is better")
                return [pick(f"재 보기: {words} (평균 {got.total_a:.1f} → {got.total_b:.1f}, 저장 {got.version_a}번과 {got.version_b}번, {got.total_items}개 항목)",
                             f"Comparison: {words} (average {got.total_a:.1f} → {got.total_b:.1f}, saves {got.version_a} and {got.version_b}, items: {got.total_items})")]
        return [pick("판정 없음", "No verdict")]

    def summary(self, share: bool) -> str:
        d = self.detail
        lines = [f"# {self.title}", "",
                 f"- {pick('날짜', 'Date')}: {d.started_at.astimezone():%Y-%m-%d %H:%M}",
                 f"- {pick('상태', 'Status')}: {_status(d.status)}",
                 f"- {pick('걸린 시간', 'Time taken')}: {_took(d.started_at, d.finished_at)}",
                 pick(f"- AI 호출: {d.calls}번", f"- AI calls: {d.calls}")]
        if not share:
            lines.append(f"- {pick('비용', 'Cost')}: ${d.cost_usd:.4f}" if d.cost_usd else pick("- 비용: 0원", "- Cost: none"))
        if d.error:
            lines.append(f"- {pick('오류', 'Error')}: {_one_line(d.error, 300)}")
        lines += ["", pick("## 판정", "## Verdict"), "", *self.verdict(), "", pick("## 정거장별 결과", "## Results by station"), ""]
        for node_id, records in self.records.items():
            last = records[-1]
            node = self.nodes.get(node_id)
            done = [r for r in records if r.status == "completed"]
            if len({r.item_index for r in records}) > 1:
                final = _one_line((done[-1].output_text or "") if done else "")
                said = pick(f"{len(records)}번 중 {len(done)}번 완료. 마지막: {final}", f"Done {len(done)} of {len(records)} times. Last: {final}")
            elif last.status != "completed":
                said = f"{_status(last.status)}. {_one_line(last.error or '')}".strip()
            else:
                said = _one_line(last.output_text or "") or pick("완료", "Done")
            lines.append(f"- **{(node.label if node else '') or node_id}**: {said}")
        return "\n".join(lines) + "\n"

    # ------------------------------------------------------------------ results and logs

    def stations(self) -> list[Entry]:
        out: list[Entry] = []
        results, logs, _ = _folders()
        for node_id, records in self.records.items():
            name = self.station(node_id)
            log: list[str] = []
            for r in records:
                which = []
                if len({x.item_index for x in records}) > 1:
                    which.append(f"{pick('항목', 'item')} {r.item_index + 1}")
                if sum(x.item_index == r.item_index for x in records) > 1:
                    turn = [x.id for x in records if x.item_index == r.item_index].index(r.id) + 1
                    which.append(pick(f"{turn}번째", f"try {turn}"))
                suffix = f" ({', '.join(which)})" if which else ""
                for word, text in ((pick("입력", "input"), r.input_text), (pick("출력", "output"), r.output_text)):
                    if text:
                        out.append(Entry(f"{results}/{pick('정거장별', 'stations')}/{name}/{word}{suffix}.txt", text=text))
                log += [f"=== {r.started_at.astimezone():%Y-%m-%d %H:%M:%S} {_status(r.status)}{suffix}",
                        f"runner: {r.runner or '-'}  model: {r.model or '-'}  attempts: {r.attempt}",
                        f"tokens: {r.tokens_in} in, {r.tokens_out} out  time: {r.duration_ms} ms"]
                if r.cost_usd is not None:
                    log.append(json.dumps({"cost_usd": r.cost_usd}))
                for label, text in (("retry", r.retry_reason), ("error", r.error), ("system", r.rendered_system),
                                    ("prompt", r.rendered_prompt), ("raw response", r.raw_response)):
                    if text:
                        log += [f"--- {label}", text]
                log.append("")
            out.append(Entry(f"{logs}/{name}.log", text="\n".join(log)))
        return out

    def outputs(self) -> list[Entry]:
        """Training data, evaluation results and result documents."""
        out: list[Entry] = []
        folder = self.folder
        results = _folders()[0]
        training, evaluation = f"{results}/{pick('학습 데이터', 'training data')}", f"{results}/{pick('평가 결과', 'evaluation')}"

        def take(files: list[Path], into: str, base: Path) -> None:
            out.extend(Entry(f"{into}/{f.relative_to(base).as_posix()}", path=f) for f in files)

        take(_files(folder / "export"), training, folder / "export")
        take(_files(folder / "eval", "*.jsonl"), evaluation, folder / "eval")
        take(_files(folder / "loss_probe", "*.jsonl"), evaluation, folder / "loss_probe")
        # a SciCheck round works in a copy of the project: only this round's folder is what this run made
        round_tag = (self.result_of("scicheck") or {}).get("round")
        for records in self.records.values():
            for record in records:
                if isinstance(record.output_json, dict) and record.output_json.get("step") == "prepare":
                    round_tag = record.output_json.get("round")
        if round_tag:
            this_round = folder / "scicheck" / "runs" / f"round_{round_tag}"
            for name in ("train_sft.jsonl", "train_dpo.jsonl", "new_items.jsonl"):
                take(_files(this_round, name), training, this_round)
            for name in ("scores.jsonl", "analysis.json", "rollout.jsonl"):
                take(_files(this_round, name), evaluation, this_round)
        for kind, name in (("eval", pick("평가 요약.json", "evaluation summary.json")), ("promote", pick("승격 판단.json", "promotion verdict.json"))):
            got = self.result_of(kind)
            if got:
                out.append(Entry(f"{evaluation}/{name}", text=json.dumps(got, ensure_ascii=False, indent=2)))
        for modelfile in _files(folder / "register", "**/Modelfile"):
            out.append(Entry(f"{results}/{pick('모델 등록', 'model')}/Modelfile", path=modelfile))

        sinks = {n: node.config.title or self.graph.name for n, node in self.nodes.items() if node.type == "output"} if self.graph else {}
        latest = {(r.item_index, r.node_id): r.output_text or "" for n in sinks for r in self.records.get(n, []) if r.status == "completed"}
        for number, ((_, node_id), text) in enumerate(sorted(latest.items()), start=1):
            name = f"{results}/{pick('문서', 'documents')}/{number:02d} {documents.safe_name(sinks[node_id])[:60]}"
            out.append(Entry(f"{name}.md", text=documents.to_markdown(sinks[node_id], text)))
            out.append(Entry(f"{name}.docx", data=documents.to_docx(sinks[node_id], text)))
        return out

    def log_files(self) -> list[Entry]:
        found = _files(self.folder, "**/*.log") + _files(self.folder / "scicheck" / "logs")
        return [Entry(f"{_folders()[1]}/{pick('파일', 'files')}/{f.relative_to(self.folder).as_posix()}", path=f) for f in dict.fromkeys(found)]

    def models(self) -> list[Entry]:
        """The final adapter and GGUF of every training station. Training checkpoints are not results and stay behind."""
        out: list[Entry] = []
        for station in sorted((self.folder / "train").glob("*/out")) if (self.folder / "train").is_dir() else []:
            for group in (_files(station / "adapter"), _files(station, "*.gguf")):
                large = any(f.stat().st_size > LARGE for f in group)
                out += [Entry(f"{_folders()[2]}/{station.parent.name}/{f.relative_to(station).as_posix()}", path=f, large=large) for f in group]
        return out

    def entries(self) -> list[Entry]:
        found = self.outputs() + self.stations() + self.log_files() + self.models()
        for entry in found:
            if entry.path is not None and entry.path.stat().st_size > LARGE:
                entry.large = True
        return found

    # ------------------------------------------------------------------ paths and costs

    def scrubber(self, entries: list[Entry]):
        """A function turning every absolute path into the path inside the zip, or else into the file's name."""
        inside = {str(e.path.resolve()).replace("\\", "/").lower(): e.name for e in entries if e.path is not None}
        for folder in {e.path.parent.resolve() for e in entries if e.path is not None}:
            names = {e.name.rsplit("/", 1)[0] for e in entries if e.path is not None and e.path.parent.resolve() == folder}
            inside.setdefault(str(folder).replace("\\", "/").lower(), names.pop())

        def swap(match: re.Match) -> str:
            raw = match.group(0)
            trail = raw[len(raw.rstrip(".")):]  # the full stop of a sentence
            clean = re.sub(r"\\+|/+", "/", raw.rstrip(".")).rstrip("/")
            return inside.get(clean.lower(), clean.rsplit("/", 1)[-1]) + trail

        return lambda text: PATH.sub(swap, text)


def _no_costs(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _no_costs(v) for k, v in value.items() if "cost" not in k.lower()}
    return [_no_costs(v) for v in value] if isinstance(value, list) else value


def _every_string(value: Any, change) -> Any:
    if isinstance(value, dict):
        return {k: _every_string(v, change) for k, v in value.items()}
    if isinstance(value, list):
        return [_every_string(v, change) for v in value]
    return change(value) if isinstance(value, str) else value


def export_info(s: Any, run_id: str) -> ExportInfo:
    entries = Export(s, run_id).entries()
    large = [e for e in entries if e.large]
    return ExportInfo(bytes=sum(e.size for e in entries if not e.large), large_bytes=sum(e.size for e in large),
                      large_files=[e.name.rsplit("/", 1)[-1] for e in large if e.size > LARGE])


def write_export(s: Any, run_id: str, target: Path, *, large: bool = False, share: bool = False) -> str:
    """Writes the zip to `target` and returns the name to download it as.

    `share`: for handing to someone else, so no path of this PC and no cost is left in any text.
    """
    export = Export(s, run_id)
    entries = [e for e in export.entries() if large or not e.large]
    scrub = export.scrubber(entries)

    def clean(text: str, log: bool) -> str:
        text = COST_FIELD.sub("", scrub(text))
        return MONEY.sub("$-", text) if log else text

    record = _every_string(export.detail.model_dump(mode="json"), scrub)
    if share:
        record = _every_string(_no_costs(record), lambda t: COST_FIELD.sub("", t))
    target.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        summary = export.summary(share)
        archive.writestr(pick("요약.md", "summary.md"), (clean(summary, True) if share else scrub(summary)).encode("utf-8-sig"))  # no long paths to read over
        archive.writestr("run.json", json.dumps(record, ensure_ascii=False, indent=2))
        for e in entries:
            log = e.name.startswith(_folders()[1] + "/")
            if e.data is not None:
                archive.writestr(e.name, e.data)
            elif e.path is None:
                archive.writestr(e.name, clean(e.text or "", log) if share else e.text or "")
            elif share and e.path.suffix.lower() in TEXT_SUFFIXES and e.size <= LARGE:
                archive.writestr(e.name, clean(e.path.read_text(encoding="utf-8", errors="replace"), log))
            else:
                binary = e.name.startswith(_folders()[2] + "/")  # weights do not shrink: store them as they are
                archive.write(e.path, e.name, compress_type=zipfile.ZIP_STORED if binary else zipfile.ZIP_DEFLATED)
    return f"{documents.safe_name(export.title)[:80]}.zip"
