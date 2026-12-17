// Shared test helpers for the Reporter. Everything runs in a temp folder, against a local server.
// Nothing here ever reads a real Claude Code folder: makeEnv points every home variable at the temp root.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import * as nodeModule from "node:module";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SCRIPT = path.resolve(HERE, "..", "..", "reporter", "claude-usage-reporter.mjs");
export const SAMPLES = path.join(HERE, "samples");
export const TEST_KEY = "test-reporter-key";

// Builds a throwaway Claude folder and home folder; env points the Reporter at them.
export function makeEnv(opts = {}) {
  const { accountFile = "claude.json", config = null, settings = null } = opts;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "reporter-test-"));
  const home = path.join(root, "home");
  const claudeDir = path.join(root, "claude-dir");
  const tmp = path.resolve(os.tmpdir()).toLowerCase();
  const rel = path.resolve(claudeDir).toLowerCase();
  if (!rel.startsWith(tmp + path.sep)) {
    fs.rmSync(root, { recursive: true, force: true });
    throw new Error("makeEnv: the Claude folder must be inside the temp folder");
  }
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(claudeDir, { recursive: true });
  if (accountFile) fs.copyFileSync(path.join(SAMPLES, accountFile), path.join(claudeDir, ".claude.json"));
  if (config) {
    fs.mkdirSync(path.join(claudeDir, "usage-reporter"), { recursive: true });
    fs.writeFileSync(path.join(claudeDir, "usage-reporter", "config.json"), JSON.stringify(config));
  }
  if (settings !== null && settings !== undefined) {
    fs.writeFileSync(path.join(claudeDir, "settings.json"), typeof settings === "string" ? settings : JSON.stringify(settings, null, 2));
  }
  const env = { ...process.env, CLAUDE_CONFIG_DIR: claudeDir, HOME: home, USERPROFILE: home };
  return {
    root, home, claudeDir, env,
    logPath: path.join(claudeDir, "usage-reporter", "reporter.log"),
    cleanup() { fs.rmSync(root, { recursive: true, force: true }); },
  };
}

// Copies a sample into dir; every "{{CWD}}" (with its quotes) becomes the JSON text of vars.CWD.
export function useSample(name, dir, vars = {}) {
  fs.mkdirSync(dir, { recursive: true });
  let text = fs.readFileSync(path.join(SAMPLES, name), "utf8");
  text = text.split('"{{CWD}}"').join(JSON.stringify(vars.CWD ?? "/work/sample-project"));
  const out = path.join(dir, name);
  fs.writeFileSync(out, text);
  return out;
}

// Local test endpoint on 127.0.0.1. Records every request; mode picks the answer.
export async function startServer(mode = "ok") {
  const requests = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let body = null;
      try { body = JSON.parse(raw); } catch { body = null; }
      requests.push({ method: req.method, headers: req.headers, body, raw });
      if (mode === "hang") return;
      if (mode === "ok") {
        const rows = body && Array.isArray(body.conversations) ? body.conversations.reduce((n, c) => n + (Array.isArray(c.rows) ? c.rows.length : 0), 0) : 0;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, conversations: body && body.conversations ? body.conversations.length : 0, rows, inserted: rows, updated: 0, unchanged: 0 }));
        return;
      }
      res.writeHead(mode, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: mode === 500 ? "boom" : "Wrong dashboard key." }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  return {
    url, requests,
    close() { return new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }); },
  };
}

// A URL on 127.0.0.1 where nothing listens.
export async function closedPortUrl() {
  const s = await startServer("ok");
  await s.close();
  return s.url;
}

// Runs the script as a child process. Must stay async: a blocking spawn would freeze the test server.
export function runReporter(args, { env, stdin = null, timeoutMs = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const child = spawn(process.execPath, [SCRIPT, ...args], { env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let stdout = "", stderr = "";
    child.stdout.on("data", (c) => { stdout += c; });
    child.stderr.on("data", (c) => { stderr += c; });
    const timer = setTimeout(() => { child.kill(); reject(new Error("reporter did not exit within " + timeoutMs + " ms")); }, timeoutMs);
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr, ms: Date.now() - start }); });
    child.stdin.on("error", () => {});
    if (stdin !== null && stdin !== undefined) child.stdin.write(stdin);
    child.stdin.end();
  });
}

