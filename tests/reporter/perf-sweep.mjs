// Speed check for the Reporter's sweep on a Machine with thousands of transcripts.
// Usage: node tests/reporter/perf-sweep.mjs [--files <n, default 5000>] [--keep]
// Everything lives in a temp folder under os.tmpdir(), against a local server. Made-up content only.
// Not a *.test.mjs file, so `node --test` never runs it. Exit 1 when F2, F3 or F4 misses its target.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { SCRIPT, makeTranscript, hookInput } from "./helpers.mjs";

const args = process.argv.slice(2);
const keep = args.includes("--keep");
let files = 5000;
const fi = args.indexOf("--files");
if (fi >= 0) files = Number(args[fi + 1]);
if (!Number.isInteger(files) || files < 100 || files % 100 !== 0) {
  console.error("--files must be a whole number, a multiple of 100, at least 100.");
  process.exit(1);
}

const HOUR = 3600000, DAY = 86400000;
const root = fs.mkdtempSync(path.join(os.tmpdir(), "reporter-perf-"));
const guard = path.resolve(os.tmpdir()).toLowerCase() + path.sep;
if (!path.resolve(root).toLowerCase().startsWith(guard)) {
  console.error("The work folder must be inside the temp folder.");
  process.exit(1);
}
const claudeDir = path.join(root, "claude-dir");
const home = path.join(root, "home");
const reporterDir = path.join(claudeDir, "usage-reporter");
const env = { ...process.env, CLAUDE_CONFIG_DIR: claudeDir, HOME: home, USERPROFILE: home };
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(reporterDir, { recursive: true });
fs.writeFileSync(path.join(claudeDir, ".claude.json"), JSON.stringify({
  oauthAccount: { accountUuid: "acc-1", emailAddress: "perf@example.test" },
  knownAccounts: { "acc-1": { emailAddress: "perf@example.test" } },
}));

// Local server: answers 200, counts posts and Conversations per post.
const posts = [];
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    let body = null;
    try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { body = null; }
    const convs = body && Array.isArray(body.conversations) ? body.conversations : [];
    posts.push({ ids: convs.map((c) => c.id) });
    const rows = convs.reduce((n, c) => n + (Array.isArray(c.rows) ? c.rows.length : 0), 0);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, conversations: convs.length, rows, inserted: rows, updated: 0, unchanged: 0 }));
  });
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const endpoint = `http://127.0.0.1:${server.address().port}/`;

function writeConfig(installedAt) {
  fs.writeFileSync(path.join(reporterDir, "config.json"), JSON.stringify({ endpoint, key: "perf-key", installedAt }));
}

const idOf = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const folderOf = (n) => "C--perf-project-" + Math.floor(n / 100);
const fileOf = (n) => path.join(claudeDir, "projects", folderOf(n), idOf(n) + ".jsonl");
const cwdOf = (n) => "/perf/project-" + Math.floor(n / 100);

function setAge(file, ageMs) {
  const when = new Date(Date.now() - ageMs);
  fs.utimesSync(file, when, when);
}

// One file at a time; nothing is kept in memory.
function generate() {
  for (let n = 0; n < files; n++) {
    if (n % 100 === 0) fs.mkdirSync(path.join(claudeDir, "projects", folderOf(n)), { recursive: true });
    const requests = [];
    for (let r = 0; r < 10; r++) {
      requests.push({ id: `req-${n}-${r}`, at: `2026-03-${String(1 + (r % 20)).padStart(2, "0")}T10:${String(r).padStart(2, "0")}:00.000Z` });
    }
    const f = fileOf(n);
    fs.writeFileSync(f, makeTranscript({ sessionId: idOf(n), cwd: cwdOf(n), requests }));
    setAge(f, HOUR);
  }
}

function run(argv, stdin) {
  return new Promise((resolve, reject) => {
    const t0 = process.hrtime.bigint();
    const child = spawn(process.execPath, [SCRIPT, ...argv], { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let stdout = "", stderr = "";
    child.stdout.on("data", (c) => { stdout += c; });
    child.stderr.on("data", (c) => { stderr += c; });
    const timer = setTimeout(() => { child.kill(); reject(new Error("the Reporter did not exit within 120 s")); }, 120000);
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, ms: Number(process.hrtime.bigint() - t0) / 1e6 });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(stdin ?? "");
  });
}

const hook0 = () => run([], hookInput({ session_id: idOf(0), transcript_path: fileOf(0), cwd: cwdOf(0) }));
const readLog = () => { try { return fs.readFileSync(path.join(reporterDir, "reporter.log"), "utf8"); } catch { return ""; } };
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const fmt = (ms) => String(Math.round(ms));

