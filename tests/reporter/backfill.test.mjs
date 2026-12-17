// Tests for `backfill --since <date> [--dry-run]`. Everything runs in a temp root with a local server; the real Claude folder is
// never touched. The config's install time is "now", so the hook sweep alone would not pick up any of these transcripts.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  SAMPLES, TEST_KEY, makeEnv, useSample, startServer, runReporter, runHookFor, assertPost, assertValidBatch,
  makeTranscript, putTranscript, readState, sweepEnv, postedIds,
} from "./helpers.mjs";

const DAY = 86400000;
const ymd = (agoMs) => new Date(Date.now() - agoMs).toISOString().slice(0, 10);
const backfill = (e, since, extra = []) => runReporter(["backfill", "--since", since, ...extra], { env: e.env });
const reporterFolder = (e) => path.join(e.claudeDir, "usage-reporter");

// One request on a March 2026 day, so the transcript is valid whatever today is.
function smallTranscript(e, id) {
  return makeTranscript({ sessionId: id, cwd: path.join(e.root, "work", "sample-project"), requests: [{ id: "req-" + id, at: "2026-03-10T09:00:00.000Z" }] });
}

function putFour(e) {
  const old = ["b1-old-a", "b1-old-b", "b1-old-c"], recent = ["b1-new-a", "b1-new-b", "b1-new-c", "b1-new-d"];
  for (const id of old) putTranscript(e, { id, text: smallTranscript(e, id), ageMs: 40 * DAY });
  for (const id of recent) putTranscript(e, { id, text: smallTranscript(e, id), ageMs: 10 * DAY });
  return recent;
}

const allIds = (server) => postedIds(server).flat();
const stateIds = (state) => Object.values(state.files).flatMap((m) => Object.keys(m));
const requestsIn = (server) => server.requests.reduce((n, r) => n + r.body.conversations.reduce((m, c) => m + c.rows.reduce((k, row) => k + row.requests, 0), 0), 0);

test("B1 backfill sends only the Conversations changed on or after the date, in one batch", async (t) => {
  const { server, e } = await sweepEnv(t, { installedAt: new Date().toISOString() });
  const recent = putFour(e);
  const r = await backfill(e, ymd(20 * DAY));
  assert.equal(r.code, 0, r.stderr);
  assert.equal(server.requests.length, 1);
  for (const req of server.requests) assertPost(req);
  assert.deepEqual(allIds(server).sort(), [...recent].sort());
  assert.match(r.stdout, /Found 4 transcripts to report/);
  assert.match(r.stdout, /Done\. 4 Conversations sent in 1 batches/);
  assert.match(r.stdout, /Batch 1: 4 Conversations, 4 rows sent \(inserted 4, updated 0, unchanged 0\)\./);
  const state = readState(e);
  assert.deepEqual(stateIds(state).sort(), [...recent].sort());
  assert.equal(state.backfillSince, Date.parse(ymd(20 * DAY) + "T00:00:00Z"));
  assert.equal(fs.existsSync(path.join(reporterFolder(e), "reporter.log")), false, "backfill never writes the log");
  assert.equal(fs.existsSync(path.join(reporterFolder(e), "state.lock")), false, "the lock is released");
});

test("B2 450 one-request transcripts go out in batches of 200, 200 and 50", async (t) => {
  const { server, e } = await sweepEnv(t, { installedAt: new Date().toISOString() });
  for (let i = 0; i < 450; i++) {
    const id = "b2-" + String(i).padStart(4, "0");
    putTranscript(e, { id, text: smallTranscript(e, id), ageMs: 600000 + i * 1000 });
  }
  const r = await backfill(e, ymd(2 * DAY));
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(postedIds(server).map((a) => a.length), [200, 200, 50]);
  for (const req of server.requests) { assertPost(req); assert.ok(req.raw.length < 900000); }
  assert.match(r.stdout, /Done\. 450 Conversations sent in 3 batches/);
  assert.equal(new Set(allIds(server)).size, 450);
});

