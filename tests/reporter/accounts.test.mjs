// Requests in a transcript that records no Account are charged to the signed-in Account only from the install time on.
import test from "node:test";
import assert from "node:assert/strict";
import { startServer, makeEnv, useSample, runReporter, hookInput, assertPost, runHook, readLog, TEST_KEY, SAMPLES, sweepEnv, makeTranscript, putTranscript, setAge, readState, runHookFor, postedIds } from "./helpers.mjs";
import fs from "node:fs";
import path from "node:path";

const noOwner = (txt) => txt.split("\n").filter((l) => !l.includes('"type":"session-owner"')).join("\n");
const A1_AT = "2026-03-14T10:01:00.000Z";
const A1_ROW = {
  day: "2026-03-14", model: "claude-opus-5-5", agent: "main", requests: 2, input: 25, cache_write: 200, cache_read: 2300, output: 100,
  max_context: 1405, tool_calls: 2, tool_errors: 0, first_at: "2026-03-14T10:01:00.000Z", last_at: "2026-03-14T10:02:00.000Z",
};

async function posted(t, o) {
  const { server, log } = await runHook(t, { sample: "counting.jsonl", edit: noOwner, ...o });
  return { server, log };
}

test("A1 only requests at or after the install time are charged to the signed-in Account", async (t) => {
  const { server, log } = await posted(t, { installedAt: A1_AT });
  assert.equal(server.requests.length, 1);
  assertPost(server.requests[0]);
  const c = server.requests[0].body.conversations[0];
  assert.equal(c.email, "signed-in@example.test");
  assert.deepEqual(c.rows, [A1_ROW]);
  assert.match(log, /1 requests skipped \(no Account recorded and made before the Reporter was installed\)/);
});

test("A2 an install time before every request charges all of them", async (t) => {
  const { server } = await posted(t, { installedAt: "2026-03-01T00:00:00.000Z" });
  assertPost(server.requests[0]);
  const c = server.requests[0].body.conversations[0];
  assert.equal(c.email, "signed-in@example.test");
  assert.equal(c.rows[0].requests, 3);
});

test("A3 an install time that does not parse keeps the old behaviour", async (t) => {
  const { server } = await posted(t, { installedAt: "soon" });
  assertPost(server.requests[0]);
  const c = server.requests[0].body.conversations[0];
  assert.equal(c.email, "signed-in@example.test");
  assert.equal(c.rows[0].requests, 3);
});

test("A4 an install time after every request sends nothing", async (t) => {
  const { server, log } = await posted(t, { installedAt: "2026-03-14T11:00:00.000Z" });
  assert.equal(server.requests.length, 0);
  assert.match(log, /3 requests skipped \(no Account recorded and made before the Reporter was installed\)/);
  assert.doesNotMatch(log, /no Account email found/);
});

test("A5 recorded Accounts are never touched by the install time", async (t) => {
  const { server } = await runHook(t, { sample: "accounts.jsonl", installedAt: "2026-04-01T00:00:00.000Z" });
  const { server: ref } = await runHook(t, { sample: "accounts.jsonl" });
  assert.equal(server.requests.length, 1);
  assertPost(server.requests[0]);
  assert.deepEqual(server.requests[0].body, ref.requests[0].body);
});

test("A6 a dry run applies the install time from the config and sends nothing", async (t) => {
  const server = await startServer("ok");
  const e = makeEnv({ config: { endpoint: server.url, key: TEST_KEY, installedAt: A1_AT } });
  t.after(async () => { await server.close(); e.cleanup(); });
  const file = useSample("counting.jsonl", path.join(e.root, "transcripts"), { CWD: path.join(e.root, "work", "sample-project") });
  fs.writeFileSync(file, noOwner(fs.readFileSync(file, "utf8")));
  const r = await runReporter(["--dry-run", "--transcript", file, "--session-id", "conv-1"], { env: e.env });
  assert.equal(r.code, 0);
  const body = JSON.parse(r.stdout);
  assertPost({ method: "POST", headers: { "content-type": "application/json", "x-dashboard-key": TEST_KEY }, body });
  assert.equal(body.conversations[0].email, "signed-in@example.test");
  assert.deepEqual(body.conversations[0].rows, [A1_ROW]);
  assert.equal(server.requests.length, 0);
});

