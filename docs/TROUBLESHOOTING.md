# Troubleshooting

English | [한국어](TROUBLESHOOTING.ko.md)

Button names are those of the English interface (version 0.2.0 and later). Version 0.1.0 is Korean only.

## Windows says "Windows protected your PC"

ells has no paid code signing certificate. Check that the file came from this repository, then click **More info** and **Run anyway**. See [the README](../README.md#windows-warning) for how to check the file.

## The browser blocks the download

Choose **Keep** in the browser's download list.

## An AI shows as not connected

1. Open the **Connections** screen.
2. Press **Connect** next to the AI and follow the steps.
3. Press **Check again**.

## Practice without an AI

Set the AI of a station to **Practice mode**. It calls no model and costs nothing.

## Something else is wrong

The installed app writes a log to `%APPDATA%\ells\logs\engine.log`. [Open an issue](https://github.com/ells-app/ells/issues) and attach the lines around the error. Remove personal information and API keys first. Report security problems as described in [SECURITY.md](../SECURITY.md), not in a public issue.

## Running from source

The web app uses port 3000 and the engine port 8765. Stop whatever else uses them.
