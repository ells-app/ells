"""Runs ONE stage of a scicheck-distill round, with scicheck's own code, on a copy of its data.

Started by the engine as a script with scicheck's Python (`<scicheck>/.venv`), never imported by the engine:

    python -B scicheck_bridge.py --root <scicheck> --work <dir under data/> --step <step> --out <result.json>

`--root` is only read. `prepare` copies what a round needs into `--work` (train split only, never dev or test) and every
later step runs scicheck's `Orchestrator` with `project.root = --work`, so whatever it writes lands there. Every model
call (rendered prompt, raw answer, tokens, cost) is appended to `<work>/calls.jsonl`.
Exit codes: 0 done, 3 stopped because of the STOP file, 4 a condition a person has to fix (battery, disk, audit),
5 the teacher hit a usage limit (the engine waits and runs the step again), 1 error.
Must run on Python 3.11 (scicheck's).
"""
import sys

sys.path.pop(0)  # this folder has modules of its own (scicheck.py ...) that must not shadow anything

import argparse  # noqa: E402
import copy  # noqa: E402
import json  # noqa: E402
import re  # noqa: E402
import shutil  # noqa: E402
import time  # noqa: E402
import types  # noqa: E402
from pathlib import Path  # noqa: E402

STEPS = ("prepare", "rollout", "score", "analyze", "targeted_gen", "verify_new", "audit", "build_data", "check_stop")


class Blocked(Exception):
    pass


class RateLimited(BaseException):
    """Not an Exception on purpose: scicheck's retry loop and its per-batch `except Exception` must not swallow it."""


# the same wording the engine's claude_code runner treats as a usage limit
LIMIT = re.compile(r"usage limit|rate.?limit|limit reached|too many requests|overloaded|quota|"
                   r"hit your (?:[\w-]+ )?limit|(?:session|weekly|5-hour) limit|\b429\b", re.I)


def limit_message(returncode, stdout, stderr):
    """The message of a `claude -p` call that failed because of a usage limit, else None (a good answer is never read)."""
    out = (stdout or "").strip()
    try:
        data = json.loads(out)
    except ValueError:
        data = None
    if isinstance(data, dict):
        if returncode == 0 and not data.get("is_error") and data.get("subtype", "success") == "success":
            return None
        status = data.get("api_error_status")
        text = str(data.get("result") or "") or (stderr or "").strip() or str(data.get("subtype"))
        return text[:500] if status == 429 or LIMIT.search(text) else None
    if returncode == 0 and out:
        return None
    text = ((stderr or "") + "\n" + out).strip()
    return text[:500] if LIMIT.search(text) else None


def watch_limits():
    """scicheck would back off for hours on a limit by itself; stop the step instead so that the engine waits."""
    import orchestrator.teacher as teacher_module

    real = teacher_module.subprocess

    def run(*args, **kwargs):
        done = real.run(*args, **kwargs)
        message = limit_message(done.returncode, done.stdout, done.stderr)
        if message:
            raise RateLimited(message)
        return done

    teacher_module.subprocess = types.SimpleNamespace(run=run, TimeoutExpired=real.TimeoutExpired)


def read_jsonl(path):
    if not path.exists():
        return []
    with open(path, encoding="utf-8") as fh:
        return [json.loads(ln) for ln in fh if ln.strip()]


def write_json(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def copy_file(src, dst):
    if not src.is_file():
        raise FileNotFoundError(f"scicheck 파일이 없습니다: {src}")
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dst)


# ------------------------------------------------------------------------------------------------ prepare


