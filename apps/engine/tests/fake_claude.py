"""Stands in for the `claude` CLI in tests. Behaviour comes from FAKE_CLAUDE_MODE, every call is recorded
in $FAKE_CLAUDE_DIR/call<N>.json (args, stdin, cwd) so tests can check what the runner sent."""

import json
import os
import sys
import time
from pathlib import Path

args = sys.argv[1:]
if args == ["--version"]:
    print("9.9.9 (Claude Code)")
    sys.exit(0)

prompt = sys.stdin.buffer.read().decode("utf-8")
d = Path(os.environ["FAKE_CLAUDE_DIR"])
n = len(list(d.glob("call*.json")))
(d / f"call{n}.json").write_text(json.dumps({"args": args, "prompt": prompt, "cwd": os.getcwd()}), encoding="utf-8")
mode = os.environ.get("FAKE_CLAUDE_MODE", "ok")

USAGE = {"input_tokens": 3, "cache_creation_input_tokens": 100, "cache_read_input_tokens": 20, "output_tokens": 7}


def reply(**fields):
    base = {"type": "result", "subtype": "success", "is_error": False, "result": "", "total_cost_usd": 0.01,
            "usage": USAGE, "num_turns": 1}
    print(json.dumps({**base, **fields}))
    sys.exit(0)


def fail(status, text, code=1, subtype="error_during_execution"):
    print(json.dumps({"type": "result", "subtype": subtype, "is_error": True, "result": text,
                      "api_error_status": status, "usage": USAGE, "total_cost_usd": 0.0}))
    sys.exit(code)


GOOD = {"greeting": "hi", "n": 3}
if mode == "ok":
    reply(result="hi there")
elif mode == "structured":
    reply(result=json.dumps(GOOD), structured_output=GOOD)
elif mode == "fenced_text":  # no structured_output, JSON inside prose and a code fence
    reply(result="Sure! Here it is:\n```json\n" + json.dumps(GOOD) + "\n```")
elif mode == "bad_then_good":
    reply(result="I cannot do that") if n == 0 else reply(result=json.dumps(GOOD), structured_output=GOOD)
elif mode == "always_bad":
    reply(result="nope")
elif mode == "wrong_schema":
    reply(result=json.dumps({"greeting": 5}), structured_output={"greeting": 5})
elif mode == "structured_gives_up":
    if n == 0:
        fail(None, "could not satisfy the schema", subtype="error_max_structured_output_retries")
    reply(result=json.dumps(GOOD))
elif mode == "rate_limit":
    fail(429, "Claude AI usage limit reached|1700000000")
elif mode == "auth":
    fail(401, "Invalid API key · Please run /login")
elif mode == "garbage":
    sys.stderr.write("boom")
    print("not json at all")
    sys.exit(2)
elif mode == "sleep":
    time.sleep(60)
