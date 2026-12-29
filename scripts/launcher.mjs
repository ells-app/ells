// A small local page with buttons that start and stop `npm run dev`. No dependencies; listens on this PC only.
import { spawn, spawnSync } from "node:child_process";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 3999;
const URL_HERE = `http://127.0.0.1:${PORT}`;
const APP_URL = "http://localhost:3000";
const windows = process.platform === "win32";

let child = null; // the `npm run dev` started from here
let log = [];

const listening = (port) =>
  new Promise((done) => {
    const socket = net.connect({ port, host: "localhost" });
    const end = (up) => (socket.destroy(), done(up));
    socket.setTimeout(1000, () => end(false));
    socket.once("connect", () => end(true));
    socket.once("error", () => end(false));
  });

async function state() {
  const [web, engine] = await Promise.all([listening(3000), listening(8765)]);
  return { web, engine, mine: child !== null, log: log.slice(-12) };
}

function start() {
  log = [];
  const proc = windows
    ? spawn("cmd.exe", ["/d", "/s", "/c", "npm run dev"], { cwd: root })
    : spawn("npm", ["run", "dev"], { cwd: root, detached: true });
  const keep = (data) => {
    // eslint-disable-next-line no-control-regex
    log.push(...String(data).replace(/\u001b\[[0-9;]*m/g, "").split(/\r?\n/).filter(Boolean));
    log = log.slice(-200);
  };
  proc.stdout.on("data", keep);
  proc.stderr.on("data", keep);
  proc.on("error", (e) => keep(e.message));
  proc.on("close", () => {
    if (child === proc) child = null;
  });
  child = proc;
}

/** Ends only the process tree started here. */
function stop() {
  if (!child) return;
  if (windows) spawnSync("taskkill", ["/T", "/F", "/PID", String(child.pid)]);
  else process.kill(-child.pid, "SIGTERM");
  child = null;
}

/** Runs that stopping now would cut off. */
async function busy() {
  try {
    const res = await fetch("http://127.0.0.1:8765/api/runs?limit=50", { signal: AbortSignal.timeout(3000) });
    return (await res.json()).filter((r) => ["queued", "running", "waiting_quota"].includes(r.status)).length;
  } catch {
    return 0;
  }
}

const PAGE = `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><title>ells 서버 관리</title>
<style>
  body { margin: 0; background: #f4f5f5; color: #1b1f24; font: 15px/1.6 "Noto Sans KR", "Malgun Gothic", sans-serif; }
  main { max-width: 560px; margin: 48px auto; padding: 0 20px; }
  h1 { font-size: 20px; }
  .card { background: #fff; border-radius: 14px; padding: 20px 24px; }
  #status { font-size: 18px; font-weight: 700; }
  button, a.open { font: inherit; font-weight: 700; border-radius: 999px; padding: 10px 28px; border: 1px solid #1b1f24; background: #fff; color: #1b1f24; cursor: pointer; text-decoration: none; }
  button.primary { background: #1b1f24; color: #fff; }
  button:disabled { opacity: .35; cursor: default; }
  .row { display: flex; gap: 10px; margin-top: 16px; align-items: center; flex-wrap: wrap; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 12px; color: #5d6670; max-height: 220px; overflow: auto; }
  p { color: #5d6670; font-size: 13px; }
</style></head><body><main>
<h1>ells 서버 관리</h1>
<div class="card">
  <div id="status">확인 중</div>
  <div id="detail"></div>
  <div class="row">
    <button id="start" class="primary" disabled>켜기</button>
    <button id="stop" disabled>끄기</button>
    <a id="open" class="open" href="${APP_URL}" target="_blank" hidden>앱 열기</a>
  </div>
  <details><summary>서버 로그</summary><pre id="log"></pre></details>
</div>
<p>이 페이지를 띄운 검은 창을 닫으면 여기서 켠 서버도 함께 꺼진다.</p>
</main><script>
  const $ = (id) => document.getElementById(id);
  let pending = false;
  async function refresh() {
    let s;
    try { s = await (await fetch("/state")).json(); }
    catch { $("status").textContent = "관리 프로그램이 꺼져 있음"; $("start").disabled = $("stop").disabled = true; return; }
    const up = s.web && s.engine, any = s.web || s.engine;
    $("status").textContent = up ? "켜짐" : s.mine ? "켜는 중" : any ? "일부만 켜짐" : "꺼짐";
    $("detail").textContent = "웹 " + (s.web ? "응답" : "없음") + ", 엔진 " + (s.engine ? "응답" : "없음") + (any && !s.mine ? ". 다른 곳에서 켠 서버라 여기서는 끄지 않는다." : "");
    $("start").disabled = pending || s.mine || any;
    $("stop").disabled = pending || !s.mine;
    $("open").hidden = !s.web;
    $("log").textContent = s.log.join("\\n");
  }
  async function act(name) {
    if (name === "stop") {
      const n = (await (await fetch("/busy")).json()).runs;
      if (n && !confirm("진행 중인 실행이 " + n + "건 있다. 끄면 중단된다. 끌까?")) return;
    }
    pending = true; $("start").disabled = $("stop").disabled = true;
    await fetch("/" + name, { method: "POST" });
    pending = false; refresh();
  }
  $("start").onclick = () => act("start");
  $("stop").onclick = () => act("stop");
  refresh(); setInterval(refresh, 1000);
</script></body></html>`;

const server = http.createServer(async (req, res) => {
  const send = (code, body, type = "application/json") => {
    res.writeHead(code, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store" });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };
  // Other web pages must not reach the buttons: the address has to be this one, and a press has to come from this page.
  const host = req.headers.host ?? "";
  if (![`127.0.0.1:${PORT}`, `localhost:${PORT}`].includes(host)) return send(403, {});
  if (req.method === "POST") {
    if (req.headers.origin !== `http://${host}`) return send(403, {});
    if (req.url === "/start") {
      const now = await state();
      if (!child && !now.web && !now.engine) start();
    } else if (req.url === "/stop") stop();
    else return send(404, {});
    return send(200, await state());
  }
  if (req.url === "/") return send(200, PAGE, "text/html");
  if (req.url === "/state") return send(200, await state());
  if (req.url === "/busy") return send(200, { runs: await busy() });
  return send(404, {});
});

function openBrowser() {
  if (process.env.AGENTLOOM_NO_OPEN) console.warn("AGENTLOOM_NO_OPEN is the old name, use ELLS_NO_OPEN");
  if (process.env.ELLS_NO_OPEN || process.env.AGENTLOOM_NO_OPEN) return;
  const [cmd, args] = windows ? ["cmd.exe", ["/c", "start", "", URL_HERE]] : [process.platform === "darwin" ? "open" : "xdg-open", [URL_HERE]];
  spawn(cmd, args, { stdio: "ignore" }).on("error", () => {});
}

server.on("error", (e) => {
  if (e.code !== "EADDRINUSE") throw e;
  console.log(`Already running: ${URL_HERE}`);
  openBrowser();
});
server.listen(PORT, "127.0.0.1", () => {
  console.log(`ells server control: ${URL_HERE}  (close this window to stop)`);
  openBrowser();
});
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    stop();
    process.exit(0);
  });
}
