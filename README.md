<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/logo-dark.svg">
    <img src="docs/images/logo-light.svg" alt="ells" width="268">
  </picture>
</h1>

<p align="center"><strong>Give work to a team of AIs — on a subway map.</strong></p>

<p align="center">
  <a href="https://github.com/ells-app/ells/releases/latest"><img src="https://img.shields.io/github/v/release/ells-app/ells?label=release" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-3556A6" alt="Platform: Windows 10 and 11">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2E7D32" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="https://ells-app.github.io/en/">Website</a> ·
  <a href="https://github.com/ells-app/ells/releases/latest">Download</a> ·
  <a href="#first-steps">Docs</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="README.ko.md">한국어</a>
</p>

<p align="center">
  <img src="docs/images/en/demo.gif" alt="A team running: the stations light up in turn, a low score sends the work back to the critique, and the finished document appears" width="840">
</p>

<p align="center"><em>Made-up data and simulated AI replies. The pictures show the Korean interface; <strong>the app also comes in English from version 0.2.0.</strong></em></p>

Using several AIs together usually means copying and pasting between windows, over and over. ells lets you give each AI a station, connect the stations with lines, and have them work in order.

<a id="ai-usage-goes-through-your-own-account"></a>

## Features

- **The AI subscriptions you already have.** It runs on your Claude Code, Codex CLI or Gemini CLI login, so you need no API key. Ollama and API keys work too.
- **A line that goes back.** If the score is too low, the work returns to an earlier station and is done again.
- **Results as documents.** Get what the team made as md or docx.
- **Compare two versions.** Give both the same material and let an AI grade them against a rubric, or pick the better one yourself.
- **Practice mode is free.** Simulated replies show how a team flows before you spend anything.
- **No usage statistics.** The app and its records stay on your PC.

## What works today

| | Status |
| --- | --- |
| Windows 10 and 11 | ✅ |
| Korean interface | ✅ |
| English interface | ✅ from version 0.2.0 (0.1.0 is Korean only) |
| macOS and Linux | ⏳ not available yet |
| Training features | ✅ needs a separate training environment (Python, GPU and training scripts are not included) |

## Install