const rows = [];
let failed = false;
function add(step, ms, target, ok, info = "") {
  if (ok === false) failed = true;
  rows.push([step, ms === null ? "-" : fmt(ms), target, (ok === null ? "info" : ok ? "ok" : "MISSED") + (info ? " " + info : "")]);
}

try {
  console.error(`Generating ${files} transcripts in ${root} ...`);
  generate();
  writeConfig(new Date(Date.now() - 2 * DAY).toISOString());

  // F1: fill the state.
  const help = await run(["--help"]);
  if (/backfill/.test(help.stdout + help.stderr)) {
    const since = new Date(Date.now() - 3 * DAY).toISOString().slice(0, 10);
    const before = posts.length;
    const r = await run(["backfill", "--since", since]);
    const sent = posts.slice(before).reduce((n, p) => n + p.ids.length, 0);
    add("F1 fill (backfill)", r.ms, "info", null, `exit ${r.code}, ${posts.length - before} batches, ${sent} Conversations of ${files}`);
    if (r.code !== 0 || sent !== files) failed = true;
  } else {
    let runs = 0, slowest = 0, total = 0;
    for (; runs < 120;) {
      const before = posts.length;
      const r = await hook0();
      runs++;
      total += r.ms;
      slowest = Math.max(slowest, r.ms);
      if (r.code !== 0) { console.error("hook run failed:", r.stderr.slice(0, 300)); break; }
      if (posts.length === before) break;
    }
    const reported = new Set(posts.flatMap((p) => p.ids)).size;
    const ok = slowest < 8000 && reported >= files;
    add("F1 fill (hook runs)", total, "slowest < 8000", ok, `${runs} runs, slowest ${fmt(slowest)} ms, ${reported}/${files} Conversations posted`);
  }

  // F2: no-change hook run, 5 times.
  {
    const before = posts.length;
    const times = [];
    for (let i = 0; i < 5; i++) times.push((await hook0()).ms);
    const med = median(times);
    const extra = posts.length - before;
    add("F2 no change x5 (median)", med, "< 800, 0 posts", med < 800 && extra === 0, `runs ${times.map(fmt).join("/")} ms, ${extra} new posts`);
  }

  // F3: 10 changed transcripts (not transcript 0), quiet for 5 minutes.
  {
    const changed = [];
    for (let n = 1; n <= 10; n++) {
      const f = fileOf(n);
      fs.appendFileSync(f, makeTranscript({ sessionId: idOf(n), cwd: cwdOf(n), owner: null, requests: [{ id: `req-${n}-new`, at: "2026-03-25T12:00:00.000Z" }] }));
      setAge(f, 5 * 60000);
      changed.push(idOf(n));
    }
    const before = posts.length;
    const r = await hook0();
    const got = posts.slice(before);
    const ids = got.flatMap((p) => p.ids).sort();
    const exact = got.length === 1 && ids.length === 10 && ids.every((id, i) => id === [...changed].sort()[i]);
    add("F3 10 changed", r.ms, "< 1500, 1 post of 10", r.ms < 1500 && exact, `${got.length} posts, ${ids.length} Conversations`);
  }

  // F4: state file lost.
  {
    fs.rmSync(path.join(reporterDir, "state.json"), { force: true });
    const logBefore = readLog().length;
    const before = posts.length;
    const r = await hook0();
    const got = posts.slice(before);
    const left = readLog().slice(logBefore).includes("left for the next run");
    // Two posts: the current Conversation alone, then at most 50 swept Conversations.
    const ok = r.ms < 8000 && got.length === 2 && got[0].ids.length === 1 && got[1].ids.length <= 50 && left;
    add("F4 state lost", r.ms, "< 8000, 2 posts: current + at most 50", ok, `${got.length} posts, ${got.map((g) => g.ids.length).join("+")} Conversations, log "left for the next run": ${left ? "yes" : "no"}`);
  }
} finally {
  await new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });
  if (keep) console.error("Kept: " + root);
  else fs.rmSync(root, { recursive: true, force: true });
}

const header = ["step", "ms", "target", "result"];
const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
const line = (r) => r.map((c, i) => c.padEnd(widths[i])).join(" | ");
console.log(line(header));
console.log(widths.map((w) => "-".repeat(w)).join("-+-"));
for (const r of rows) console.log(line(r));
process.exit(failed ? 1 : 0);
