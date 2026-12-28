#!/usr/bin/env node
// Claude usage Reporter.
//
// One self-contained script that runs on a Machine as two Claude Code hooks (Stop after each turn, SessionEnd when a
// Conversation ends). It reads the current Conversation's main transcript and posts that Conversation's cumulative totals,
// split by UTC day, model and agent kind, to the usage endpoint with the Reporter key. A hook run also catches up on other
// transcripts that changed since they were last reported (a small state file keeps their size and time) and sends them in the
// same post, a bounded number per run.
//
// A Conversation's sub-agent transcripts (<id>/subagents/agent-<name>.jsonl, and up to two folders below it) are read too and
// reported under that Conversation with agent kind sub.
//
// Sent: the Conversation id, the Account email, the Project (a folder name, never a path), the Machine name, the Claude Code
// version, and per UTC day, model and agent kind: requests, four token counts, how many of the cache writes went to the
// 1-hour cache, largest context, tool calls, tool errors, first and last request time.
// Never sent: prompts, replies, thinking, tool input or output, file names or contents, folder paths, git branch, costs.
// Every report is cumulative, so sending the same totals again changes nothing on the server.
//
// Ways to run it:
//   node claude-usage-reporter.mjs                       hook run: hook JSON on stdin (what Claude Code does)
//   node claude-usage-reporter.mjs --dry-run [--transcript <path>] [--session-id <id>] [--cwd <dir>]
//                                                        print exactly what would be sent, send nothing
//   node claude-usage-reporter.mjs --dry-run --sweep     print what the next run's catch-up would send, send and write nothing
//   node claude-usage-reporter.mjs install --endpoint <url> --key <key> [--machine <name>] [--node <path>] [--no-check]
//   node claude-usage-reporter.mjs backfill --since <YYYY-MM-DD> [--dry-run]
//                                                        send every Conversation changed on or after that date, in batches
//   node claude-usage-reporter.mjs opt-out add <folder> | remove <folder> | list
//                                                        leave a folder (and everything below it) out: nothing about its
//                                                        Conversations is ever sent
//   node claude-usage-reporter.mjs --help
//
// Needs Node 18 or later. No dependencies. A hook run never writes to stdout, never fails and always exits 0.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

const STARTED = Date.now();

// Limits of the catch-up (hook runs and backfill).
const ACTIVE_MS = 120000;
const HOOK_READ_BUDGET_MS = 4000;
const HOOK_SWEEP_STOP_MS = 8000; // no sweep read starts later than this after the process started
const HOOK_DEADLINE_MS = 13500; // the sweep post must end by here (the watchdog fires at 15 s)
const HOOK_READ_MAX_BYTES = 33554432;
const HOOK_BIG_READ_START_MS = 2000; // a read over HOOK_READ_MAX_BYTES starts only as the first sweep read and no later than this
const HOOK_BATCH = { conversations: 50, rows: 1000, chars: 500000 };
const BACKFILL_BATCH = { conversations: 200, rows: 2000, chars: 900000 };
const LOCK_STALE_MS = 90000;
const LOCK_WAIT_MS = 5000;
const BACKFILL_POST_TIMEOUT_MS = 20000;
const MAX_TRANSCRIPT_BYTES = 268435456; // 256 MiB: a larger transcript is never read
const MAX_SUB_FILES = 2000; // more sub-agent transcripts than this: the Conversation is too large to read
const MAX_CONVERSATION_BYTES = 1073741824; // 1 GiB of transcripts in all (main plus sub-agents)
const SUB_DIR_DEPTH = 2; // folders below subagents/ that are searched
const SUB_FILE_RE = /^agent-[A-Za-z0-9_-]{1,64}\.jsonl$/;

// For tests only: a positive whole number in the environment replaces the default.
function envLimit(name, fallback) {
  const raw = process.env[name];
  if (typeof raw !== "string" || !/^[1-9]\d{0,15}$/.test(raw)) return fallback;
  return Number(raw);
}
const maxTranscriptBytes = () => envLimit("CLAUDE_USAGE_REPORTER_TEST_MAX_TRANSCRIPT_BYTES", MAX_TRANSCRIPT_BYTES);
const maxSubFiles = () => envLimit("CLAUDE_USAGE_REPORTER_TEST_MAX_SUB_FILES", MAX_SUB_FILES);
const maxConversationBytes = () => envLimit("CLAUDE_USAGE_REPORTER_TEST_MAX_CONVERSATION_BYTES", MAX_CONVERSATION_BYTES);
const hookReadMaxBytes = () => envLimit("CLAUDE_USAGE_REPORTER_TEST_HOOK_READ_MAX_BYTES", HOOK_READ_MAX_BYTES);
const hookBigReadStartMs = () => envLimit("CLAUDE_USAGE_REPORTER_TEST_HOOK_BIG_READ_START_MS", HOOK_BIG_READ_START_MS);
const backfillPostTimeoutMs = () => envLimit("CLAUDE_USAGE_REPORTER_TEST_BACKFILL_TIMEOUT_MS", BACKFILL_POST_TIMEOUT_MS);

const USAGE = `Claude usage Reporter

Usage:
  node claude-usage-reporter.mjs                        Hook run (Claude Code pipes hook JSON into stdin). It also catches up
                                                        on other transcripts that changed since they were last reported.
  node claude-usage-reporter.mjs --dry-run [--transcript <path>] [--session-id <id>] [--cwd <dir>]
                                                        Print the exact report and send nothing. A Conversation's sub-agent
                                                        transcripts are read too.
  node claude-usage-reporter.mjs --dry-run --sweep      Print what the next run's catch-up would send. Sends and writes nothing.
  node claude-usage-reporter.mjs install --endpoint <url> --key <Reporter key> [--machine <name>] [--node <path>] [--no-check]
                                                        Add the Stop and SessionEnd hooks.
  node claude-usage-reporter.mjs backfill --since <YYYY-MM-DD> [--dry-run]
                                                        Send every Conversation whose transcript changed on or after that date
                                                        (a date from 2025-01-01 to today), in batches, with progress. With
                                                        --dry-run print each batch as one line of JSON and send nothing.
  node claude-usage-reporter.mjs opt-out add <folder>   Never report Conversations that ran in this folder or below it.
  node claude-usage-reporter.mjs opt-out remove <folder>
                                                        Report them again from the next run.
  node claude-usage-reporter.mjs opt-out list           Show the folders that are left out.
  node claude-usage-reporter.mjs --help                 Show this text.
`;

// ---------------------------------------------------------------- paths (I-1), resolved at run time

function claudeDir() {
  const d = process.env.CLAUDE_CONFIG_DIR;
  return d ? d : path.join(os.homedir(), ".claude");
}
function reporterDir() { return path.join(claudeDir(), "usage-reporter"); }
function configPath() { return path.join(reporterDir(), "config.json"); }
function projectsDir() { return path.join(claudeDir(), "projects"); }
function statePath() { return path.join(reporterDir(), "state.json"); }
function lockPath() { return path.join(reporterDir(), "state.lock"); }
function optOutPath() { return path.join(reporterDir(), "opt-out.json"); }
function accountSettingsCandidates() {
  const files = [];
  if (process.env.CLAUDE_CONFIG_DIR) files.push(path.join(claudeDir(), ".claude.json"));
  files.push(path.join(os.homedir(), ".claude.json"));
  return files;
}

// ---------------------------------------------------------------- log (I-7)

