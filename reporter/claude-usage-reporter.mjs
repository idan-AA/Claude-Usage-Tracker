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
import { fileURLToPath } from "node:url";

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
// An error's name and code only: messages can hold file paths or a snippet of the text being parsed.
const errorLabel = (err) => oneLine(((err && err.name) || "Error") + (err && typeof err.code === "string" ? " " + err.code : ""), 100);

// ---------------------------------------------------------------- reading a transcript (I-6)

const isObj = (x) => !!x && typeof x === "object" && !Array.isArray(x);
// The server accepts token figures up to 1e12; one value above that would fail every later report of the Conversation.
const TOKEN_CAP = 1e12;
const tokenValue = (x) => (Number.isSafeInteger(x) && x >= 0 ? Math.min(x, TOKEN_CAP) : 0);
const capTokens = (x) => Math.min(x, TOKEN_CAP);
// Cuts to at most n UTF-16 units without splitting a character (a lone surrogate would fail the database insert).
const cutText = (s, n) => {
  let out = "";
  for (const ch of String(s)) { if (out.length + ch.length > n) break; out += ch; }
  return out;
};

// All parsing and the count-once rule live here. Throws only when the file cannot be read.
function readTranscript(filePath, agent) {
  const text = fs.readFileSync(filePath, "utf8");
  // One request, found by its request id or by its message id: some entries of a request may carry only the message id.
  const byRequestId = new Map(), byMessageId = new Map(), all = [];
  const erroredToolUseIds = new Set();
  const owners = [];
  const cwds = new Set();
  let copied = 0;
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
    if (typeof e.cwd === "string" && e.cwd) { cwds.add(e.cwd); if (!firstCwd) firstCwd = e.cwd; }
    if (typeof e.version === "string" && e.version) version = e.version;
    if (e.type === "session-owner") {
      if (typeof e.accountUuid === "string") { owners.push(e.accountUuid); currentAccount = e.accountUuid; }
    } else if (e.type === "assistant") {
      const m = e.message;
      if (!isObj(m) || !isObj(m.usage) || typeof m.model !== "string" || m.model === "<synthetic>") continue;
      const at = typeof e.timestamp === "string" ? Date.parse(e.timestamp) : NaN;
      if (Number.isNaN(at)) continue;
      const rid = typeof e.requestId === "string" && e.requestId ? e.requestId : null;
      const mid = typeof m.id === "string" && m.id ? m.id : null;
      let r = rid ? byRequestId.get(rid) : undefined;
      if (!r && mid) {
        const byMsg = byMessageId.get(mid);
        // A message id links entries only when it does not join two different request ids.
        if (byMsg && (!rid || byMsg.requestId === null)) r = byMsg;
      }
      // Copy marker. When Claude Code resumes or forks a Conversation it copies the earlier requests into the new file and
      // marks every copied assistant entry: `requestSessionId` names the file the request came from, and often
      // `forkedFrom.sessionId` does too, both different from the entry's own `sessionId`. Confirmed by structure on real
      // transcripts: every copy carried the marker and no request made in its own file did. A marked request is counted only
      // in the file where it was made. Limit: a copy written by a Claude Code version that does not mark it is counted in
      // both Conversations, and if the original file was deleted before it was reported, those requests are never reported.
      const entryCopied = (typeof e.requestSessionId === "string" && e.requestSessionId !== "" && e.requestSessionId !== e.sessionId)
        || (isObj(e.forkedFrom) && typeof e.forkedFrom.sessionId === "string" && e.forkedFrom.sessionId !== "" && e.forkedFrom.sessionId !== e.sessionId);
      if (!r) {
        r = { copied: false, at, model: m.model, agent: e.isSidechain === true ? "sub" : agent, input: 0, cache_write: 0, cache_read: 0, output: 0, toolUseIds: new Set(), accountUuid: currentAccount, requestId: null };
        all.push(r);
      }
      if (entryCopied) r.copied = true;
      if (rid && r.requestId === null) { r.requestId = rid; byRequestId.set(rid, r); }
      if (mid && !byMessageId.has(mid)) byMessageId.set(mid, r);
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
  const requests = [];
  for (const { requestId, copied: isCopy, ...r } of all) { if (isCopy) copied++; else requests.push(r); }
  if (owners.length) for (const r of requests) if (r.accountUuid === null) r.accountUuid = owners[0];
  return { requests, erroredToolUseIds, owners, firstCwd, version, badLines, cwds, copied };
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

// A request whose transcript recorded no Account (accountUuid null) gets the signed-in email only when it was made at or after
// fallbackFromMs (the install time); with fallbackFromMs null every such request gets it.
function resolveEmails(requests, accountSettings, fallbackFromMs = null) {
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
  const oauthUuid = isObj(s.oauthAccount) && typeof s.oauthAccount.accountUuid === "string" ? s.oauthAccount.accountUuid : null;
  // The signed-in email stands in only when it is not known to be another Account than the one the transcript recorded.
  const signedIn = (uuid) => (typeof uuid !== "string" || oauthUuid === null || oauthUuid === uuid ? oauth : null);
  for (const r of requests) {
    if (r.accountUuid === null && fallbackFromMs !== null && r.at < fallbackFromMs) { r.email = null; continue; }
    r.email = known(r.accountUuid) || signedIn(r.accountUuid);
  }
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
  return cutText(cleanName(name), 200) || "root";
}

function machineName(config) {
  const raw = config && typeof config.machine === "string" && config.machine ? config.machine : os.hostname();
  return cutText(String(raw).replace(/[\u0000-\u001f\u007f]/g, ""), 200) || "unknown";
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
  // A request whose Account has no known email is left out rather than charged to another Account.
  const noEmail = kept.filter((r) => !r.email).length;
  if (noEmail === kept.length) { notes.push(NO_EMAIL); return { conversation: null, notes }; }
  if (noEmail) {
    notes.push(`${noEmail} requests skipped (their Account's email is not known on this Machine)`);
    for (let i = kept.length - 1; i >= 0; i--) if (!kept[i].email) kept.splice(i, 1);
  }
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
      day: g.day, model: g.model, agent: g.agent, requests: g.reqs.length,
      input: capTokens(input), cache_write: capTokens(cw), cache_read: capTokens(cr), output: capTokens(out),
      max_context: capTokens(maxCtx), tool_calls: g.tools.size, tool_errors: errors,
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

function installedAtMs(config) {
  if (!config || typeof config.installedAt !== "string") return null;
  const ms = Date.parse(config.installedAt);
  return Number.isNaN(ms) ? null : ms;
}

// One shared context per run: the current Conversation, a sweep and a backfill all build through it.
function makeContext(config) {
  return { config, accounts: loadAccountSettings(), fallbackFromMs: installedAtMs(config), now: Date.now(), projectCache: new Map(), optOut: { ok: true, folders: [] } };
}

// Reads every file of one Conversation and builds it. Throws only when the FIRST file cannot be read.
function prepareConversation({ id, files, hookCwd, ctx }) {
  const requests = [], errored = new Set(), cwds = new Set();
  let copied = 0, firstCwd = "", version = "";
  for (let i = 0; i < files.length; i++) {
    let tr;
    try { tr = readTranscript(files[i].path, files[i].agent); } catch (err) { if (i === 0) throw err; continue; }
    for (const r of tr.requests) requests.push(r);
    for (const t of tr.erroredToolUseIds) errored.add(t);
    for (const c of tr.cwds) cwds.add(c);
    copied += tr.copied;
    if (!firstCwd && tr.firstCwd) firstCwd = tr.firstCwd;
    if (!version && tr.version) version = tr.version;
  }
  resolveEmails(requests, ctx.accounts, ctx.fallbackFromMs);
  const cwd = firstCwd || (typeof hookCwd === "string" ? hookCwd : "");
  let project = "unknown";
  if (cwd) {
    project = ctx.projectCache.get(cwd);
    if (project === undefined) { project = projectName(cwd); ctx.projectCache.set(cwd, project); }
  }
  const built = buildConversation({ id, project, machine: machineName(ctx.config), version, requests, erroredToolUseIds: errored, now: ctx.now });
  return { id, conversation: built.conversation, notes: built.notes, copied, optedOut: false };
}

// Reads the transcript and builds the Conversation. Throws only when the transcript cannot be read.
function prepare({ transcriptPath, sessionId, hookCwd, config }) {
  const id = conversationId(sessionId, transcriptPath);
  if (!id) return { id: null };
  return prepareConversation({ id, files: [{ path: transcriptPath, agent: "main" }], hookCwd, ctx: makeContext(config) });
}

// ---------------------------------------------------------------- hook run

async function hookRun() {
  const watchdog = setTimeout(() => { log("error", "unexpected: gave up after 15 s"); process.exit(0); }, 15000);
  watchdog.unref();
  const crash = (err) => {
    log("error", "unexpected: " + errorLabel(err));
    process.exit(0);
  };
  process.on("uncaughtException", crash);
  process.on("unhandledRejection", crash);

  let input = null;
  try { input = JSON.parse(await readStdin()); } catch { input = null; }
  if (!isObj(input)) { log("warn", "skipped: hook input is not JSON"); return; }
  const config = loadConfig();
  if (!usableConfig(config)) { log("warn", "skipped: no usable config (run install)"); return; }
  const transcriptPath = typeof input.transcript_path === "string" ? input.transcript_path : "";
  let prep;
  try {
    prep = prepare({ transcriptPath, sessionId: input.session_id, hookCwd: input.cwd, config });
  } catch {
    log("warn", "skipped: transcript not readable");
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
    process.stderr.write("Transcript not readable (check the path given).\n");
    return 1;
  }
  if (!prep.id) { process.stderr.write("No valid Conversation id (give --session-id).\n"); return 1; }
  if (prep.copied > 0) process.stderr.write(`${prep.copied} requests were copied from an earlier Conversation and are counted there.\n`);
  for (const n of prep.notes) process.stderr.write((n === NO_EMAIL ? "No Account email found (is Claude Code signed in?), nothing would be sent." : n) + "\n");
  const body = prep.conversation ? buildBody(prep.conversation) : { action: "ingest", conversations: [] };
  process.stdout.write(JSON.stringify(body, null, 2) + "\n");
  return 0;
}

// ---------------------------------------------------------------- install (M2, O1, P9, P10)

const HOOK_FILE = "claude-usage-reporter.mjs";
const toSlash = (p) => p.split(path.sep).join("/");

// Adds the Stop and SessionEnd hooks. Talks to the person directly (never to the log). Returns the exit code; on any
// refusal nothing has been written.
async function runInstall(values) {
  const say = (s) => process.stdout.write(s + "\n");
  const fail = (s) => { process.stderr.write(s + "\n"); return 1; };

  // 1. Validate.
  const endpoint = values.endpoint, key = values.key, machine = values.machine, nodePath = values.node;
  if (typeof endpoint !== "string" || !endpoint) return fail("Give --endpoint <url>.");
  let url;
  try { url = new URL(endpoint); } catch { return fail("The endpoint must be an http or https URL."); }
  if (url.protocol !== "http:" && url.protocol !== "https:") return fail("The endpoint must be an http or https URL.");
  if (typeof key !== "string" || !key) return fail("Give --key <Reporter key>.");
  if (key.length > 200 || /\s/.test(key)) return fail("The Reporter key must be 1 to 200 characters with no spaces.");
  if (machine !== undefined && (machine.length < 1 || machine.length > 200 || /[\u0000-\u001f\u007f]/.test(machine))) {
    return fail("--machine must be 1 to 200 characters with no control characters.");
  }
  if (nodePath !== undefined && (!nodePath.trim() || nodePath.includes('"'))) return fail('--node must be a path without a " character.');
  const target = path.resolve(reporterDir(), HOOK_FILE); // absolute: the hook runs from any project folder
  const bad = /["`$]/;
  if (bad.test(target) || (nodePath !== undefined && bad.test(nodePath))) {
    return fail("A path containing \", ` or $ would break the hook command. Use another folder (CLAUDE_CONFIG_DIR) or --node path.");
  }

  // 2. Read settings.
  const settingsFile = path.join(claudeDir(), "settings.json");
  let settings = {};
  let settingsExisted = false;
  try {
    const text = fs.readFileSync(settingsFile, "utf8");
    settingsExisted = true;
    let problem = false;
    try {
      settings = JSON.parse(text.replace(/^\uFEFF/, ""));
      if (!isObj(settings)) problem = true;
      else if (settings.hooks !== undefined && !isObj(settings.hooks)) problem = true;
      else if (isObj(settings.hooks) && ["Stop", "SessionEnd"].some((ev) => settings.hooks[ev] !== undefined && !Array.isArray(settings.hooks[ev]))) problem = true;
    } catch { problem = true; }
    if (problem) return fail(`${settingsFile} is not valid JSON, or its hooks are not shaped as Claude Code expects. Nothing was changed.`);
  } catch (err) {
    if (!err || err.code !== "ENOENT") return fail(`Could not read ${settingsFile} (${(err && err.code) || "error"}). Nothing was changed.`);
    settings = {};
  }

  // 3. Check the key with an empty batch.
  if (!values["no-check"]) {
    const res = await postBatch(endpoint, key, { action: "ingest", conversations: [] }, 5000);
    if (res.status === 200) say("Reporter key accepted.");
    else if (res.status === 401 || res.status === 403) return fail(`The endpoint refused this Reporter key (HTTP ${res.status}). Nothing was changed.`);
    else if (res.status) say(`Warning: The key check got HTTP ${res.status}; installing anyway.`);
    else say(`Warning: Could not reach the endpoint (${res.error}); installing anyway. Reports will be sent once it is reachable.`);
  }

  // 4. Copy this script next to the config.
  fs.mkdirSync(reporterDir(), { recursive: true });
  const self = fileURLToPath(import.meta.url);
  const norm = (p) => (process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p));
  if (norm(self) !== norm(target)) fs.copyFileSync(self, target);

  // 5. Config (keeps the Machine name already there unless --machine is given).
  const existing = loadConfig();
  const config = { endpoint, key };
  const keepMachine = machine !== undefined ? machine : existing && typeof existing.machine === "string" && existing.machine ? existing.machine : undefined;
  if (keepMachine !== undefined) config.machine = keepMachine;
  const cfgFile = configPath();
  fs.writeFileSync(cfgFile, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
  try { fs.chmodSync(cfgFile, 0o600); } catch { /* not supported on this system */ }

  // 6. One-time backup of settings.json.
  const backup = settingsFile + ".before-usage-reporter";
  if (settingsExisted && !fs.existsSync(backup)) fs.copyFileSync(settingsFile, backup);

  // 7. Hooks.
  const command = nodePath !== undefined ? `"${toSlash(nodePath)}" "${toSlash(target)}"` : `node "${toSlash(target)}"`;
  if (!isObj(settings.hooks)) settings.hooks = {};
  for (const ev of ["Stop", "SessionEnd"]) {
    const groups = Array.isArray(settings.hooks[ev]) ? settings.hooks[ev] : [];
    const next = [];
    for (const g of groups) {
      if (isObj(g) && Array.isArray(g.hooks)) {
        const kept = g.hooks.filter((h) => !(isObj(h) && typeof h.command === "string" && h.command.includes(HOOK_FILE)));
        if (kept.length === g.hooks.length) next.push(g);
        else if (kept.length) next.push({ ...g, hooks: kept });
      } else next.push(g);
    }
    next.push({ hooks: [{ type: "command", command, timeout: 30 }] });
    settings.hooks[ev] = next;
  }

  // 8. Write settings.json through a temp file (through a symlink to its real file, so a linked settings.json stays linked).
  let writeTo = settingsFile;
  try { writeTo = fs.realpathSync(settingsFile); } catch { /* not there yet */ }
  const tmp = writeTo + ".tmp-usage-reporter";
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2) + "\n");
  fs.renameSync(tmp, writeTo);

  // 9. Tell the person what happened.
  say("Installed the Claude usage Reporter.");
  say(`  Script:   ${target}`);
  say(`  Config:   ${cfgFile}`);
  say(`  Log:      ${path.join(reporterDir(), "reporter.log")}`);
  say(`  Hooks:    Stop and SessionEnd in ${settingsFile}`);
  say(`  Command:  ${command}`);
  say(`See what would be sent, without sending: ${command} --dry-run --transcript <path to a .jsonl file under ${path.join(claudeDir(), "projects")}>`);
  say("Remove it by deleting the two hook entries that mention claude-usage-reporter.mjs and the usage-reporter folder.");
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
    let code = 1;
    try { code = await runInstall(values); } catch (err) { process.stderr.write(`Install failed: ${(err && (err.code || err.name)) || "error"}. Check the files named above.\n`); }
    process.exitCode = code; // not process.exit: lets piped stdout flush on Windows
    return;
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
    log("error", "unexpected: " + errorLabel(err));
  }
  process.exit(0);
}

await main();