test("B2b Conversations of 500 rows are limited by the 2,000 row batch limit", async (t) => {
  const { server, e } = await sweepEnv(t, { installedAt: new Date().toISOString() });
  const start = Date.parse("2025-01-01T12:00:00.000Z");
  for (let c = 0; c < 5; c++) {
    const id = "b2b-" + c;
    const requests = [];
    for (let i = 0; i < 500; i++) requests.push({ id: `r${c}-${i}`, at: new Date(start + i * DAY).toISOString() });
    putTranscript(e, { id, text: makeTranscript({ sessionId: id, cwd: path.join(e.root, "work", "sample-project"), requests }), ageMs: 600000 + c * 1000 });
  }
  const r = await backfill(e, ymd(2 * DAY));
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(postedIds(server).map((a) => a.length), [4, 1]);
  for (const req of server.requests) { assertPost(req); assert.ok(req.raw.length < 900000); }
  assert.deepEqual(server.requests.map((q) => q.body.conversations.reduce((n, c) => n + c.rows.length, 0)), [2000, 500]);
});

test("B3 running it again sends nothing", async (t) => {
  const { server, e } = await sweepEnv(t, { installedAt: new Date().toISOString() });
  putFour(e);
  assert.equal((await backfill(e, ymd(20 * DAY))).code, 0);
  assert.equal(server.requests.length, 1);
  const again = await backfill(e, ymd(20 * DAY));
  assert.equal(again.code, 0, again.stderr);
  assert.equal(server.requests.length, 1);
  assert.match(again.stdout, /Done\. 0 Conversations sent/);
  assert.match(again.stdout, /4 already reported/);
});

test("B4 a hook run after a backfill sends nothing, and the older transcripts stay unsent", async (t) => {
  const { server, e } = await sweepEnv(t, { installedAt: new Date().toISOString() });
  const recent = putFour(e);
  assert.equal((await backfill(e, ymd(20 * DAY))).code, 0);
  const file = path.join(e.claudeDir, "projects", "C--work-sample-project", recent[0] + ".jsonl");
  const r = await runHookFor(e, { transcript: file });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(server.requests.length, 1, "the hook found nothing new");
});

test("B5 --dry-run prints each batch as JSON and writes nothing", async (t) => {
  const { server, e } = await sweepEnv(t, { installedAt: new Date().toISOString() });
  const recent = putFour(e);
  const r = await backfill(e, ymd(20 * DAY), ["--dry-run"]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(server.requests.length, 0);
  const lines = r.stdout.split("\n").filter((l) => l.trim() !== "");
  assert.equal(lines.length, 1);
  const ids = [];
  for (const l of lines) {
    const body = JSON.parse(l);
    assertValidBatch(body);
    for (const c of body.conversations) ids.push(c.id);
  }
  assert.deepEqual(ids.sort(), [...recent].sort());
  assert.match(r.stderr, /Found 4 transcripts to report/);
  for (const f of ["state.json", "state.lock", "reporter.log"]) assert.equal(fs.existsSync(path.join(reporterFolder(e), f)), false, f);
  assert.deepEqual(fs.readdirSync(reporterFolder(e)).sort(), ["config.json"]);
});

test("B5b a dry run needs no config and still prints the batch", async (t) => {
  const e = makeEnv({ config: null });
  t.after(() => e.cleanup());
  const id = "b5b-a";
  putTranscript(e, { id, text: smallTranscript(e, id), ageMs: 600000 });
  const r = await backfill(e, ymd(2 * DAY), ["--dry-run"]);
  assert.equal(r.code, 0, r.stderr);
  const body = JSON.parse(r.stdout.trim());
  assertValidBatch(body);
  assert.equal(body.conversations[0].id, id);
  assert.equal(fs.existsSync(reporterFolder(e)), false, "nothing written, not even the folder");
});

test("B6 a bad --since is refused; wrong command forms are usage errors", async (t) => {
  const { server, e } = await sweepEnv(t);
  putFour(e);
  for (const bad of ["2024-12-31", "2026-13-01", "2026-02-30", ymd(-DAY), "yesterday"]) {
    const r = await backfill(e, bad);
    assert.equal(r.code, 1, bad);
    assert.match(r.stderr, /--since must be a date from 2025-01-01 to today, like 2026-11-01\./);
  }
  assert.equal(server.requests.length, 0);
  const noCmd = await runReporter(["--since", "2026-03-01"], { env: e.env });
  assert.equal(noCmd.code, 2);
  const withKey = await runReporter(["backfill", "--since", "2026-03-01", "--key", "x"], { env: e.env });
  assert.equal(withKey.code, 2);
  const noSince = await runReporter(["backfill"], { env: e.env });
  assert.equal(noSince.code, 2);
  assert.equal(server.requests.length, 0);
});

test("B7 without a config a real run stops and says to install", async (t) => {
  const e = makeEnv({ config: null });
  t.after(() => e.cleanup());
  const r = await backfill(e, ymd(2 * DAY));
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Run install first/);
});

