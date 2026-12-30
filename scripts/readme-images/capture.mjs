// Takes the README pictures of both languages (docs/images/<ko|en>/step1-3.png and demo.gif) from a throwaway
// engine with practice-mode (mock) AI only. Needs `npm run setup`, the static web pages and Microsoft Edge:
//   $env:ELLS_EXPORT='1'; $env:NEXT_PUBLIC_ENGINE_URL=''; npm --prefix apps/web run build
//   node scripts/readme-images/capture.mjs [ko|en]     (default: both)
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openBrowser, sleep, until } from "./browser.mjs";

const app = path.resolve(import.meta.dirname, "../..");
const pages = path.join(app, "apps", "web", "out");
if (!existsSync(path.join(pages, "index.html"))) throw new Error("build the static web pages first (see the top of this file)");

const LANGUAGES = {
  ko: {
    templates: [], lineMap: "노선도로 보기", start: "실행", team: "글 다듬기 팀",
    replies: {
      critic: ["첫 문장이 길어요. 주장 하나만 남기고 나누면 읽기 쉬워져요."],
      rewrite: ["# 고친 글\n\n빛의 색은 식물이 자라는 속도를 바꿔요. 같은 조건에서 세 번 재어 보니 빨간빛에서 가장 빨리 자랐어요."],
      score: ['{"score": 72, "feedback": "근거가 되는 숫자를 넣어 주세요."}', '{"score": 88, "feedback": "좋아요."}'],
    },
    draft: "빛 색에 따라 식물 자라는 게 달랐음. 빨간빛이 제일 빨랐던 것 같음.",
  },
  en: {
    templates: ["en"], lineMap: "View line map", start: "Run", team: "Writing polish team",
    replies: {
      critic: ["The first sentence is long. Keep one claim and split the rest."],
      rewrite: ["# Revised text\n\nThe colour of light changes how fast a plant grows. Measured three times under the same conditions, it grew fastest in red light."],
      score: ['{"score": 72, "feedback": "Add the numbers behind it."}', '{"score": 88, "feedback": "Good."}'],
    },
    draft: "plants grew different with light color. red seemed fastest i think.",
  },
};

