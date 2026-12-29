# Contributing to ells

Thank you for helping. Bug reports, ideas and pull requests are all welcome, in English or Korean. By taking part you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Before you start

- **Bugs and ideas:** use the [issue forms](https://github.com/ells-app/ells/issues/new/choose).
- **Security problems:** do not open a public issue. Follow [SECURITY.md](SECURITY.md).
- **Larger changes:** open an issue first, so we can agree on the direction before you spend time on it.

Out of scope: coding-only features (git worktrees, pull request integration, diff review), accounts, cloud sync, payment, telemetry and mobile layouts.

## Development setup

### What you need

| Tool | Version | Get it |
|---|---|---|
| Windows | 10 or 11 | |
| Git | any recent | <https://git-scm.com> |
| Node.js | 24 | <https://nodejs.org> |
| uv | any recent | `winget install astral-sh.uv` |

You do not need to install Python: uv downloads 3.12 for the engine during setup.

### Get the code

Fork the repository if you plan to send a pull request, then clone your fork (or this repository).

```powershell
git clone https://github.com/ells-app/ells.git
```

```powershell
cd ells
```

### Install the libraries

```powershell
npm run setup
```

The first run takes a few minutes.

### Run it while you work

```powershell
npm run dev
```

The web app is at <http://localhost:3000> and the engine at port 8765. Both reload when you change a file. Press
`Ctrl+C` to stop.

A source copy keeps its records in `data/` in the repository. API keys and settings can go in a `.env` file there
(see [.env.example](.env.example)). The installed app uses `%APPDATA%\ells` instead, so the two do not mix.

### Run the tests

```powershell
npm test
```

This runs the engine tests (pytest) and the web tests (vitest). `npm run test:engine` or `npm run test:web` runs one of
them. The web code is also checked with these two:

```powershell
npm --prefix apps/web run typecheck
```

```powershell
npm --prefix apps/web run lint
```

**The tests never touch your own data.** Engine tests always use temporary folders for the data folder and the settings
file, and never read `data/`, `.env` or `%APPDATA%\ells` (`apps/engine/tests/conftest.py`). Web tests cannot call or
connect to an engine, so one that is running on your PC is left alone (`apps/web/vitest.setup.ts`). Keep it that way:
use `tmp_path` in a Python test, and stub `fetch` in a web test that needs an answer.

Tests use a mock runner and call no AI. Tests that call real models are marked `@pytest.mark.live` and are skipped by
default. They use your AI accounts; run them only when you mean to:

```powershell
npm run test:engine -- -m live
```

### Build the installer

This also needs [Rust](https://rustup.rs) and the Visual Studio C++ build tools.

```powershell
npm run build:desktop
```

The installer and its `SHA256SUMS.txt` are written to `apps/desktop/build/release`.

## Rules for changes

- Code, comments, commit messages and documents are in English. Korean versions of documents are `*.ko.md` and follow [docs/STYLE_DOCS_KO.md](docs/STYLE_DOCS_KO.md).
- Screen text comes in Korean and English. It lives only in `apps/web/src/copy/ko.ts` and `en.ts` (same keys) and follows [docs/design/COPY_KO.md](docs/design/COPY_KO.md) and [docs/design/COPY_EN.md](docs/design/COPY_EN.md). If you do not write Korean, say so in the pull request and write the Korean entry in English.
- `node scripts/english-check/screens.mjs` walks the screens in English and fails on any Korean left (see the top of the file).
- UI changes follow [docs/design/DESIGN_SYSTEM.md](docs/design/DESIGN_SYSTEM.md).
- The graph schema is defined in `apps/engine/agentloom/graph/schema.py`. After changing it, run `npm run gen:types`.
- Every model call is recorded (prompt, raw response, tokens, cost).
- Add no telemetry, no server and no paid service.
- Never commit secrets, `.env` or `data/`.
- If the design departs from [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), add a row to its decision log.

## Pull requests

Keep one change per pull request, run `npm test`, and fill in the template. Note visible changes in [CHANGELOG.md](CHANGELOG.md). Contributions are released under the [MIT license](LICENSE).
