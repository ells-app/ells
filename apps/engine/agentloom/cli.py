"""Headless runs (RESEARCH L2): `uv run ells run <graph.ells.json> [--item-limit N]`.

Uses the same RunService, executor, event bus and storage as the web app. The graph file is stored in the
database first (as a new graph), so the run is listed and inspectable like any other.
"""

import argparse
import asyncio
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from pydantic import ValidationError

from .graph.schema import Issue
from .graph.validate import validate_graph
from .graph.schema import GraphBody
from .paths import default_data_dir
from .runtime.models import HumanDecisionRequest, RunConfig
from .runtime.service import RunService
from .keys import KEY_NAMES
from .paths import load_env_file
from .services import build_services

EXIT_OK, EXIT_FAILED, EXIT_USAGE, EXIT_PAUSED = 0, 1, 2, 3


def _line(event: dict, auto_approve: bool = False) -> str | None:
    t = event["type"]
    node = event.get("node_id", "")
    it = f" #{event['iteration'] + 1}" if event.get("iteration") else ""
    if t == "run_started":
        items = f", 항목 {event['item_count']}개" if event.get("item_count") else ""
        return f"[실행 시작] {event['run_id']} (노드 {event['node_count']}개{items})"
    if t == "item_started":
        return f"[항목 {event['position']}/{event['item_count']}] {event.get('label', '')}"
    if t == "item_finished":
        score = f" 점수 {event['score']:g}" if event.get("score") is not None else ""
        return f"  = 항목 {event['position']}: {event['status']}{score}, {event['attempts']}회 시도, {'통과' if event['passed'] else '통과 못함'}"
    if t == "waiting_human":
        waiting = f"  ⏸ 사람 승인 대기: {node}"
        if auto_approve:
            return waiting
        # The web server is another process: it cannot answer a run that lives in this one.
        return (
            f"{waiting}\n    명령줄로 시작한 실행은 웹에서 승인할 수 없습니다. "
            "Ctrl+C로 멈춘 뒤 --auto-approve로 다시 실행하거나, 앱에서 실행하세요."
        )
    if t == "human_decided":
        return f"  👤 {node}: {event['decision']} ({event['source']})"
    if t == "node_rejected":
        return f"  ✗ {node}{it} 반려: {event.get('note') or '메모 없음'}"
    if t == "node_started":
        return f"  · {node}{it} 시작" + (f" ({event['runner']}:{event['model']})" if event.get("runner") else "")
    if t == "node_finished":
        u = event["usage"]
        return f"  ✓ {node}{it} 완료 {event['duration_ms']}ms, 토큰 {u['input_tokens']}/{u['output_tokens']}"
    if t == "node_failed":
        return f"  ✗ {node}{it} 실패: {event['error']}"
    if t == "node_skipped":
        return f"  - {node} 건너뜀"
    if t == "loop_iteration":
        return f"  ↺ loop {event['source']} → {event['target']} ({event['iteration']}/{event['max_iterations']})"
    if t == "loop_limit":
        return f"  ⏹ loop {event['source']} → {event['target']} 최대 {event['max_iterations']}회에 도달해 빠져나옴"
    if t == "run_paused":
        return f"[일시정지] {event['detail']}"
    if t == "checkpoint_saved":
        return f"  💾 체크포인트 ({event['reason']})"
    if t == "run_failed":
        return f"[실패] {event['error']}"
    if t == "run_cancelled":
        return "[취소됨]"
    if t == "run_finished":
        return "[완료]"
    return None


def _print_issues(issues: list[Issue]) -> None:
    for i in issues:
        where = i.node_id or i.edge_id or "-"
        print(f"  {'오류' if i.level == 'error' else '경고'} [{where}] {i.message}", file=sys.stderr)


async def run_file(path: Path, config: RunConfig, data_dir: Path, quiet: bool = False, auto_approve: bool = False) -> int:
    try:
        body = GraphBody.model_validate(json.loads(path.read_text(encoding="utf-8")))
    except (OSError, ValueError, ValidationError) as exc:
        print(f"그래프 파일을 읽을 수 없습니다: {exc}", file=sys.stderr)
        return EXIT_USAGE
    issues = validate_graph(body)
    if issues:
        _print_issues(issues)
    if any(i.level == "error" for i in issues):
        print("검증 오류가 있어 실행하지 않습니다.", file=sys.stderr)
        return EXIT_USAGE

    services = build_services(data_dir)
    service: RunService = services.run_service
    try:
        rec = services.graphs.create(body)
        run_id = service.start(rec.id, rec.version, config)
        async for event in services.bus.subscribe(run_id):
            if event["type"] == "waiting_human" and auto_approve:
                service.decide(run_id, event["node_id"], HumanDecisionRequest(decision="approve", note="--auto-approve"))
            line = _line(event, auto_approve)
            # A run that waits for a person nobody can be is said even with --quiet, or it just looks stuck.
            if line and (not quiet or (event["type"] == "waiting_human" and not auto_approve)):
                print(line, flush=True)
        await service.wait(run_id)
        detail = services.runs.get_detail(run_id)
        assert detail is not None
        print(
            f"\n상태: {detail.status} · 호출 {detail.calls}회 · 토큰 {detail.tokens_in}/{detail.tokens_out}"
            f" · 비용 ${detail.cost_usd:.4f}\n실행 기록: {run_id} (data 폴더: {data_dir})"
        )
        last: dict[str, str] = {}
        for n in detail.node_runs:
            if n.status == "completed" and n.output_text is not None:
                last[n.node_id] = n.output_text
        for node_id, text in last.items():
            shown = text if len(text) <= 300 else text[:300] + " …"
            print(f"\n--- {node_id} 의 마지막 출력 ---\n{shown}")
        return {"completed": EXIT_OK, "paused_budget": EXIT_PAUSED}.get(detail.status, EXIT_FAILED)
    except KeyboardInterrupt:
        return EXIT_FAILED
    finally:
        await service.shutdown()
        services.engine.dispose()


