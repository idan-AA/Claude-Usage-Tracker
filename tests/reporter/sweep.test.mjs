// The sweep: each hook run also reports other transcripts that changed since they were last reported.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { TEST_KEY, startServer, closedPortUrl, runReporter, assertPost, readLog, makeTranscript, makeSubAgentTranscript, putTranscript, setAge, readState, sweepEnv, runHookFor, postedIds } from "./helpers.mjs";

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

test("S1 a hook run posts the current Conversation alone first, then the other changed transcripts newest first", async (t) => {
  const { server, e } = await sweepEnv(t);
  const f = threeTranscripts(e);
  const r = await hook(e, f.a);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "");
  assert.equal(server.requests.length, 2);
  assertAll(server);
  assert.deepEqual(postedIds(server), [["conv-a"], ["conv-c", "conv-b"]]);
  for (const [id, file] of [["conv-a", f.a], ["conv-b", f.b], ["conv-c", f.c]]) {
    const posted = server.requests.flatMap((q) => q.body.conversations).find((c) => c.id === id);
    assert.deepEqual(posted, await dryConversation(e, file, id));
  }
  const log = readLog(e.env);
  assert.match(log, /info sent conv-a: 1 rows \(inserted 1, updated 0, unchanged 0\)/);
  assert.match(log, /info sent 2 Conversations: 2 rows \(inserted 2, updated 0, unchanged 0\)/);
});

test("S2 a second run with nothing changed sends nothing", async (t) => {
  const { server, e } = await sweepEnv(t);
  const f = threeTranscripts(e);
  await hook(e, f.a);
  const before = readLog(e.env);
  const r = await hook(e, f.a);
  assert.equal(r.code, 0);
  assert.equal(server.requests.length, 2);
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
  assert.equal(server.requests.length, 3);
  assertAll(server);
  assert.deepEqual(postedIds(server)[2], ["conv-b"]);
  const first = rowsOf(server.requests[1].body, "conv-b");
  const second = rowsOf(server.requests[2].body, "conv-b");
  assert.equal(second[0].requests, first[0].requests + 1);
  assert.equal(second[0].output, first[0].output + 50);
});

test("S4 a transcript written in the last 2 minutes is left alone until it is quiet", async (t) => {
  const { server, e } = await sweepEnv(t);
  const f = threeTranscripts(e);
  await hook(e, f.a);
  fs.appendFileSync(f.c, makeTranscript({ sessionId: "conv-c", cwd: cwdOf(e), owner: null, requests: [{ id: "conv-c-x", at: "2026-03-10T11:00:00.000Z" }] }));
  await hook(e, f.a);
  assert.equal(server.requests.length, 2);
  assert.doesNotMatch(readLog(e.env), /left for the next run/);
  setAge(f.c, 180000);
  await hook(e, f.a);
  assert.equal(server.requests.length, 3);
  assert.deepEqual(postedIds(server)[2], ["conv-c"]);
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
  assert.equal(posted.length, 5);
  assert.deepEqual(posted[0], ["conv-cur"]);
  assert.equal(posted[1].length, 50);
  assert.deepEqual(posted[1], ids.slice(0, 50));
  assert.match(readLog(e.env), /info sweep: 10 changed transcripts left for the next run/);
  assert.deepEqual(posted[2], ["conv-cur"]);
  assert.deepEqual(posted[3], ids.slice(50));
  assert.deepEqual(posted[4], ["conv-cur"]);
});

test("S7 a Conversation the endpoint rejects is marked and not retried; the others go on in the same run", async (t) => {
  const { server, e } = await sweepEnv(t, {
    mode: (body) => {
      const i = body.conversations.findIndex((c) => c.id === "conv-c");
      return i >= 0
        ? { status: 400, json: { error: `conversations[${i}].rows[0].model: must be 1 to 100 printable characters` } }
        : { status: 200, json: { ok: true, inserted: 1, updated: 0, unchanged: 0 } };
    },
  });
  const f = threeTranscripts(e);
  await hook(e, f.a);
  assert.deepEqual(postedIds(server), [["conv-a"], ["conv-c", "conv-b"], ["conv-b"]]);
  assert.match(readLog(e.env), /error conv-c: rejected by the endpoint: conversations\[0\]\.rows\[0\]\.model/);
  assert.match(readState(e).files[F1]["conv-c"], /:r$/);
  assert.match(readState(e).files[F1]["conv-a"], /^\d+:\d+$/);
  assert.match(readState(e).files[F2]["conv-b"], /^\d+:\d+$/);
  await hook(e, f.a);
  await hook(e, f.a);
  assert.equal(server.requests.length, 3);
});