const LOG_CAP = 262144;
let logSilenced = false; // backfill talks to the person and never writes the log
function log(level, message) {
  if (logSilenced) return;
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
function readTranscript(filePath, agent, parentId = null) {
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
      // Copy marker. When Claude Code resumes or forks a Conversation it copies the earlier requests into the new file
      // and marks every copied assistant entry: `requestSessionId` names the file the request came from, and often
      // `forkedFrom.sessionId` does too, both different from the entry's own `sessionId`. Confirmed by structure on real
      // transcripts: every copy carried the marker and no request made in its own file did. A marked request is counted only
      // in the file where it was made. Limit: a copy written by a Claude Code version that does not mark it is counted in
      // both Conversations, and if the original file was deleted before it was reported, those requests are never reported.
      // Sub-agent files carry no such marker. When Claude Code resumes a Conversation it copies the earlier Conversation's
      // sub-agent files into the new folder and every entry keeps the earlier Conversation's sessionId (confirmed by
      // structure: every copied file did). So in a sub-agent file an entry whose sessionId names another Conversation than
      // the folder's is a copy.
      const entryCopied = (agent === "sub" && typeof parentId === "string" && parentId !== "" && typeof e.sessionId === "string" && e.sessionId !== "" && e.sessionId !== parentId)
        || (typeof e.requestSessionId === "string" && e.requestSessionId !== "" && e.requestSessionId !== e.sessionId)
        || (isObj(e.forkedFrom) && typeof e.forkedFrom.sessionId === "string" && e.forkedFrom.sessionId !== "" && e.forkedFrom.sessionId !== e.sessionId);
      if (!r) {
        r = { copied: false, at, model: m.model, agent: e.isSidechain === true ? "sub" : agent, mid: null, input: 0, cache_write: 0, cache_write_1h: 0, cache_read: 0, output: 0, toolUseIds: new Set(), accountUuid: currentAccount, requestId: null };
        all.push(r);
      }
      if (entryCopied) r.copied = true;
      if (rid && r.requestId === null) { r.requestId = rid; byRequestId.set(rid, r); }
      if (mid && !byMessageId.has(mid)) byMessageId.set(mid, r);
      if (mid && r.mid === null) r.mid = mid;
      if (at < r.at) r.at = at;
      r.input = Math.max(r.input, tokenValue(m.usage.input_tokens));
      r.cache_write = Math.max(r.cache_write, tokenValue(m.usage.cache_creation_input_tokens));
      if (isObj(m.usage.cache_creation)) r.cache_write_1h = Math.max(r.cache_write_1h, tokenValue(m.usage.cache_creation.ephemeral_1h_input_tokens));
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
  for (const { requestId, copied: isCopy, ...r } of all) { if (isCopy) copied++; else requests.push({ ...r, rid: requestId }); }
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
    if (r.accountUuid === null && fallbackFromMs !== null && r.at < fallbackFromMs) { r.email = null; r.cutoff = true; continue; }
    r.email = known(r.accountUuid) || signedIn(r.accountUuid);
  }
}

// ---------------------------------------------------------------- Project and Machine (M5, M6)

const cleanName = (s) => String(s).replace(/[\u0000-\u001f\u007f\/\\]/g, "");

// A `.git` file (linked worktree): the repository's name and its main folder (null when it cannot be found).
function gitFileInfo(dir) {
  try {
    const m = /gitdir:\s*(.+)/.exec(fs.readFileSync(path.join(dir, ".git"), "utf8"));
    if (!m) return { name: path.basename(dir), main: null };
    const gitdir = path.resolve(dir, m[1].trim());
    let common;
    try { common = path.resolve(gitdir, fs.readFileSync(path.join(gitdir, "commondir"), "utf8").trim()); } catch { return { name: path.basename(dir), main: null }; }
    if (path.basename(common) === ".git") { const main = path.dirname(common); return { name: path.basename(main), main }; }
    return { name: path.basename(common).replace(/\.git$/, ""), main: common };
  } catch { return { name: path.basename(dir), main: null }; }
}

