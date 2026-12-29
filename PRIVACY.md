# Privacy

[한국어](PRIVACY.ko.md)

As of December 29, 2026.

## The app

ells runs on your PC. It has no server, no account and sends no usage statistics. It can only be reached from your own PC.

## Where your data is

| How you run it | Records, results, logs, backups and settings |
| --- | --- |
| Installed app | `%APPDATA%\ells` |
| From source | `data/` in the repository |

To delete everything, tick **Also delete records and results** while uninstalling, or delete the folder yourself.

## API keys

Keys you enter are stored only in a settings file (`.env`) on your PC and are not sent to the makers of ells. A key is passed to its AI company to authenticate your calls.

## What leaves your PC

- **Text you have an AI work on**, including what you attach, goes to the AI company you choose and falls under that company's privacy policy. Ollama processes it on your PC.
- **Testing an API key** sends one very small request to that company.
- **Check for updates** in the settings asks GitHub for the newest version, only when you click it. GitHub may then keep access logs such as your IP address.
- **Downloading a model** in the app asks Ollama to fetch it from Ollama's servers.
- **The AI tools you connect** (Claude Code, Codex CLI, Gemini CLI, Ollama) are separate programs. What they collect themselves is set by their makers.

## The website

The website collects nothing about visitors and has no cookies or analytics. GitHub Pages, which serves it, may keep access logs such as IP addresses.

## Contact

Use [GitHub issues](https://github.com/ells-app/ells/issues). Report security problems privately, as described in [SECURITY.md](SECURITY.md), not in a public issue.