test("S8 a failed post marks nothing; the next run sends everything", async (t) => {
  const { server, e } = await sweepEnv(t, { mode: 500 });
  const f = threeTranscripts(e);
  await hook(e, f.a);
  assert.equal(server.requests.length, 1);
  assert.match(readLog(e.env), /error posting conv-a: HTTP 500/);
  assert.deepEqual(readState(e).files, {});
  const ok = await startServer("ok");
  t.after(() => ok.close());
  fs.writeFileSync(path.join(e.claudeDir, "usage-reporter", "config.json"), JSON.stringify({ endpoint: ok.url, key: TEST_KEY, installedAt: new Date(Date.now() - 86400000).toISOString() }));
  await hook(e, f.a);
  assert.deepEqual(postedIds(ok), [["conv-a"], ["conv-c", "conv-b"]]);
  assertAll(ok);
});

test("S9 main transcripts and their sub-agent files are read; nothing else", async (t) => {
  const { server, e } = await sweepEnv(t);
  const a = put(e, "conv-a", { folder: F1 });
  const base = path.join(e.claudeDir, "projects");
  const sub = path.join(base, F1, "conv-a", "subagents");
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(sub, "agent-a1.jsonl"), makeSubAgentTranscript({ parentId: "conv-a", agentId: "a1", cwd: cwdOf(e), requests: reqs(3, "2026-03-10", "agent-a1-") }));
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
  const rows9 = rowsOf(server.requests[0].body, "conv-a");
  assert.equal(rows9.find((r) => r.agent === "main").requests, 2);
  assert.equal(rows9.find((r) => r.agent === "sub").requests, 3);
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
  assert.deepEqual(posted, [["conv-cur"], ["conv-dup"], ["conv-cur"], ["conv-dup"], ["conv-cur"]]);
  const reqsOf = (i) => rowsOf(server.requests[i].body, "conv-dup")[0].requests;
  assert.equal(reqsOf(1), 3);
  assert.equal(reqsOf(3), 1);
});

test("S12 one big Conversation with small ones stays inside the batch limits", async (t) => {
  const { server, e } = await sweepEnv(t);
  const big = Array.from({ length: 500 }, (_, i) => ({ id: `big-${i}`, at: new Date(Date.UTC(2025, 0, 1 + i, 12)).toISOString() }));
  const a = putTranscript(e, { folder: F1, id: "conv-big", text: makeTranscript({ sessionId: "conv-big", cwd: cwdOf(e), requests: big }) });
  for (const id of ["conv-s1", "conv-s2", "conv-s3"]) put(e, id, { folder: F2, n: 1 });
  await hook(e, a);
  assertAll(server);
  assert.equal(server.requests.length, 2);
  assert.deepEqual(postedIds(server)[0], ["conv-big"]);
  assert.deepEqual([...postedIds(server)[1]].sort(), ["conv-s1", "conv-s2", "conv-s3"]);
  for (const q of server.requests) {
    assert.ok(totalRows(q.body) <= 1000);
    assert.ok(q.raw.length <= 500000 + 40);
  }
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
  assert.deepEqual(postedIds(server), [["conv-a"], ["conv-c", "conv-b"]]);
  assert.equal(fs.existsSync(lock), false);
  assert.equal(fs.readdirSync(path.dirname(lock)).some((n) => n.startsWith("state.json.tmp-")), false);
});

