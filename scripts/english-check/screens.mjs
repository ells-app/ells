// Walks the main screens of the app in English, fails on any Korean left on a screen, and takes a light and a dark
// picture of each. Uses a throwaway engine with practice-mode (mock) AI only. Needs `npm run setup`, Microsoft Edge
// and the static web pages:
//   $env:ELLS_EXPORT='1'; $env:NEXT_PUBLIC_ENGINE_URL=''; npm --prefix apps/web run build
//   node scripts/english-check/screens.mjs [folder for the pictures]
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openBrowser, sleep, until } from "../readme-images/browser.mjs";

const app = path.resolve(import.meta.dirname, "../..");
const pages = path.join(app, "apps", "web", "out");
const out = process.argv[2] && path.resolve(process.argv[2]);
if (!existsSync(path.join(pages, "index.html"))) throw new Error("build the static web pages first (see the top of this file)");
if (out) mkdirSync(out, { recursive: true });

// Nothing of the real data folder or keys is read.
const data = mkdtempSync(path.join(tmpdir(), "ells-english-"));
const PORT = 47913;
const code = [
  "import uvicorn, pathlib",
  "from agentloom.app import create_app",
  "from agentloom.web import serve",
  `uvicorn.run(serve(create_app(), pathlib.Path(r'${pages}')), host='127.0.0.1', port=${PORT}, log_level='warning')`,
].join("\n");
const engine = spawn(path.join(app, "apps", "engine", ".venv", "Scripts", "python.exe"), ["-X", "utf8", "-B", "-c", code], {
  cwd: path.join(app, "apps", "engine"),
  stdio: "inherit",
  env: { ...process.env, ELLS_DATA_DIR: data, ELLS_ENV_FILE: path.join(data, ".env"), APPDATA: path.join(data, "appdata"), ELLS_LANG: "en" },
});