def prepare(root, work):
    """The round scicheck would run next, from its state.json. Idempotent: state.json of the copy is written last."""
    done = work / "state.json"
    if not done.exists():
        state = json.loads((root / "state.json").read_text(encoding="utf-8"))
        if state.get("phase") != "rounds" or not state.get("best"):
            raise Blocked(f"scicheck 가 라운드 단계가 아닙니다 (phase={state.get('phase')}).")
        r = int(state["round"])
        best = state["best"]
        adapter = best.get("adapter_dir")
        if adapter and not (Path(adapter) / "adapter_model.safetensors").is_file():
            raise FileNotFoundError(f"best 어댑터가 없습니다: {adapter}")
        copy_file(root / "data" / "items" / "pool_train.jsonl", work / "data" / "items" / "pool_train.jsonl")
        paras = [p for p in read_jsonl(root / "data" / "paragraphs_filtered.jsonl") if p.get("split") == "train"]
        if not paras:
            raise FileNotFoundError("paragraphs_filtered.jsonl 에 train 문단이 없습니다.")
        (work / "data").mkdir(parents=True, exist_ok=True)
        with open(work / "data" / "paragraphs_filtered.jsonl", "w", encoding="utf-8") as fh:
            for p in paras:
                fh.write(json.dumps(p, ensure_ascii=False) + "\n")
        copy_file(root / "data" / "manifest.jsonl", work / "data" / "manifest.jsonl")
        copy_file(root / "docs" / "ERROR_TAXONOMY.md", work / "docs" / "ERROR_TAXONOMY.md")
        for f in sorted((root / "prompts").glob("*.md")):
            copy_file(f, work / "prompts" / f.name)
        for k in range(r):  # earlier rounds: which items were rolled out, and the training data the replay draws from
            src = root / "runs" / f"round_{k:02d}"
            for name in ("rollout_items.json", "train_sft.jsonl"):
                if (src / name).is_file():
                    copy_file(src / name, work / "runs" / f"round_{k:02d}" / name)
        write_json(done, {"phase": "rounds", "stage_index": 0, "round": r, "best": best,
                          "no_improve_rounds": state.get("no_improve_rounds", 0), "history": []})
    st = json.loads(done.read_text(encoding="utf-8"))
    best = st["best"]
    pool = len(read_jsonl(work / "data" / "items" / "pool_train.jsonl"))
    return {"round": f"{st['round']:02d}", "best_model": best["ollama_model"], "best_adapter": best.get("adapter_dir") or "",
            "pool_items": pool, "best_dev": {k: best["dev"].get(k) for k in ("f1_strict", "clean_fp_rate")},
            "text": f"scicheck 라운드 {st['round']} 준비: best={best['ollama_model']} (dev f1 {best['dev'].get('f1_strict')}), "
                    f"학습 풀 {pool}개. 원본은 읽기만 했고 복사본에서 진행합니다."}


# ------------------------------------------------------------------------------------------------ the orchestrator


def build(root, work, params):
    sys.path.insert(0, str(root))
    import yaml
    from orchestrator.control import Control
    from orchestrator.stages import Orchestrator
    from orchestrator.state import State
    from orchestrator.student import Student
    from orchestrator.teacher import Teacher
    from orchestrator.util import Paths

    watch_limits()
    with open(root / "config" / "config.yaml", encoding="utf-8") as fh:
        cfg = copy.deepcopy(yaml.safe_load(fh))
    cfg["project"]["root"] = str(work)
    cfg["teacher"]["sandbox_dir"] = str(work / "teacher-sandbox")
    if params.get("rollout_size"):
        cfg["rounds"]["train_sample_per_round"] = int(params["rollout_size"])
    if params.get("targeted_items"):
        cfg["rounds"]["targeted_items_per_round"] = int(params["targeted_items"])

    class NoWaitControl(Control):
        """scicheck waits for the battery / a person; here the node fails with the reason and can be resumed."""

        def checkpoint(self, where=""):
            from orchestrator.control import StopRequested
            if self.stop_requested():
                raise StopRequested(where)
            reason = self._wait_reason()
            if reason is not None:
                raise Blocked(reason)

    paths = Paths(work).ensure()
    paths.prompts = work / "prompts"
    ctl = NoWaitControl(paths, cfg)
    teacher = Teacher(cfg, paths, ctl)
    system = (paths.prompts / "student_system.md").read_text(encoding="utf-8").strip()
    student = Student(cfg, paths, system, ctl)
    student._ensure_server = lambda: None  # ells never starts or kills the Ollama server
    student._restart_server = lambda: None
    return Orchestrator(cfg, paths, ctl, State(paths), teacher, student, None)


