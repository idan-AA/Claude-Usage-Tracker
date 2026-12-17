// Per-folder opt-out (O1 to O11). The opted-out folder is named ZZSECRET-client so any leak is easy to grep.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  runReporter, runHookFor, sweepEnv, makeTranscript, putTranscript, readState, readLog, assertPost, postedIds,
} from "./helpers.mjs";

const AT = "2026-03-10T09:00:00.000Z";
const SOON = "2026-03-10T09:05:00.000Z";
const reqs = [{ id: "r1", at: AT }, { id: "r2", at: SOON }];
const SECRET_ID = "ZZ-conv-secret-0001";

function secretDir(e) { return path.join(e.root, "clients", "ZZSECRET-client"); }
function optOutFile(e) { return path.join(e.claudeDir, "usage-reporter", "opt-out.json"); }
function writeOptOut(e, folders) {
  fs.mkdirSync(path.dirname(optOutFile(e)), { recursive: true });
  fs.writeFileSync(optOutFile(e), JSON.stringify({ folders }));
}
function transcript(e, { id, cwd, folder, ageMs = 600000, extra = [] }) {
  const text = makeTranscript({ sessionId: id, cwd, requests: reqs }) + extra.join("");
  return putTranscript(e, { folder, id, text, ageMs });
}
const noLeak = (s, where) => { assert.ok(!s.includes("ZZSECRET"), where + " leaks the folder name"); assert.ok(!s.includes(SECRET_ID), where + " leaks the id"); };

async function threeTranscripts(t) {
  const { server, e } = await sweepEnv(t);
  writeOptOut(e, [secretDir(e)]);
  const cur = transcript(e, { id: "conv-cur", cwd: path.join(e.root, "work", "one"), folder: "C--work-one", ageMs: 700000 });
  transcript(e, { id: "conv-other", cwd: path.join(e.root, "work", "two"), folder: "C--work-two" });
  const secret = transcript(e, { id: SECRET_ID, cwd: path.join(secretDir(e), "src"), folder: "C--clients-ZZSECRET-client-src" });
  return { server, e, cur, secret };
}

test("O1 opt-out add, list, a subfolder and a missing folder", async (t) => {
  const { e } = await sweepEnv(t);
  const dir = secretDir(e);
  fs.mkdirSync(dir, { recursive: true });
  let r = await runReporter(["opt-out", "add", dir + path.sep], { env: e.env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /Left out: /);
  assert.deepEqual(JSON.parse(fs.readFileSync(optOutFile(e), "utf8")).folders, [path.resolve(dir)]);
  r = await runReporter(["opt-out", "list"], { env: e.env });
  assert.equal(r.code, 0);
  assert.equal(r.stdout.trim(), path.resolve(dir));
  r = await runReporter(["opt-out", "add", path.join(dir, "src")], { env: e.env });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /Already left out/);
  const missing = path.join(e.root, "gone", "folder");
  r = await runReporter(["opt-out", "add", missing], { env: e.env });
  assert.equal(r.code, 0);
  assert.match(r.stdout, /does not exist on this Machine/);
  assert.equal(JSON.parse(fs.readFileSync(optOutFile(e), "utf8")).folders.length, 2);
  assert.equal(readLog(e.env), "", "opt-out commands never write the log");
});

test("O1b opt-out list on an empty list and without a config", async (t) => {
  const { e } = await sweepEnv(t);
  fs.rmSync(path.join(e.claudeDir, "usage-reporter", "config.json"));
  const r = await runReporter(["opt-out", "list"], { env: e.env });
  assert.equal(r.code, 0);
  assert.equal(r.stdout.trim(), "No folders are left out.");
});

test("O2 hook for a Conversation in an opted-out folder: no post, no log line, state marked", async (t) => {
  const { server, e } = await sweepEnv(t);
  writeOptOut(e, [secretDir(e)]);
  const file = transcript(e, { id: SECRET_ID, cwd: path.join(secretDir(e), "src"), folder: "C--clients-ZZSECRET-client-src", ageMs: 10000 });
  const r = await runHookFor(e, { transcript: file, cwd: path.join(secretDir(e), "src") });
  assert.equal(r.code, 0);
  assert.equal(server.requests.length, 0);
  assert.equal(readLog(e.env), "");
  const st = readState(e);
  assert.match(st.files["C--clients-ZZSECRET-client-src"][SECRET_ID], /:o$/);
});

test("O3 sweep posts the others and nothing about the opted-out one", async (t) => {
  const { server, e, cur } = await threeTranscripts(t);
  const r = await runHookFor(e, { transcript: cur, cwd: path.join(e.root, "work", "one") });
  assert.equal(r.code, 0);
  // Two posts: the current Conversation alone, then the catch-up.
  assert.equal(server.requests.length, 2);
  for (const q of server.requests) assertPost(q);
  assert.deepEqual(postedIds(server), [["conv-cur"], ["conv-other"]]);
  for (const q of server.requests) noLeak(q.raw, "body");
  noLeak(readLog(e.env), "log");
  noLeak(r.stdout + r.stderr, "output");
});

