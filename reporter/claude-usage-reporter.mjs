#!/usr/bin/env node
// Claude usage Reporter.
//
// One self-contained script that runs on a Machine as two Claude Code hooks (Stop after each turn, SessionEnd when a
// Conversation ends). It reads the current Conversation's main transcript and posts that Conversation's cumulative totals,
// split by UTC day, model and agent kind, to the usage endpoint with the Reporter key.
//
// Sent: the Conversation id, the Account email, the Project (a folder name, never a path), the Machine name, the Claude Code
// version, and per UTC day, model and agent kind: requests, four token counts, largest context, tool calls, tool errors,
// first and last request time.
// Never sent: prompts, replies, thinking, tool input or output, file names or contents, folder paths, git branch, costs.
// Every report is cumulative, so sending the same totals again changes nothing on the server.
//
// Ways to run it:
//   node claude-usage-reporter.mjs                       hook run: hook JSON on stdin (what Claude Code does)
//   node claude-usage-reporter.mjs --dry-run [--transcript <path>] [--session-id <id>] [--cwd <dir>]
//                                                        print exactly what would be sent, send nothing
//   node claude-usage-reporter.mjs install --endpoint <url> --key <key> [--machine <name>] [--node <path>] [--no-check]
//   node claude-usage-reporter.mjs --help
//
// Needs Node 18 or later. No dependencies. A hook run never writes to stdout, never fails and always exits 0.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { parseArgs } from "node:util";

const USAGE = `Claude usage Reporter

Usage:
  node claude-usage-reporter.mjs                        Hook run (Claude Code pipes hook JSON into stdin).
  node claude-usage-reporter.mjs --dry-run [--transcript <path>] [--session-id <id>] [--cwd <dir>]
                                                        Print the exact report and send nothing.
  node claude-usage-reporter.mjs install --endpoint <url> --key <Reporter key> [--machine <name>] [--node <path>] [--no-check]
                                                        Add the Stop and SessionEnd hooks.
  node claude-usage-reporter.mjs --help                 Show this text.
`;

// ---------------------------------------------------------------- paths (I-1), resolved at run time

function claudeDir() {
  const d = process.env.CLAUDE_CONFIG_DIR;
  return d ? d : path.join(os.homedir(), ".claude");
}
function reporterDir() { return path.join(claudeDir(), "usage-reporter"); }
function configPath() { return path.join(reporterDir(), "config.json"); }
function accountSettingsCandidates() {
  const files = [];
  if (process.env.CLAUDE_CONFIG_DIR) files.push(path.join(claudeDir(), ".claude.json"));
  files.push(path.join(os.homedir(), ".claude.json"));
  return files;
}

// ---------------------------------------------------------------- log (I-7)

const LOG_CAP = 262144;
function log(level, message) {
  try {
    const dir = reporterDir();
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "reporter.log");
    try {
      if (fs.statSync(file).size > LOG_CAP) fs.renameSync(file, file + ".old");
    } catch { /* no log yet */ }
    fs.appendFileSync(file, `${new Date().toISOString()} ${level} ${message}\n`);
  } catch { /* logging must never fail the hook */ }
}
const oneLine = (s, n) => String(s).replace(/[\r\n\t]+/g, " ").slice(0, n);

// ---------------------------------------------------------------- reading a transcript (I-6)

const isObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
const tokenValue = (x) => (Number.isSafeInteger(x) && x >= 0 ? x : 0);