for (const lang of process.argv[2] ? [process.argv[2]] : Object.keys(LANGUAGES)) {
const words = LANGUAGES[lang];
const out = path.join(app, "docs", "images", lang);
mkdirSync(out, { recursive: true });

// Nothing of the real data folder or keys is read.
const data = mkdtempSync(path.join(tmpdir(), "ells-shots-"));
const frames = mkdtempSync(path.join(tmpdir(), "ells-frames-"));
const PORT = 47911;
const code = [
  "import uvicorn, pathlib",
  "from agentloom.app import create_app",
  "from agentloom.web import serve",
  `uvicorn.run(serve(create_app(), pathlib.Path(r'${pages}')), host='127.0.0.1', port=${PORT}, log_level='warning')`,
].join("\n");
const engine = spawn(path.join(app, "apps", "engine", ".venv", "Scripts", "python.exe"), ["-X", "utf8", "-B", "-c", code], {
  cwd: path.join(app, "apps", "engine"),
  stdio: "inherit",
  env: { ...process.env, ELLS_DATA_DIR: data, ELLS_ENV_FILE: path.join(data, ".env"), APPDATA: path.join(data, "appdata"), ELLS_LANG: lang },
});

const origin = `http://127.0.0.1:${PORT}`;
const api = async (where, method = "GET", body) => {
  const r = await fetch(`${origin}/api${where}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error(`${method} ${where}: ${r.status} ${await r.text()}`);
  return r.json();
};

// The example team with every AI replaced by a written practice reply. It goes back once (72 points, then 88).
const { replies, draft } = words;
const template = JSON.parse(readFileSync(path.join(app, "templates", ...words.templates, "writing-polish.json"), "utf8"));
const spot = { input: 0, critic: 330, rewrite: 660, score: 990, output: 1320 };
const team = (delay) => {
  const nodes = structuredClone(template.nodes);
  for (const node of nodes) {
    node.ui = { card_pos: { x: spot[node.id], y: 0 } };
    if (node.type === "input") node.config = { ...node.config, text: draft };
    if (node.type === "session") {
      const params = { mock_responses: replies[node.id], ...(delay && { mock_delay_ms: delay }) };
      node.config = { ...node.config, runner: "mock", model: "", params };
    }
  }
  return { nodes, edges: template.edges };
};

let browser;
try {
  await until(() => fetch(`${origin}/api/graphs`).then((r) => r.ok), 60000);
  const settings = await api("/settings");
  await api("/settings", "PUT", { ...settings, tutorial_seen: true });
  const graph = await api("/graphs", "POST", { name: words.team, ...team(0) });
  const slow = await api("/graphs", "POST", { name: words.team, ...team(850) });

  browser = await openBrowser({ width: 1280, height: 900, scale: 2 });
  const { run, go, scheme, send, size } = browser;
  const shot = async (file, options) => {
    if (lang === "en") {
      const korean = await run(`document.body.innerText.match(/[ㄱ-ㅣ가-힣].*/)?.[0] ?? ""`);
      if (korean) throw new Error(`Korean on an English picture (${path.basename(file)}): ${korean}`);
    }
    await browser.shot(file, options);
  };
  const box = (selector) => run(`(() => { const b = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return b && { x: b.x, y: b.y, width: b.width, height: b.height }; })()`);
  const mouse = (type, x, y) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  const press = (label) => run(`[...document.querySelectorAll('button')].find((e) => e.innerText.trim() === ${JSON.stringify(label)}).click()`);
  const editor = async (id) => {
    await size(1280, 900);
    await go(`${origin}/`);
    await run(`localStorage.setItem('agentloom.graphId', ${JSON.stringify(id)})`);
    await go(`${origin}/editor`);
    await until(() => run(`document.querySelectorAll('.react-flow__node').length > 0`));
    await sleep(1500);
  };
  const zoom = () => run(`new DOMMatrix(getComputedStyle(document.querySelector('.react-flow__viewport')).transform).a`);
  const zoomTo = async (target) => {
    const flow = await box(".react-flow");
    for (let i = 0; i < 12 && Math.abs((await zoom()) - target) > 0.002; i++) {
      await send("Input.dispatchMouseEvent", { type: "mouseWheel", x: flow.x + flow.width / 2, y: flow.y + flow.height / 2, deltaX: 0, deltaY: -Math.log2(target / (await zoom())) / 0.002 });
      await sleep(400);
    }
    if (Math.abs((await zoom()) - target) > 0.01) throw new Error(`the canvas stayed at ${await zoom()}`);
  };
  // Drags the empty canvas, so that what is at (from) ends up at (to).
  const pan = async (from, to) => {
    const start = { x: 40, y: 820 };
    await mouse("mousePressed", start.x, start.y);
    for (let i = 1; i <= 8; i++) await mouse("mouseMoved", start.x + ((to.x - from.x) * i) / 8, start.y + ((to.y - from.y) * i) / 8);
    await mouse("mouseReleased", start.x + to.x - from.x, start.y + to.y - from.y);
    await sleep(600);
  };
  const center = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
  // Everything that is drawn of the line map: lines, station marks and the words themselves.
  const drawing = () => run(`(() => {
    const boxes = [...document.querySelectorAll('.react-flow__edge-path, .react-flow__node span, .react-flow__handle')].map((e) => e.getBoundingClientRect());
    for (const root of document.querySelectorAll('.react-flow__node, .react-flow__edgelabel-renderer')) {
      const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) { const range = document.createRange(); range.selectNodeContents(walk.currentNode); boxes.push(...range.getClientRects()); }
    }
    const b = boxes.filter((r) => r.width > 0 || r.height > 0);
    const x = Math.min(...b.map((r) => r.left)), y = Math.min(...b.map((r) => r.top));
    return { x, y, width: Math.max(...b.map((r) => r.right)) - x, height: Math.max(...b.map((r) => r.bottom)) - y };
  })()`);
  const lineMap = async (id, scale = 0.98) => {
    await editor(id);
    await press(words.lineMap);
    await sleep(1500);
    await zoomTo(scale);
    await pan(center(await drawing()), { x: 480, y: 480 });
  };

  await scheme("light");

  // Step 1: one station picked with a real click, its settings open on the right.
  await editor(graph.id);
  const card = center(await box('.react-flow__node[data-id="critic"]'));
  await mouse("mousePressed", card.x, card.y);
  await mouse("mouseReleased", card.x, card.y);
  await sleep(1200);
  await zoomTo(1);
  await pan(center(await box('.react-flow__node[data-id="critic"]')), { x: 760, y: 340 });
  await shot(path.join(out, "step1.png"), { clip: { x: 440, y: 64, width: 840, height: 500 } });

  // Step 2: the line map, with the line that goes back.
  await lineMap(graph.id);
  const map = await drawing();
  if (map.width > 836) throw new Error(`the line map is ${map.width} wide, the picture 840`);
  const clip = { x: map.x + map.width / 2 - 420, y: map.y - 28, width: 840, height: map.height + 56 };
  await shot(path.join(out, "step2.png"), { clip });

  // Demo, first part: the same map while the team runs.
  await lineMap(slow.id, 0.9); // a little smaller: the running labels are longer
  const stage = await drawing();
  const stageClip = { x: stage.x + stage.width / 2 - 420, y: stage.y + stage.height / 2 - 180, width: 840, height: 360 };
  const list = [];
  const first = '.react-flow__node[data-id="input"]';
  const firstY = (await box(first)).y;
  const frame = async (area) => {
    const file = path.join(frames, `${String(list.length).padStart(4, "0")}.png`);
    const at = Date.now();
    // the toolbar can grow once the run starts and push the map down, so the cut follows the first station
    const moved = area === stageClip ? (await box(first)).y - firstY : 0;
    await shot(file, { clip: { ...area, y: area.y + moved } });
    list.push({ file, at });
  };
  await frame(stageClip);
  await press(words.start);
  const started = Date.now();
  let status = "";
  while (status !== "completed") {
    await frame(stageClip);
    await sleep(150);
    status = (await api("/runs")).find((r) => r.graph_id === slow.id)?.status ?? "";
    if (status === "failed" || Date.now() - started > 60000) throw new Error(`the demo run did not finish: ${status}`);
  }
  await sleep(500);
  await frame(stageClip);
  const [finished] = (await api("/runs")).filter((r) => r.graph_id === slow.id);

  // Demo, last part: the result document.
  await size(840, 900);
  await go(`${origin}/runs/view?id=${finished.id}`);
  await sleep(2000);
  const result = { x: 0, y: 56, width: 840, height: 360 };
  await frame(result);
  writeFileSync(path.join(frames, "list.json"), JSON.stringify({ frames: list, result: list.length - 1 }));

  // Step 3: "how it was made" opened under the result document.
  await size(840, 900);
  await go(`${origin}/runs/view?id=${finished.id}`);
  await sleep(2000);
  await run(`document.querySelector('[data-testid="how-made"]').click()`);
  await sleep(1500);
  const strip = await box('[data-testid="run-strip"]');
  await shot(path.join(out, "step3.png"), { clip: { x: 0, y: 56, width: 840, height: strip.y + strip.height - 56 } });

  const gif = spawnSync("node", [path.join(app, "scripts", "uv.mjs"), "run", "--no-project", "--with", "pillow", "python", path.join(import.meta.dirname, "gif.py"), frames, path.join(out, "demo.gif")], { stdio: "inherit" });
  if (gif.status !== 0) throw new Error("could not write demo.gif");
} finally {
  await browser?.close();
  engine.kill();
  await sleep(1000);
  rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  if (!process.env.ELLS_KEEP_FRAMES) rmSync(frames, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  else console.log("frames kept in", frames);
}
}
