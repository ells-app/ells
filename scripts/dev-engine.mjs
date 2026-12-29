// The engine for `npm run dev`: run it, and start it again when a source file changes.
//
// Why not `uvicorn --reload`: on Windows it stops the old process with a Ctrl+C event, which reaches every process
// on the console, so the web server went down with it. Here the old process tree is ended by its id instead.
import { spawn, spawnSync } from "node:child_process";
import { watch } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const windows = process.platform === "win32";
const args = ["scripts/uv.mjs", "run", "--directory", "apps/engine", "uvicorn", "agentloom.main:app", "--port", "8765"];

let child = null;
let restarting = false;
let timer = null;
const started = Date.now();

function start() {
  // Outside Windows the child leads its own process group, so the whole tree can be signalled at once.
  child = spawn(process.execPath, args, { cwd: root, stdio: "inherit", detached: !windows });
  const mine = child;
  mine.on("exit", (code) => {
    if (child !== mine) return;
    child = null;
    if (restarting) {
      restarting = false;
      start();
    } else if (Date.now() - started < 10_000) process.exit(code ?? 1); // never came up (port taken, uv missing)
    else console.log(`engine stopped (exit ${code}); it starts again when a source file changes`);
  });
}

function stop() {
  if (!child) return;
  if (windows) spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)], { stdio: "ignore" });
  else process.kill(-child.pid, "SIGTERM");
}

watch(path.join(root, "apps", "engine", "agentloom"), { recursive: true }, (_event, file) => {
  if (!file?.endsWith(".py")) return;
  clearTimeout(timer);
  timer = setTimeout(() => {
    console.log(`${file} changed: restarting the engine`);
    if (!child) return start();
    restarting = true;
    stop();
  }, 300);
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    restarting = false;
    stop();
    process.exit(0);
  });
}

start();
