# Changelog

A short note of what appeared on each date, newest first.

## 2026-12-30 — 0.2.0

- English interface: screens, messages, example teams, sample papers, the instructions sent to the AI and the installer. ells follows the Windows language (Korean, otherwise English) and the settings let you choose.
- The first screens introduce ells as a way to put a team of AIs to work; the tutorial now builds a small writing team.
- "Try once in practice mode" on an example team runs it to the end without any AI account or cost.
- "Check for updates" in the settings. It asks GitHub only when you click it.
- Error messages say what happened and what to do, without internal codes; the `ells` command follows your language.
- Fixed missing-file (404) requests when moving between pages in the installed app.
- Installs over 0.1.0 and keeps your graphs, run history, settings and keys.

## 2026-12-28 — AgentLoom is now ells

- The app was renamed from AgentLoom to ells. Two L's interlock around one task — the LL in LLM.
- Installed app: `ells-setup-<version>.exe`, data in `%APPDATA%\ells\`. On the first start an existing `%APPDATA%\AgentLoom\` folder is copied over and left in place.
- Environment variables are now `ELLS_*`; the old `AGENTLOOM_*` names are still read for a while, with a warning.
- Graph files are exported as `<name>.ells.json`; old files still import.

## 2026-12-28

- A Windows installer (version 0.1.0): no terminal needed, data in `%APPDATA%\ells`, and an "about" section in settings.
- Run and comparison pages moved to `/runs/view?id=…` and `/experiments/view?id=…`; old addresses are redirected.
- The engine's API moved under `/api`.
- Only the ten newest database backups are kept; the number can be changed in settings.
- The project folder used is only the one chosen on the connections screen.
- Added a README, the MIT license and the list of third-party licenses.

## 2026-12-27

- GPT and Gemini connections (Codex CLI, Gemini CLI, API keys) and a choice of helper AI.
- General AI teams: put files in, get result documents out, connect tools.
- Version comparison: AI judge scores, or picking by hand.
- Run history: rename, run again, archive, delete, export results as a zip.
- An archive filter and selection mode on both lists, and rules for deleting graphs that have runs.
- Fixed the engine refusing connections on Windows.

## 2026-12-26

- Home screen, first-launch screen, logo and a list of your graphs.
- Connections screen with a connection helper, and tidying of Ollama models.
- Dark mode.
- A small Windows app that starts and stops the servers.

## 2026-12-25

- New station editor, run result and comparison screens.
- First-run tutorial and start screen.
- Screen text gathered in one place and rewritten in plain, friendly Korean.

## 2026-12-24

- Graphs drawn as a subway map, with card and map views and automatic tidying.
- A light design, and run pages that show the result first.

## 2026-12-22 to 23

- Training, model registration and evaluation stations.
- A promotion rule based on evaluation results, and training rounds run as a graph.

## 2026-12-20

- Distillation loop example, A/B comparison, ablation experiments and auto tuning.
- Taking turns to fit local models into memory.
- Parallel lines, router station, API runner and editing by describing the change.

## 2026-12-19

- First version: graph editor, execution engine, checkpoints and run history.