// { name, roots }: the Project name (rule of #3) and the folders that identify the repository (for the opt-out check).
function projectInfo(cwd) {
  let name = null;
  const roots = [];
  let dir = path.resolve(cwd);
  for (;;) {
    let st = null;
    try { st = fs.statSync(path.join(dir, ".git"), { throwIfNoEntry: false }); } catch { st = null; }
    if (st && st.isDirectory()) { name = path.basename(dir); roots.push(dir); break; }
    if (st && st.isFile()) {
      const g = gitFileInfo(dir);
      name = g.name; roots.push(dir);
      if (g.main) roots.push(g.main);
      break;
    }
    const up = path.dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  if (name === null) { name = path.basename(path.resolve(cwd)); roots.push(path.resolve(cwd)); }
  return { name: cutText(cleanName(name), 200) || "root", roots };
}

function machineName(config) {
  const raw = config && typeof config.machine === "string" && config.machine ? config.machine : os.hostname();
  return cutText(String(raw).replace(/[\u0000-\u001f\u007f]/g, ""), 200) || "unknown";
}

// ---------------------------------------------------------------- building the report (M8, P4, P5, P6, I-5)

const NO_EMAIL = "no email";
const CUTOFF_NOTE = /^\d+ requests skipped \(no Account recorded and made before/;

// Returns { conversation, notes, cutoff }. conversation is null when nothing can be sent. notes: texts after "<id>: " in the
// log, or NO_EMAIL. cutoff: requests left out only because no Account was recorded and they predate the install time.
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
  if (!kept.length) return { conversation: null, notes, cutoff: 0 };
  // A request whose Account has no known email is left out rather than charged to another Account. Requests with no recorded
  // Account made before the install time (r.cutoff) are counted apart from the ones whose recorded Account is unknown.
  const withoutEmail = kept.filter((r) => !r.email);
  const cutoff = withoutEmail.filter((r) => r.cutoff).length;
  const noEmail = withoutEmail.length - cutoff;
  if (withoutEmail.length === kept.length) {
    // Nothing can be sent. Signing in only helps when some request is not cut off by the install time.
    if (noEmail > 0) notes.push(NO_EMAIL);
    else notes.push(`${cutoff} requests skipped (no Account recorded and made before the Reporter was installed)`);
    return { conversation: null, notes, cutoff };
  }
  if (cutoff) notes.push(`${cutoff} requests skipped (no Account recorded and made before the Reporter was installed)`);
  if (noEmail) notes.push(`${noEmail} requests skipped (their Account's email is not known on this Machine)`);
  if (withoutEmail.length) {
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
  if (!convEmail) { notes.push(NO_EMAIL); return { conversation: null, notes, cutoff }; }

  let rows = [];
  for (const g of groups.values()) {
    let input = 0, cw = 0, cw1h = 0, cr = 0, out = 0, maxCtx = 0, first = Infinity, last = -Infinity, rowEmail = null;
    for (const r of g.reqs) {
      input += r.input; cw += r.cache_write; cw1h += Math.min(r.cache_write_1h, r.cache_write); cr += r.cache_read; out += r.output;
      maxCtx = Math.max(maxCtx, r.input + r.cache_write + r.cache_read);
      first = Math.min(first, r.at); last = Math.max(last, r.at);
      if (r.email) rowEmail = r.email;
    }
    let errors = 0;
    for (const t of g.tools) if (erroredToolUseIds.has(t)) errors++;
    const row = {
      day: g.day, model: g.model, agent: g.agent, requests: g.reqs.length,
      input: capTokens(input), cache_write: capTokens(cw), cache_write_1h: capTokens(cw1h), cache_read: capTokens(cr), output: capTokens(out),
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
  return { conversation, notes, cutoff };
}

function buildBody(conversations) {
  return { action: "ingest", conversations };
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

// ---------------------------------------------------------------- opt-out (D3, D4, D5)

// { ok: true, folders } (a missing file is an empty list) or { ok: false } when the file exists but cannot be used.
function loadOptOut() {
  let text;
  try { text = fs.readFileSync(optOutPath(), "utf8"); } catch (err) {
    return err && err.code === "ENOENT" ? { ok: true, folders: [] } : { ok: false };
  }
  try {
    const v = JSON.parse(text.replace(/^\uFEFF/, ""));
    if (!isObj(v) || !Array.isArray(v.folders) || !v.folders.every((f) => typeof f === "string" && f !== "")) return { ok: false };
    return { ok: true, folders: v.folders };
  } catch { return { ok: false }; }
}

function stripSeps(p) {
  const r = path.resolve(p);
  const root = path.parse(r).root;
  let out = r;
  while (out.length > root.length && out.endsWith(path.sep)) out = out.slice(0, -1);
  return out;
}
function normFolder(p) {
  const r = stripSeps(p);
  return process.platform === "win32" ? r.toLowerCase() : r;
}
function inFolder(dir, folder) {
  const d = normFolder(dir), f = normFolder(folder);
  return d === f || d.startsWith(f.endsWith(path.sep) ? f : f + path.sep);
}

// One shared context per run: the current Conversation, a sweep and a backfill all build through it.
// accountsStamp: a number made from what decides emails (the signed-in Account and the known Accounts), 0 when there are no
// account settings; a Conversation with no known Account email is looked at again only when it changes. Rewriting the file
// without changing those values changes nothing, and no email is kept in readable form.
function accountsStamp(accounts) {
  if (!isObj(accounts)) return 0;
  const o = isObj(accounts.oauthAccount) ? accounts.oauthAccount : {};
  const pairs = [];
  const ka = accounts.knownAccounts;
  const add = (uuid, entry) => { if (isObj(entry) && typeof entry.emailAddress === "string") pairs.push([typeof uuid === "string" ? uuid : null, entry.emailAddress]); };
  if (Array.isArray(ka)) { for (const x of ka) if (isObj(x)) add(x.accountUuid, x); }
  else if (isObj(ka)) { for (const k of Object.keys(ka)) add(k, ka[k]); }
  const keyed = pairs.map((p) => JSON.stringify(p)).sort();
  const text = `[${JSON.stringify(typeof o.accountUuid === "string" ? o.accountUuid : null)},${JSON.stringify(typeof o.emailAddress === "string" ? o.emailAddress : null)},[${keyed.join(",")}]]`;
  return parseInt(crypto.createHash("sha1").update(text).digest("hex").slice(0, 12), 16);
}
function makeContext(config) {
  const accounts = loadAccountSettings();
  return { config, accounts, accountsStamp: accountsStamp(accounts), fallbackFromMs: installedAtMs(config), now: Date.now(), projectCache: new Map(), optOut: loadOptOut() };
}

// Reads every file of one Conversation and builds it. Throws when any file cannot be read (a Conversation is never built with
// part of its files missing). A request found in more than one file is counted once (merged), as sub-agent work when any
// occurrence is.
function prepareConversation({ id, files, hookCwd, ctx }) {
  const requests = [], errored = new Set(), cwds = new Set();
  const byRid = new Map(), byMid = new Map();
  let copied = 0, merged = 0, firstCwd = "", version = "", ownerFirst = null;
  for (let i = 0; i < files.length; i++) {
    const tr = readTranscript(files[i].path, files[i].agent, files[i].parentId ?? null);
    if (i === 0 && tr.owners.length) ownerFirst = tr.owners[0];
    const fresh = [];
    for (const r of tr.requests) {
      let m = r.rid ? byRid.get(r.rid) : undefined;
      if (!m && r.mid) {
        const x = byMid.get(r.mid);
        // A message id links requests only when it does not join two different request ids.
        if (x && (!r.rid || x.rid === null)) m = x;
      }
      if (m) {
        merged++;
        if (r.at < m.at) m.at = r.at;
        m.input = Math.max(m.input, r.input);
        m.cache_write = Math.max(m.cache_write, r.cache_write);
        m.cache_write_1h = Math.max(m.cache_write_1h, r.cache_write_1h);
        m.cache_read = Math.max(m.cache_read, r.cache_read);
        m.output = Math.max(m.output, r.output);
        for (const t of r.toolUseIds) m.toolUseIds.add(t);
        if (r.agent === "sub") m.agent = "sub";
        if (m.accountUuid === null) m.accountUuid = r.accountUuid;
        if (!m.rid && r.rid) { m.rid = r.rid; byRid.set(r.rid, m); }
        if (!m.mid && r.mid) { m.mid = r.mid; if (!byMid.has(r.mid)) byMid.set(r.mid, m); }
      } else fresh.push(r);
    }
    // Registered only after the whole file is matched, so requests of one file are never merged with each other here.
    for (const r of fresh) {
      requests.push(r);
      if (r.rid && !byRid.has(r.rid)) byRid.set(r.rid, r);
      if (r.mid && !byMid.has(r.mid)) byMid.set(r.mid, r);
    }
    for (const t of tr.erroredToolUseIds) errored.add(t);
    for (const c of tr.cwds) cwds.add(c);
    copied += tr.copied;
    if (!firstCwd && tr.firstCwd) firstCwd = tr.firstCwd;
    if (!version && tr.version) version = tr.version;
  }
  // Sub-agent files record no Account: charge each such request to the parent's Account at that moment (the latest main-file
  // request at or before it), else the main file's first recorded Account.
  const mainReqs = requests.filter((r) => r.agent === "main").sort((x, y) => x.at - y.at);
  for (const r of requests) {
    if (r.agent !== "sub" || r.accountUuid !== null) continue;
    let acc = null, found = false;
    for (const q of mainReqs) { if (q.at > r.at) break; acc = q.accountUuid; found = true; }
    r.accountUuid = found ? acc : ownerFirst;
  }
  // Fails closed: with an opt-out list that could not be read, nothing is built.
  if (!ctx.optOut || !ctx.optOut.ok) return { id, conversation: null, notes: [], copied: 0, cutoff: 0, optedOut: true };
  // Opt-out first, before any Project name is computed: every cwd seen, the hook's cwd, and each one's repository folders.
  const folders = ctx.optOut.folders;
  const infoOf = (c) => {
    let info = ctx.projectCache.get(c);
    if (info === undefined) { info = projectInfo(c); ctx.projectCache.set(c, info); }
    return info;
  };
  if (folders.length) {
    const cands = new Set(cwds);
    if (typeof hookCwd === "string" && hookCwd) cands.add(hookCwd);
    // A Conversation that records no folder at all cannot be proven to be outside the list.
    if (!cands.size) return { id, conversation: null, notes: [], copied: 0, cutoff: 0, optedOut: true };
    for (const c of [...cands]) for (const root of infoOf(c).roots) cands.add(root);
    for (const c of cands) {
      if (folders.some((f) => inFolder(c, f))) return { id, conversation: null, notes: [], copied: 0, cutoff: 0, optedOut: true };
    }
  }
  resolveEmails(requests, ctx.accounts, ctx.fallbackFromMs);
  const cwd = firstCwd || (typeof hookCwd === "string" ? hookCwd : "");
  let project = "unknown";
  if (cwd) project = infoOf(cwd).name;
  const built = buildConversation({ id, project, machine: machineName(ctx.config), version, requests, erroredToolUseIds: errored, now: ctx.now });
  return { id, conversation: built.conversation, notes: built.notes, copied, merged, cutoff: built.cutoff, optedOut: false };
}

// The entry of the current Conversation, in the shape discoverTranscripts gives, so the seams (conversationFiles,
// conversationSignature) are used the same way for it and for swept transcripts. folder, id and key are null when the
// transcript is not directly in a folder of projects (the Conversation id is then the one Claude Code gave).
function currentEntry(transcriptPath, convId, st) {
  let folder = null, id = convId, key = null;
  const rel = path.relative(projectsDir(), transcriptPath);
  const parts = rel.split(path.sep);
  if (rel && !path.isAbsolute(rel) && parts.length === 2 && parts[0] !== ".." && parts[1].endsWith(".jsonl") && ID_RE.test(parts[1].slice(0, -6))) {
    folder = parts[0]; id = parts[1].slice(0, -6); key = folder + "/" + id;
  }
  const sub = listSubAgentFiles(path.join(path.dirname(transcriptPath), path.basename(transcriptPath, ".jsonl")));
  return withSub({ path: transcriptPath, folder, id, key, size: st.size, mtimeMs: st.mtimeMs }, sub);
}

// Reads the transcript and builds the Conversation. Throws when the transcript cannot be read or the Conversation cannot be built
// from all its files; returns { id, subUnreadable: true } when the sub-agent folder cannot be listed.
function prepare({ transcriptPath, sessionId, hookCwd, ctx }) {
  const id = conversationId(sessionId, transcriptPath);
  if (!id) return { id: null };
  const entry = currentEntry(transcriptPath, id, fs.statSync(transcriptPath));
  if (!entry.sub.ok) return { id, subUnreadable: true };
  if (entryTooLarge(entry)) return { id, tooLarge: true };
  return prepareConversation({ id, files: conversationFiles(entry), hookCwd, ctx });
}

// ---------------------------------------------------------------- transcripts, state and lock (I-8, I-10, I-11)

// A Conversation's transcripts: the main one, <dir>/<folder>/<id>.jsonl, and its sub-agent transcripts, <folder>/<id>/subagents/
// agent-<name>.jsonl directly or in a folder at most 2 levels below subagents/ (workflows/wf_<id>/). The layout was confirmed by
// structure on real transcripts. Nothing else is read (never the .meta.json files, journals or tool results); symbolic links are
// never followed; a layout that is not known is ignored, not guessed at.
// Returns { ok, files: [{ path, rel, size, mtimeMs }] }, files sorted by rel. ok is false when a folder or file could not be listed.
function listSubAgentFiles(convDir) {
  const root = path.join(convDir, "subagents");
  const files = [];
  const limit = maxSubFiles() + 1;
  const walk = (dir, rel, depth) => {
    let names;
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) {
      if (depth === 0 && err && (err.code === "ENOENT" || err.code === "ENOTDIR")) return; // no subagents folder: main file only
      throw err;
    }
    for (const n of names) {
      if (files.length >= limit) return;
      if (n.isFile() && SUB_FILE_RE.test(n.name)) {
        const p = path.join(dir, n.name);
        const st = fs.statSync(p);
        if (st.isFile()) files.push({ path: p, rel: rel + n.name, size: st.size, mtimeMs: st.mtimeMs });
      } else if (n.isDirectory() && depth + 1 <= SUB_DIR_DEPTH) walk(path.join(dir, n.name), rel + n.name + "/", depth + 1);
    }
  };
  try {
    // A symbolic link in place of the subagents folder is not followed: main file only, as for a layout that is not known.
    if (fs.lstatSync(root).isSymbolicLink()) return { ok: true, files: [] };
  } catch (err) {
    if (err && (err.code === "ENOENT" || err.code === "ENOTDIR")) return { ok: true, files: [] };
    return { ok: false, files: [] };
  }
  try { walk(root, "", 0); } catch { return { ok: false, files: [] }; }
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  return { ok: true, files };
}
const withSub = (entry, sub) => ({
  ...entry, sub,
  totalSize: entry.size + sub.files.reduce((n, x) => n + x.size, 0),
  latestMs: Math.max(entry.mtimeMs, ...sub.files.map((x) => x.mtimeMs)),
});
const parentIdOf = (entry) => entry.id; // the Conversation id (for the current Conversation: the one given, when the transcript is elsewhere)

// Seam for sub-agent files: main transcripts, <dir>/<folder>/<id>.jsonl, each with its sub-agent files (see listSubAgentFiles).
function discoverTranscripts(dir) {
  const out = { ok: true, code: "", failedFolders: new Set(), entries: [] };
  let top;
  try { top = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) {
    if (err && err.code === "ENOENT") return out;
    out.ok = false; out.code = (err && typeof err.code === "string" && err.code) || "error";
    return out;
  }
  for (const d of top) {
    if (!d.isDirectory()) continue;
    const folder = d.name;
    let names;
    try { names = fs.readdirSync(path.join(dir, folder), { withFileTypes: true }); } catch { out.failedFolders.add(folder); continue; }
    const dirNames = new Set();
    for (const f of names) if (f.isDirectory()) dirNames.add(f.name);
    for (const f of names) {
      if (!f.isFile() || !f.name.endsWith(".jsonl")) continue;
      const id = f.name.slice(0, -6);
      if (!ID_RE.test(id)) continue;
      const file = path.join(dir, folder, f.name);
      let st;
      try { st = fs.statSync(file); } catch { continue; }
      if (!st.isFile()) continue;
      const sub = dirNames.has(id) ? listSubAgentFiles(path.join(dir, folder, id)) : { ok: true, files: [] };
      out.entries.push(withSub({ path: file, folder, id, key: folder + "/" + id, size: st.size, mtimeMs: st.mtimeMs }, sub));
    }
  }
  return out;
}
function conversationFiles(entry) {
  return [{ path: entry.path, agent: "main", parentId: null }, ...entry.sub.files.map((f) => ({ path: f.path, agent: "sub", parentId: parentIdOf(entry) }))];
}
function conversationSignature(entry) {
  const base = `${entry.size}:${Math.trunc(entry.mtimeMs)}`;
  if (!entry.sub.files.length) return base;
  const bytes = entry.sub.files.reduce((n, x) => n + x.size, 0);
  const latest = Math.max(...entry.sub.files.map((x) => x.mtimeMs));
  return `${base}:s${entry.sub.files.length}.${bytes}.${Math.trunc(latest)}`;
}
// Too large to read: the main transcript, a sub-agent transcript, the number of sub-agent transcripts or the whole Conversation.
function entryTooLarge(entry) {
  return entry.size > maxTranscriptBytes() || entry.sub.files.length > maxSubFiles()
    || entry.sub.files.some((f) => f.size > maxTranscriptBytes()) || entry.totalSize > maxConversationBytes();
}

// Raised when a report gains a figure, so what was already sent is sent once more. 2: cache_write_1h.
const STATE_VERSION = 2;
function newState() {
  const state = { v: STATE_VERSION, createdAt: Date.now(), backfillSince: null, files: Object.create(null) };
  Object.defineProperty(state, "dirty", { value: true, writable: true, enumerable: false });
  return state;
}

// A state that is missing, does not parse or has another version is replaced by a new one (logged only when the file existed).
// A version 1 state keeps its dates but not its files, so everything sent without cache_write_1h is read and sent once more,
// including what an earlier backfill sent.
function loadState() {
  let text;
  try { text = fs.readFileSync(statePath(), "utf8"); } catch { return newState(); }
  let v = null;
  try { v = JSON.parse(text); } catch { v = null; }
  if (!isObj(v) || (v.v !== 1 && v.v !== STATE_VERSION) || typeof v.createdAt !== "number" || !Number.isFinite(v.createdAt) || !isObj(v.files)) {
    log("warn", "state was unreadable or from another version; starting a new one");
    return newState();
  }
  const state = newState();
  state.dirty = false;
  state.createdAt = v.createdAt;
  state.backfillSince = typeof v.backfillSince === "number" && Number.isFinite(v.backfillSince) ? v.backfillSince : null;
  if (v.v !== STATE_VERSION) { state.dirty = true; return state; }
  for (const folder of Object.keys(v.files)) {
    if (!isObj(v.files[folder])) continue;
    const m = Object.create(null);
    for (const id of Object.keys(v.files[folder])) if (typeof v.files[folder][id] === "string") m[id] = v.files[folder][id];
    state.files[folder] = m;
  }
  return state;
}

const sleepMs = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* no sleep */ } };

// Writes text to <target>.tmp-<pid>, then renames it over target (3 tries 50 ms apart: Windows can refuse a rename while another
// process reads the file). Throws when it cannot; the temp file is removed then.
function writeFileAtomic(target, text, mode) {
  const tmp = `${target}.tmp-${process.pid}`;
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (mode === undefined) fs.writeFileSync(tmp, text);
    else {
      fs.writeFileSync(tmp, text, { mode });
      try { fs.chmodSync(tmp, mode); } catch { /* not supported on this system */ }
    }
    let last = null;
    for (let i = 0; i < 3; i++) {
      try { fs.renameSync(tmp, target); return; } catch (err) { last = err; if (i < 2) sleepMs(50); }
    }
    throw last;
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch { /* nothing to remove */ }
    throw err;
  }
}

// Saves the state. Never throws; a failure is logged and the next run redoes the work. Only called while holding the lock.
function saveState(state) {
  try {
    writeFileAtomic(statePath(), JSON.stringify(state));
    state.dirty = false;
    return true;
  } catch (err) {
    log("warn", `state not saved: ${errorLabel(err)}`);
    return false;
  }
}

function baselineMs(state, config) {
  const inst = installedAtMs(config);
  const first = inst !== null ? inst : state.createdAt;
  return typeof state.backfillSince === "number" ? Math.min(first, state.backfillSince) : first;
}

// A state value is "<signature>" plus an optional flag: :o opted out, :r rejected, :u too large to read, :e<digits> no Account email.
const stripFlag = (v) => v.replace(/:(?:[oru]|e\d+)$/, "");
function stateValue(state, folder, id) {
  const m = state.files[folder];
  return m && typeof m[id] === "string" ? m[id] : undefined;
}
// Up to date: the signature matches, and for an :e entry (no Account email was known) the account settings are unchanged too.
const isUpToDate = (state, folder, id, sig, stamp) => {
  const v = stateValue(state, folder, id);
  if (v === undefined || stripFlag(v) !== sig) return false;
  const m = /:e(\d+)$/.exec(v);
  return !m || m[1] === String(stamp);
};
// The mark that goes after the signature when nothing is sent for a Conversation.
const doneFlag = (prep, ctx) => (prep.optedOut ? ":o" : prep.notes.includes(NO_EMAIL) ? ":e" + ctx.accountsStamp : "");
function setStateValue(state, folder, id, value) {
  let m = state.files[folder];
  if (!m) { m = Object.create(null); state.files[folder] = m; }
  if (m[id] !== value) { m[id] = value; state.dirty = true; }
}

// The lock: an exclusive-create file holding "<pid> <token>", stale after LOCK_STALE_MS by modification time.
let heldLock = null;
function acquireLock() {
  const token = crypto.randomBytes(8).toString("hex");
  const text = `${process.pid} ${token}`;
  try { fs.mkdirSync(reporterDir(), { recursive: true }); } catch { /* the open below fails the same way */ }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lockPath(), "wx");
      try { fs.writeSync(fd, text); } finally { fs.closeSync(fd); }
      return { token, text };
    } catch (err) {
      if (!err || err.code !== "EEXIST" || attempt === 1) return null;
      try {
        if (Date.now() - fs.statSync(lockPath()).mtimeMs <= LOCK_STALE_MS) return null;
        fs.unlinkSync(lockPath());
      } catch { /* gone already: try once more */ }
    }
  }
  return null;
}
function releaseLock(lock) {
  try {
    if (lock && fs.readFileSync(lockPath(), "utf8") === lock.text) fs.unlinkSync(lockPath());
  } catch { /* never throws */ }
}
function touchLock() {
  try { const now = new Date(); fs.utimesSync(lockPath(), now, now); } catch { /* best effort */ }
}
function releaseHeld() {
  const l = heldLock;
  heldLock = null;
  releaseLock(l);
}
const sleepAsync = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Waits up to ms for the lock. Returns it, or null when another run still holds it.
async function waitForLock(ms) {
  const until = Date.now() + ms;
  let lock = acquireLock();
  while (!lock && Date.now() < until) { await sleepAsync(250); lock = acquireLock(); }
  return lock;
}

