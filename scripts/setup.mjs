// Cross-platform setup: installs web deps and syncs the engine venv.
import { spawnSync } from "node:child_process";

function run(cmd, args) {
  console.log(`\n> ${cmd} ${args.join(" ")}`);
  // shell:true is required on Windows for .cmd shims (npm); args here are constants.
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: true });
  if (r.status !== 0) {
    console.error(`\nFailed: ${cmd} ${args.join(" ")}`);
    process.exit(r.status ?? 1);
  }
}

run("npm", ["install"]); // root tools (concurrently, ...) used by dev/test
run("npm", ["--prefix", "apps/web", "install"]);
run("node", ["scripts/uv.mjs", "sync", "--directory", "apps/engine"]);
console.log("\nSetup complete. Next: npm run dev");