test("O4 backfill posts the others, counts the skipped one, leaks nothing", async (t) => {
  const { server, e } = await threeTranscripts(t);
  const r = await runReporter(["backfill", "--since", "2026-01-01"], { env: e.env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /1 skipped \(folders left out\)/);
  assert.equal(server.requests.length, 1);
  assert.deepEqual(postedIds(server)[0].sort(), ["conv-cur", "conv-other"]);
  noLeak(server.requests[0].raw + r.stdout + r.stderr + readLog(e.env), "output");
  const dry = await runReporter(["backfill", "--since", "2026-01-01", "--dry-run"], { env: e.env });
  assert.equal(dry.code, 0);
  noLeak(dry.stdout + dry.stderr, "dry backfill");
});

test("O5 dry run of an opted-out transcript prints the empty body", async (t) => {
  const { e, secret } = await threeTranscripts(t);
  const r = await runReporter(["--dry-run", "--transcript", secret, "--session-id", SECRET_ID], { env: e.env });
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.stdout), { action: "ingest", conversations: [] });
  assert.equal(r.stdout, JSON.stringify({ action: "ingest", conversations: [] }, null, 2) + "\n");
  assert.match(r.stderr, /left out; nothing would be sent/);
  noLeak(r.stdout + r.stderr, "dry run");
});

test("O6 a sibling with a longer name is reported; case is ignored on Windows", async (t) => {
  const { server, e } = await sweepEnv(t);
  writeOptOut(e, [secretDir(e)]);
  const sib = path.join(e.root, "clients", "ZZSECRET-client-2");
  const f = transcript(e, { id: "conv-sib", cwd: sib, folder: "C--sib", ageMs: 10000 });
  await runHookFor(e, { transcript: f, cwd: sib });
  assert.deepEqual(postedIds(server), [["conv-sib"]]);
  if (process.platform !== "win32") return t.skip("case-insensitive part runs on win32 only");
  const { server: s2, e: e2 } = await sweepEnv(t);
  writeOptOut(e2, [secretDir(e2).toUpperCase()]);
  const f2 = transcript(e2, { id: SECRET_ID, cwd: path.join(secretDir(e2), "src").toLowerCase(), folder: "C--low", ageMs: 10000 });
  await runHookFor(e2, { transcript: f2 });
  assert.equal(s2.requests.length, 0);
});

test("O7 a linked worktree of an opted-out repository is skipped", async (t) => {
  const { server, e } = await sweepEnv(t);
  const repo = secretDir(e);
  const git = path.join(repo, ".git");
  fs.mkdirSync(path.join(git, "worktrees", "wt1"), { recursive: true });
  fs.writeFileSync(path.join(git, "worktrees", "wt1", "commondir"), "../..\n");
  const wt = path.join(e.root, "elsewhere", "wt-checkout");
  fs.mkdirSync(path.join(wt, "sub"), { recursive: true });
  fs.writeFileSync(path.join(wt, ".git"), "gitdir: " + path.join(git, "worktrees", "wt1") + "\n");
  writeOptOut(e, [repo]);
  const f = transcript(e, { id: SECRET_ID, cwd: path.join(wt, "sub"), folder: "C--elsewhere-wt", ageMs: 10000 });
  await runHookFor(e, { transcript: f, cwd: path.join(wt, "sub") });
  assert.equal(server.requests.length, 0);
  noLeak(readLog(e.env), "log");
});

test("O8 a later cwd inside the opted-out folder skips the whole Conversation", async (t) => {
  const { server, e } = await sweepEnv(t);
  writeOptOut(e, [secretDir(e)]);
  const first = makeTranscript({ sessionId: SECRET_ID, cwd: path.join(e.root, "work", "normal"), requests: [{ id: "a1", at: AT }] });
  const later = makeTranscript({ sessionId: SECRET_ID, cwd: path.join(secretDir(e), "deep"), owner: null, requests: [{ id: "a2", at: SOON }] });
  const f = putTranscript(e, { folder: "C--work-normal", id: SECRET_ID, text: first + later, ageMs: 10000 });
  await runHookFor(e, { transcript: f, cwd: path.join(e.root, "work", "normal") });
  assert.equal(server.requests.length, 0);
  noLeak(readLog(e.env), "log");
});