test("B8 a fresh lock held by another run makes backfill stop with busy", async (t) => {
  const { server, e } = await sweepEnv(t, { installedAt: new Date().toISOString() });
  putFour(e);
  const lock = path.join(reporterFolder(e), "state.lock");
  fs.writeFileSync(lock, "1 abc");
  const before = fs.statSync(lock).mtimeMs;
  const r = await backfill(e, ymd(20 * DAY));
  assert.equal(r.code, 1);
  assert.ok(r.ms < 8000, "gave up within 8 s: " + r.ms);
  assert.match(r.stderr, /busy/);
  assert.equal(fs.readFileSync(lock, "utf8"), "1 abc");
  assert.equal(fs.statSync(lock).mtimeMs, before);
  assert.equal(server.requests.length, 0);
});

test("B9 a failing endpoint stops the run, keeps nothing, and a second run sends everything", async (t) => {
  const { server, e } = await sweepEnv(t, { mode: 500, installedAt: new Date().toISOString() });
  const recent = putFour(e);
  const r = await backfill(e, ymd(20 * DAY));
  assert.equal(r.code, 1);
  assert.match(r.stdout + r.stderr, /run backfill again/);
  assert.match(r.stdout + r.stderr, /Batch 1 failed: HTTP 500/);
  const state = readState(e);
  assert.deepEqual(stateIds(state || { files: {} }), []);
  assert.equal(fs.existsSync(path.join(reporterFolder(e), "state.lock")), false);

  const ok = await startServer("ok");
  t.after(() => ok.close());
  const cfg = path.join(reporterFolder(e), "config.json");
  fs.writeFileSync(cfg, JSON.stringify({ endpoint: ok.url, key: TEST_KEY, installedAt: new Date().toISOString() }));
  const r2 = await backfill(e, ymd(20 * DAY));
  assert.equal(r2.code, 0, r2.stderr);
  assert.deepEqual(allIds(ok).sort(), [...recent].sort());
  assert.ok(server.requests.length >= 1);
});

test("B9b a 400 naming one Conversation is retried without it until one is left, and the refused ones are marked", async (t) => {
  const { server, e } = await sweepEnv(t, {
    installedAt: new Date().toISOString(),
    mode: (body) => body.conversations.length > 1
      ? { status: 400, json: { error: "conversations[1].sessionId: must be 1 to 100 printable characters" } }
      : { status: 200, json: { inserted: 1, updated: 0, unchanged: 0 } },
  });
  putFour(e);
  const r = await backfill(e, ymd(20 * DAY));
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /the dashboard refused one Conversation/);
  assert.match(r.stdout, /Done\. 1 Conversations sent/);
  const values = Object.values(readState(e).files).flatMap((m) => Object.values(m));
  assert.equal(values.length, 4);
  assert.equal(values.filter((v) => v.endsWith(":r")).length, 3);
  assert.equal(values.filter((v) => !v.endsWith(":r")).length, 1);
  assert.deepEqual(server.requests.map((q) => q.body.conversations.length), [4, 3, 2, 1]);
});