test("A7 no account file: nothing is sent and both Conversations are marked :e0; once the file exists the next run sends both", async (t) => {
  const { server, e } = await sweepEnv(t, { accountFile: null });
  const cwd = path.join(e.root, "work", "p1");
  const mk = (id) => makeTranscript({ sessionId: id, cwd, requests: [{ id: id + "-1", at: "2026-03-10T09:00:00.000Z" }] });
  const cur = putTranscript(e, { id: "conv-cur", text: mk("conv-cur"), ageMs: 700000 });
  putTranscript(e, { id: "conv-swept", folder: "C--work-two", text: mk("conv-swept"), ageMs: 600000 });
  await runHookFor(e, { transcript: cur, cwd });
  assert.equal(server.requests.length, 0);
  const st = readState(e);
  assert.match(st.files["C--work-sample-project"]["conv-cur"], /^\d+:\d+:e0$/);
  assert.match(st.files["C--work-two"]["conv-swept"], /^\d+:\d+:e0$/);
  // Still no account file: the marks hold, nothing is read again.
  await runHookFor(e, { transcript: cur, cwd });
  assert.equal(server.requests.length, 0);
  // The account file appears (its time is not 0): both are sent at the next run.
  fs.copyFileSync(path.join(SAMPLES, "claude.json"), path.join(e.claudeDir, ".claude.json"));
  await runHookFor(e, { transcript: cur, cwd });
  assert.deepEqual(postedIds(server), [["conv-cur"], ["conv-swept"]]);
  for (const q of server.requests) assertPost(q);
  assert.doesNotMatch(readState(e).files["C--work-sample-project"]["conv-cur"], /:e/);
  // Settled: another run sends nothing more.
  await runHookFor(e, { transcript: cur, cwd });
  assert.equal(server.requests.length, 2);
});

test("A10 the :e retry follows the content of the account settings, not the file time", async (t) => {
  const { server, e } = await sweepEnv(t);
  const cwd = path.join(e.root, "work", "p1");
  const text = makeTranscript({ sessionId: "conv-cur", cwd, owner: "acc-9", requests: [{ id: "r1", at: "2026-03-10T09:00:00.000Z" }] });
  const cur = putTranscript(e, { id: "conv-cur", text, ageMs: 700000 });
  await runHookFor(e, { transcript: cur, cwd });
  assert.equal(server.requests.length, 0);
  const before = readState(e).files["C--work-sample-project"]["conv-cur"];
  assert.match(before, /^\d+:\d+:e\d+$/);
  const logBefore = readLog(e.env);
  assert.match(logBefore, /no Account email found/);
  // The same content written again with another layout and a newer time: nothing is read or logged again.
  const accountPath = path.join(e.claudeDir, ".claude.json");
  const parsed = JSON.parse(fs.readFileSync(accountPath, "utf8"));
  fs.writeFileSync(accountPath, JSON.stringify(parsed));
  const later = new Date(Date.now() + 60000);
  fs.utimesSync(accountPath, later, later);
  await runHookFor(e, { transcript: cur, cwd });
  assert.equal(server.requests.length, 0);
  assert.equal(readState(e).files["C--work-sample-project"]["conv-cur"], before);
  assert.equal(readLog(e.env), logBefore);
  // The Account becomes known: the next run sends it.
  parsed.knownAccounts["acc-9"] = { emailAddress: "ninth@example.test" };
  fs.writeFileSync(accountPath, JSON.stringify(parsed));
  await runHookFor(e, { transcript: cur, cwd });
  assert.deepEqual(postedIds(server), [["conv-cur"]]);
  assert.equal(server.requests[0].body.conversations[0].email, "ninth@example.test");
  assert.doesNotMatch(readState(e).files["C--work-sample-project"]["conv-cur"], /:e/);
});

test("A11 requests cut off by the install time make a plainly done Conversation, not an :e one", async (t) => {
  const { server, e } = await sweepEnv(t);
  const cwd = path.join(e.root, "work", "p1");
  const text = makeTranscript({ sessionId: "conv-cur", cwd, owner: null, requests: [{ id: "r1", at: "2026-03-10T09:00:00.000Z" }] });
  const cur = putTranscript(e, { id: "conv-cur", text, ageMs: 700000 });
  await runHookFor(e, { transcript: cur, cwd });
  assert.equal(server.requests.length, 0);
  assert.match(readState(e).files["C--work-sample-project"]["conv-cur"], /^\d+:\d+$/);
  const log = readLog(e.env);
  assert.match(log, /1 requests skipped \(no Account recorded and made before the Reporter was installed\)/);
  assert.doesNotMatch(log, /no Account email found/);
  // Signing in or changing the account settings never makes it sendable: nothing is read or logged again.
  const accountPath = path.join(e.claudeDir, ".claude.json");
  const parsed = JSON.parse(fs.readFileSync(accountPath, "utf8"));
  parsed.knownAccounts["acc-9"] = { emailAddress: "ninth@example.test" };
  fs.writeFileSync(accountPath, JSON.stringify(parsed));
  await runHookFor(e, { transcript: cur, cwd });
  assert.equal(server.requests.length, 0);
  assert.equal(readLog(e.env), log);
});