test("O9 an unreadable opt-out.json sends nothing and refuses the commands", async (t) => {
  const { server, e, cur } = await threeTranscripts(t);
  fs.writeFileSync(optOutFile(e), "not json");
  const r = await runHookFor(e, { transcript: cur, cwd: path.join(e.root, "work", "one") });
  assert.equal(r.code, 0);
  assert.equal(server.requests.length, 0);
  assert.match(readLog(e.env), /opt-out\.json is not readable/);
  assert.equal(readState(e), null);
  assert.equal((await runReporter(["opt-out", "add", secretDir(e)], { env: e.env })).code, 1);
  assert.equal((await runReporter(["backfill", "--since", "2026-01-01"], { env: e.env })).code, 1);
  assert.equal((await runReporter(["backfill", "--since", "2026-01-01", "--dry-run"], { env: e.env })).code, 1);
  const d = await runReporter(["--dry-run", "--transcript", cur, "--session-id", "conv-cur"], { env: e.env });
  assert.equal(d.code, 1);
  assert.equal(d.stdout, "");
  assert.equal(server.requests.length, 0);
});

test("O10 opt-out remove lets the Conversation be sent again", async (t) => {
  const { server, e, cur } = await threeTranscripts(t);
  await runHookFor(e, { transcript: cur, cwd: path.join(e.root, "work", "one") });
  assert.ok(!postedIds(server).flat().includes(SECRET_ID));
  const before = server.requests.length;
  assert.match(JSON.stringify(readState(e)), /:o"/);
  let r = await runReporter(["opt-out", "remove", secretDir(e)], { env: e.env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^Removed: /);
  assert.deepEqual(JSON.parse(fs.readFileSync(optOutFile(e), "utf8")).folders, []);
  await runHookFor(e, { transcript: cur, cwd: path.join(e.root, "work", "one") });
  assert.ok(server.requests.length > before);
  assert.ok(postedIds(server).slice(before).flat().includes(SECRET_ID));
  r = await runReporter(["opt-out", "remove", path.join(e.root, "nowhere")], { env: e.env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /Not in the list/);
});

test("O11 wrong forms of opt-out exit 2", async (t) => {
  const { e } = await sweepEnv(t);
  for (const args of [["opt-out"], ["opt-out", "add"], ["opt-out", "list", "x"], ["opt-out", "add", "f", "--dry-run"], ["opt-out", "bogus", "f"], ["opt-out", "remove"]]) {
    const r = await runReporter(args, { env: e.env });
    assert.equal(r.code, 2, args.join(" "));
  }
  assert.equal(fs.existsSync(optOutFile(e)), false);
});

test("O12 a Conversation whose transcript records no folder at all counts as left out while the list is not empty", async (t) => {
  const noCwd = (e) => putTranscript(e, { folder: "C--work-two", id: SECRET_ID, text: makeTranscript({ sessionId: SECRET_ID, cwd: undefined, requests: reqs }) });
  // Hook: the current Conversation is sent, the swept one with no folder is not, and nothing names it.
  {
    const { server, e } = await sweepEnv(t);
    writeOptOut(e, [secretDir(e)]);
    const cur = transcript(e, { id: "conv-cur", cwd: path.join(e.root, "work", "one"), folder: "C--work-one", ageMs: 700000 });
    transcript(e, { id: "conv-other", cwd: path.join(e.root, "work", "two"), folder: "C--work-two" });
    noCwd(e);
    const r = await runHookFor(e, { transcript: cur, cwd: path.join(e.root, "work", "one") });
    assert.equal(r.code, 0);
    assert.ok(postedIds(server).flat().includes("conv-other"));
    assert.ok(!postedIds(server).flat().includes(SECRET_ID));
    for (const q of server.requests) noLeak(q.raw, "a post");
    noLeak(readLog(e.env) + r.stdout + r.stderr, "the hook run");
    const dry = await runReporter(["--dry-run", "--sweep"], { env: e.env });
    assert.equal(dry.code, 0);
    noLeak(dry.stdout + dry.stderr, "the sweep dry run");
  }
  // Backfill (real and dry run): nothing is sent about it and the output does not name it.
  {
    const { server, e } = await sweepEnv(t);
    writeOptOut(e, [secretDir(e)]);
    noCwd(e);
    const dry = await runReporter(["backfill", "--since", "2026-01-01", "--dry-run"], { env: e.env });
    assert.equal(dry.code, 0, dry.stderr);
    noLeak(dry.stdout + dry.stderr, "the backfill dry run");
    assert.equal(dry.stdout, "");
    const real = await runReporter(["backfill", "--since", "2026-01-01"], { env: e.env });
    assert.equal(real.code, 0, real.stderr);
    noLeak(real.stdout + real.stderr, "the backfill");
    assert.match(real.stdout, /1 skipped \(folders left out\)/);
    assert.equal(server.requests.length, 0);
    noLeak(readLog(e.env), "log");
  }
});

test("O13 opt-out add or remove with an empty folder exits 2 and changes nothing", async (t) => {
  const { e } = await sweepEnv(t);
  for (const args of [["opt-out", "add", ""], ["opt-out", "add", "   "], ["opt-out", "remove", ""]]) {
    const r = await runReporter(args, { env: e.env });
    assert.equal(r.code, 2, args.join("|"));
    assert.equal(r.stderr, "Give a folder.\n");
    assert.equal(r.stdout, "");
  }
  assert.equal(fs.existsSync(optOutFile(e)), false);
});