test("B14 a 400 naming one Conversation by id: the others are sent again at once and stored", async (t) => {
  const { server, e } = await sweepEnv(t, {
    installedAt: new Date().toISOString(),
    mode: (body) => {
      const i = body.conversations.findIndex((c) => c.id === "b1-new-b");
      return i >= 0
        ? { status: 400, json: { error: `conversations[${i}].sessionId: must be 1 to 100 printable characters` } }
        : { status: 200, json: { inserted: body.conversations.length, updated: 0, unchanged: 0 } };
    },
  });
  putFour(e);
  const r = await backfill(e, ymd(20 * DAY));
  assert.equal(r.code, 0, r.stderr);
  assert.equal(server.requests.length, 2);
  assert.deepEqual(postedIds(server)[1].sort(), ["b1-new-a", "b1-new-c", "b1-new-d"]);
  assert.match(r.stdout, /Done\. 3 Conversations sent/);
  const state = readState(e);
  assert.ok(state.files[Object.keys(state.files)[0]]["b1-new-b"].endsWith(":r"));
  assert.ok(!state.files[Object.keys(state.files)[0]]["b1-new-a"].endsWith(":r"));
});

test("B15 a batch the endpoint never answers is halved until it goes through", async (t) => {
  const { server, e } = await sweepEnv(t, {
    installedAt: new Date().toISOString(),
    mode: (body) => body.conversations.length > 2
      ? { hang: true }
      : { status: 200, json: { inserted: body.conversations.length, updated: 0, unchanged: 0 } },
  });
  e.env.CLAUDE_USAGE_REPORTER_TEST_BACKFILL_TIMEOUT_MS = "1200";
  for (let i = 0; i < 5; i++) {
    const id = "b15-" + i;
    putTranscript(e, { id, text: smallTranscript(e, id), ageMs: 10 * DAY });
  }
  const r = await backfill(e, ymd(20 * DAY));
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Done\. 5 Conversations sent/);
  const stored = server.requests.filter((q) => q.body.conversations.length <= 2).flatMap((q) => q.body.conversations.map((c) => c.id));
  assert.deepEqual([...new Set(stored)].sort(), ["b15-0", "b15-1", "b15-2", "b15-3", "b15-4"]);
  assert.equal(fs.existsSync(path.join(reporterFolder(e), "state.lock")), false);
});

test("B10 requests copied into a resumed Conversation are counted once", async (t) => {
  const { server, e } = await sweepEnv(t, { installedAt: new Date().toISOString() });
  const dir = path.join(e.root, "samples-out");
  const cwd = path.join(e.root, "work", "sample-project");
  const orig = fs.readFileSync(useSample("copy-original.jsonl", dir, { CWD: cwd }), "utf8");
  const copy = fs.readFileSync(useSample("copy-resumed.jsonl", dir, { CWD: cwd }), "utf8");
  putTranscript(e, { id: "conv-orig", text: orig, ageMs: 600000 });
  putTranscript(e, { id: "conv-copy", text: copy, ageMs: 700000 });
  const r = await backfill(e, ymd(2 * DAY));
  assert.equal(r.code, 0, r.stderr);
  for (const req of server.requests) assertPost(req);
  assert.deepEqual(allIds(server).sort(), ["conv-copy", "conv-orig"]);
  assert.equal(requestsIn(server), 5);
});

test("B11 a dry run and a real run print no folder name, path or transcript text", async (t) => {
  const { e } = await sweepEnv(t, { installedAt: new Date().toISOString() });
  putFour(e);
  const real = await backfill(e, ymd(20 * DAY));
  const dry = await backfill(e, ymd(20 * DAY), ["--dry-run"]);
  for (const out of [real.stdout + real.stderr, dry.stderr]) {
    assert.ok(!out.includes("C--work-sample-project"));
    assert.ok(!out.includes(e.root));
    assert.ok(!out.includes("made-up"));
  }
});