// All parsing and the count-once rule live here. Throws only when the file cannot be read.
function readTranscript(filePath, agent) {
  const text = fs.readFileSync(filePath, "utf8");
  const byKey = new Map();
  const erroredToolUseIds = new Set();
  const owners = [];
  let firstCwd = "", version = "", badLines = 0, currentAccount = null, lineNo = 0, pos = 0;
  while (pos <= text.length) {
    let end = text.indexOf("\n", pos);
    if (end < 0) end = text.length;
    let line = text.slice(pos, end);
    pos = end + 1;
    lineNo++;
    if (line.endsWith("\r")) line = line.slice(0, -1);
    if (line.trim() === "") continue;
    let e;
    try { e = JSON.parse(line); } catch { badLines++; continue; }
    if (!isObj(e)) continue;
    if (!firstCwd && typeof e.cwd === "string" && e.cwd) firstCwd = e.cwd;
    if (typeof e.version === "string" && e.version) version = e.version;
    if (e.type === "session-owner") {
      if (typeof e.accountUuid === "string") { owners.push(e.accountUuid); currentAccount = e.accountUuid; }
    } else if (e.type === "assistant") {
      const m = e.message;
      if (!isObj(m) || !isObj(m.usage) || typeof m.model !== "string" || m.model === "<synthetic>") continue;
      const at = typeof e.timestamp === "string" ? Date.parse(e.timestamp) : NaN;
      if (Number.isNaN(at)) continue;
      const key = typeof e.requestId === "string" ? e.requestId : typeof m.id === "string" ? "m:" + m.id : "line:" + lineNo;
      let r = byKey.get(key);
      if (!r) {
        r = { at, model: m.model, agent: e.isSidechain === true ? "sub" : agent, input: 0, cache_write: 0, cache_read: 0, output: 0, toolUseIds: new Set(), accountUuid: currentAccount };
        byKey.set(key, r);
      }
      if (at < r.at) r.at = at;
      r.input = Math.max(r.input, tokenValue(m.usage.input_tokens));
      r.cache_write = Math.max(r.cache_write, tokenValue(m.usage.cache_creation_input_tokens));
      r.cache_read = Math.max(r.cache_read, tokenValue(m.usage.cache_read_input_tokens));
      r.output = Math.max(r.output, tokenValue(m.usage.output_tokens));
      if (Array.isArray(m.content)) {
        for (const b of m.content) if (isObj(b) && b.type === "tool_use" && typeof b.id === "string") r.toolUseIds.add(b.id);
      }
    } else if (e.type === "user") {
      const c = isObj(e.message) ? e.message.content : null;
      if (Array.isArray(c)) {
        for (const b of c) if (isObj(b) && b.type === "tool_result" && b.is_error === true && typeof b.tool_use_id === "string") erroredToolUseIds.add(b.tool_use_id);
      }
    }
  }
  const requests = [...byKey.values()];
  if (owners.length) for (const r of requests) if (r.accountUuid === null) r.accountUuid = owners[0];
  return { requests, erroredToolUseIds, owners, firstCwd, version, badLines };
}

// ---------------------------------------------------------------- Accounts (M7, P11)

const validEmail = (s) => typeof s === "string" && s.length >= 3 && s.length <= 254 && /^[^\s@]+@[^\s@]+$/.test(s);

function loadAccountSettings() {
  for (const f of accountSettingsCandidates()) {
    try {
      const v = JSON.parse(fs.readFileSync(f, "utf8").replace(/^\uFEFF/, ""));
      if (isObj(v)) return v;
    } catch { /* try the next one */ }
  }
  return null;
}

function resolveEmails(requests, accountSettings) {
  const s = isObj(accountSettings) ? accountSettings : {};
  const oauth = isObj(s.oauthAccount) && validEmail(s.oauthAccount.emailAddress) ? s.oauthAccount.emailAddress : null;
  const known = (uuid) => {
    if (typeof uuid !== "string") return null;
    const ka = s.knownAccounts;
    let entry = null;
    if (Array.isArray(ka)) entry = ka.find((x) => isObj(x) && x.accountUuid === uuid);
    else if (isObj(ka) && Object.prototype.hasOwnProperty.call(ka, uuid)) entry = ka[uuid];
    return isObj(entry) && validEmail(entry.emailAddress) ? entry.emailAddress : null;
  };
  for (const r of requests) r.email = known(r.accountUuid) || oauth;
}

// ---------------------------------------------------------------- Project and Machine (M5, M6)

const cleanName = (s) => String(s).replace(/[\u0000-\u001f\u007f\/\\]/g, "");

function repoNameFromGitFile(dir) {
  try {
    const m = /gitdir:\s*(.+)/.exec(fs.readFileSync(path.join(dir, ".git"), "utf8"));
    if (!m) return path.basename(dir);
    const gitdir = path.resolve(dir, m[1].trim());
    let common;
    try { common = path.resolve(gitdir, fs.readFileSync(path.join(gitdir, "commondir"), "utf8").trim()); } catch { return path.basename(dir); }
    if (path.basename(common) === ".git") return path.basename(path.dirname(common));
    return path.basename(common).replace(/\.git$/, "");
  } catch { return path.basename(dir); }
}

