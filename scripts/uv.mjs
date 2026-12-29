// Runs `uv` with a repo-local managed Python (.uv-python/).
//
// Why: uv's default Python location is %APPDATA%\uv\python. Some launchers
// (e.g. sandboxed desktop apps) give child processes a private copy of %APPDATA%,
// which breaks uv's directory junctions ("Missing expected target directory for
// Python minor version link"). A repo-local install dir behaves the same in every
// shell, and the .venv created from it stays valid everywhere.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const env = { ...process.env, UV_PYTHON_INSTALL_DIR: path.join(root, ".uv-python") };

const child = spawn("uv", process.argv.slice(2), { stdio: "inherit", env });
child.on("error", (err) => {
  console.error(`Could not start uv (${err.message}). Install it with: winget install astral-sh.uv`);
  process.exit(127);
});
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