DURATION = re.compile(r"^(\d+)\s*([hdw])$")


def parse_age(text: str) -> timedelta:
    """"12h", "30d", "2w" -> timedelta."""
    m = DURATION.match(text.strip().lower())
    if not m:
        raise argparse.ArgumentTypeError(f"기간은 12h, 30d, 2w 처럼 적으세요: {text!r}")
    n, unit = int(m.group(1)), m.group(2)
    return timedelta(**{{"h": "hours", "d": "days", "w": "weeks"}[unit]: n})


def prune(older_than: timedelta, data_dir: Path, *, yes: bool, dry_run: bool) -> int:
    """Lists runs that started before now - older_than and, only with --yes (and no --dry-run), deletes them
    with their node runs, checkpoints and files under data/runs/<run_id>/. Runs still going are never touched."""
    services = build_services(data_dir)
    try:
        cutoff = (datetime.now(timezone.utc) - older_than).replace(tzinfo=None)
        victims = services.runs.runs_started_before(cutoff)
        if not victims:
            print("지울 실행이 없습니다.")
            return EXIT_OK
        for r in victims:
            size = sum(f.stat().st_size for f in services.runs.run_dir(r.id).rglob("*") if f.is_file()) if services.runs.run_dir(r.id).exists() else 0
            print(f"  {r.id}  {r.started_at:%Y-%m-%d %H:%M}  {r.status:<13} {r.graph_name}  ({size / 1024:.0f} KB)")
        if dry_run or not yes:
            why = "--dry-run" if dry_run else "--yes 가 없어서"
            print(f"\n{len(victims)}개 실행이 대상입니다. {why} 아무것도 지우지 않았습니다. 지우려면 --yes 를 붙이세요.")
            return EXIT_OK
        for r in victims:
            services.runs.delete_run(r.id)
        print(f"\n{len(victims)}개 실행을 지웠습니다.")
        return EXIT_OK
    finally:
        services.engine.dispose()


def main(argv: list[str] | None = None) -> int:
    load_env_file(skip=KEY_NAMES)  # API keys are read by the api runner itself (keys.py)
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(errors="replace")  # a legacy console codepage must not crash on a glyph
    parser = argparse.ArgumentParser(prog="ells", description="ells headless runner")
    sub = parser.add_subparsers(dest="command", required=True)
    run = sub.add_parser("run", help="run a graph file (<name>.ells.json)")
    run.add_argument("graph", type=Path)
    run.add_argument("--item-limit", type=int, default=None, help="use at most N dataset items")
    run.add_argument("--max-calls", type=int, default=None, help="pause after N model calls")
    run.add_argument("--max-tokens", type=int, default=None)
    run.add_argument("--max-cost-usd", type=float, default=None)
    run.add_argument("--data-dir", type=Path, default=None, help="default: <repo>/data")
    run.add_argument("--quiet", action="store_true", help="print only the summary")
    run.add_argument("--auto-approve", action="store_true", help="approve every `human` node without asking")
    pr = sub.add_parser("prune", help="delete old runs (lists them only, unless --yes)")
    pr.add_argument("--older-than", type=parse_age, required=True, metavar="AGE", help="e.g. 30d, 12h, 2w")
    pr.add_argument("--dry-run", action="store_true", help="only list what would be deleted")
    pr.add_argument("--yes", action="store_true", help="really delete")
    pr.add_argument("--data-dir", type=Path, default=None, help="default: <repo>/data")
    args = parser.parse_args(argv)
    if args.command == "prune":
        return prune(args.older_than, (args.data_dir or default_data_dir()).resolve(), yes=args.yes, dry_run=args.dry_run)

    config = RunConfig(
        item_limit=args.item_limit, max_calls=args.max_calls, max_tokens=args.max_tokens, max_cost_usd=args.max_cost_usd
    )
    data_dir = (args.data_dir or default_data_dir()).resolve()
    try:
        return asyncio.run(run_file(args.graph, config, data_dir, args.quiet, args.auto_approve))
    except KeyboardInterrupt:
        return EXIT_FAILED


if __name__ == "__main__":
    sys.exit(main())