function projectName(cwd) {
  let name = null;
  let dir = path.resolve(cwd);
  for (;;) {
    let st = null;
    try { st = fs.statSync(path.join(dir, ".git"), { throwIfNoEntry: false }); } catch { st = null; }
    if (st && st.isDirectory()) { name = path.basename(dir); break; }
    if (st && st.isFile()) { name = repoNameFromGitFile(dir); break; }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  if (name === null) name = path.basename(path.resolve(cwd));
  return cleanName(name).slice(0, 200) || "root";
}

function machineName(config) {
  const raw = config && typeof config.machine === "string" && config.machine ? config.machine : os.hostname();
  return String(raw).replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 200) || "unknown";
}

// ---------------------------------------------------------------- building the report (M8, P4, P5, P6, I-5)

const NO_EMAIL = "no email";

// Returns { conversation, notes }. conversation is null when nothing can be sent. notes: texts after "<id>: " in the log,
// or NO_EMAIL.
function buildConversation({ id, project, machine, version, requests, erroredToolUseIds, now }) {
  const notes = [];
  const tomorrow = new Date(now + 86400000).toISOString().slice(0, 10);
  let skipped = 0;
  const kept = [];
  for (const r of requests) {
    const day = new Date(r.at).toISOString().slice(0, 10);
    if (day < "2025-01-01" || day > tomorrow || r.at > now + 300000 || !/^[\x21-\x7e]{1,100}$/.test(r.model)) { skipped++; continue; }
    kept.push({ ...r, day });
  }
  if (skipped) notes.push(`${skipped} requests skipped (dated before 2025-01-01, after tomorrow, or in the future)`);
  if (!kept.length) return { conversation: null, notes };
  kept.sort((a, b) => a.at - b.at);

  const groups = new Map();
  const toolRow = new Map();
  for (const r of kept) {
    const key = `${r.day}|${r.model}|${r.agent}`;
    let g = groups.get(key);
    if (!g) { g = { day: r.day, model: r.model, agent: r.agent, reqs: [], tools: new Set() }; groups.set(key, g); }
    g.reqs.push(r);
    for (const t of r.toolUseIds) if (!toolRow.has(t)) { toolRow.set(t, key); g.tools.add(t); }
  }

  let convEmail = null;
  for (const r of kept) if (r.email) convEmail = r.email;
  if (!convEmail) { notes.push(NO_EMAIL); return { conversation: null, notes }; }

  let rows = [];
  for (const g of groups.values()) {
    let input = 0, cw = 0, cr = 0, out = 0, maxCtx = 0, first = Infinity, last = -Infinity, rowEmail = null;
    for (const r of g.reqs) {
      input += r.input; cw += r.cache_write; cr += r.cache_read; out += r.output;
      maxCtx = Math.max(maxCtx, r.input + r.cache_write + r.cache_read);
      first = Math.min(first, r.at); last = Math.max(last, r.at);
      if (r.email) rowEmail = r.email;
    }
    let errors = 0;
    for (const t of g.tools) if (erroredToolUseIds.has(t)) errors++;
    const row = {
      day: g.day, model: g.model, agent: g.agent, requests: g.reqs.length, input, cache_write: cw, cache_read: cr, output: out,
      max_context: maxCtx, tool_calls: g.tools.size, tool_errors: errors,
      first_at: new Date(first).toISOString(), last_at: new Date(last).toISOString(),
    };
    if (rowEmail && rowEmail.toLowerCase() !== convEmail.toLowerCase()) row.email = rowEmail;
    rows.push(row);
  }
  if (rows.length > 500) {
    notes.push(`${rows.length} rows, only the 500 most recent sent`);
    rows.sort((a, b) => (a.last_at < b.last_at ? 1 : a.last_at > b.last_at ? -1 : 0));
    rows = rows.slice(0, 500);
  }
  rows.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.model < b.model ? -1 : a.model > b.model ? 1 : a.agent < b.agent ? -1 : a.agent > b.agent ? 1 : 0));

  const conversation = {
    id, email: convEmail, project, machine,
    version: String(version || "").replace(/[^A-Za-z0-9._+-]/g, "").slice(0, 40),
    rows,
  };
  return { conversation, notes };
}