def record_calls(orch, work, step):
    log = work / "calls.jsonl"

    def add(row):
        with open(log, "a", encoding="utf-8") as fh:
            fh.write(json.dumps({"step": step, "at": time.strftime("%Y-%m-%dT%H:%M:%S"), **row}, ensure_ascii=False) + "\n")

    cli = orch.teacher._cli

    def teacher_cli(prompt, model):
        t0 = time.time()
        print(f"티처 호출: {model} (프롬프트 {len(prompt)}자)", flush=True)
        try:
            text, usage = cli(prompt, model)
        except BaseException as exc:
            add({"kind": "teacher", "model": model, "prompt": prompt, "response": None, "error": repr(exc)[:500]})
            raise
        u = usage.get("usage") or {}
        add({"kind": "teacher", "model": model, "prompt": prompt, "response": text, "sec": round(time.time() - t0, 1),
             "tokens_in": sum(int(u.get(k) or 0) for k in ("input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens")),
             "tokens_out": int(u.get("output_tokens") or 0), "cost_usd": float(usage.get("total_cost_usd") or 0.0)})
        return text, usage

    orch.teacher._cli = teacher_cli
    check = orch.student.check
    count = [0]

    def student_check(text, model, seed=0):
        count[0] += 1
        print(f"학생 롤아웃 {count[0]}번째 ({model})", flush=True)
        out, meta = check(text, model, seed=seed)
        add({"kind": "student", "model": model, "system": orch.student.system, "prompt": text, "response": meta.get("raw"),
             "sec": meta.get("sec"), "tokens_in": meta.get("prompt_eval_count") or 0, "tokens_out": meta.get("eval_count") or 0})
        return out, meta

    orch.student.check = student_check