test("B12 an unreadable projects folder is reported", async (t) => {
  const { e } = await sweepEnv(t, { installedAt: new Date().toISOString() });
  fs.mkdirSync(e.claudeDir, { recursive: true });
  // "projects" is a file, so listing it fails with a code other than ENOENT.
  fs.writeFileSync(path.join(e.claudeDir, "projects"), "not a folder");
  const r = await backfill(e, ymd(2 * DAY));
  assert.equal(r.code, 1);
  assert.match(r.stderr, /The projects folder cannot be read \(/);
});

test("B13 the min rule: a later date does not move the saved starting date forward", async (t) => {
  const { e } = await sweepEnv(t, { installedAt: new Date().toISOString() });
  putFour(e);
  assert.equal((await backfill(e, ymd(20 * DAY))).code, 0);
  const first = readState(e).backfillSince;
  assert.equal((await backfill(e, ymd(2 * DAY))).code, 0);
  assert.equal(readState(e).backfillSince, first);
});

test("A8 a backfill after a run with no account file sends the :e Conversation and does not count it as already reported", async (t) => {
  const { server, e } = await sweepEnv(t, { accountFile: null });
  const cwd = path.join(e.root, "work", "p1");
  const mk = (id) => makeTranscript({ sessionId: id, cwd, requests: [{ id: id + "-1", at: "2026-03-10T09:00:00.000Z" }] });
  const cur = putTranscript(e, { id: "conv-a8-cur", text: mk("conv-a8-cur"), ageMs: 700000 });
  putTranscript(e, { id: "conv-a8-swept", folder: "C--work-two", text: mk("conv-a8-swept"), ageMs: 600000 });
  await runHookFor(e, { transcript: cur, cwd });
  assert.equal(server.requests.length, 0);
  assert.match(JSON.stringify(readState(e)), /:e0"/);
  fs.copyFileSync(path.join(SAMPLES, "claude.json"), path.join(e.claudeDir, ".claude.json"));
  const r = await backfill(e, ymd(2 * DAY));
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Found 2 transcripts to report .*; 0 already reported;/);
  assert.deepEqual(allIds(server).sort(), ["conv-a8-cur", "conv-a8-swept"]);
  assert.match(r.stdout, /Done\. 2 Conversations sent/);
  assert.doesNotMatch(JSON.stringify(readState(e)), /:e/);
});

test("A9 a transcript with no recorded Account: requests before the install time are left out and backfill says so", async (t) => {
  const { server, e } = await sweepEnv(t, { installedAt: "2026-03-10T09:03:00.000Z" });
  const cwd = path.join(e.root, "work", "p1");
  const text = makeTranscript({
    sessionId: "conv-a9", cwd, owner: null,
    requests: [{ id: "a9-1", at: "2026-03-10T09:00:00.000Z" }, { id: "a9-2", at: "2026-03-10T09:05:00.000Z" }],
  });
  putTranscript(e, { id: "conv-a9", text, ageMs: 600000 });
  const r = await backfill(e, ymd(2 * DAY));
  assert.equal(r.code, 0, r.stderr);
  assert.ok(r.stdout.split("\n").includes("1 Conversations had requests from before install with no recorded Account; they are left out (see the README)."), r.stdout);
  assert.doesNotMatch(r.stdout, /had requests left out \(dates out of range/);
  assert.equal(server.requests.length, 1);
  assertPost(server.requests[0]);
  const c = server.requests[0].body.conversations[0];
  assert.equal(c.rows.length, 1);
  assert.equal(c.rows[0].requests, 1);
  assert.equal(c.rows[0].first_at, "2026-03-10T09:05:00.000Z");
});
