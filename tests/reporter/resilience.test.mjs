// The hook never blocks or fails Claude Code: whatever goes wrong, exit 0, no output, a line in the log.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { closedPortUrl, assertPost, runHook, runReporter, hookInput, startServer, makeEnv, useSample, TEST_KEY } from "./helpers.mjs";

function quiet(r) {
  assert.equal(r.code, 0);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "");
  assert.ok(r.ms < 8000, "took " + r.ms + " ms");
}

test("E1 an unreachable endpoint is logged and the hook still succeeds", async (t) => {
  const { r, log } = await runHook(t, { sample: "counting.jsonl", endpoint: await closedPortUrl() });
  quiet(r);
  assert.ok(log.includes("error posting conv-1:"), log);
  assert.ok(log.includes("ECONNREFUSED"), log);
});

test("E2 an endpoint that never answers times out after 5 s", async (t) => {
  const { r, log } = await runHook(t, { sample: "counting.jsonl", mode: "hang" });
  quiet(r);
  assert.ok(log.includes("timed out after 5 s"), log);
});

test("E3 an endpoint answering 500 is logged", async (t) => {
  const { r, log } = await runHook(t, { sample: "counting.jsonl", mode: 500 });
  quiet(r);
  assert.ok(log.includes("HTTP 500"), log);
});

test("E4 a half-written last line and a garbage line are skipped", async (t) => {
  const { r, server } = await runHook(t, { sample: "truncated.jsonl" });
  quiet(r);
  assert.equal(server.requests.length, 1);
  assertPost(server.requests[0]);
  const rows = server.requests[0].body.conversations[0].rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].requests, 2);
  assert.equal(rows[0].output, 10);
});

test("E5 no Account email means nothing is sent", async (t) => {
  const { r, server, log } = await runHook(t, { sample: "counting.jsonl", accountFile: null });
  quiet(r);
  assert.equal(server.requests.length, 0);
  assert.ok(log.includes("no Account email found"), log);
});

test("E6 no config file means nothing is sent", async (t) => {
  const { r, server, log, e } = await runHook(t, { sample: "counting.jsonl", noConfig: true });
  quiet(r);
  assert.equal(server.requests.length, 0);
  assert.ok(log.includes("no usable config"), log);
  assert.ok(!log.includes(e.root), "log holds a full path: " + log);
});

test("E7 a missing transcript is logged without its path", async (t) => {
  const { r, server, log } = await runHook(t, { sample: "counting.jsonl", transcriptPath: path.join("missing-folder", "secret-folder-name.jsonl") });
  quiet(r);
  assert.equal(server.requests.length, 0);
  assert.ok(log.includes("transcript not readable"), log);
  assert.ok(!log.includes("secret-folder-name"), log);
});

test("E7b a transcript path that is a folder is logged", async (t) => {
  const { r, log, e } = await runHook(t, { sample: "counting.jsonl" });
  quiet(r);
  const r2 = await runReporter([], { env: e.env, stdin: hookInput({ session_id: "conv-1", transcript_path: e.claudeDir, cwd: e.root }) });
  quiet(r2);
  assert.ok(fs.readFileSync(e.logPath, "utf8").includes("transcript not readable"));
});

test("E8 hook input that is not JSON is logged", async (t) => {
  const { r, server, log } = await runHook(t, { sample: "counting.jsonl", stdin: "not json" });
  quiet(r);
  assert.equal(server.requests.length, 0);
  assert.ok(log.includes("hook input is not JSON"), log);
});

test("E9 an oversized log is rotated to reporter.log.old", async (t) => {
  const server = await startServer(500);
  const e = makeEnv({ config: { endpoint: server.url, key: TEST_KEY } });
  t.after(async () => { await server.close(); e.cleanup(); });
  fs.mkdirSync(path.dirname(e.logPath), { recursive: true });
  fs.writeFileSync(e.logPath, "x".repeat(300000));
  const cwd = path.join(e.root, "work", "p");
  const p = useSample("counting.jsonl", path.join(e.root, "transcripts"), { CWD: cwd });
  const r = await runReporter([], { env: e.env, stdin: hookInput({ session_id: "conv-1", transcript_path: p, cwd }) });
  quiet(r);
  assert.equal(fs.statSync(e.logPath + ".old").size, 300000);
  assert.ok(fs.statSync(e.logPath).size < 1000);
});

test("E10 a successful send is logged", async (t) => {
  const { r, log } = await runHook(t, { sample: "counting.jsonl" });
  quiet(r);
  assert.ok(log.includes("info sent conv-1: 1 rows"), log);
});