function buildBody(conversation) {
  return { action: "ingest", conversations: [conversation] };
}

// ---------------------------------------------------------------- posting (I-6)

async function postBatch(endpoint, key, body, timeoutMs) {
  const payload = JSON.stringify(body);
  if (payload.length > 1000000) return { ok: false, status: 0, text: "", error: "body too large" };
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    const res = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json", "x-dashboard-key": key }, body: payload, signal });
    const text = await res.text();
    return { ok: res.status === 200, status: res.status, text: text.slice(0, 300), error: "" };
  } catch (err) {
    const name = err && err.name;
    if (name === "TimeoutError" || name === "AbortError") return { ok: false, status: 0, text: "", error: `timed out after ${timeoutMs / 1000} s` };
    return { ok: false, status: 0, text: "", error: String((err && err.cause && err.cause.code) || (err && err.code) || name || "error") };
  }
}

// ---------------------------------------------------------------- shared run pieces

function loadConfig() {
  try {
    const c = JSON.parse(fs.readFileSync(configPath(), "utf8").replace(/^\uFEFF/, ""));
    if (!isObj(c)) return null;
    return c;
  } catch { return null; }
}
function usableConfig(c) {
  if (!c || typeof c.key !== "string" || !c.key || typeof c.endpoint !== "string") return false;
  try { const u = new URL(c.endpoint); return u.protocol === "http:" || u.protocol === "https:"; } catch { return false; }
}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
function conversationId(sessionId, transcriptPath) {
  if (typeof sessionId === "string" && ID_RE.test(sessionId)) return sessionId;
  if (typeof transcriptPath === "string" && transcriptPath) {
    const base = path.basename(transcriptPath).replace(/\.jsonl$/, "");
    if (ID_RE.test(base)) return base;
  }
  return null;
}

function readStdin() {
  return new Promise((resolve) => {
    if (process.stdin.isTTY) return resolve("");
    let data = "", done = false;
    const finish = () => { if (!done) { done = true; clearTimeout(timer); resolve(data); } };
    const timer = setTimeout(finish, 3000);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (c) => { data += c; });
    process.stdin.on("end", finish);
    process.stdin.on("error", finish);
  });
}

// Reads the transcript and builds the Conversation. Throws only when the transcript cannot be read.
function prepare({ transcriptPath, sessionId, hookCwd, config }) {
  const id = conversationId(sessionId, transcriptPath);
  if (!id) return { id: null };
  const tr = readTranscript(transcriptPath, "main");
  resolveEmails(tr.requests, loadAccountSettings());
  const cwd = tr.firstCwd || (typeof hookCwd === "string" ? hookCwd : "");
  const built = buildConversation({
    id, project: cwd ? projectName(cwd) : "unknown", machine: machineName(config), version: tr.version,
    requests: tr.requests, erroredToolUseIds: tr.erroredToolUseIds, now: Date.now(),
  });
  return { id, ...built };
}

// ---------------------------------------------------------------- hook run

async function hookRun() {
  const watchdog = setTimeout(() => { log("error", "unexpected: gave up after 15 s"); process.exit(0); }, 15000);
  watchdog.unref();
  const crash = (err) => {
    const name = (err && err.name) || "Error";
    log("error", "unexpected: " + name + (name === "SyntaxError" ? "" : " " + oneLine((err && err.message) || "", 200)));
    process.exit(0);
  };
  process.on("uncaughtException", crash);
  process.on("unhandledRejection", crash);

  let input = null;
  try { input = JSON.parse(await readStdin()); } catch { input = null; }
  if (!isObj(input)) { log("warn", "skipped: hook input is not JSON"); return; }
  const config = loadConfig();
  if (!usableConfig(config)) { log("warn", `skipped: no usable config at ${configPath()} (run install)`); return; }
  const transcriptPath = typeof input.transcript_path === "string" ? input.transcript_path : "";
  let prep;
  try {
    prep = prepare({ transcriptPath, sessionId: input.session_id, hookCwd: input.cwd, config });
  } catch {
    log("warn", `skipped: transcript not readable at ${transcriptPath}`);
    return;
  }
  if (!prep.id) { log("warn", "skipped: no valid Conversation id"); return; }
  for (const n of prep.notes) {
    if (n === NO_EMAIL) log("warn", `skipped ${prep.id}: no Account email found (is Claude Code signed in?)`);
    else log("warn", `${prep.id}: ${n}`);
  }
  if (!prep.conversation) return;
  const res = await postBatch(config.endpoint, config.key, buildBody(prep.conversation), 5000);
  const id = prep.id;
  if (res.ok) {
    let c = {};
    try { c = JSON.parse(res.text); } catch { c = {}; }
    const n = (v) => (typeof v === "number" ? v : "?");
    log("info", `sent ${id}: ${prep.conversation.rows.length} rows (inserted ${n(c.inserted)}, updated ${n(c.updated)}, unchanged ${n(c.unchanged)})`);
  } else if (res.status) {
    log("error", `posting ${id}: HTTP ${res.status} ${oneLine(res.text, 200)}`);
  } else {
    log("error", `posting ${id}: ${res.error}`);
  }
}

