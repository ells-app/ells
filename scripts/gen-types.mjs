// Engine OpenAPI -> apps/web/src/types/api.ts (single source of truth: engine schema).
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";

function run(cmd, args) {
  console.log(`> ${cmd} ${args.join(" ")}`);
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: true });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

mkdirSync("apps/web/src/types", { recursive: true });
// The engine runs with cwd=apps/engine, so pass an absolute output path.
const specPath = path.resolve("apps/web/openapi.json");
run("node", [
  "scripts/uv.mjs", "run", "--directory", "apps/engine",
  "python", "-m", "agentloom.tools.export_openapi", `"${specPath}"`,
]);
run("npm", [
  "--prefix", "apps/web", "exec", "--", "openapi-typescript",
  `"${specPath}"`, "-o", `"${path.resolve("apps/web/src/types/api.ts")}"`,
]);
