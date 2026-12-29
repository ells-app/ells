// Builds ellsSwitch.exe (the on/off window for the servers) with the C# compiler that ships with Windows.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

if (process.platform !== "win32") {
  console.error("The switch app is for Windows. Use `npm run dev` elsewhere.");
  process.exit(1);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (data) => (data.reduce((c, b) => CRC[(c ^ b) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body), body.length + 4);
  return out;
};

/** The logo (docs/design/logo, 48 units) on a white tile, so it also shows on a dark taskbar. */
function png(size) {
  const inside = (x, y, [x0, y0, x1, y1]) => x >= x0 && x < x1 && y >= y0 && y < y1;
  const ink = [[6, 6, 30, 16], [6, 16, 16, 30], [18, 32, 42, 42], [32, 18, 42, 32]];
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const x = ((px + 0.5) / size) * 48;
      const y = ((py + 0.5) / size) * 48;
      const colour = inside(x, y, [20, 20, 28, 28]) ? [0x35, 0x56, 0xa6] : ink.some((r) => inside(x, y, r)) ? [0x1b, 0x1f, 0x24] : [255, 255, 255];
      rows.set([...colour, 255], py * (size * 4 + 1) + 1 + px * 4);
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(size, 0);
  head.writeUInt32BE(size, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

function ico(sizes) {
  const images = sizes.map(png);
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  sizes.forEach((size, i) => {
    const at = 6 + 16 * i;
    head.set([size % 256, size % 256, 0, 0], at);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(images[i].length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += images[i].length;
  });
  return Buffer.concat([head, ...images]);
}

mkdirSync(path.join(root, "data"), { recursive: true });
const icon = path.join(root, "data", "switch.ico");
writeFileSync(icon, ico([16, 32, 48, 256]));

const csc = path.join(process.env.WINDIR ?? "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
const result = spawnSync(csc, [
  "/nologo", "/target:winexe", "/codepage:65001", `/win32icon:${icon}`, `/out:${path.join(root, "ellsSwitch.exe")}`,
  "/r:System.Windows.Forms.dll", "/r:System.Drawing.dll", "/r:System.Management.dll", "/r:System.Core.dll",
  ...["AgentLoomSwitch.cs", "LogWindow.cs"].map((f) => path.join(root, "tools", "switch", f)),
], { stdio: "inherit" });
process.exit(result.status ?? 1);