const origin = `http://127.0.0.1:${PORT}`;
const api = async (where, method = "GET", body) => {
  const r = await fetch(`${origin}/api${where}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error(`${method} ${where}: ${r.status} ${await r.text()}`);
  return r.status === 204 ? null : r.json();
};
const template = (id) => JSON.parse(readFileSync(path.join(app, "templates", "en", `${id}.json`), "utf8"));

/** Every Korean text on the page: words drawn, what a control says to a screen reader, hints and field values. */
const SCAN = `(() => {
  const hangul = /[\\uac00-\\ud7a3\\u3131-\\u318e]/, found = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const parent = walker.currentNode.parentElement;
    // the language list names Korean in Korean, on purpose
    if (parent.closest('script, style, [data-testid="language"]')) continue;
    if (hangul.test(walker.currentNode.textContent)) found.add(walker.currentNode.textContent.trim());
  }
  for (const element of document.querySelectorAll('*')) {
    for (const name of ['title', 'aria-label', 'placeholder', 'alt']) if (hangul.test(element.getAttribute(name) ?? '')) found.add(name + ': ' + element.getAttribute(name));
    if (/^(INPUT|TEXTAREA)$/.test(element.tagName) && hangul.test(element.value)) found.add('value: ' + element.value);
  }
  if (hangul.test(document.title)) found.add('title: ' + document.title);
  return [...found];
})()`;

const korean = new Map(); // screen -> what was found
let browser;
try {
  await until(() => fetch(`${origin}/api/graphs`).then((r) => r.ok), 60000);
  browser = await openBrowser({ width: 1280, height: 900 });
  const { run, go, shot, scheme, send, size } = browser;

  const look = async (name, fullPage = false) => {
    await sleep(700);
    const found = await run(SCAN);
    if (found.length) korean.set(name, found);
    if (!out) return;
    for (const mode of ["light", "dark"]) {
      await scheme(mode);
      await sleep(250);
      await shot(path.join(out, `${name}-${mode}.png`), { fullPage });
    }
    await scheme("light");
  };
  const open = async (name, where, fullPage = false) => {
    await go(`${origin}${where}`);
    await sleep(900);
    await look(name, fullPage);
  };
  /** Clicks the first match, if there is one. */
  const click = (selector) => run(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e?.click(); return !!e; })()`);
  const press = (label) => run(`(() => { const e = [...document.querySelectorAll('button, a, summary')].find((x) => x.innerText.trim() === ${JSON.stringify(label)}); e?.click(); return !!e; })()`);
  const pointer = async (selector, count = 1) => {
    const at = await run(`(() => { const b = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return b && { x: b.x + b.width / 2, y: b.y + 24 }; })()`);
    if (!at) throw new Error(`nothing to click: ${selector}`);
    for (let i = 1; i <= count; i++) {
      await send("Input.dispatchMouseEvent", { type: "mousePressed", ...at, button: "left", clickCount: i });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at, button: "left", clickCount: i });
    }
  };
  const editor = async (id, { approval = false } = {}) => {
    await go(`${origin}/`);
    await run(`localStorage.setItem('agentloom.graphId', ${JSON.stringify(id)})`);
    await go(`${origin}/editor`);
    await until(() => run(`document.querySelectorAll('.react-flow__node').length > 0`));
    await sleep(1200);
    if (!approval && (await press("Later"))) await sleep(500); // a waiting run covers the editor with its question
  };
  const finished = (id) => until(async () => {
    const got = await api(`/runs/${id}`);
    return ["completed", "failed", "waiting_human", "cancelled"].includes(got.status) && got;
  }, 90000, 500);

  await scheme("light");
  // ---- first run: nothing saved yet, the tutorial not seen
  await open("01-first-run", "/");
  const settings = await api("/settings");
  await api("/settings", "PUT", { ...settings, tutorial_seen: true });
  await open("02-home-empty", "/");

  // ---- graphs made from the English examples, every AI in practice mode
  const practice = (graph, replies = {}, extra = {}) => ({
    ...graph,
    nodes: graph.nodes.map((n) => (n.type === "session" ? { ...n, config: { ...n.config, runner: "mock", model: "", params: { ...(replies[n.id] && { mock_responses: replies[n.id] }), ...extra[n.id] } } } : n)),
  });
  await api("/samples/papers", "POST");
  const polishReplies = {
    critic: ["The first sentence is long. Keep one claim and split the rest."],
    rewrite: ["# Revised text\n\nThe colour of light changes how fast a plant grows. Measured three times under the same conditions, it grew fastest in red light."],
    score: ['{"score": 72, "feedback": "Add the numbers behind it."}', '{"score": 88, "feedback": "Good."}'],
  };
  const polish = template("writing-polish");
  polish.nodes = polish.nodes.map((n) => (n.type === "input" ? { ...n, config: { ...n.config, text: "Plants grew differently by light colour. Red seemed fastest." } } : n));
  const team = await api("/graphs", "POST", practice(polish, polishReplies));
  const changed = practice(polish, { ...polishReplies, score: ['{"score": 91, "feedback": "Good."}'] });
  const second = await api(`/graphs/${team.id}`, "PUT", changed);
  const loop = await api("/graphs", "POST", practice(template("distill-loop"), {
    student: ["## Summary\nA study of coffee and sleep.\n\n## Scientific error analysis\nCorrelation is read as causation."],
    grader: ['{"score": 90, "feedback": "Good.", "errors": []}'],
    verify: ['{"ok": true, "reason": "Fine to use."}'],
  }));
  const failing = await api("/graphs", "POST", { ...practice(polish, polishReplies, { critic: { mock_error: "rate_limited_no" } }), name: "A team that fails" });

  const done = await finished((await api("/runs", "POST", { graph_id: team.id })).id);
  const waiting = await finished((await api("/runs", "POST", { graph_id: loop.id })).id);
  const failed = await finished((await api("/runs", "POST", { graph_id: failing.id })).id);

  await open("03-home", "/");
  await open("04-graphs", "/graphs");

  // ---- the editor, one station, its editor, a validation error
  await editor(loop.id);
  await look("05-editor");
  await pointer('.react-flow__node[data-id="grader"]');
  await look("06-station-selected");
  await pointer('.react-flow__node[data-id="grader"]', 2);
  await look("07-station-editor");
  for (const id of ["student", "verify", "approve", "export", "ds"]) {
    await editor(loop.id);
    await pointer(`.react-flow__node[data-id="${id}"]`);
    await look(`08-station-${id}`);
  }
  await editor(loop.id);
  await press("View line map");
  await look("09-line-map");
  const trained = await api("/graphs", "POST", template("distill-train-eval"));
  for (const id of ["train", "register", "eval"]) {
    await editor(trained.id);
    await press("View line map");
    await sleep(600);
    await pointer(`.react-flow__node[data-id="${id}"]`);
    await look(`10-station-${id}`);
  }
  const broken = await api("/graphs", "POST", {
    name: "A team with errors",
    nodes: [{ id: "a", type: "session", label: "Writer", position: { x: 0, y: 0 }, config: { runner: "ollama", model: "" } },
      { id: "b", type: "register", label: "Add model", position: { x: 300, y: 0 }, config: {} }],
    edges: [{ id: "e", source: "a", target: "b", type: "handoff", config: { condition: "score <" } }],
  });
  await editor(broken.id);
  await press("Run");
  await look("11-error-validation");

  // ---- start screen of the editor (no graph), connections, settings
  await go(`${origin}/`);
  await run("localStorage.removeItem('agentloom.graphId')");
  await open("12-start", "/editor?new=1");
  await size(1280, 2000); // these two scroll inside the page
  await open("13-connections", "/connections");
  await open("14-settings", "/settings");
  await size(1280, 900);

  // ---- runs
  await open("15-run-result", `/runs/view?id=${done.id}`);
  await click('[data-testid="how-made"]');
  await look("16-run-how-made");
  await open("17-run-waiting", `/runs/view?id=${waiting.id}`);
  await editor(loop.id, { approval: true });
  await look("18-approval");
  await open("19-run-failed", `/runs/view?id=${failed.id}`);
  await open("20-history", "/runs");
  await open("21-error-no-run", "/runs/view?id=nothing");

  // ---- comparing two versions, and experiments
  await open("22-compare-setup", `/compare?graph=${team.id}`);
  const source = changed.nodes.find((n) => n.type === "input");
  try {
    const compare = await api("/compare", "POST", {
      graph_id: team.id, version_a: team.version, version_b: second.version, items: 1,
      inputs: { ...source.config }, rubric: [{ name: "Clarity", description: "Easy to read" }], judge_runner: "mock",
      params: { mock_responses: [{ first: { scores: { Clarity: 3 }, reason: "Readable." }, second: { scores: { Clarity: 4 }, reason: "Clearer." } }] },
    });
    await until(async () => !/running|judging/.test((await api(`/compare/${compare.id}`)).status), 90000, 500);
    await open("23-compare-result", `/compare?id=${compare.id}`);
  } catch (error) {
    console.log("compare result not shown:", error.message);
  }
  await open("24-experiments", "/experiments");
  await open("25-experiment-new", `/experiments/new?a=${team.id}`);
  try {
    const experiment = await api("/experiments", "POST", { kind: "aa", a: { graph_id: loop.id }, n: 2 });
    await until(async () => ["completed", "failed", "cancelled", "paused", "interrupted"].includes((await api(`/experiments/${experiment.id}`)).status), 90000, 500);
    await open("26-experiment-result", `/experiments/view?id=${experiment.id}`);
  } catch (error) {
    console.log("experiment result not shown:", error.message);
  }
  await open("27-error-no-experiment", "/experiments/view?id=nothing");
  await open("28-tool", `/tool?id=${team.id}`);

  if (browser.problems.length) console.log("browser:", [...new Set(browser.problems)].join("; "));
} catch (error) {
  console.log("stopped at:", await browser?.run("location.href + ' | ' + document.body.innerText.slice(0, 600)"), browser?.problems);
  throw error;
} finally {
  await browser?.close();
  engine.kill();
  await sleep(1000);
  rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}

if (korean.size) {
  for (const [screen, found] of korean) console.log(`\n${screen}\n  ${found.join("\n  ")}`);
  console.log(`\nKorean on ${korean.size} screens.`);
  process.exit(1);
}
console.log("No Korean on any screen.");
