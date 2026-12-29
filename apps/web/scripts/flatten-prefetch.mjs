// A static export built on Windows writes a page's prefetch data into folders (`__next.runs/view/__PAGE__.txt`),
// while the browser asks for one file with dots (`__next.runs.view.__PAGE__.txt`), which then is a 404.
// Runs after `npm run build`; without an exported `out` folder there is nothing to do.
import { existsSync, readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";

const out = path.resolve(import.meta.dirname, "../out");

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));

function flatten(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(dir, entry.name);
    if (!entry.name.startsWith("__next.")) {
      flatten(full);
      continue;
    }
    for (const file of files(full)) renameSync(file, path.join(dir, path.relative(dir, file).split(path.sep).join(".")));
    rmSync(full, { recursive: true });
  }
}

if (existsSync(out)) flatten(out);