// ---------------------------------------------------------------- batches (D9, D13, D18)

function newBatch() { return { items: [], counted: 0, rows: 0, chars: 40, ids: new Set() }; }

// item: { key, folder, id, signature, conversation, chars }. The first item always fits an empty batch. Returns false when the
// item does not fit.
function addToBatch(batch, item, limits) {
  const id = item.conversation.id;
  if (batch.ids.has(id)) return false;
  if (batch.items.length > 0) {
    if (batch.counted >= limits.conversations) return false;
    if (batch.rows + item.conversation.rows.length > limits.rows) return false;
    if (batch.chars + item.chars > limits.chars) return false;
  }
  batch.items.push(item);
  batch.ids.add(id);
  batch.counted++;
  batch.rows += item.conversation.rows.length;
  batch.chars += item.chars;
  return true;
}

// 400 messages that depend on the clock (a skewed Machine clock, or the server's date window): never permanent.
const TIME_DEPENDENT = /must not be in the future|must be from 2025-01-01 to/;

// The 400 of a function older than this Reporter. It is about every Conversation, so none is marked as rejected: the next run
// tries again, and nothing is lost when the function is deployed later.
const OLDER_FUNCTION = /\.cache_write_1h: unknown field$/;

// Marks the state from the endpoint's answer. 200: every item with a state key. 400 naming conversations[<i>]: only item i, as
// rejected (not retried until its transcript changes), unless the message depends on the clock: then nothing is marked and the
// item is only excluded from a retry (index says which). Anything else: nothing.
function markResult(state, items, res) {
  if (res.ok) {
    for (const it of items) if (it.folder) setStateValue(state, it.folder, it.id, it.signature);
    return { ok: true, index: null, rejectedId: null, message: "" };
  }
  if (res.status === 400) {
    const m = /"error"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(res.text || "");
    let message = m ? m[1] : "";
    try { const j = JSON.parse(res.text); if (isObj(j) && typeof j.error === "string") message = j.error; } catch { /* text was cut: use the pattern */ }
    if (OLDER_FUNCTION.test(message)) return { ok: false, index: null, rejectedId: null, message };
    const idx = /^conversations\[(\d+)\]/.exec(message);
    const it = idx ? items[Number(idx[1])] : undefined;
    if (it) {
      if (it.folder && !TIME_DEPENDENT.test(message)) setStateValue(state, it.folder, it.id, it.signature + ":r");
      return { ok: false, index: Number(idx[1]), rejectedId: it.conversation.id, message };
    }
  }
  return { ok: false, index: null, rejectedId: null, message: "" };
}