export function hookInput({ session_id, transcript_path, cwd, hook_event_name = "Stop" }) {
  return JSON.stringify({ session_id, transcript_path, cwd, hook_event_name });
}

// Runs the real validateIngest from the function's source (the text between two markers, types stripped).
let validator = null;
function loadValidator() {
  if (validator) return validator;
  const src = fs.readFileSync(path.resolve(HERE, "..", "..", "supabase", "functions", "claude-usage", "index.ts"), "utf8");
  const a = src.indexOf("const MAX_BODY = 1_000_000;");
  const b = src.indexOf("// Stores a validated batch");
  if (a < 0 || b < 0 || b < a) throw new Error("validateIngest markers not found in index.ts");
  const js = nodeModule.stripTypeScriptTypes(src.slice(a, b));
  validator = new Function(js + "\nreturn { validateIngest, MAX_BODY };")();
  return validator;
}

export function assertValidBatch(body) {
  const { validateIngest, MAX_BODY } = loadValidator();
  if (JSON.stringify(body).length > MAX_BODY) throw new Error("body: larger than " + MAX_BODY + " characters");
  validateIngest(body);
}

// Every server request must be a POST of JSON with the Reporter key, and its body must pass the real contract.
export function assertPost(req, key = TEST_KEY) {
  if (req.method !== "POST") throw new Error("expected POST, got " + req.method);
  if (req.headers["content-type"] !== "application/json") throw new Error("bad content-type: " + req.headers["content-type"]);
  if (req.headers["x-dashboard-key"] !== key) throw new Error("bad x-dashboard-key header");
  assertValidBatch(req.body);
}

export function readLog(env) {
  try { return fs.readFileSync(path.join(env.CLAUDE_CONFIG_DIR, "usage-reporter", "reporter.log"), "utf8"); } catch { return ""; }
}

// One full hook run: local server, temp env with config, a sample copied into the temp root, hook input piped in.
// Options: sample or generate(cwd) for the transcript, edit(text), mode, endpoint, machine, accountFile, noConfig,
// cwd (the transcript's cwd) or cwdRel (path parts under the temp root), hookCwd, installedAt (written into the config), sessionId (null drops it), fileName, transcriptPath, stdin, env0.
export async function runHook(t, o = {}) {
  const server = await startServer(o.mode ?? "ok");
  const e = makeEnv({
    accountFile: o.accountFile === undefined ? "claude.json" : o.accountFile,
    config: o.noConfig ? null : { endpoint: o.endpoint ?? server.url, key: TEST_KEY, ...(o.machine ? { machine: o.machine } : {}), ...(typeof o.installedAt === "string" ? { installedAt: o.installedAt } : {}) },
  });
  t.after(async () => { await server.close(); e.cleanup(); });
  const cwd = o.cwd ?? path.join(e.root, ...(o.cwdRel || ["work", "sample-project"]));
  const dir = path.join(e.root, "transcripts");
  let transcript;
  if (o.generate) {
    fs.mkdirSync(dir, { recursive: true });
    transcript = path.join(dir, "generated.jsonl");
    fs.writeFileSync(transcript, o.generate(cwd));
  } else if (o.sample) {
    transcript = useSample(o.sample, dir, { CWD: cwd });
  }
  if (transcript && o.edit) fs.writeFileSync(transcript, o.edit(fs.readFileSync(transcript, "utf8")));
  if (transcript && o.fileName) {
    const renamed = path.join(dir, o.fileName);
    fs.renameSync(transcript, renamed);
    transcript = renamed;
  }
  const transcriptPath = o.transcriptPath ?? transcript;
  const stdin = o.stdin !== undefined ? o.stdin : hookInput({
    session_id: o.sessionId === undefined ? "conv-1" : o.sessionId ?? undefined,
    transcript_path: transcriptPath, cwd: o.hookCwd ?? cwd,
  });
  const r = await runReporter([], { env: e.env, stdin });
  return { server, e, r, transcript, cwd, log: readLog(e.env) };
}
