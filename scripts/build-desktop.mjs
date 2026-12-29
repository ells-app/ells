// The Windows installer: static web pages -> engine.exe (PyInstaller) -> Tauri + NSIS. Needs Rust and the C++ build tools.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const desktop = path.join(root, "apps", "desktop");
const build = path.join(desktop, "build");

const env = { ...process.env };
const pathKey = Object.keys(env).find((k) => k.toLowerCase() === "path") ?? "PATH";
env[pathKey] = [path.join(os.homedir(), ".cargo", "bin"), env[pathKey]].join(path.delimiter);
// The program must not carry the folder names of the PC that built it.
env.RUSTFLAGS ??= `--remap-path-prefix=${os.homedir()}=~ --remap-path-prefix=${root}=agentloom`;

function run(command, args, cwd = root, extra = {}) {
  console.log(`> ${command} ${args.join(" ")}`);
  const r = spawnSync(command, args, { cwd, stdio: "inherit", shell: process.platform === "win32", env: { ...env, ...extra } });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

// 1. the pages, asking the engine that serves them ("" = the page's own address)
rmSync(path.join(root, "apps", "web", "out"), { recursive: true, force: true });
run("npm", ["--prefix", "apps/web", "run", "build"], root, { ELLS_EXPORT: "1", NEXT_PUBLIC_ENGINE_URL: "" });

// 2. the engine with templates and pages inside
run("node", ["scripts/uv.mjs", "run", "--directory", "apps/engine", "--group", "build", "pyinstaller", "../desktop/engine.spec",
  "--noconfirm", "--distpath", "../desktop/build/dist", "--workpath", "../desktop/build/work"]);

run(path.join(build, "dist", "ells-engine", "ells-engine.exe"), ["--self-check"]);

// 3. the window and the installer
const bundle = path.join(desktop, "src-tauri", "target", "release", "bundle", "nsis");
rmSync(bundle, { recursive: true, force: true });
run("node", ["../../node_modules/@tauri-apps/cli/tauri.js", "build"], desktop);

// 4. one folder with what goes into a release
const out = path.join(build, "release");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const sums = readdirSync(bundle).filter((f) => f.endsWith(".exe")).map((name) => {
  const released = name.replace(/^ells_(.+)_x64-setup\.exe$/, "ells-setup-$1.exe");
  copyFileSync(path.join(bundle, name), path.join(out, released));
  return `${createHash("sha256").update(readFileSync(path.join(out, released))).digest("hex")}  ${released}`;
});
writeFileSync(path.join(out, "SHA256SUMS.txt"), sums.join("\n") + "\n");
console.log(sums.join("\n"));
