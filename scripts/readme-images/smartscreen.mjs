// Draws the English pictures of the Windows warning (docs/images/en/smartscreen-1.png and -2.png). They are
// illustrations with the window's own words, not screenshots: an English Windows is needed for those. They are drawn
// in the style of the website so that nobody takes them for the real window. Needs Microsoft Edge.
//   node scripts/readme-images/smartscreen.mjs
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { openBrowser } from "./browser.mjs";

const out = path.resolve(import.meta.dirname, "../../docs/images/en");
mkdirSync(out, { recursive: true });

const page = (body) => `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; width: 532px; height: 400px; background: #fff; color: #14171a; font: 16px/1.6 "Noto Sans KR", "Segoe UI", sans-serif; }
  main { position: absolute; inset: 0; border: 2px solid #14171a; padding: 34px 36px; box-sizing: border-box; }
  .tag { position: absolute; top: 10px; right: 14px; color: #6b727c; font-size: 13px; }
  h1 { margin: 0 0 20px; font-size: 26px; font-weight: 700; }
  .text { height: 9px; margin: 0 0 11px; background: #e2e4e7; }
  .more { display: inline-block; margin-top: 8px; text-decoration: underline; text-underline-offset: 4px; }
  dl { display: grid; grid-template-columns: 96px 1fr; margin: 18px 0 0; }
  dt { color: #5f6670; } dd { margin: 0; }
  .buttons { position: absolute; right: 36px; bottom: 32px; display: flex; gap: 14px; }
  .button { border: 1px solid #14171a; padding: 6px 20px; }
  .click { outline: 3px solid #3556a6; outline-offset: 4px; }
</style><main><span class="tag">Illustration</span><h1>Windows protected your PC</h1>
<div class="text" style="width:100%"></div><div class="text" style="width:92%"></div><div class="text" style="width:48%"></div>${body}</main>`;

const pictures = [
  `<span class="more click">More info</span><div class="buttons"><span class="button">Don't run</span></div>`,
  `<dl><dt>App:</dt><dd>ells-setup-0.2.0.exe</dd><dt>Publisher:</dt><dd>Unknown publisher</dd></dl>
   <div class="buttons"><span class="button click">Run anyway</span><span class="button">Don't run</span></div>`,
];

const folder = mkdtempSync(path.join(tmpdir(), "ells-warning-"));
const browser = await openBrowser({ width: 532, height: 400, scale: 2 });
try {
  await browser.size(532, 400, 2);
  for (const [i, body] of pictures.entries()) {
    const file = path.join(folder, `${i + 1}.html`);
    writeFileSync(file, page(body));
    // a narrow window would count as a phone and be laid out wider, so the size is set as a desktop one
    await browser.send("Emulation.setDeviceMetricsOverride", { width: 532, height: 400, deviceScaleFactor: 2, mobile: false });
    await browser.go(pathToFileURL(file).href);
    await browser.shot(path.join(out, `smartscreen-${i + 1}.png`), { clip: { x: 0, y: 0, width: 532, height: 400 } });
  }
} finally {
  await browser.close();
  rmSync(folder, { recursive: true, force: true });
}