def run_step(orch, work, step, params):
    from orchestrator.util import read_json

    r = orch.st.round
    rd = orch.paths.round_dir(r)
    pool_file = orch.items_dir / "pool_train.jsonl"
    if step == "rollout":
        orch.run_stage("ROLLOUT")
        rows = read_jsonl(rd / "rollout.jsonl")
        failed = sum(1 for x in rows if x["meta"].get("error"))
        if rows and failed == len(rows):
            (rd / "rollout.jsonl").unlink()  # nothing worth keeping: a rerun asks again
            raise RuntimeError(f"롤아웃 {failed}문항이 모두 실패했습니다: {rows[0]['meta']['error']}")
        return {"items": len(rows), "failed": failed, "text": f"롤아웃 {len(rows)}문항 (호출 실패 {failed})"}
    if step == "score":
        orch.run_stage("SCORE")
        m = read_json(rd / "rollout_metrics.json")
        return {"metrics": m, "text": f"자동 채점: f1 {m['f1_strict']}, 오탐률 {m['clean_fp_rate']} (n={m['n']})"}
    if step == "analyze":
        orch.run_stage("ANALYZE")
        a = read_json(rd / "analysis.json")
        plan = a.get("generation_plan") or []
        return {"weak_types": a.get("weak_types"), "generation_plan": plan,
                "text": "티처 분석: 약점 " + ", ".join(map(str, a.get("weak_types") or [])) + f", 생성 계획 {sum(int(g.get('count', 0)) for g in plan)}개"}
    if step == "targeted_gen":
        orch.run_stage("TARGETED_GEN")
        planted = read_jsonl(rd / "planted.jsonl")
        planned = len(read_json(rd / "targeted_plan.json"))
        if planned and not planted:
            raise RuntimeError("티처 생성이 모두 실패했습니다 (calls.jsonl 확인).")
        return {"planned": planned, "planted": len(planted), "text": f"맞춤 문항 생성: 문단 {planned}개 중 {len(planted)}개 응답"}
    if step == "verify_new":
        orch.run_stage("VERIFY_NEW")
        new = read_jsonl(rd / "new_items.jsonl")
        errs = sum(1 for i in new if i["has_error"])
        return {"new_items": len(new), "errors": errs, "text": f"도구 검증 통과: {len(new)}개 (오류 {errs}, 정상 {len(new) - errs})"}
    if step == "audit":
        before = len(read_jsonl(pool_file))
        orch.run_stage("AUDIT")
        a = read_json(rd / "audit.json")
        after = len(read_jsonl(pool_file))
        return {"audit": {k: a.get(k) for k in ("n", "invalid_rate", "soft_n", "hard_n", "batch_kept")}, "added": after - before,
                "pool_items": after, "text": f"Opus 감사: 표본 무효율 {a['invalid_rate']:.0%}, 풀에 {after - before}개 추가 (총 {after})"}
    if step == "build_data":
        orch.run_stage("BUILD_DATA")
        data = rd / "train_sft.jsonl"
        n = len(read_jsonl(data))
        return {"data": str(data), "examples": n, "text": f"학습 데이터 {n}개: {data}"}
    if step == "check_stop":
        p = params.get("promotion")
        if not p:
            raise RuntimeError("check_stop 은 promote 노드 뒤에 있어야 합니다.")
        orch.ctl.checkpoint(step)
        if p["promote"]:
            orch.st.data["best"]["dev"] = {**orch.st.data["best"]["dev"], **p["candidate"]}
        base = json.loads((work / "state.json").read_text(encoding="utf-8")).get("no_improve_start")
        if base is None:
            base = orch.st.data.get("no_improve_rounds", 0)
            orch.st.data["no_improve_start"] = base
        orch.st.data["no_improve_rounds"] = 0 if p["promote"] else base + 1
        orch.st.save()
        stop = bool(orch.check_stop(r))
        n = orch.st.data["no_improve_rounds"]
        return {"stop": stop, "no_improve_rounds": n,
                "text": f"라운드 {r} 종료 판정: " + ("학습 루프를 끝낼 조건입니다" if stop else "다음 라운드 진행 가능") + f" (개선 없는 라운드 {n})"}
    raise ValueError(step)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", required=True)
    ap.add_argument("--work", required=True)
    ap.add_argument("--step", required=True, choices=STEPS)
    ap.add_argument("--out", required=True)
    ap.add_argument("--params", default=None, help="JSON file")
    a = ap.parse_args(argv)
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    root, work, out = Path(a.root).resolve(), Path(a.work).resolve(), Path(a.out)
    params = json.loads(Path(a.params).read_text(encoding="utf-8")) if a.params else {}
    if work == root or root in work.parents:
        write_json(out, {"error": "작업 폴더가 scicheck-distill 안에 있습니다."})
        return 1
    try:
        if a.step == "prepare":
            result = prepare(root, work)
        else:
            if not (work / "state.json").is_file():
                raise Blocked("prepare 단계의 복사본이 없습니다.")
            orch = build(root, work, params)
            record_calls(orch, work, a.step)
            from orchestrator.control import StopRequested
            orch.ctl.keep_awake(True)
            try:
                result = run_step(orch, work, a.step, params)
            except StopRequested:
                return 3
            finally:
                orch.ctl.keep_awake(False)
    except RateLimited as exc:
        write_json(out, {"error": str(exc)})
        print(f"사용량 한도: {exc}", file=sys.stderr)
        return 5
    except Blocked as exc:
        write_json(out, {"error": str(exc)})
        print(str(exc), file=sys.stderr)
        return 4
    except Exception as exc:  # the engine shows the message; the traceback stays in the log
        import traceback
        traceback.print_exc()
        write_json(out, {"error": f"{type(exc).__name__}: {exc}"[:1500]})
        return 1
    write_json(out, result)
    print(result.get("text", ""), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
