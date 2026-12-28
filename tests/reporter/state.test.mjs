// The state file and the lock: what the Reporter keeps on disk between hook runs, tested only through files, posts and the log.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { readLog, makeTranscript, putTranscript, setAge, readState, sweepEnv, runHookFor, postedIds } from "./helpers.mjs";

const F1 = "C--work-project-one";
const F2 = "C--work-project-two";
const MIN = 60000;

const cwdOf = (e) => path.join(e.root, "work", "p1");
const text = (e, id, n = 1) => makeTranscript({
  sessionId: id, cwd: cwdOf(e),
  requests: Array.from({ length: n }, (_, i) => ({ id: `${id}-r${i + 1}`, at: `2026-03-10T10:0${i}:00.000Z`, input: 2, output: 20 })),
});
const put = (e, id, o = {}) => putTranscript(e, { id, text: text(e, id, o.n), folder: o.folder, ageMs: o.ageMs });
const hook = (e, file) => runHookFor(e, { transcript: file, cwd: cwdOf(e) });
const statePath = (e) => path.join(e.claudeDir, "usage-reporter", "state.json");
const lockPath = (e) => path.join(e.claudeDir, "usage-reporter", "state.lock");
const reporterFiles = (e) => { try { return fs.readdirSync(path.join(e.claudeDir, "usage-reporter")); } catch { return []; } };
const signature = (file) => { const s = fs.statSync(file); return `${s.size}:${Math.trunc(s.mtimeMs)}`; };
const flat = (server) => postedIds(server).flat();
const validState = (st) => st && st.v === 2 && typeof st.createdAt === "number" && st.files && typeof st.files === "object";
const entryCount = (st) => Object.values(st.files).reduce((n, m) => n + Object.keys(m).length, 0);

// Logs collected from T1 to T10, checked by T11.
const kept = [];
const keep = (e) => kept.push({ root: e.root, log: readLog(e.env) });

test("T1 the state file has exactly the I-10 shape, with real sizes and truncated mtimes, and stays small", async (t) => {
  const { e } = await sweepEnv(t);
  const a = put(e, "conv-a", { folder: F1, ageMs: 10 * MIN });
  const b = put(e, "conv-b", { folder: F2, ageMs: 9 * MIN, n: 2 });
  const c = put(e, "conv-c", { folder: F1, ageMs: 8 * MIN, n: 3 });
  const r = await hook(e, a);
  assert.equal(r.code, 0);
  const st = readState(e);
  assert.equal(typeof st.createdAt, "number");
  assert.deepEqual(st, {
    v: 2, createdAt: st.createdAt, backfillSince: null,
    files: { [F1]: { "conv-a": signature(a), "conv-c": signature(c) }, [F2]: { "conv-b": signature(b) } },
  });
  keep(e);
});

test("T1b 200 transcripts give a state file under 200 x 100 bytes", async (t) => {
  const { e } = await sweepEnv(t);
  const first = put(e, "conv-000", { folder: F1, ageMs: 10 * MIN });
  for (let i = 1; i < 200; i++) put(e, `conv-${String(i).padStart(3, "0")}`, { folder: F1, ageMs: 10 * MIN + i * 1000 });
  // A run reports a bounded batch, so several runs are needed to cover all 200.
  for (let i = 0; i < 12; i++) {
    const r = await hook(e, first);
    assert.equal(r.code, 0);
    const st = readState(e);
    if (st && entryCount(st) === 200) break;
  }
  const st = readState(e);
  assert.equal(entryCount(st), 200);
  assert.ok(fs.statSync(statePath(e)).size < 200 * 100, "state.json is " + fs.statSync(statePath(e)).size + " bytes");
  keep(e);
});

async function postsWithBrokenState(t, content) {
  const clean = await sweepEnv(t);
  const broken = await sweepEnv(t);
  for (const { e } of [clean, broken]) {
    put(e, "conv-a", { folder: F1, ageMs: 10 * MIN });
    put(e, "conv-b", { folder: F2, ageMs: 9 * MIN });
    put(e, "conv-c", { folder: F1, ageMs: 8 * MIN, n: 2 });
  }
  fs.mkdirSync(path.dirname(statePath(broken.e)), { recursive: true });
  fs.writeFileSync(statePath(broken.e), content);
  const r1 = await hook(clean.e, path.join(clean.e.claudeDir, "projects", F1, "conv-a.jsonl"));
  const r2 = await hook(broken.e, path.join(broken.e.claudeDir, "projects", F1, "conv-a.jsonl"));
  assert.equal(r1.code, 0);
  assert.equal(r2.code, 0);
  assert.deepEqual(postedIds(broken.server), postedIds(clean.server));
  assert.deepEqual(flat(broken.server).slice().sort(), ["conv-a", "conv-b", "conv-c"]);
  const st = readState(broken.e);
  assert.ok(validState(st));
  assert.equal(entryCount(st), 3);
  assert.match(readLog(broken.e.env), /starting a new one/);
  keep(broken.e);
}

