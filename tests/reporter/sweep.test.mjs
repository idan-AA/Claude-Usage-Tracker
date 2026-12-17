// The sweep: each hook run also reports other transcripts that changed since they were last reported.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { TEST_KEY, startServer, runReporter, assertPost, readLog, makeTranscript, putTranscript, setAge, readState, sweepEnv, runHookFor, postedIds } from "./helpers.mjs";

const F1 = "C--work-project-one";
const F2 = "C--work-project-two";
const MIN = 60000;

const cwdOf = (e, name = "p1") => path.join(e.root, "work", name);
const reqs = (n, day = "2026-03-10", prefix = "r") =>
  Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i + 1}`, at: `${day}T10:0${i}:00.000Z`, input: 2, output: 20 }));
const text = (e, id, n = 2, day = "2026-03-10") => makeTranscript({ sessionId: id, cwd: cwdOf(e), requests: reqs(n, day, id + "-") });
const put = (e, id, o = {}) => putTranscript(e, { id, text: text(e, id, o.n, o.day), folder: o.folder, ageMs: o.ageMs });
const hook = (e, file) => runHookFor(e, { transcript: file, cwd: cwdOf(e) });
const assertAll = (server) => { for (const r of server.requests) assertPost(r); };
const rowsOf = (body, id) => body.conversations.find((c) => c.id === id).rows;
const totalRows = (body) => body.conversations.reduce((n, c) => n + c.rows.length, 0);

async function dryConversation(e, file, id) {
  const r = await runReporter(["--dry-run", "--transcript", file, "--session-id", id, "--cwd", cwdOf(e)], { env: e.env });
  assert.equal(r.code, 0);
  return JSON.parse(r.stdout).conversations[0];
}

function threeTranscripts(e) {
  return {
    a: put(e, "conv-a", { folder: F1, ageMs: 10 * MIN }),
    b: put(e, "conv-b", { folder: F2, ageMs: 9 * MIN }),
    c: put(e, "conv-c", { folder: F1, ageMs: 8 * MIN, n: 3 }),
  };
}

test("S1 a hook run also posts other changed transcripts: current first, then newest first", async (t) => {
  const { server, e } = await sweepEnv(t);
  const f = threeTranscripts(e);
  const r = await hook(e, f.a);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "");
  assert.equal(server.requests.length, 1);
  assertAll(server);
  assert.deepEqual(postedIds(server), [["conv-a", "conv-c", "conv-b"]]);
  for (const [id, file] of [["conv-a", f.a], ["conv-b", f.b], ["conv-c", f.c]]) {
    const posted = server.requests[0].body.conversations.find((c) => c.id === id);
    assert.deepEqual(posted, await dryConversation(e, file, id));
  }
  assert.match(readLog(e.env), /info sent 3 Conversations: 3 rows \(inserted 3, updated 0, unchanged 0\)/);
});

test("S2 a second run with nothing changed sends nothing", async (t) => {
  const { server, e } = await sweepEnv(t);
  const f = threeTranscripts(e);
  await hook(e, f.a);
  const before = readLog(e.env);
  const r = await hook(e, f.a);
  assert.equal(r.code, 0);
  assert.equal(server.requests.length, 1);
  assert.equal((readLog(e.env).match(/info sent/g) || []).length, (before.match(/info sent/g) || []).length);
});

test("S3 a request appended to another transcript is posted with cumulative totals", async (t) => {
  const { server, e } = await sweepEnv(t);
  const f = threeTranscripts(e);
  await hook(e, f.a);
  const extra = makeTranscript({ sessionId: "conv-b", cwd: cwdOf(e), owner: null, requests: [{ id: "conv-b-x", at: "2026-03-10T11:00:00.000Z", input: 5, output: 50 }] });
  fs.appendFileSync(f.b, extra);
  setAge(f.b, 3 * MIN);
  await hook(e, f.a);
  assert.equal(server.requests.length, 2);
  assertAll(server);
  assert.deepEqual(postedIds(server)[1], ["conv-b"]);
  const first = rowsOf(server.requests[0].body, "conv-b");
  const second = rowsOf(server.requests[1].body, "conv-b");
  assert.equal(second[0].requests, first[0].requests + 1);
  assert.equal(second[0].output, first[0].output + 50);
});

test("S4 a transcript written in the last 2 minutes is left alone until it is quiet", async (t) => {
  const { server, e } = await sweepEnv(t);
  const f = threeTranscripts(e);
  await hook(e, f.a);
  fs.appendFileSync(f.c, makeTranscript({ sessionId: "conv-c", cwd: cwdOf(e), owner: null, requests: [{ id: "conv-c-x", at: "2026-03-10T11:00:00.000Z" }] }));
  await hook(e, f.a);
  assert.equal(server.requests.length, 1);
  assert.doesNotMatch(readLog(e.env), /left for the next run/);
  setAge(f.c, 180000);
  await hook(e, f.a);
  assert.equal(server.requests.length, 2);
  assert.deepEqual(postedIds(server)[1], ["conv-c"]);
});

test("S5 a transcript older than the install time is never swept", async (t) => {
  const { server, e } = await sweepEnv(t);
  const a = put(e, "conv-a", { folder: F1 });
  const old = put(e, "conv-old", { folder: F1, ageMs: 2 * 86400000 });
  await hook(e, a);
  assert.deepEqual(postedIds(server), [["conv-a"]]);
  const st = readState(e);
  assert.ok(st.files[F1]["conv-a"]);
  assert.equal(st.files[F1]["conv-old"], undefined);
  setAge(old, 10 * MIN);
  await hook(e, a);
  assert.deepEqual(postedIds(server), [["conv-a"], ["conv-old"]]);
});

test("S6 a big backlog is worked off in bounded batches", async (t) => {
  const { server, e } = await sweepEnv(t);
  const ids = [];
  for (let i = 0; i < 60; i++) {
    const id = `conv-${String(i).padStart(2, "0")}`;
    ids.push(id);
    put(e, id, { folder: F1, n: 1, ageMs: 10 * MIN + i * 1000 });
  }
  const outside = path.join(e.root, "outside", "conv-cur.jsonl");
  fs.mkdirSync(path.dirname(outside), { recursive: true });
  fs.writeFileSync(outside, text(e, "conv-cur", 1));
  setAge(outside, 10 * MIN);
  await hook(e, outside);
  await hook(e, outside);
  await hook(e, outside);
  assertAll(server);
  const posted = postedIds(server);
  assert.equal(posted.length, 3);
  assert.equal(posted[0].length, 51);
  assert.equal(posted[0][0], "conv-cur");
  assert.deepEqual(posted[0].slice(1), ids.slice(0, 50));
  assert.match(readLog(e.env), /info sweep: 10 changed transcripts left for the next run/);
  assert.deepEqual(posted[1], ["conv-cur", ...ids.slice(50)]);
  assert.deepEqual(posted[2], ["conv-cur"]);
});

test("S7 a Conversation the endpoint rejects is marked and not retried; the others go on", async (t) => {
  const { server, e } = await sweepEnv(t, {
    mode: (body, i) => (i === 0
      ? { status: 400, json: { error: "conversations[1].rows[0].day: must be from 2025-01-01 to 2026-03-11" } }
      : { status: 200, json: { ok: true, inserted: 1, updated: 0, unchanged: 0 } }),
  });
  const f = threeTranscripts(e);
  await hook(e, f.a);
  assert.match(readLog(e.env), /error conv-c: rejected by the endpoint: conversations\[1\]\.rows\[0\]\.day/);
  assert.match(readState(e).files[F1]["conv-c"], /:r$/);
  assert.equal(readState(e).files[F1]["conv-a"], undefined);
  await hook(e, f.a);
  assert.deepEqual(postedIds(server)[1], ["conv-a", "conv-b"]);
  await hook(e, f.a);
  assert.equal(server.requests.length, 2);
});

test("S8 a failed post marks nothing; the next run sends everything", async (t) => {
  const { server, e } = await sweepEnv(t, { mode: 500 });
  const f = threeTranscripts(e);
  await hook(e, f.a);
  assert.equal(server.requests.length, 1);
  assert.match(readLog(e.env), /error posting 3 Conversations: HTTP 500/);
  assert.deepEqual(readState(e).files, {});
  const ok = await startServer("ok");
  t.after(() => ok.close());
  fs.writeFileSync(path.join(e.claudeDir, "usage-reporter", "config.json"), JSON.stringify({ endpoint: ok.url, key: TEST_KEY, installedAt: new Date(Date.now() - 86400000).toISOString() }));
  await hook(e, f.a);
  assert.deepEqual(postedIds(ok), [["conv-a", "conv-c", "conv-b"]]);
  assertAll(ok);
});

test("S9 only main transcripts are listed: nothing deeper, no other files", async (t) => {
  const { server, e } = await sweepEnv(t);
  const a = put(e, "conv-a", { folder: F1 });
  const base = path.join(e.claudeDir, "projects");
  const sub = path.join(base, F1, "conv-a", "subagents");
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, "agent-a1.jsonl"), text(e, "agent-a1", 3));
  fs.mkdirSync(path.join(base, F1, "conv-a", "tool-results"), { recursive: true });
  fs.writeFileSync(path.join(base, F1, "conv-a", "tool-results", "x.txt"), "made-up output");
  fs.mkdirSync(path.join(base, F1, "memory"), { recursive: true });
  fs.writeFileSync(path.join(base, F1, "memory", "note.md"), "made-up note");
  fs.writeFileSync(path.join(base, "readme.txt"), "made-up readme");
  fs.writeFileSync(path.join(base, F1, "bad name.jsonl"), text(e, "bad", 3));
  for (const f of [path.join(sub, "agent-a1.jsonl"), path.join(base, F1, "bad name.jsonl")]) setAge(f, 10 * MIN);
  await hook(e, a);
  await hook(e, a);
  assert.deepEqual(postedIds(server), [["conv-a"]]);
  assert.equal(rowsOf(server.requests[0].body, "conv-a")[0].requests, 2);
  assert.deepEqual(Object.keys(readState(e).files), [F1]);
  assert.deepEqual(Object.keys(readState(e).files[F1]), ["conv-a"]);
});

test("S10 a current transcript outside the projects folder is sent every run and gets no state entry", async (t) => {
  const { server, e } = await sweepEnv(t);
  const outside = path.join(e.root, "transcripts", "conv-out.jsonl");
  fs.mkdirSync(path.dirname(outside), { recursive: true });
  fs.writeFileSync(outside, text(e, "conv-out", 2));
  await hook(e, outside);
  await hook(e, outside);
  assert.deepEqual(postedIds(server), [["conv-out"], ["conv-out"]]);
  assert.deepEqual(readState(e).files, {});
});

test("S11 the same id in two folders: one per batch, the other on a later run", async (t) => {
  const { server, e } = await sweepEnv(t);
  put(e, "conv-dup", { folder: F1, n: 1, ageMs: 12 * MIN });
  put(e, "conv-dup", { folder: F2, n: 3, ageMs: 10 * MIN });
  const outside = path.join(e.root, "transcripts", "conv-cur.jsonl");
  fs.mkdirSync(path.dirname(outside), { recursive: true });
  fs.writeFileSync(outside, text(e, "conv-cur", 1));
  await hook(e, outside);
  assert.match(readLog(e.env), /info sweep: 1 changed transcripts left for the next run/);
  await hook(e, outside);
  await hook(e, outside);
  assertAll(server);
  const posted = postedIds(server);
  assert.deepEqual(posted, [["conv-cur", "conv-dup"], ["conv-cur", "conv-dup"], ["conv-cur"]]);
  const reqsOf = (i) => rowsOf(server.requests[i].body, "conv-dup")[0].requests;
  assert.equal(reqsOf(0), 3);
  assert.equal(reqsOf(1), 1);
});

test("S12 one big Conversation with small ones stays inside the batch limits", async (t) => {
  const { server, e } = await sweepEnv(t);
  const big = Array.from({ length: 500 }, (_, i) => ({ id: `big-${i}`, at: new Date(Date.UTC(2025, 0, 1 + i, 12)).toISOString() }));
  const a = putTranscript(e, { folder: F1, id: "conv-big", text: makeTranscript({ sessionId: "conv-big", cwd: cwdOf(e), requests: big }) });
  for (const id of ["conv-s1", "conv-s2", "conv-s3"]) put(e, id, { folder: F2, n: 1 });
  await hook(e, a);
  assertAll(server);
  assert.equal(server.requests.length, 1);
  const body = server.requests[0].body;
  assert.equal(postedIds(server)[0][0], "conv-big");
  assert.deepEqual([...postedIds(server)[0]].sort(), ["conv-big", "conv-s1", "conv-s2", "conv-s3"]);
  assert.ok(totalRows(body) <= 1000);
  assert.ok(server.requests[0].raw.length <= 500000 + 40);
});

test("S12b more rows than one batch holds: the rest goes on the next run", async (t) => {
  const { server, e } = await sweepEnv(t);
  const mk = (id) => makeTranscript({ sessionId: id, cwd: cwdOf(e), requests: Array.from({ length: 500 }, (_, i) => ({ id: `${id}-${i}`, at: new Date(Date.UTC(2025, 0, 1 + i, 12)).toISOString() })) });
  const a = putTranscript(e, { folder: F1, id: "big-1", text: mk("big-1"), ageMs: 12 * MIN });
  putTranscript(e, { folder: F1, id: "big-2", text: mk("big-2"), ageMs: 11 * MIN });
  putTranscript(e, { folder: F1, id: "big-3", text: mk("big-3"), ageMs: 10 * MIN });
  put(e, "small", { folder: F2, n: 1, ageMs: 9 * MIN });
  await hook(e, a);
  assert.ok(totalRows(server.requests[0].body) <= 1000);
  assert.match(readLog(e.env), /left for the next run/);
  await hook(e, a);
  assertAll(server);
  const all = postedIds(server).flat();
  assert.deepEqual([...new Set(all)].sort(), ["big-1", "big-2", "big-3", "small"]);
  assert.ok(totalRows(server.requests[1].body) <= 1000);
});

test("S13 a busy lock: only the current Conversation is reported, nothing is saved", async (t) => {
  const { server, e } = await sweepEnv(t);
  const f = threeTranscripts(e);
  const lock = path.join(e.claudeDir, "usage-reporter", "state.lock");
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.writeFileSync(lock, "1 otherrun");
  await hook(e, f.a);
  assert.deepEqual(postedIds(server), [["conv-a"]]);
  assert.match(readLog(e.env), /info sweep skipped: another Reporter run is busy/);
  assert.equal(readState(e), null);
  assert.equal(fs.readFileSync(lock, "utf8"), "1 otherrun");
});

test("S14 a stale lock is taken over and released; a run releases its own lock", async (t) => {
  const { server, e } = await sweepEnv(t);
  const f = threeTranscripts(e);
  const lock = path.join(e.claudeDir, "usage-reporter", "state.lock");
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.writeFileSync(lock, "1 oldrun");
  setAge(lock, 5 * MIN);
  await hook(e, f.a);
  assert.deepEqual(postedIds(server), [["conv-a", "conv-c", "conv-b"]]);
  assert.equal(fs.existsSync(lock), false);
  assert.equal(fs.readdirSync(path.dirname(lock)).some((n) => n.startsWith("state.json.tmp-")), false);
});

test("S15 a damaged state file is replaced and logged once", async (t) => {
  const { server, e } = await sweepEnv(t);
  const f = threeTranscripts(e);
  fs.mkdirSync(path.join(e.claudeDir, "usage-reporter"), { recursive: true });
  fs.writeFileSync(path.join(e.claudeDir, "usage-reporter", "state.json"), "{ not json");
  await hook(e, f.a);
  assert.deepEqual(postedIds(server), [["conv-a", "conv-c", "conv-b"]]);
  await hook(e, f.a);
  assert.equal(server.requests.length, 1);
  assert.equal((readLog(e.env).match(/state was unreadable or from another version/g) || []).length, 1);
  assert.equal(readState(e).v, 1);
});

test("S16 no projects folder: the current Conversation is still reported, with no warning", async (t) => {
  const { server, e } = await sweepEnv(t);
  const outside = path.join(e.root, "transcripts", "conv-out.jsonl");
  fs.mkdirSync(path.dirname(outside), { recursive: true });
  fs.writeFileSync(outside, text(e, "conv-out", 1));
  await hook(e, outside);
  assert.deepEqual(postedIds(server), [["conv-out"]]);
  assert.doesNotMatch(readLog(e.env), /warn/);
});