| File | Size | Where |
| --- | --- | --- |
| `ells-setup-0.2.0.exe` | about 88 MB | [latest release](https://github.com/ells-app/ells/releases/latest) |

Run it. It installs for your account only and needs no administrator rights. Start **ells** from the desktop or the Start menu.

You also need at least one AI: Claude Code, Codex CLI, Gemini CLI, Ollama or an API key. The app contains none of these, and no account or key. Its connections screen finds what is on your PC and says how to get the rest.

<a id="windows-warning"></a>

### "Windows protected your PC"

ells is free open source made by an individual and has no paid code signing certificate, so Windows warns you the first time you run the installer. Check that you downloaded it from this repository, then click **More info** and **Run anyway**. The pictures below are illustrations, not screenshots.

<p>
  <img src="docs/images/en/smartscreen-1.png" alt="Illustration: the warning window with the More info link and a Don't run button" width="360">
  <img src="docs/images/en/smartscreen-2.png" alt="Illustration: the same window after More info, with a Run anyway button" width="360">
</p>

If your browser blocks the download, choose **Keep** in the download list.

### Check the file

Compare its SHA256 with `SHA256SUMS.txt` on the release page:

```powershell
Get-FileHash .\ells-setup-0.2.0.exe -Algorithm SHA256
```

You can also scan it at [VirusTotal](https://www.virustotal.com/), or follow the scan link in the release notes.

## First steps

ells starts in Korean on a Korean Windows and in English on any other; you can change it in the settings. On first launch a tutorial is offered; it calls no AI. Connect the AI you want on the **Connections** screen, then:

**1. Place stations.** Add one station for each job, and say which AI does what.

<img src="docs/images/en/step1.png" alt="The editor with the critique station selected and its settings on the right" width="640">

**2. Connect lines.** Lines set the order. A line can also go back when the score is too low.

<img src="docs/images/en/step2.png" alt="Five stations joined by lines, with a line from the score back to the critique" width="640">

**3. Run.** The AIs work in turn. When they finish, the result document is at the top.

<img src="docs/images/en/step3.png" alt="A finished run with the polished text above the line of stations" width="640">

## Example teams

| Line | Team | What it does | Stations |
| --- | --- | --- | --- |
| 🟢 | Paper summary | Pulls out the key points and explains them simply | 5 |
| 🟠 | Research report review | Checks logic, experiment design and wording separately | 6 |
| 🔵 | Writing polish | Critiques and rewrites, and tries again on a low score | 5 |
| 🟢 | Meeting notes | Turns notes into decisions and to-dos | 3 |
| 🟠 | Workbook maker | Writes questions and has another AI solve them | 5 |
| 🔵 | Code review | Looks for bugs and hard-to-read code | 5 |

There are also templates for distillation loops, where a large model teaches a small one and the passing answers are collected as training data.

## How it works

```mermaid
flowchart LR
  input["Your text or files"] --> a["Station: critique"]
  a --> b["Station: rewrite"]
  b --> c["Station: score"]
  c -- "score too low" --> a
  c --> out["Result document"]
  runners["Runners: Claude Code, Codex CLI, Gemini CLI, Ollama, API key"] -. "each station uses one" .-> b
```

Each station hands its instructions and the previous output to a runner, the AI tool you connected. Every call is recorded on your PC with its prompt, reply, tokens and cost.

<a id="with-the-installer-recommended"></a>

## Privacy and data

- What leaves your PC is the text you have an AI work on, sent to the AI company you chose (with Ollama it stays on your PC), and requests you start yourself, such as testing an API key or downloading a model.
- ells sends no usage statistics and has no server.
- The installed app keeps records, results, logs and backups in `%APPDATA%\ells`. A source copy keeps them in `data/` in the repository.
- API keys are kept only in a settings file (`.env`) on your PC.

Details: [PRIVACY.md](PRIVACY.md).

## Questions

**Does it cost anything?** ells is free. AI usage is charged to the accounts you connect; the author neither receives money nor pays for you. Ollama and practice mode cost nothing.

**Is it safe?** All the source code is public. Windows warns because the installer is not signed; you can check the file with its SHA256 value and VirusTotal. AI results can be wrong, so check them before any important decision.

**Mac or Linux?** Only Windows 10 and 11 for now.

**Where is my data?** In `%APPDATA%\ells`. Uninstalling keeps that folder unless you tick **Also delete records and results** in the uninstall window. A silent uninstall (`/S`) always keeps it.

## Run from source

You need [Node.js](https://nodejs.org) 24, [uv](https://docs.astral.sh/uv/) and Git.

```powershell
git clone https://github.com/ells-app/ells.git
```

```powershell
cd ells
```

```powershell
npm run setup
```

```powershell
npm run dev
```

Then open <http://localhost:3000>. Tests, ports and building the installer are described in [CONTRIBUTING.md](CONTRIBUTING.md). A source copy also has an `ells` command that runs a team file without the web page: [docs/CLI.md](docs/CLI.md).

> The `main` branch is the version under development. For everyday use, take the installer from a release.

## Roadmap

[docs/ROADMAP.md](docs/ROADMAP.md)

## Contributing

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Code of conduct](CODE_OF_CONDUCT.md) · [Troubleshooting](docs/TROUBLESHOOTING.md)

## Trademarks

Claude and Claude Code are trademarks of Anthropic, ChatGPT and Codex of OpenAI, Gemini of Google, and Ollama of Ollama. ells is not affiliated with these companies, nor sponsored or endorsed by them.

## License

[MIT](LICENSE). ells is provided as is, without warranty of any kind.

## Thanks

Built with open source software including Next.js, React, React Flow, Tailwind CSS, zustand, elkjs, FastAPI, SQLModel, uvicorn, LiteLLM, pypdf and python-docx. The full list is in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## What does "ells" mean?

Two L's. The two pieces of the logo are L shapes that interlock around one task. They are also the LL in LLM.
