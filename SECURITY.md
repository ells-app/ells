# Security policy

## Reporting a vulnerability

**Please do not report security problems in a public issue, pull request or discussion.**

Use GitHub's private vulnerability reporting instead: open the [Security tab](https://github.com/ells-app/ells/security) of this repository and choose **Report a vulnerability**, or go directly to [the report form](https://github.com/ells-app/ells/security/advisories/new). Only the maintainer can read the report.

Please include:

- what an attacker could do,
- the steps to reproduce it,
- the ells version and your Windows version.

Do not include real API keys, tokens or personal data.

ells is maintained by one person in their spare time, so there is no guaranteed response time. You will get a reply in the advisory, and you are credited in the fix if you wish.

## Supported versions

Only the latest release receives fixes.

## Scope

ells runs on your own PC. Problems we especially want to hear about:

- another website or device being able to reach the local engine,
- API keys or other secrets ending up in logs, exports or records,
- a graph file or input document making the app run commands or read files it should not.

Problems in the AI tools you connect (Claude Code, Codex CLI, Gemini CLI, Ollama) belong to their makers.
