"""Stands in for the `codex` and `gemini` CLIs. First argument: which one; the rest is what the runner passed.

FAKE_CLI_MODE picks the behaviour; every model call is recorded in $FAKE_CLI_DIR/call<N>.json (args, stdin, the
environment, the settings and policy files) so tests can check what was sent. Output shapes follow codex-cli 0.180.0
(`exec --json` events) and gemini-cli 0.74.1 (`--output-format json`).
"""

import json
import os
import sys
import time
from pathlib import Path

program, args = sys.argv[1], sys.argv[2:]
mode = os.environ.get("FAKE_CLI_MODE", "ok")
if args == ["--version"]:
    print("codex-cli 9.9.9" if program == "codex" else "9.9.9")
    sys.exit(0)
if program == "codex" and args == ["login", "status"]:
    login = os.environ.get("FAKE_CODEX_LOGIN", "chatgpt")
    sys.stderr.write({"chatgpt": "Logged in using ChatGPT", "api_key": "Logged in using an API key - sk-***",
                      "none": "Not logged in"}[login] + "\n")
    sys.exit(1 if login == "none" else 0)

prompt = sys.stdin.buffer.read().decode("utf-8")
d = Path(os.environ["FAKE_CLI_DIR"])
n = len(list(d.glob("call*.json")))


def read(name: str) -> str | None:
    path = os.environ.get(name)
    return Path(path).read_text(encoding="utf-8") if path else None


policy = args[args.index("--policy") + 1] if "--policy" in args else None
(d / f"call{n}.json").write_text(json.dumps({
    "args": args, "prompt": prompt, "cwd": os.getcwd(), "env": dict(os.environ),
    "settings": read("GEMINI_CLI_SYSTEM_SETTINGS_PATH"), "system": read("GEMINI_SYSTEM_MD"),
    "policy": Path(policy).read_text(encoding="utf-8") if policy else None}), encoding="utf-8")

GOOD = json.dumps({"greeting": "hi", "n": 3})
LIMITS = {"codex": "You've hit your usage limit. Upgrade to Pro or try again in 2h5m.",
          "gemini": "You have exhausted your daily quota on this model. Your quota will reset after 2h5m0s."}


def answer(text: str) -> None:
    if program == "codex":
        for event in ({"type": "thread.started", "thread_id": "t"}, {"type": "turn.started"},
                      {"type": "item.completed", "item": {"id": "i", "type": "agent_message", "text": text}},
                      {"type": "turn.completed", "usage": {"input_tokens": 120, "cached_input_tokens": 20, "output_tokens": 7}}):
            print(json.dumps(event))
    else:
        sys.stderr.write("Loaded cached credentials.\n")
        print(json.dumps({"session_id": "s", "response": text,
                          "stats": {"models": {"m": {"tokens": {"prompt": 120, "candidates": 7, "total": 127}}}}}, indent=2))
    sys.exit(0)


def fail(message: str, code: int = 1) -> None:
    if program == "codex":
        print(json.dumps({"type": "error", "message": message}))
        print(json.dumps({"type": "turn.failed", "error": {"message": message}}))
    else:
        sys.stderr.write(json.dumps({"session_id": "s", "error": {"type": "Error", "message": message, "code": code}}, indent=2))
    sys.exit(code)


if mode == "ok":
    answer("hi there")
elif mode == "json":
    answer("Here it is:\n```json\n" + GOOD + "\n```")
elif mode == "bad_then_good":
    answer("I cannot do that") if n == 0 else answer(GOOD)
elif mode == "always_bad":
    answer("nope")
elif mode == "wrong_schema":
    answer(json.dumps({"greeting": 5}))
elif mode == "rate_limit":
    fail(LIMITS[program])
elif mode == "auth":
    fail("Please log in again: authentication failed (401)", 41 if program == "gemini" else 1)
elif mode == "garbage":
    sys.stderr.write("boom")
    print("not json at all")
    sys.exit(2)
elif mode == "patch":  # the helper AI: a graph patch
    answer(json.dumps({"summary": "added by " + program, "title": "draft"}))
elif mode == "sleep":
    time.sleep(60)