// ---------------------------------------------------------------- dry run (M4, P8)

async function dryRun(values) {
  const config = loadConfig();
  let transcriptPath, sessionId, hookCwd;
  if (values.transcript) {
    transcriptPath = values.transcript;
    sessionId = values["session-id"];
    hookCwd = values.cwd;
  } else {
    if (process.stdin.isTTY) {
      process.stderr.write("Give --transcript <path>, or pipe hook input into --dry-run.\n");
      return 1;
    }
    let input = null;
    try { input = JSON.parse(await readStdin()); } catch { input = null; }
    if (!isObj(input)) { process.stderr.write("Hook input is not JSON.\n"); return 1; }
    transcriptPath = typeof input.transcript_path === "string" ? input.transcript_path : "";
    sessionId = input.session_id;
    hookCwd = input.cwd;
  }
  let prep;
  try {
    prep = prepare({ transcriptPath, sessionId, hookCwd, config });
  } catch {
    process.stderr.write(`Transcript not readable at ${transcriptPath}\n`);
    return 1;
  }
  if (!prep.id) { process.stderr.write("No valid Conversation id (give --session-id).\n"); return 1; }
  for (const n of prep.notes) process.stderr.write((n === NO_EMAIL ? "No Account email found (is Claude Code signed in?), nothing would be sent." : n) + "\n");
  const body = prep.conversation ? buildBody(prep.conversation) : { action: "ingest", conversations: [] };
  process.stdout.write(JSON.stringify(body, null, 2) + "\n");
  return 0;
}

// ---------------------------------------------------------------- command line (I-3)

function usageError() {
  process.stderr.write(USAGE);
  process.exit(2);
}

async function main() {
  let parsed;
  try {
    parsed = parseArgs({
      args: process.argv.slice(2), strict: true, allowPositionals: true,
      options: {
        help: { type: "boolean" }, "dry-run": { type: "boolean" }, transcript: { type: "string" }, "session-id": { type: "string" }, cwd: { type: "string" },
        endpoint: { type: "string" }, key: { type: "string" }, machine: { type: "string" }, node: { type: "string" }, "no-check": { type: "boolean" },
      },
    });
  } catch { return usageError(); }
  const { values, positionals } = parsed;
  if (values.help) { process.stdout.write(USAGE); return; }
  const installFlags = ["endpoint", "key", "machine", "node", "no-check"].some((k) => k in values);
  const dryFlags = ["transcript", "session-id", "cwd"].some((k) => k in values);
  if (positionals.length > 1 || (positionals.length === 1 && positionals[0] !== "install")) return usageError();
  if (positionals[0] === "install") {
    if (values["dry-run"] || dryFlags) return usageError();
    process.stderr.write("install is not built yet\n");
    return process.exit(1);
  }
  if (installFlags) return usageError();
  if (values["dry-run"]) {
    const crash = (err) => { process.stderr.write("Unexpected error: " + ((err && err.name) || "Error") + "\n"); process.exit(1); };
    process.on("uncaughtException", crash);
    process.on("unhandledRejection", crash);
    process.exitCode = await dryRun(values);
    return;
  }
  if (dryFlags) return usageError();
  try { await hookRun(); } catch (err) {
    log("error", "unexpected: " + ((err && err.name) || "Error") + ((err && err.name) === "SyntaxError" ? "" : " " + oneLine((err && err.message) || "", 200)));
  }
  process.exit(0);
}

await main();