test("T2 an unparsable state file is replaced and the run posts what a run with no state posts", async (t) => {
  await postsWithBrokenState(t, "{not json");
});

test("T3 a state file of another version is replaced and the run posts what a run with no state posts", async (t) => {
  await postsWithBrokenState(t, '{"v":99,"createdAt":1,"files":{}}');
});

test("T3b a version 1 state keeps its dates and everything in it is sent once more", async (t) => {
  const { server, e } = await sweepEnv(t);
  const a = put(e, "conv-a", { folder: F1, ageMs: 10 * MIN });
  const b = put(e, "conv-b", { folder: F2, ageMs: 9 * MIN });
  fs.mkdirSync(path.dirname(statePath(e)), { recursive: true });
  fs.writeFileSync(statePath(e), JSON.stringify({ v: 1, createdAt: 1000, backfillSince: 500, files: { [F1]: { "conv-a": signature(a) }, [F2]: { "conv-b": signature(b) } } }));
  await hook(e, a);
  assert.deepEqual(postedIds(server), [["conv-a"], ["conv-b"]]);
  assert.deepEqual(readState(e), {
    v: 2, createdAt: 1000, backfillSince: 500, files: { [F1]: { "conv-a": signature(a) }, [F2]: { "conv-b": signature(b) } },
  });
  await hook(e, a);
  assert.equal(server.requests.length, 2);
  assert.doesNotMatch(readLog(e.env), /starting a new one/);
  keep(e);
});

test("T4 a fresh lock held by another run: only the current Conversation is posted, nothing is saved or touched", async (t) => {
  const { server, e } = await sweepEnv(t);
  const a = put(e, "conv-a", { folder: F1, ageMs: 10 * MIN });
  put(e, "conv-b", { folder: F2, ageMs: 9 * MIN });
  put(e, "conv-c", { folder: F1, ageMs: 8 * MIN });
  fs.mkdirSync(path.dirname(lockPath(e)), { recursive: true });
  fs.writeFileSync(lockPath(e), "1 abc");
  const before = fs.statSync(lockPath(e)).mtimeMs;
  const r = await hook(e, a);
  assert.equal(r.code, 0);
  assert.deepEqual(postedIds(server), [["conv-a"]]);
  assert.equal(fs.existsSync(statePath(e)), false);
  assert.equal(fs.readFileSync(lockPath(e), "utf8"), "1 abc");
  assert.equal(fs.statSync(lockPath(e)).mtimeMs, before);
  assert.match(readLog(e.env), /sweep skipped: another Reporter run is busy/);
  keep(e);
});

test("T5 a lock older than 5 minutes is stale: the sweep runs and the lock is gone afterwards", async (t) => {
  const { server, e } = await sweepEnv(t);
  const a = put(e, "conv-a", { folder: F1, ageMs: 10 * MIN });
  put(e, "conv-b", { folder: F2, ageMs: 9 * MIN });
  put(e, "conv-c", { folder: F1, ageMs: 8 * MIN });
  fs.mkdirSync(path.dirname(lockPath(e)), { recursive: true });
  fs.writeFileSync(lockPath(e), "1 abc");
  setAge(lockPath(e), 5 * MIN);
  const r = await hook(e, a);
  assert.equal(r.code, 0);
  assert.deepEqual(postedIds(server), [["conv-a"], ["conv-c", "conv-b"]]);
  assert.equal(fs.existsSync(lockPath(e)), false);
  assert.ok(validState(readState(e)));
  keep(e);
});