// The one send path of the hook and of backfill: builds the body, posts it, marks the state, reads the counts.
async function sendBatch(config, items, timeoutMs, state) {
  const res = await postBatch(config.endpoint, config.key, buildBody(items.map((i) => i.conversation)), timeoutMs);
  const marked = markResult(state, items, res);
  let c = {};
  if (marked.ok) { try { c = JSON.parse(res.text); } catch { c = {}; } }
  const n = (v) => (typeof v === "number" ? v : "?");
  return { res, marked, counts: { inserted: n(c.inserted), updated: n(c.updated), unchanged: n(c.unchanged) } };
}

function pruneState(state, d) {
  if (!d.ok) return;
  const live = new Map();
  for (const e of d.entries) { let s = live.get(e.folder); if (!s) { s = new Set(); live.set(e.folder, s); } s.add(e.id); }
  for (const folder of Object.keys(state.files)) {
    if (d.failedFolders.has(folder)) continue;
    const ids = live.get(folder);
    if (!ids) { delete state.files[folder]; state.dirty = true; continue; }
    for (const id of Object.keys(state.files[folder])) if (!ids.has(id)) { delete state.files[folder][id]; state.dirty = true; }
  }
}

// ---------------------------------------------------------------- hook run

function logNotes(id, notes) {
  for (const n of notes) {
    if (n === NO_EMAIL) log("warn", `skipped ${id}: no Account email found (is Claude Code signed in?)`);
    else log("warn", `${id}: ${n}`);
  }
}
const batchItem = (entry, signature, conversation, extra = {}) => ({
  key: entry.key, folder: entry.folder, id: entry.id, signature, conversation, chars: JSON.stringify(conversation).length + 1, ...extra,
});