test("S15 a damaged state file is replaced and logged once", async (t) => {
  const { server, e } = await sweepEnv(t);
  const f = threeTranscripts(e);
  fs.mkdirSync(path.join(e.claudeDir, "usage-reporter"), { recursive: true });
  fs.writeFileSync(path.join(e.claudeDir, "usage-reporter", "state.json"), "{ not json");
  await hook(e, f.a);
  assert.deepEqual(postedIds(server), [["conv-a"], ["conv-c", "conv-b"]]);
  await hook(e, f.a);
  assert.equal(server.requests.length, 2);
  assert.equal((readLog(e.env).match(/state was unreadable or from another version/g) || []).length, 1);
  assert.equal(readState(e).v, 2);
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

// ---- correction round 1: two posts per run, time-dependent rejections, a slow or refusing endpoint, huge files

const OK = { status: 200, json: { ok: true, inserted: 1, updated: 0, unchanged: 0 } };
const indexOf = (body, id) => body.conversations.findIndex((c) => c.id === id);
const plainSig = /^\d+:\d+$/;

test("S17 a time-dependent 400 on the current Conversation is not permanent and does not stall the sweep", async (t) => {
  const { server, e } = await sweepEnv(t, {
    mode: (body) => {
      const i = indexOf(body, "conv-a");
      return i >= 0 ? { status: 400, json: { error: `conversations[${i}].rows[0].last_at: must not be in the future` } } : OK;
    },
  });
  const f = threeTranscripts(e);
  const r = await hook(e, f.a);
  assert.equal(r.code, 0);
  assert.deepEqual(postedIds(server), [["conv-a"], ["conv-c", "conv-b"]]);
  assert.match(readLog(e.env), /error conv-a: rejected by the endpoint: conversations\[0\]\.rows\[0\]\.last_at: must not be in the future/);
  const st = readState(e);
  assert.equal(st.files[F1]["conv-a"], undefined, "the current Conversation is not marked");
  assert.match(st.files[F1]["conv-c"], plainSig);
  assert.match(st.files[F2]["conv-b"], plainSig);
  await hook(e, f.a);
  assert.deepEqual(postedIds(server).slice(2), [["conv-a"]], "sent again by the next run");
});

test("S18 a 400 naming one swept Conversation: it is marked, the others are posted again in the same run", async (t) => {
  const { server, e } = await sweepEnv(t, {
    mode: (body) => (body.conversations.length === 3
      ? { status: 400, json: { error: "conversations[1].rows[0].model: must be 1 to 100 printable characters" } }
      : OK),
  });
  const a = put(e, "conv-a", { folder: F1, ageMs: 10 * MIN });
  put(e, "conv-b", { folder: F2, ageMs: 9 * MIN });
  put(e, "conv-c", { folder: F1, ageMs: 8 * MIN });
  put(e, "conv-d", { folder: F2, ageMs: 7 * MIN });
  await hook(e, a);
  assertAll(server);
  assert.deepEqual(postedIds(server), [["conv-a"], ["conv-d", "conv-c", "conv-b"], ["conv-d", "conv-b"]]);
  const st = readState(e);
  assert.match(st.files[F1]["conv-c"], /:r$/);
  for (const [folder, id] of [[F1, "conv-a"], [F2, "conv-b"], [F2, "conv-d"]]) assert.match(st.files[folder][id], plainSig);
  assert.match(readLog(e.env), /error conv-c: rejected by the endpoint/);
  assert.match(readLog(e.env), /info sent 2 Conversations: 2 rows/);
});

test("S18b a function older than the Reporter refuses the new field: nothing is marked, and all is sent once it is updated", async (t) => {
  let older = true;
  const { server, e } = await sweepEnv(t, {
    mode: () => (older ? { status: 400, json: { error: "conversations[0].rows[0].cache_write_1h: unknown field" } } : OK),
  });
  const a = put(e, "conv-a", { folder: F1, ageMs: 10 * MIN });
  put(e, "conv-b", { folder: F2, ageMs: 9 * MIN });
  await hook(e, a);
  assert.deepEqual(postedIds(server), [["conv-a"], ["conv-b"]]);
  assert.deepEqual(readState(e)?.files ?? {}, {});
  assert.match(readLog(e.env), /cache_write_1h: unknown field/);
  older = false;
  await hook(e, a);
  assert.deepEqual(postedIds(server).slice(2), [["conv-a"], ["conv-b"]]);
  const st = readState(e);
  assert.match(st.files[F1]["conv-a"], plainSig);
  assert.match(st.files[F2]["conv-b"], plainSig);
});

test("S19 an unreachable endpoint: only the current post is tried, the backlog is not read", async (t) => {
  const { server, e } = await sweepEnv(t);
  const url = await closedPortUrl();
  fs.writeFileSync(path.join(e.claudeDir, "usage-reporter", "config.json"), JSON.stringify({ endpoint: url, key: TEST_KEY, installedAt: new Date(Date.now() - 86400000).toISOString() }));
  const a = put(e, "conv-a", { folder: F1, ageMs: 10 * MIN });
  // A transcript with nothing to send would get a state entry if it were read.
  putTranscript(e, { id: "conv-empty", folder: F2, text: makeTranscript({ sessionId: "conv-empty", cwd: cwdOf(e), requests: [] }), ageMs: 9 * MIN });
  put(e, "conv-c", { folder: F1, ageMs: 8 * MIN });
  const r = await hook(e, a);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "");
  assert.equal(server.requests.length, 0);
  const log = readLog(e.env);
  assert.match(log, /error posting conv-a: /);
  assert.match(log, /info sweep skipped: the endpoint did not accept the last report/);
  assert.doesNotMatch(log, /left for the next run/);
  const st = readState(e);
  assert.deepEqual(st ? st.files : {}, {});
  assert.equal(fs.existsSync(path.join(e.claudeDir, "usage-reporter", "state.lock")), false);
});

test("S19b an answer of 401, 403, 404, 405, 413 or 500 to the current post also skips the sweep; 200 and 400 do not", async (t) => {
  for (const status of [401, 403, 404, 405, 413, 500]) {
    const { server, e } = await sweepEnv(t, { mode: (_body, i) => (i === 0 ? { status, json: { error: "no" } } : OK) });
    const a = put(e, "conv-a", { folder: F1, ageMs: 10 * MIN });
    put(e, "conv-b", { folder: F2, ageMs: 9 * MIN });
    await hook(e, a);
    assert.equal(server.requests.length, 1, "status " + status);
    assert.match(readLog(e.env), /info sweep skipped: the endpoint did not accept the last report/, "status " + status);
  }
  const { server, e } = await sweepEnv(t, { mode: (_body, i) => (i === 0 ? { status: 400, json: { error: "conversations[0].rows[0].model: must be 1 to 100 printable characters" } } : OK) });
  const a = put(e, "conv-a", { folder: F1, ageMs: 10 * MIN });
  put(e, "conv-b", { folder: F2, ageMs: 9 * MIN });
  await hook(e, a);
  assert.deepEqual(postedIds(server), [["conv-a"], ["conv-b"]]);
  assert.doesNotMatch(readLog(e.env), /sweep skipped/);
});

test("S20 a slow answer to a big sweep post never holds back the current Conversation, and the run ends under 15 s", async (t) => {
  const { server, e } = await sweepEnv(t, {
    mode: (body) => (body.conversations.length > 5 ? { delayMs: 6000, ...OK } : OK),
  });
  const a = put(e, "conv-a", { folder: F1, ageMs: 10 * MIN });
  for (let i = 0; i < 8; i++) put(e, `conv-s${i}`, { folder: F2, ageMs: 9 * MIN + i * 1000 });
  const r1 = await hook(e, a);
  assert.equal(r1.code, 0);
  assert.ok(r1.ms < 15000, "run took " + r1.ms);
  assert.deepEqual(postedIds(server)[0], ["conv-a"]);
  assert.equal(postedIds(server)[1].length, 8);
  assert.match(readState(e).files[F1]["conv-a"], plainSig, "the current Conversation is stored");
  assert.equal(Object.keys(readState(e).files[F2] || {}).length, 0, "the timed-out sweep post marked nothing");
  assert.match(readLog(e.env), /error posting 8 Conversations: timed out/);
  // The next run again: the current Conversation changed, the sweep post times out again, the current is stored again.
  fs.appendFileSync(a, makeTranscript({ sessionId: "conv-a", cwd: cwdOf(e), owner: null, requests: [{ id: "conv-a-x", at: "2026-03-10T11:00:00.000Z" }] }));
  const r2 = await hook(e, a);
  assert.equal(r2.code, 0);
  assert.ok(r2.ms < 15000, "run took " + r2.ms);
  assert.deepEqual(postedIds(server)[2], ["conv-a"]);
  assert.equal(rowsOf(server.requests[2].body, "conv-a")[0].requests, 3);
  assert.match(readState(e).files[F1]["conv-a"], plainSig);
});

test("S21 a transcript over the size limit is not read: marked, counted in the log, never posted", async (t) => {
  const { server, e } = await sweepEnv(t);
  e.env.CLAUDE_USAGE_REPORTER_TEST_MAX_TRANSCRIPT_BYTES = "3000";
  const a = put(e, "conv-a", { folder: F1, ageMs: 10 * MIN });
  put(e, "conv-small", { folder: F2, ageMs: 9 * MIN });
  const big = put(e, "conv-big", { folder: F2, ageMs: 8 * MIN, n: 8 });
  assert.ok(fs.statSync(big).size > 3000, "made-up file is over the test limit");
  assert.ok(fs.statSync(a).size < 3000);
  await hook(e, a);
  assert.deepEqual(postedIds(server), [["conv-a"], ["conv-small"]]);
  const st = readState(e);
  assert.match(st.files[F2]["conv-big"], /^\d+:\d+:u$/);
  assert.match(readLog(e.env), /info sweep: 1 transcripts too large to read are skipped/);
  assert.ok(!readLog(e.env).includes("conv-big"));
  await hook(e, a);
  assert.equal(server.requests.length, 2, "not looked at again");
});

test("S22 --dry-run --sweep prints the body the next run's sweep post sends, writes nothing and never names an opted-out Conversation", async (t) => {
  const { server, e } = await sweepEnv(t);
  const folder = path.join(e.claudeDir, "usage-reporter");
  const secretCwd = path.join(e.root, "clients", "ZZSECRET-client");
  fs.writeFileSync(path.join(folder, "opt-out.json"), JSON.stringify({ folders: [secretCwd] }));
  threeTranscripts(e);
  putTranscript(e, { folder: "C--clients-ZZSECRET-client", id: "ZZ-secret-conv", text: makeTranscript({ sessionId: "ZZ-secret-conv", cwd: secretCwd, requests: reqs(2, "2026-03-10", "z") }), ageMs: 7 * MIN });
  const before = fs.readdirSync(folder).sort();
  const dry = await runReporter(["--dry-run", "--sweep"], { env: e.env });
  assert.equal(dry.code, 0, dry.stderr);
  assert.deepEqual(fs.readdirSync(folder).sort(), before, "nothing written: no state, no lock, no log");
  assert.equal(dry.stderr, "3 Conversations would be sent by the next run's catch-up; 0 more are left for later runs.\n");
  assert.ok(!(dry.stdout + dry.stderr).includes("ZZ"));
  const body = JSON.parse(dry.stdout);
  assert.equal(dry.stdout, JSON.stringify(body, null, 2) + "\n");
  assert.deepEqual(body.conversations.map((c) => c.id), ["conv-c", "conv-b", "conv-a"]);
  assert.equal(server.requests.length, 0);
  // The next hook run (its current Conversation sits outside the projects folder) posts exactly that body in its sweep.
  const cur = path.join(e.root, "cur-conv.jsonl");
  fs.writeFileSync(cur, makeTranscript({ sessionId: "cur-conv", cwd: cwdOf(e), requests: reqs(1, "2026-03-10", "cur") }));
  await hook(e, cur);
  assert.deepEqual(postedIds(server), [["cur-conv"], ["conv-c", "conv-b", "conv-a"]]);
  assert.deepEqual(server.requests[1].body, body);
  // Nothing left: the dry run now says so.
  const again = await runReporter(["--dry-run", "--sweep"], { env: e.env });
  assert.equal(again.code, 0);
  assert.deepEqual(JSON.parse(again.stdout), { action: "ingest", conversations: [] });
  assert.equal(again.stderr, "0 Conversations would be sent by the next run's catch-up; 0 more are left for later runs.\n");
});

test("S22b --sweep needs --dry-run and no other flag", async (t) => {
  const { e } = await sweepEnv(t);
  for (const args of [["--sweep"], ["--dry-run", "--sweep", "--transcript", "x"], ["--dry-run", "--sweep", "--session-id", "x"], ["--dry-run", "--sweep", "--cwd", "x"],
    ["--dry-run", "--sweep", "--since", "2026-01-01"], ["--dry-run", "--sweep", "--key", "k"], ["--dry-run", "--sweep", "backfill"], ["backfill", "--since", "2026-01-01", "--sweep"]]) {
    const r = await runReporter(args, { env: e.env });
    assert.equal(r.code, 2, args.join(" "));
  }
});