test("T6 two hook runs started together report every transcript and leave no lock or temp file", async (t) => {
  const { server, e } = await sweepEnv(t);
  const ids = [];
  for (let i = 0; i < 20; i++) {
    const id = `conv-${String(i).padStart(2, "0")}`;
    ids.push(id);
    put(e, id, { folder: i % 2 ? F1 : F2, ageMs: 10 * MIN + i * 1000 });
  }
  const fileOf = (id, i) => path.join(e.claudeDir, "projects", i % 2 ? F1 : F2, id + ".jsonl");
  const [r1, r2] = await Promise.all([hook(e, fileOf(ids[0], 0)), hook(e, fileOf(ids[19], 19))]);
  assert.equal(r1.code, 0);
  assert.equal(r2.code, 0);
  const posted = new Set(flat(server));
  for (const id of ids) assert.ok(posted.has(id), id + " was not posted");
  const st = readState(e);
  assert.ok(validState(st));
  assert.equal(entryCount(st), 20);
  assert.equal(fs.existsSync(lockPath(e)), false);
  assert.deepEqual(reporterFiles(e).filter((f) => f.startsWith("state.json.tmp-")), []);
  keep(e);
});

test("T7 a transcript deleted after it was reported loses its entry on the next run", async (t) => {
  const { e } = await sweepEnv(t);
  const a = put(e, "conv-a", { folder: F1, ageMs: 10 * MIN });
  const b = put(e, "conv-b", { folder: F2, ageMs: 9 * MIN });
  await hook(e, a);
  assert.ok(readState(e).files[F2]["conv-b"]);
  fs.rmSync(b);
  const r = await hook(e, a);
  assert.equal(r.code, 0);
  const st = readState(e);
  assert.equal(st.files[F2] && st.files[F2]["conv-b"], undefined);
  assert.ok(st.files[F1]["conv-a"]);
  keep(e);
});

test("T8 a stray temp file from another run is left alone and does not stop the run", async (t) => {
  const { server, e } = await sweepEnv(t);
  const a = put(e, "conv-a", { folder: F1, ageMs: 10 * MIN });
  put(e, "conv-b", { folder: F2, ageMs: 9 * MIN });
  const stray = path.join(e.claudeDir, "usage-reporter", "state.json.tmp-999");
  fs.mkdirSync(path.dirname(stray), { recursive: true });
  fs.writeFileSync(stray, "half written");
  const r = await hook(e, a);
  assert.equal(r.code, 0);
  assert.deepEqual(postedIds(server), [["conv-a"], ["conv-b"]]);
  assert.equal(fs.readFileSync(stray, "utf8"), "half written");
  assert.ok(validState(readState(e)));
  keep(e);
});

test("T9 a run with nothing changed does not rewrite state.json", async (t) => {
  const { server, e } = await sweepEnv(t);
  const a = put(e, "conv-a", { folder: F1, ageMs: 10 * MIN });
  put(e, "conv-b", { folder: F2, ageMs: 9 * MIN });
  await hook(e, a);
  setAge(statePath(e), MIN);
  const before = fs.statSync(statePath(e)).mtimeMs;
  const r = await hook(e, a);
  assert.equal(r.code, 0);
  assert.equal(server.requests.length, 2);
  assert.equal(fs.statSync(statePath(e)).mtimeMs, before);
  keep(e);
});

test("T10 the current Conversation is recorded with its signature after a post, and not when the endpoint answers 500", async (t) => {
  const ok = await sweepEnv(t);
  const a = put(ok.e, "conv-a", { folder: F1, ageMs: 10 * MIN });
  await hook(ok.e, a);
  assert.equal(readState(ok.e).files[F1]["conv-a"], signature(a));

  const bad = await sweepEnv(t, { mode: 500 });
  const b = put(bad.e, "conv-a", { folder: F1, ageMs: 10 * MIN });
  const r = await hook(bad.e, b);
  assert.equal(r.code, 0);
  assert.equal(bad.server.requests.length, 1);
  const st = readState(bad.e);
  assert.equal(st && st.files[F1] && st.files[F1]["conv-a"], undefined);
  keep(ok.e);
  keep(bad.e);
});

test("T11 the log after T1 to T10 holds no temp root path and no folder name", () => {
  assert.ok(kept.length >= 10, "expected logs from the earlier tests, got " + kept.length);
  assert.ok(kept.some((k) => k.log.length > 0));
  for (const { root, log } of kept) {
    assert.ok(!log.includes(root), "log holds a temp root path");
    assert.ok(!log.includes(path.basename(root)), "log holds the temp root name");
    assert.ok(!log.includes(F1), "log holds a folder name");
    assert.ok(!log.includes(F2), "log holds a folder name");
    assert.doesNotMatch(log, /projects[\\/]/);
  }
});
