// Sub-agent transcripts: read with their Conversation, reported under it as agent kind sub, counted once.
// Everything is made up in temp folders by the helpers; the real Claude folder is never touched.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { runReporter, assertPost, readLog, makeTranscript, makeSubAgentTranscript, putTranscript, putSubAgent, setAge, readState, sweepEnv, runHookFor, postedIds } from "./helpers.mjs";

const F = "C--work-project-one";
const MIN = 60000;
const OPUS = "claude-opus-5-5";
const SONNET = "claude-sonnet-5-5";

const cwdOf = (e, name = "p1") => path.join(e.root, "work", name);
const at = (i, day = "2026-03-10") => `${day}T10:${String(i).padStart(2, "0")}:00.000Z`;
const reqs = (n, prefix, o = {}) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i + 1}`, at: at(i), input: 2, output: 20, ...o }));
const mainText = (e, id, n = 2, o = {}) => makeTranscript({ sessionId: id, cwd: cwdOf(e), requests: reqs(n, id + "-m"), ...o });
const subText = (e, parentId, agentId, n, o = {}) =>
  makeSubAgentTranscript({ parentId, agentId, cwd: cwdOf(e), requests: reqs(n, `${parentId}-${agentId}-`, { input: 3, output: 30 }), ...o });
const putMain = (e, id, o = {}) => putTranscript(e, { folder: F, id, text: o.text ?? mainText(e, id, o.n ?? 2), ageMs: o.ageMs });
const putSub = (e, parentId, agentId, n = 3, o = {}) =>
  putSubAgent(e, { folder: F, parentId, agentId, sub: o.sub, ageMs: o.ageMs, text: o.text ?? subText(e, parentId, agentId, n) });
const hook = (e, file) => runHookFor(e, { transcript: file, cwd: cwdOf(e) });
const assertAll = (server) => { for (const r of server.requests) assertPost(r); };
const convOf = (server, id) => server.requests.flatMap((q) => q.body.conversations).filter((c) => c.id === id).pop();
const row = (conv, agent, model) => conv.rows.find((r) => r.agent === agent && (!model || r.model === model));

async function dry(e, file, id, extra = []) {
  const r = await runReporter(["--dry-run", "--transcript", file, "--session-id", id, "--cwd", cwdOf(e), ...extra], { env: e.env });
  assert.equal(r.code, 0);
  return { ...r, conv: JSON.parse(r.stdout).conversations[0] };
}

// conv-a with a main file (2 requests) and sub-agents a1 (3, directly) and w1 (2, in workflows/wf_1).
function convWithSubs(e, id = "conv-a") {
  const main = putMain(e, id);
  putSub(e, id, "a1", 3);
  putSub(e, id, "w1", 2, { sub: "workflows/wf_1" });
  return main;
}

test("SA1 a hook run reports sub-agent work under its parent Conversation, marked sub", async (t) => {
  const { server, e } = await sweepEnv(t);
  const main = convWithSubs(e);
  const r = await hook(e, main);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, "");
  assert.equal(server.requests.length, 1);
  assertAll(server);
  const c = convOf(server, "conv-a");
  assert.equal(c.email, "first@example.test");
  assert.equal(c.project, "p1");
  assert.equal(c.rows.length, 2);
  const m = row(c, "main", OPUS), s = row(c, "sub", SONNET);
  assert.equal(m.requests, 2);
  assert.equal(m.input, 4);
  assert.equal(m.output, 40);
  assert.equal(s.requests, 5);
  assert.equal(s.input, 15);
  assert.equal(s.output, 150);
});

test("SA2 a request in the main file and a sub-agent file is counted once, as sub-agent work", async (t) => {
  const { server, e } = await sweepEnv(t);
  const main = putMain(e, "conv-a");
  putSub(e, "conv-a", "a1", 1, {
    text: makeSubAgentTranscript({ parentId: "conv-a", agentId: "a1", cwd: cwdOf(e), requests: [{ id: "conv-a-m1", at: at(0), model: OPUS, input: 2, output: 99 }] }),
  });
  await hook(e, main);
  assertAll(server);
  const c = convOf(server, "conv-a");
  assert.equal(row(c, "main", OPUS).requests, 1);
  assert.equal(row(c, "main", OPUS).output, 20);
  assert.equal(row(c, "sub", OPUS).requests, 1);
  assert.equal(row(c, "sub", OPUS).output, 99);
  const d = await dry(e, main, "conv-a");
  assert.match(d.stderr, /appeared in more than one transcript file/);
});

test("SA3 the same request in two sub-agent files is counted once", async (t) => {
  const { server, e } = await sweepEnv(t);
  const main = putMain(e, "conv-a");
  for (const [agent, output] of [["a1", 10], ["a2", 40]]) {
    putSub(e, "conv-a", agent, 1, {
      text: makeSubAgentTranscript({ parentId: "conv-a", agentId: agent, cwd: cwdOf(e), requests: [{ id: "shared-1", at: at(5), input: 3, output }] }),
    });
  }
  await hook(e, main);
  assertAll(server);
  const s = row(convOf(server, "conv-a"), "sub", SONNET);
  assert.equal(s.requests, 1);
  assert.equal(s.output, 40);
});

test("SA4 a sub-agent file copied from another Conversation is counted only in the Conversation it names", async (t) => {
  const { server, e } = await sweepEnv(t);
  putMain(e, "conv-a");
  putSub(e, "conv-a", "a1", 3);
  putMain(e, "conv-b", { n: 1 });
  putSub(e, "conv-b", "a1", 3, { text: subText(e, "conv-a", "a1", 3, { sessionId: "conv-a" }) });
  const r = await runReporter(["backfill", "--since", "2026-03-01"], { env: e.env });
  assert.equal(r.code, 0);
  assertAll(server);
  const a = convOf(server, "conv-a"), bb = convOf(server, "conv-b");
  assert.equal(row(a, "sub").requests, 3);
  assert.equal(row(bb, "sub"), undefined);
  const subTotal = [a, bb].reduce((n, c) => n + c.rows.filter((x) => x.agent === "sub").reduce((k, x) => k + x.requests, 0), 0);
  assert.equal(subTotal, 3);

  // Alone, with no conv-a anywhere: still no sub row.
  const second = await sweepEnv(t);
  const b2 = putMain(second.e, "conv-b", { n: 1 });
  putSub(second.e, "conv-b", "a1", 3, { text: subText(second.e, "conv-a", "a1", 3, { sessionId: "conv-a" }) });
  await hook(second.e, b2);
  assertAll(second.server);
  assert.equal(row(convOf(second.server, "conv-b"), "sub"), undefined);
});

test("SA5 sub-agent requests are charged to the parent's Account at that moment", async (t) => {
  const { server, e } = await sweepEnv(t);
  const text = makeTranscript({ sessionId: "conv-a", cwd: cwdOf(e), owner: "acc-1", requests: [{ id: "m1", at: "2026-03-10T10:00:00.000Z", model: OPUS }] })
    + makeTranscript({ sessionId: "conv-a", cwd: cwdOf(e), owner: "acc-2", requests: [{ id: "m2", at: "2026-03-10T11:00:00.000Z", model: OPUS }] });
  const main = putMain(e, "conv-a", { text });
  putSub(e, "conv-a", "a1", 2, {
    text: makeSubAgentTranscript({
      parentId: "conv-a", agentId: "a1", cwd: cwdOf(e),
      requests: [{ id: "s1", at: "2026-03-10T10:30:00.000Z", model: OPUS }, { id: "s2", at: "2026-03-10T11:30:00.000Z", model: SONNET }],
    }),
  });
  await hook(e, main);
  assertAll(server);
  const c = convOf(server, "conv-a");
  assert.equal(c.email, "second@example.test");
  assert.equal(row(c, "sub", OPUS).email, "first@example.test");
  assert.equal(row(c, "sub", SONNET).email, undefined);
});

test("SA5b with no Account recorded, the install time decides for sub-agent requests too", async (t) => {
  const late = await sweepEnv(t, { installedAt: "2026-06-01T00:00:00.000Z" });
  const noOwner = (e) => makeTranscript({ sessionId: "conv-a", cwd: cwdOf(e), owner: null, requests: reqs(2, "m") });
  const m1 = putMain(late.e, "conv-a", { text: noOwner(late.e) });
  putSub(late.e, "conv-a", "a1", 2);
  await hook(late.e, m1);
  assert.equal(late.server.requests.length, 0);
  assert.match(readLog(late.e.env), /no Account recorded and made before/);

  const early = await sweepEnv(t, { installedAt: "2026-01-01T00:00:00.000Z" });
  const m2 = putMain(early.e, "conv-a", { text: noOwner(early.e) });
  putSub(early.e, "conv-a", "a1", 2);
  await hook(early.e, m2);
  assertAll(early.server);
  const c = convOf(early.server, "conv-a");
  assert.equal(c.email, "signed-in@example.test");
  assert.equal(row(c, "sub").requests, 2);
});

async function optOutSetup(t, subCwd) {
  const { server, e } = await sweepEnv(t);
  const secret = path.join(e.root, "clients", "ZZSECRET-client");
  fs.mkdirSync(path.join(secret, "wt"), { recursive: true });
  fs.mkdirSync(cwdOf(e), { recursive: true });
  const r = await runReporter(["opt-out", "add", secret], { env: e.env });
  assert.equal(r.code, 0);
  const main = putMain(e, "conv-a");
  putSub(e, "conv-a", "a1", 2, { text: makeSubAgentTranscript({ parentId: "conv-a", agentId: "a1", cwd: subCwd(e), requests: reqs(2, "s") }) });
  return { server, e, main };
}

test("SA6 a Conversation is left out when a sub-agent ran in a folder that is left out", async (t) => {
  const { server, e, main } = await optOutSetup(t, (e) => path.join(e.root, "clients", "ZZSECRET-client", "wt"));
  await hook(e, main);
  assert.equal(server.requests.length, 0);
  assert.equal(readLog(e.env), "");
  assert.match(readState(e).files[F]["conv-a"], /:o$/);
  const d = await runReporter(["--dry-run", "--transcript", main, "--session-id", "conv-a", "--cwd", cwdOf(e)], { env: e.env });
  assert.equal(d.code, 0);
  assert.deepEqual(JSON.parse(d.stdout).conversations, []);
  assert.doesNotMatch(d.stdout + d.stderr, /ZZSECRET/);
  fs.rmSync(path.join(e.claudeDir, "usage-reporter", "state.json"));
  const b = await runReporter(["backfill", "--since", "2026-03-01"], { env: e.env });
  assert.equal(b.code, 0);
  assert.match(b.stdout, /1 skipped \(folders left out\)/);
  assert.doesNotMatch(b.stdout + b.stderr, /ZZSECRET/);
  assert.equal(server.requests.length, 0);
});

test("SA6b a sub-agent outside the left-out folder changes nothing (control)", async (t) => {
  const { server, e, main } = await optOutSetup(t, (e) => path.join(e.root, "work", "elsewhere"));
  await hook(e, main);
  assertAll(server);
  assert.equal(row(convOf(server, "conv-a"), "sub").requests, 2);
});

test("SA7 files that are not sub-agent transcripts are never read", async (t) => {
  const { server, e } = await sweepEnv(t);
  const main = putMain(e, "conv-a");
  putSub(e, "conv-a", "a1", 3);
  const base = path.join(e.claudeDir, "projects", F, "conv-a");
  const junk = subText(e, "conv-a", "junk", 4);
  for (const rel of ["subagents/model-calls/calls.jsonl.record", "subagents/workflows/wf_1/journal.jsonl", "subagents/a/b/c/agent-deep.jsonl", "tool-results/x.txt", "subagents/notes.jsonl"]) {
    const p = path.join(base, ...rel.split("/"));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, junk);
    setAge(p, 10 * MIN);
  }
  await hook(e, main);
  assertAll(server);
  assert.equal(row(convOf(server, "conv-a"), "sub").requests, 3);
  assert.doesNotMatch(server.requests[0].raw, /ZZMETA/);
});

test("SA8 the sweep picks up a change in a sub-agent file only", async (t) => {
  const { server, e } = await sweepEnv(t);
  const x = putMain(e, "conv-x", { n: 1 });
  putMain(e, "conv-a");
  const a1 = putSub(e, "conv-a", "a1", 2);
  putSub(e, "conv-a", "a2", 2, { sub: "workflows/wf_1" });
  await hook(e, x);
  assert.deepEqual(postedIds(server), [["conv-x"], ["conv-a"]]);
  assert.equal(row(convOf(server, "conv-a"), "sub").requests, 4);
  fs.appendFileSync(a1, makeSubAgentTranscript({ parentId: "conv-a", agentId: "a1", cwd: cwdOf(e), requests: [{ id: "late-1", at: at(9), input: 3, output: 30 }] }));
  setAge(a1, 3 * MIN);
  await hook(e, x);
  assert.deepEqual(postedIds(server), [["conv-x"], ["conv-a"], ["conv-a"]]);
  assert.equal(row(convOf(server, "conv-a"), "sub").requests, 5);
  await hook(e, x);
  assert.equal(server.requests.length, 3);
  assertAll(server);
  assert.match(readState(e).files[F]["conv-a"], /:s2\./);
});

test("SA8b a sub-agent file changed in the last 2 minutes keeps its Conversation out of the sweep", async (t) => {
  const { server, e } = await sweepEnv(t);
  const x = putMain(e, "conv-x", { n: 1 });
  putMain(e, "conv-a");
  const a1 = putSub(e, "conv-a", "a1", 2);
  await hook(e, x);
  assert.equal(server.requests.length, 2);
  fs.appendFileSync(a1, makeSubAgentTranscript({ parentId: "conv-a", agentId: "a1", cwd: cwdOf(e), requests: [{ id: "late-1", at: at(9), input: 3, output: 30 }] }));
  await hook(e, x);
  assert.equal(server.requests.length, 2);
  setAge(a1, 180000);
  await hook(e, x);
  assert.deepEqual(postedIds(server)[2], ["conv-a"]);
  assert.equal(row(convOf(server, "conv-a"), "sub").requests, 3);
});

test("SA9 after an upgrade, Conversations with sub-agent files are sent again and the others are not", async (t) => {
  const { server, e } = await sweepEnv(t);
  const x = putMain(e, "conv-x", { n: 1 });
  const a = putMain(e, "conv-a");
  const c = putMain(e, "conv-c");
  putSub(e, "conv-a", "a1", 3);
  const sig = (f) => { const st = fs.statSync(f); return `${st.size}:${Math.trunc(st.mtimeMs)}`; };
  fs.writeFileSync(path.join(e.claudeDir, "usage-reporter", "state.json"), JSON.stringify({ v: 1, createdAt: Date.now() - 86400000, backfillSince: null, files: { [F]: { "conv-a": sig(a), "conv-c": sig(c) } } }));
  await hook(e, x);
  assert.deepEqual(postedIds(server), [["conv-x"], ["conv-a"]]);
  assert.equal(row(convOf(server, "conv-a"), "sub").requests, 3);
});

test("SA10 no subagents folder, an empty one, or a file called subagents: the main-only report, no warning", async (t) => {
  for (const variant of ["none", "empty", "file"]) {
    const { server, e } = await sweepEnv(t);
    const main = putMain(e, "conv-a");
    const dir = path.join(e.claudeDir, "projects", F, "conv-a");
    if (variant === "empty") fs.mkdirSync(path.join(dir, "subagents"), { recursive: true });
    if (variant === "file") { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "subagents"), "not a folder"); }
    const r = await hook(e, main);
    assert.equal(r.code, 0, variant);
    assertAll(server);
    const d = await dry(e, main, "conv-a");
    assert.deepEqual(convOf(server, "conv-a"), d.conv, variant);
    assert.equal(row(d.conv, "sub"), undefined, variant);
    assert.doesNotMatch(readLog(e.env), /warn/, variant);
  }
});

test("SA11 too many or too large transcripts: the Conversation is not read, never sent in part", async (t) => {
  // The sweep.
  for (const limit of ["files", "bytes"]) {
    const { server, e } = await sweepEnv(t);
    const x = putMain(e, "conv-x", { n: 1 });
    const a = putMain(e, "conv-a");
    for (const id of ["a1", "a2", "a3", "a4"]) putSub(e, "conv-a", id, 2);
    const env = limit === "files"
      ? { CLAUDE_USAGE_REPORTER_TEST_MAX_SUB_FILES: "3" }
      : { CLAUDE_USAGE_REPORTER_TEST_MAX_CONVERSATION_BYTES: String(fs.statSync(a).size + 10) };
    await runHookFor({ ...e, env: { ...e.env, ...env } }, { transcript: x, cwd: cwdOf(e) });
    assert.deepEqual(postedIds(server), [["conv-x"]], limit);
    assert.match(readState(e).files[F]["conv-a"], /:u$/, limit);
    assert.match(readLog(e.env), /too large to read/, limit);
  }
  // As the current Conversation.
  const { server, e } = await sweepEnv(t);
  const a = putMain(e, "conv-a");
  for (const id of ["a1", "a2", "a3", "a4"]) putSub(e, "conv-a", id, 2);
  await runHookFor({ ...e, env: { ...e.env, CLAUDE_USAGE_REPORTER_TEST_MAX_SUB_FILES: "3" } }, { transcript: a, cwd: cwdOf(e) });
  assert.equal(server.requests.length, 0);
  const line = readLog(e.env).split("\n").find((l) => /current Conversation too large to read/.test(l));
  assert.ok(line);
  assert.doesNotMatch(line, /conv-a/);
});

test("SA12 --dry-run --transcript prints the sub rows, also for a transcript outside the projects folder", async (t) => {
  const { e } = await sweepEnv(t);
  const main = convWithSubs(e);
  const d = await dry(e, main, "conv-a");
  assert.equal(row(d.conv, "sub", SONNET).requests, 5);
  const outside = path.join(e.root, "transcripts", "conv-out.jsonl");
  fs.mkdirSync(path.join(e.root, "transcripts", "conv-out", "subagents"), { recursive: true });
  fs.writeFileSync(outside, mainText(e, "conv-out"));
  fs.writeFileSync(path.join(e.root, "transcripts", "conv-out", "subagents", "agent-a1.jsonl"), subText(e, "conv-out", "a1", 4));
  const o = await dry(e, outside, "conv-out");
  assert.equal(row(o.conv, "sub", SONNET).requests, 4);
});

test("SA13 backfill and --dry-run --sweep include the same sub rows", async (t) => {
  const { server, e } = await sweepEnv(t);
  const main = convWithSubs(e);
  const expected = (await dry(e, main, "conv-a")).conv;
  const s = await runReporter(["--dry-run", "--sweep"], { env: e.env });
  assert.equal(s.code, 0);
  assert.deepEqual(JSON.parse(s.stdout).conversations, [expected]);
  const b = await runReporter(["backfill", "--since", "2026-03-01"], { env: e.env });
  assert.equal(b.code, 0);
  assertAll(server);
  assert.deepEqual(convOf(server, "conv-a"), expected);
  assert.equal(row(expected, "sub", SONNET).requests, 5);
});

test("SA14 a cut-off last line in a sub-agent file is tolerated", async (t) => {
  const { server, e } = await sweepEnv(t);
  const main = putMain(e, "conv-a");
  const full = subText(e, "conv-a", "a1", 3);
  putSub(e, "conv-a", "a1", 3, { text: full.slice(0, full.length - 25) });
  await hook(e, main);
  assertAll(server);
  assert.equal(row(convOf(server, "conv-a"), "sub").requests, 2);
});

test("SA15 a sub-agent that ran in another folder does not change the Project", async (t) => {
  const { server, e } = await sweepEnv(t);
  const main = putMain(e, "conv-a");
  putSub(e, "conv-a", "a1", 2, { text: makeSubAgentTranscript({ parentId: "conv-a", agentId: "a1", cwd: path.join(e.root, "work", "worktree-x"), requests: reqs(2, "s") }) });
  await hook(e, main);
  assertAll(server);
  const c = convOf(server, "conv-a");
  assert.equal(c.project, "p1");
  assert.equal(row(c, "sub").requests, 2);
});

test("SA16 a sub-agent file whose entries say isSidechain false is still sub-agent work", async (t) => {
  const { server, e } = await sweepEnv(t);
  const main = putMain(e, "conv-a");
  putSub(e, "conv-a", "a1", 2, { text: subText(e, "conv-a", "a1", 2, { isSidechain: false }) });
  await hook(e, main);
  assertAll(server);
  const c = convOf(server, "conv-a");
  assert.equal(row(c, "sub", SONNET).requests, 2);
  assert.equal(row(c, "main", SONNET), undefined);
});

test("SA17 a big sweep read happens only as the first read of an early run", async (t) => {
  const make = async () => {
    const { server, e } = await sweepEnv(t);
    const x = putMain(e, "conv-x", { n: 1 });
    const a = putMain(e, "conv-a");
    const s = putSub(e, "conv-a", "a1", 3);
    const cap = String(fs.statSync(a).size + 1); // below the main plus sub-agent bytes
    return { server, e, x, cap, total: fs.statSync(a).size + fs.statSync(s).size };
  };
  // (a) First read of an early run: read in spite of the cap.
  {
    const { server, e, x, cap } = await make();
    await runHookFor({ ...e, env: { ...e.env, CLAUDE_USAGE_REPORTER_TEST_HOOK_READ_MAX_BYTES: cap } }, { transcript: x, cwd: cwdOf(e) });
    assert.deepEqual(postedIds(server), [["conv-x"], ["conv-a"]]);
    assert.equal(row(convOf(server, "conv-a"), "sub").requests, 3);
  }
  // (b) Started late: left for a later run, nothing changes in the state.
  {
    const { server, e, x, cap } = await make();
    const env = { ...e.env, CLAUDE_USAGE_REPORTER_TEST_HOOK_READ_MAX_BYTES: cap, CLAUDE_USAGE_REPORTER_TEST_HOOK_BIG_READ_START_MS: "1" };
    await runHookFor({ ...e, env }, { transcript: x, cwd: cwdOf(e) });
    assert.deepEqual(postedIds(server), [["conv-x"]]);
    assert.equal(readState(e).files[F]["conv-a"], undefined);
    assert.match(readLog(e.env), /1 changed transcripts left for the next run/);
    // (c) Backfill still sends it.
    const b = await runReporter(["backfill", "--since", "2026-03-01"], { env });
    assert.equal(b.code, 0);
    assert.deepEqual(postedIds(server), [["conv-x"], ["conv-a"]]);
  }
});

test("SA18 a transcript outside the projects folder: the Conversation id given is the parent of its sub-agents", async (t) => {
  const { e } = await sweepEnv(t);
  const dir = path.join(e.root, "transcripts");
  fs.mkdirSync(path.join(dir, "other", "subagents"), { recursive: true });
  const file = path.join(dir, "other.jsonl");
  fs.writeFileSync(file, mainText(e, "conv-a"));
  fs.writeFileSync(path.join(dir, "other", "subagents", "agent-a1.jsonl"), subText(e, "conv-a", "a1", 4));
  const d = await dry(e, file, "conv-a");
  assert.equal(row(d.conv, "sub", SONNET).requests, 4);
  assert.doesNotMatch(d.stderr, /copied from an earlier Conversation/);
});

// Makes a file unreadable for the current user; returns the restore function, or null when that is not possible here.
function denyRead(file) {
  const user = os.userInfo().username;
  const win = process.platform === "win32";
  try {
    if (win) execFileSync("icacls", [file, "/deny", `${user}:(R)`], { stdio: "ignore" });
    else fs.chmodSync(file, 0);
  } catch { return null; }
  const restore = () => {
    try {
      if (win) execFileSync("icacls", [file, "/remove:d", user], { stdio: "ignore" });
      else fs.chmodSync(file, 0o644);
    } catch { /* nothing more to do */ }
  };
  try { fs.readFileSync(file); } catch { return restore; }
  restore();
  return null;
}

test("SA19 a sub-agent file that cannot be read keeps its Conversation from being sent in part", async (t) => {
  const { server, e } = await sweepEnv(t);
  const x = putMain(e, "conv-x", { n: 1 });
  const a = putMain(e, "conv-a");
  const sub = putSub(e, "conv-a", "a1", 3);
  const restore = denyRead(sub);
  if (!restore) { t.skip("cannot make a file unreadable here"); return; }
  try {
    // A sweep (hook run for another Conversation): not sent, no state for it.
    await hook(e, x);
    assert.deepEqual(postedIds(server), [["conv-x"]]);
    assert.equal(readState(e).files[F]["conv-a"], undefined);
    // As the current Conversation.
    await hook(e, a);
    assert.deepEqual(postedIds(server), [["conv-x"]]);
    assert.match(readLog(e.env), /skipped: transcript not readable/);
    // Backfill.
    const b = await runReporter(["backfill", "--since", "2026-03-01"], { env: e.env });
    assert.equal(b.code, 0);
    assert.deepEqual(postedIds(server), [["conv-x"]]);
    assert.match(b.stdout + b.stderr, /1 could not be read/);
    assert.equal(readState(e).files[F]["conv-a"], undefined);
  } finally { restore(); }
  await hook(e, x);
  assert.deepEqual(postedIds(server), [["conv-x"], ["conv-a"]]);
  assert.equal(row(convOf(server, "conv-a"), "sub").requests, 3);
});

test("SA20 links are never followed: a linked folder in subagents, or in place of it", async (t) => {
  const { server, e } = await sweepEnv(t);
  const main = putMain(e, "conv-a");
  putSub(e, "conv-a", "a1", 3);
  const outside = path.join(e.root, "linked-folder");
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, "agent-z9.jsonl"), subText(e, "conv-a", "z9", 5));
  const type = process.platform === "win32" ? "junction" : "dir";
  try { fs.symlinkSync(outside, path.join(e.claudeDir, "projects", F, "conv-a", "subagents", "wf"), type); } catch { t.skip("cannot create a link here"); return; }
  await hook(e, main);
  assertAll(server);
  assert.equal(row(convOf(server, "conv-a"), "sub").requests, 3);

  // A link in place of the subagents folder: the main-only report, no warning.
  const second = await sweepEnv(t);
  const main2 = putMain(second.e, "conv-b");
  const dir = path.join(second.e.claudeDir, "projects", F, "conv-b");
  fs.mkdirSync(dir, { recursive: true });
  try { fs.symlinkSync(outside, path.join(dir, "subagents"), type); } catch { t.skip("cannot create a link here"); return; }
  fs.writeFileSync(path.join(outside, "agent-z8.jsonl"), subText(second.e, "conv-b", "z8", 5));
  await hook(second.e, main2);
  assertAll(second.server);
  const c = convOf(second.server, "conv-b");
  assert.equal(row(c, "sub"), undefined);
  assert.equal(row(c, "main").requests, 2);
  assert.doesNotMatch(readLog(second.e.env), /warn/);
});

// Makes a folder impossible to list for the current user; returns the restore function, or null when that is not possible here.
function denyList(dir) {
  const user = os.userInfo().username;
  const win = process.platform === "win32";
  try {
    if (win) execFileSync("icacls", [dir, "/deny", `${user}:(RD)`], { stdio: "ignore" });
    else fs.chmodSync(dir, 0);
  } catch { return null; }
  const restore = () => {
    try {
      if (win) execFileSync("icacls", [dir, "/remove:d", user], { stdio: "ignore" });
      else fs.chmodSync(dir, 0o755);
    } catch { /* nothing more to do */ }
  };
  try { fs.readdirSync(dir); } catch { return restore; }
  restore();
  return null;
}

test("SA21 a subagents folder that cannot be listed never looks up to date, in any path", async (t) => {
  const { server, e } = await sweepEnv(t);
  const x = putMain(e, "conv-x", { n: 1 });
  const a = putMain(e, "conv-a");
  await hook(e, x); // reports conv-x, and conv-a in the sweep, with its main-only signature
  assert.deepEqual(postedIds(server), [["conv-x"], ["conv-a"]]);
  const before = readState(e).files[F]["conv-a"];
  putSub(e, "conv-a", "a1", 3); // the main file is unchanged
  const dir = path.join(e.claudeDir, "projects", F, "conv-a", "subagents");
  const restore = denyList(dir);
  if (!restore) { t.skip("cannot make a folder unlistable here"); return; }
  try {
    // As the current Conversation: not counted as up to date, nothing sent, the warning logged.
    await hook(e, a);
    assert.deepEqual(postedIds(server), [["conv-x"], ["conv-a"]]);
    assert.match(readLog(e.env), /skipped: transcript not readable/);
    // Dry run: its own message, exit 1, nothing printed as a body.
    const d = await runReporter(["--dry-run", "--transcript", a, "--session-id", "conv-a", "--cwd", cwdOf(e)], { env: e.env });
    assert.equal(d.code, 1);
    assert.match(d.stderr, /Sub-agent transcripts of this Conversation could not be read; nothing would be sent\./);
    assert.equal(d.stdout.trim(), "");
    // Backfill: could not be read, not already reported.
    const b = await runReporter(["backfill", "--since", "2026-03-01", "--dry-run"], { env: e.env });
    assert.match(b.stdout + b.stderr, /1 could not be read/);
    // Sweep: left over, state untouched.
    await hook(e, x);
    assert.equal(postedIds(server).filter((p) => p.includes("conv-a")).length, 1);
    assert.equal(readState(e).files[F]["conv-a"], before);
  } finally { restore(); }
  await hook(e, x);
  const last = postedIds(server).at(-1);
  assert.deepEqual(last, ["conv-a"]);
  assert.equal(row(convOf(server, "conv-a"), "sub").requests, 3);
});
