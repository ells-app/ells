# The `ells` command

*한국어: [CLI.ko.md](CLI.ko.md)*

`ells` runs a team without the web page and clears out old records. It comes with a **source install** only
([Run from source](../README.md#run-from-source)). The installer does not add it.

Run the commands in the repository folder. Its messages follow the language chosen in the settings (Windows' language until you choose).

| Command | What it does |
|---|---|
| `ells run` | Runs one team from a `.ells.json` file. |
| `ells prune` | Lists old run records, and deletes them when you say so. |

`ells --help`, `ells run --help` and `ells prune --help` print the options.

## `ells run`

Runs a team file and prints each step. To get the file, open the team in the editor and choose
**지금 그래프 내보내기** (export the current graph) in the menu. The run uses the text already typed into the input
station, and the AI each station is set to, so **it uses your AI accounts like a run in the app does**.

```powershell
uv run --project apps/engine ells run team.ells.json
```

Stop before it costs too much:

```powershell
uv run --project apps/engine ells run team.ells.json --max-calls 10
```

| Option | Meaning |
|---|---|
| `--item-limit N` | Use at most N items, when the input holds several. |
| `--max-calls N` | Pause after N model calls. |
| `--max-tokens N` | Pause after N tokens. |
| `--max-cost-usd X` | Pause after X US dollars. |
| `--data-dir DIR` | Where records are written. Default: `data` in the repository, or `ELLS_DATA_DIR` if set. |
| `--quiet` | Print only the summary and the last outputs. |
| `--auto-approve` | Approve every "person approves" station without asking. |

A limit is checked after each station, so the station that is running finishes first.

A team with a "person approves" station needs `--auto-approve`. Without it the command waits, and a run started from
the command line cannot be approved on the web page. Press `Ctrl+C`, then run it again with `--auto-approve`, or run the
team in the app.

| Exit code | Meaning |
|---|---|
| 0 | Finished. |
| 1 | Failed or stopped. |
| 2 | The file could not be read or has errors; nothing ran. |
| 3 | Paused at a limit. |

The run is stored like any other, so it also shows in the run list of the web app that uses the same data folder.

## `ells prune`

Lists the runs that started longer ago than the age you give. It deletes them, with their checkpoints and files, **only
with `--yes`**. Runs that are still going are never touched. Deleting cannot be undone.

```powershell
uv run --project apps/engine ells prune --older-than 30d
```

```powershell
uv run --project apps/engine ells prune --older-than 30d --yes
```

| Option | Meaning |
|---|---|
| `--older-than AGE` | Required. Hours, days or weeks: `12h`, `30d`, `2w`. |
| `--dry-run` | Only list, even with `--yes`. |
| `--yes` | Really delete. |
| `--data-dir DIR` | Which records to look at. Same default as for `run`. |

The installed app keeps its records elsewhere (`%APPDATA%\ells`); these commands leave them alone unless you point
`--data-dir` there.