async function hookRun() {
  const watchdog = setTimeout(() => { log("error", "unexpected: gave up after 15 s"); releaseHeld(); process.exit(0); }, 15000);
  watchdog.unref();
  const crash = (err) => {
    log("error", "unexpected: " + errorLabel(err));
    releaseHeld();
    process.exit(0);
  };
  process.on("uncaughtException", crash);
  process.on("unhandledRejection", crash);

  let input = null;
  try { input = JSON.parse(await readStdin()); } catch { input = null; }
  if (!isObj(input)) { log("warn", "skipped: hook input is not JSON"); return; }
  const config = loadConfig();
  if (!usableConfig(config)) { log("warn", "skipped: no usable config (run install)"); return; }
  try { await hookWork(input, config); } finally { releaseHeld(); }
}

// Logs the outcome of one post. One Conversation keeps the #3 lines (D18); several give "<k> Conversations".
function logSend(items, sr) {
  const label = items.length === 1 ? items[0].conversation.id : `${items.length} Conversations`;
  const rows = items.reduce((n, i) => n + i.conversation.rows.length, 0);
  if (sr.marked.ok) log("info", `sent ${label}: ${rows} rows (inserted ${sr.counts.inserted}, updated ${sr.counts.updated}, unchanged ${sr.counts.unchanged})`);
  else if (sr.marked.rejectedId) log("error", `${sr.marked.rejectedId}: rejected by the endpoint: ${oneLine(sr.marked.message, 200)}`);
  else if (sr.res.status) log("error", `posting ${label}: HTTP ${sr.res.status} ${oneLine(sr.res.text, 200)}`);
  else log("error", `posting ${label}: ${sr.res.error}`);
}

// A current post that got no answer, or one that says the endpoint will not take reports from here, makes the sweep pointless.
const endpointRefused = (res) => res.status === 0 || [401, 403, 404, 405, 413].includes(res.status) || res.status >= 500;

// The sweep's selection, shared by the hook and by --dry-run --sweep: which changed transcripts are read and go into one batch
// (the caps, the order and the time limits of the hook). Marks the state in memory for what needs no post (left out, nothing to
// send, too large to read); the caller decides whether to save it. Returns { batch, left, tooLarge }.
function selectSweep({ ctx, state, config, d, curKey, curId }) {
  const sweepStart = Date.now();
  const base = baselineMs(state, config);
  const quietBefore = Date.now() - ACTIVE_MS;
  const cands = [];
  for (const e of d.entries) {
    if (e.key === curKey) continue;
    const sig = conversationSignature(e);
    if (e.sub.ok && isUpToDate(state, e.folder, e.id, sig, ctx.accountsStamp)) continue;
    if (stateValue(state, e.folder, e.id) === undefined && e.latestMs < base) continue;
    if (e.latestMs > quietBefore) continue;
    cands.push(e);
  }
  cands.sort((a, b) => (b.latestMs - a.latestMs) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const batch = newBatch();
  if (curId) batch.ids.add(curId); // the current Conversation was just sent: another folder's file with its id waits
  let bytesRead = 0, left = 0, tooLarge = 0;
  for (const e of cands) {
    if (!e.sub.ok) { left++; continue; }
    if (entryTooLarge(e)) { setStateValue(state, e.folder, e.id, conversationSignature(e) + ":u"); tooLarge++; continue; }
    if (Date.now() - sweepStart > HOOK_READ_BUDGET_MS || Date.now() - STARTED > HOOK_SWEEP_STOP_MS
      || (bytesRead > 0 && bytesRead + e.totalSize > hookReadMaxBytes()) || batch.counted >= HOOK_BATCH.conversations) { left++; continue; }
    // A read over the cap is only the first read of an early run: the watchdog cannot interrupt a synchronous read.
    if (e.totalSize > hookReadMaxBytes() && (bytesRead > 0 || Date.now() - STARTED >= hookBigReadStartMs())) { left++; continue; }
    let prep;
    try { prep = prepareConversation({ id: e.id, files: conversationFiles(e), hookCwd: "", ctx }); } catch { left++; continue; }
    bytesRead += e.totalSize;
    const sig = conversationSignature(e);
    if (!prep.conversation) {
      setStateValue(state, e.folder, e.id, sig + doneFlag(prep, ctx));
      if (!prep.optedOut) logNotes(prep.id, prep.notes);
      continue;
    }
    if (!addToBatch(batch, batchItem(e, sig, prep.conversation), HOOK_BATCH)) { left++; continue; }
    logNotes(prep.id, prep.notes);
  }
  return { batch, left, tooLarge };
}

async function hookWork(input, config) {
  const ctx = makeContext(config);
  if (!ctx.optOut.ok) { log("warn", "skipped: opt-out.json is not readable; nothing sent until it is fixed or deleted"); return; }
  const lock = acquireLock();
  heldLock = lock;
  const state = loadState();
  if (!lock) log("info", "sweep skipped: another Reporter run is busy");

  // 1. The current Conversation, posted alone first. It has a state key only when its transcript sits directly in a folder of
  // projects.
  const transcriptPath = typeof input.transcript_path === "string" ? input.transcript_path : "";
  const curId = conversationId(input.session_id, transcriptPath);
  let curKey = null;
  let curRes = null;
  if (!curId) log("warn", "skipped: no valid Conversation id");
  else {
    let st = null;
    try { st = fs.statSync(transcriptPath); } catch { log("warn", "skipped: transcript not readable"); }
    if (st) {
      const entry = currentEntry(transcriptPath, curId, st);
      curKey = entry.key;
      const sig = conversationSignature(entry);
      if (!(entry.folder && entry.sub.ok && isUpToDate(state, entry.folder, entry.id, sig, ctx.accountsStamp))) {
        let prep = null;
        if (!entry.sub.ok) log("warn", "skipped: transcript not readable");
        else if (entryTooLarge(entry)) {
          log("info", "current Conversation too large to read; skipped");
          if (entry.folder) setStateValue(state, entry.folder, entry.id, sig + ":u");
        } else try {
          prep = prepareConversation({ id: curId, files: conversationFiles(entry), hookCwd: input.cwd, ctx });
        } catch { log("warn", "skipped: transcript not readable"); }
        if (prep) {
          if (!prep.optedOut) logNotes(prep.id, prep.notes);
          if (!prep.conversation) { if (entry.folder) setStateValue(state, entry.folder, entry.id, sig + doneFlag(prep, ctx)); }
          else {
            const items = [batchItem(entry, sig, prep.conversation)];
            const sr = await sendBatch(config, items, 5000, state);
            logSend(items, sr);
            curRes = sr.res;
          }
        }
      }
    }
  }

  // 2. Sweep: other main transcripts that changed since they were last reported. Only while holding the lock, and not after a
  // current post the endpoint did not accept (the backlog would be read for nothing, on every turn, while offline).
  let d = null, left = 0, tooLarge = 0;
  if (lock && curRes && endpointRefused(curRes)) log("info", "sweep skipped: the endpoint did not accept the last report");
  else if (lock) {
    d = discoverTranscripts(projectsDir());
    if (!d.ok) log("warn", `sweep skipped: projects folder not readable (${d.code})`);
    else {
      const sel = selectSweep({ ctx, state, config, d, curKey, curId });
      left = sel.left; tooLarge = sel.tooLarge;
      const batch = sel.batch;

      // The sweep post, and once more without a Conversation the endpoint named. Each only while the deadline allows.
      let items = batch.items;
      let unsent = false;
      for (let attempt = 0; attempt < 2 && items.length; attempt++) {
        const remaining = HOOK_DEADLINE_MS - (Date.now() - STARTED);
        if (remaining < 1000) { unsent = true; break; }
        const sr = await sendBatch(config, items, Math.min(5000, remaining), state);
        logSend(items, sr);
        if (sr.marked.ok) { items = []; break; }
        if (sr.marked.index === null) { items = []; break; } // any other failure: nothing marked, the next run tries again
        items = items.filter((_, i) => i !== sr.marked.index);
        unsent = true;
      }
      if (unsent) left += items.length;
    }
  }
  if (left > 0) log("info", `sweep: ${left} changed transcripts left for the next run`);
  if (tooLarge > 0) log("info", `sweep: ${tooLarge} transcripts too large to read are skipped`);

  if (lock) {
    if (d) pruneState(state, d);
    if (state.dirty) saveState(state);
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
  const ctx = makeContext(config);
  if (!ctx.optOut.ok) { process.stderr.write("opt-out.json is not readable; fix or delete it.\n"); return 1; }
  let prep;
  try {
    prep = prepare({ transcriptPath, sessionId, hookCwd, ctx });
  } catch {
    process.stderr.write("Transcript not readable (check the path given).\n");
    return 1;
  }
  if (!prep.id) { process.stderr.write("No valid Conversation id (give --session-id).\n"); return 1; }
  if (prep.subUnreadable) {
    process.stderr.write("Sub-agent transcripts of this Conversation could not be read; nothing would be sent.\n");
    return 1;
  }
  if (prep.tooLarge) {
    process.stderr.write("This Conversation is too large to read (over the Reporter's limits); nothing would be sent.\n");
    process.stdout.write(JSON.stringify(buildBody([]), null, 2) + "\n");
    return 0;
  }
  if (prep.optedOut) {
    process.stderr.write("This Conversation ran in a folder that is left out; nothing would be sent.\n");
    process.stdout.write(JSON.stringify(buildBody([]), null, 2) + "\n");
    return 0;
  }
  if (prep.copied > 0) process.stderr.write(`${prep.copied} requests were copied from an earlier Conversation and are counted there.\n`);
  if (prep.merged > 0) process.stderr.write(`${prep.merged} requests appeared in more than one transcript file of this Conversation and are counted once.\n`);
  for (const n of prep.notes) process.stderr.write((n === NO_EMAIL ? "No Account email found (is Claude Code signed in?), nothing would be sent." : n) + "\n");
  const body = buildBody(prep.conversation ? [prep.conversation] : []);
  process.stdout.write(JSON.stringify(body, null, 2) + "\n");
  return 0;
}

// --dry-run --sweep: prints exactly what the next hook run's catch-up would post, and sends nothing. Takes no lock and writes
// nothing (no state, no log, no folder). Needs no config; the install time and Machine name are used when a config exists.
async function sweepDryRun() {
  logSilenced = true;
  const config = loadConfig();
  const ctx = makeContext(config);
  if (!ctx.optOut.ok) { process.stderr.write("opt-out.json is not readable; fix or delete it.\n"); return 1; }
  const d = discoverTranscripts(projectsDir());
  if (!d.ok) { process.stderr.write(`The projects folder cannot be read (${d.code}).\n`); return 1; }
  const state = loadState();
  const sel = selectSweep({ ctx, state, config, d, curKey: null, curId: null });
  process.stdout.write(JSON.stringify(buildBody(sel.batch.items.map((i) => i.conversation)), null, 2) + "\n");
  process.stderr.write(`${sel.batch.items.length} Conversations would be sent by the next run's catch-up; ${sel.left} more are left for later runs${sel.tooLarge > 0 ? `; ${sel.tooLarge} too large to read` : ""}.\n`);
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
    const res = await postBatch(endpoint, key, buildBody([]), 5000);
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
  // The install time is written once and kept on later installs (I-9).
  config.installedAt = existing && typeof existing.installedAt === "string" && !Number.isNaN(Date.parse(existing.installedAt)) ? existing.installedAt : new Date().toISOString();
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
  say(`Report past Conversations once: ${command} backfill --since <YYYY-MM-DD>`);
  say(`Leave a folder out: ${command} opt-out add <folder>`);
  return 0;
}

// ---------------------------------------------------------------- backfill (D2, D9, D13, D15)

// A real calendar date from 2025-01-01 to today (UTC), as UTC midnight in ms; null otherwise.
function parseSince(since) {
  if (typeof since !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(since)) return null;
  const ms = Date.parse(since + "T00:00:00Z");
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== since) return null;
  if (since < "2025-01-01" || since > new Date().toISOString().slice(0, 10)) return null;
  return ms;
}

// Sends (or with dryRun only prints) every Conversation whose transcript changed on or after `since`, in batches. Talks to the
// person directly and never writes the log. Returns the exit code. A dry run needs no config, takes no lock and writes nothing.
async function runBackfill({ since, sinceMs, dryRun }) {
  const out = (s) => process.stdout.write(s + "\n");
  const err = (s) => process.stderr.write(s + "\n");
  const say = dryRun ? err : out;
  logSilenced = true;

  const config = loadConfig();
  const ctx = makeContext(config);
  if (!ctx.optOut.ok) { err("opt-out.json is not readable; fix or delete it."); return 1; }
  if (!dryRun && !usableConfig(config)) { err(`No usable config at ${configPath()}. Run install first.`); return 1; }
  if (!dryRun) {
    const lock = await waitForLock(LOCK_WAIT_MS);
    if (!lock) { err("Another Reporter run is busy. Try again in a minute."); return 1; }
    heldLock = lock;
  }
  try {
    const state = loadState();
    if (!dryRun) {
      const lowered = typeof state.backfillSince === "number" ? Math.min(state.backfillSince, sinceMs) : sinceMs;
      if (lowered !== state.backfillSince) { state.backfillSince = lowered; state.dirty = true; }
    }
    const d = discoverTranscripts(projectsDir());
    if (!d.ok) { err(`The projects folder cannot be read (${d.code}).`); return 1; }

    const quietBefore = Date.now() - ACTIVE_MS;
    const cands = [];
    let upToDate = 0, active = 0;
    for (const e of d.entries) {
      // Refused (:r), no Account email known (:e) and too large (:u) entries are tried again: the person asked for it.
      const v = stateValue(state, e.folder, e.id), sig0 = conversationSignature(e);
      if (e.sub.ok && (v === sig0 || v === sig0 + ":o")) { upToDate++; continue; }
      if (!(e.latestMs >= sinceMs || stateValue(state, e.folder, e.id) !== undefined)) continue;
      if (e.latestMs > quietBefore) { active++; continue; }
      cands.push(e);
    }
    cands.sort((a, b) => (b.latestMs - a.latestMs) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    say(`Found ${cands.length} transcripts to report (changed on or after ${since}); ${upToDate} already reported; ${active} in use right now (the hooks report those).`);

    let batch = newBatch();
    let k = 0, okBatches = 0, sent = 0, nothing = 0, leftOut = 0, unreadable = 0, withNotes = 0, beforeInstall = 0;
    let saveFailed = false;
    const save = () => { if (!dryRun && state.dirty && !saveState(state)) saveFailed = true; };

    // Posts items. A 400 naming one Conversation: it is marked (or, when the message depends on the clock, only left out), and
    // the rest is posted again at once. No HTTP answer in time (or a body too large): the items are split in two and each half
    // is posted, down to one Conversation. Returns false when the run must stop.
    const sendPart = async (items) => {
      while (items.length) {
        k++;
        const n = items.length;
        const rows = items.reduce((r, i) => r + i.conversation.rows.length, 0);
        const sr = await sendBatch(config, items, backfillPostTimeoutMs(), state);
        save();
        touchLock();
        if (sr.marked.ok) {
          out(`Batch ${k}: ${n} Conversations, ${rows} rows sent (inserted ${sr.counts.inserted}, updated ${sr.counts.updated}, unchanged ${sr.counts.unchanged}).`);
          sent += n;
          okBatches++;
          return true;
        }
        if (sr.marked.index !== null) {
          out(`Batch ${k}: the dashboard refused one Conversation (${oneLine(sr.marked.message, 200)}); the others are sent again now.`);
          items = items.filter((_, i) => i !== sr.marked.index);
          continue;
        }
        const noAnswer = !sr.res.status && (/^timed out/.test(sr.res.error) || sr.res.error === "body too large");
        if (noAnswer && n > 1) {
          const mid = Math.ceil(n / 2);
          if (!(await sendPart(items.slice(0, mid)))) return false;
          return sendPart(items.slice(mid));
        }
        err(`Batch ${k} failed: ${sr.res.status ? `HTTP ${sr.res.status} ${oneLine(sr.res.text, 200)}` : oneLine(sr.res.error, 200)}. Nothing more was sent; run backfill again to continue.`);
        return false;
      }
      return true;
    };

    // Sends the open batch (or with dryRun prints it). Returns false when the run must stop.
    const flush = async () => {
      if (!batch.items.length) return true;
      if (dryRun) {
        k++;
        out(JSON.stringify(buildBody(batch.items.map((i) => i.conversation))));
        err(`Batch ${k}: ${batch.items.length} Conversations, ${batch.rows} rows (dry run, not sent).`);
        sent += batch.items.length;
        okBatches++;
        return true;
      }
      return sendPart(batch.items);
    };

    let stopped = false;
    for (const e of cands) {
      const sig = conversationSignature(e);
      if (!e.sub.ok) { unreadable++; touchLock(); continue; }
      if (entryTooLarge(e)) {
        unreadable++;
        if (!dryRun) setStateValue(state, e.folder, e.id, sig + ":u");
        touchLock();
        continue;
      }
      let prep;
      try { prep = prepareConversation({ id: e.id, files: conversationFiles(e), hookCwd: "", ctx }); } catch { unreadable++; touchLock(); continue; }
      if (prep.notes.some((n) => n !== NO_EMAIL && !CUTOFF_NOTE.test(n))) withNotes++;
      if (prep.cutoff > 0) beforeInstall++;
      if (!prep.conversation) {
        if (prep.optedOut) leftOut++; else if (!(prep.cutoff > 0 && !prep.notes.includes(NO_EMAIL))) nothing++;
        if (!dryRun) setStateValue(state, e.folder, e.id, sig + doneFlag(prep, ctx));
        touchLock();
        continue;
      }
      const item = batchItem(e, sig, prep.conversation);
      if (!addToBatch(batch, item, BACKFILL_BATCH)) {
        if (!(await flush())) { stopped = true; break; }
        batch = newBatch();
        addToBatch(batch, item, BACKFILL_BATCH);
      }
      touchLock();
    }
    if (!stopped && !(await flush())) stopped = true;
    if (stopped) { save(); return 1; }

    if (!dryRun) { pruneState(state, d); save(); }
    if (saveFailed) err("Warning: the progress could not be saved; a later run will redo some of this work.");
    if (withNotes > 0) say(`${withNotes} Conversations had requests left out (dates out of range or Account not known); run --dry-run --transcript on one to see why.`);
    if (beforeInstall > 0) say(`${beforeInstall} Conversations had requests from before install with no recorded Account; they are left out (see the README).`);
    say(`Done. ${sent} Conversations ${dryRun ? "would be sent" : "sent"} in ${okBatches} batches; ${nothing} had nothing to send; ${leftOut} skipped (folders left out); ${active} in use right now; ${unreadable} could not be read.`);
    return 0;
  } finally {
    releaseHeld();
  }
}

// ---------------------------------------------------------------- opt-out commands (D3, I-14)

function writeOptOut(folders) {
  writeFileAtomic(optOutPath(), JSON.stringify({ folders }, null, 2) + "\n", 0o600);
}

// opt-out add <folder> | remove <folder> | list. Talks to the person, never to the log, needs no config. Returns the exit code.
async function runOptOut(sub, folderArg) {
  const say = (s) => process.stdout.write(s + "\n");
  const fail = (s) => { process.stderr.write(s + "\n"); return 1; };
  logSilenced = true;
  if ((sub === "add" || sub === "remove") && (typeof folderArg !== "string" || folderArg.trim() === "")) {
    process.stderr.write("Give a folder.\n");
    return 2;
  }
  const cur = loadOptOut();
  if (!cur.ok) return fail("opt-out.json is not valid; fix or delete it.");
  if (sub === "list") {
    if (!cur.folders.length) say("No folders are left out.");
    else for (const f of cur.folders) say(f);
    return 0;
  }
  const stored = stripSeps(folderArg);
  const wanted = normFolder(folderArg);
  if (sub === "add") {
    if (cur.folders.some((f) => inFolder(wanted, f))) { say(`Already left out: ${stored}`); return 0; }
    writeOptOut([...cur.folders, stored]);
    say(`Left out: ${stored}. Conversations in this folder and below are never reported from now on. Reports already sent stay in Insights.`);
    if (!fs.existsSync(stored)) say("(This folder does not exist on this Machine; it is left out anyway.)");
    return 0;
  }
  // remove
  const removed = cur.folders.filter((f) => normFolder(f) === wanted);
  if (!removed.length) return fail(`Not in the list: ${folderArg}`);
  const lock = await waitForLock(LOCK_WAIT_MS);
  if (!lock) return fail("Another Reporter run is busy. Try again in a minute.");
  heldLock = lock;
  try {
    writeOptOut(cur.folders.filter((f) => normFolder(f) !== wanted));
    // The Conversations marked as left out must be looked at again.
    let base = null;
    if (fs.existsSync(statePath())) {
      const state = loadState();
      state.dirty = false;
      for (const folder of Object.keys(state.files)) {
        for (const id of Object.keys(state.files[folder])) if (state.files[folder][id].endsWith(":o")) { delete state.files[folder][id]; state.dirty = true; }
      }
      if (state.dirty) saveState(state);
      base = baselineMs(state, loadConfig());
    } else base = installedAtMs(loadConfig());
    const when = base === null ? "the Reporter was installed" : new Date(base).toISOString().slice(0, 10);
    say(`Removed: ${removed[0]}. Its Conversations are sent at the next run if they changed after ${when}.`);
    return 0;
  } finally {
    releaseHeld();
  }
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
        since: { type: "string" }, sweep: { type: "boolean" },
      },
    });
  } catch { return usageError(); }
  const { values, positionals } = parsed;
  if (values.help) { process.stdout.write(USAGE); return; }
  const installFlags = ["endpoint", "key", "machine", "node", "no-check"].some((k) => k in values);
  const dryFlags = ["transcript", "session-id", "cwd"].some((k) => k in values);
  if (values.sweep) {
    // Only --dry-run goes with --sweep.
    if (positionals.length || !values["dry-run"] || installFlags || dryFlags || values.since !== undefined) return usageError();
    const crash = (err) => { process.stderr.write("Unexpected error: " + ((err && err.name) || "Error") + "\n"); process.exit(1); };
    process.on("uncaughtException", crash);
    process.on("unhandledRejection", crash);
    process.exitCode = await sweepDryRun();
    return;
  }
  if (positionals[0] === "opt-out") {
    const sub = positionals[1];
    const okForm = Object.keys(values).length === 0 && ((sub === "list" && positionals.length === 2) || ((sub === "add" || sub === "remove") && positionals.length === 3));
    if (!okForm) return usageError();
    let code = 1;
    try { code = await runOptOut(sub, positionals[2]); } catch (err) { process.stderr.write(`Opt-out failed: ${(err && (err.code || err.name)) || "error"}. Check the files in the usage-reporter folder.\n`); }
    process.exitCode = code;
    return;
  }
  if (positionals.length > 1 || (positionals.length === 1 && positionals[0] !== "install" && positionals[0] !== "backfill")) return usageError();
  if (positionals[0] === "backfill") {
    // Only --since (required) and --dry-run go with backfill.
    if (installFlags || dryFlags || values.since === undefined) return usageError();
    const sinceMs = parseSince(values.since);
    if (sinceMs === null) { process.stderr.write("--since must be a date from 2025-01-01 to today, like 2026-11-01.\n"); process.exitCode = 1; return; }
    const crash = (err) => { process.stderr.write("Unexpected error: " + ((err && err.name) || "Error") + "\n"); releaseHeld(); process.exit(1); };
    process.on("uncaughtException", crash);
    process.on("unhandledRejection", crash);
    const stop = () => { releaseHeld(); process.exit(130); };
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    process.exitCode = await runBackfill({ since: values.since, sinceMs, dryRun: values["dry-run"] === true });
    return; // not process.exit: lets piped stdout flush on Windows
  }
  if (values.since !== undefined) return usageError();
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
