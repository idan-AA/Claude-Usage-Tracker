// What the Reporter posts for a hand-made transcript: counting, days, models, Accounts, Project, Machine, dry run.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SAMPLES, TEST_KEY, makeEnv, useSample, startServer, runReporter, hookInput, assertPost, runHook } from "./helpers.mjs";

const cleanName = (s) => (String(s).replace(/[\u0000-\u001f\u007f]/g, "") || "unknown").slice(0, 200);

function row(day, model, agent, n, extra = {}) {
  return { day, model, agent, requests: n, input: n, cache_write: 0, cache_write_1h: 0, cache_read: 0, output: 10 * n, max_context: 1, tool_calls: 0, tool_errors: 0, ...extra };
}

function r1Body(machine = cleanName(os.hostname())) {
  return {
    action: "ingest",
    conversations: [{
      id: "conv-1", email: "first@example.test", project: "sample-project", machine, version: "2.1.3",
      rows: [{
        day: "2026-03-14", model: "claude-opus-5-5", agent: "main", requests: 3, input: 35, cache_write: 300, cache_write_1h: 0, cache_read: 3300, output: 150,
        max_context: 1405, tool_calls: 3, tool_errors: 1, first_at: "2026-03-14T10:00:00.000Z", last_at: "2026-03-14T10:02:00.000Z",
      }],
    }],
  };
}

test("R1 counts each model request once and posts the cumulative totals", async (t) => {
  const { server, r } = await runHook(t, { sample: "counting.jsonl" });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, "");
  assert.equal(r.stderr, "");
  assert.equal(server.requests.length, 1);
  assertPost(server.requests[0]);
  assert.deepEqual(server.requests[0].body, r1Body());
});

test("R1b reports how many cache writes went to the 1-hour cache, counted once per request", async (t) => {
  const split = (text) => text.split("\n").map((l) => (l.includes('"requestId":"req_A1"')
    ? l.replace('"cache_creation_input_tokens":100', '"cache_creation_input_tokens":100,"cache_creation":{"ephemeral_5m_input_tokens":30,"ephemeral_1h_input_tokens":70}')
    : l)).join("\n");
  const { server } = await runHook(t, { sample: "counting.jsonl", edit: split });
  assertPost(server.requests[0]);
  const want = r1Body();
  want.conversations[0].rows[0].cache_write_1h = 70;
  assert.deepEqual(server.requests[0].body, want);
});

test("R2 splits by UTC day and model", async (t) => {
  const { server } = await runHook(t, { sample: "midnight-models.jsonl", accountFile: "claude-oauth-only.json" });
  assert.equal(server.requests.length, 1);
  assertPost(server.requests[0]);
  const rows = server.requests[0].body.conversations[0].rows;
  const O = "claude-opus-5-5", S = "claude-sonnet-5-5";
  assert.deepEqual(rows, [
    { ...row("2026-03-14", O, "main", 1), first_at: "2026-03-14T23:50:00.000Z", last_at: "2026-03-14T23:50:00.000Z" },
    { ...row("2026-03-14", S, "main", 2), tool_calls: 1, tool_errors: 1, first_at: "2026-03-14T23:58:00.000Z", last_at: "2026-03-14T23:59:59.900Z" },
    { ...row("2026-03-15", O, "main", 1), first_at: "2026-03-15T00:10:00.000Z", last_at: "2026-03-15T00:10:00.000Z" },
    { ...row("2026-03-15", S, "main", 1), first_at: "2026-03-15T00:05:00.000Z", last_at: "2026-03-15T00:05:00.000Z" },
  ]);
});

test("R3a Account per request from session-owner and knownAccounts", async (t) => {
  const { server } = await runHook(t, { sample: "accounts.jsonl" });
  assertPost(server.requests[0]);
  const c = server.requests[0].body.conversations[0];
  assert.equal(c.email, "second@example.test");
  assert.equal(c.rows.length, 2);
  assert.equal(c.rows[0].day, "2026-03-14");
  assert.equal(c.rows[0].email, "first@example.test");
  assert.equal(c.rows[1].day, "2026-03-15");
  assert.equal("email" in c.rows[1], false);
});

test("R3b Account falls back to the signed-in email when knownAccounts has no match", async (t) => {
  const { server } = await runHook(t, { sample: "accounts.jsonl", accountFile: "claude-oauth-only.json" });
  assertPost(server.requests[0]);
  const c = server.requests[0].body.conversations[0];
  assert.equal(c.email, "signed-in@example.test");
  for (const r of c.rows) assert.equal("email" in r, false);
});

test("R3c a transcript without session-owner uses the signed-in email", async (t) => {
  const { server } = await runHook(t, {
    sample: "counting.jsonl",
    edit: (txt) => txt.split("\n").filter((l) => !l.includes('"type":"session-owner"')).join("\n"),
  });
  assertPost(server.requests[0]);
  assert.equal(server.requests[0].body.conversations[0].email, "signed-in@example.test");
});

test("R3d a request whose recorded Account is unknown is not charged to the signed-in Account", async (t) => {
  // Signed in as acc-9; the transcript ran on acc-1 (email unknown) and then acc-2 (known).
  const { server, log } = await runHook(t, { sample: "accounts.jsonl", accountFile: "claude-other-signed-in.json" });
  assert.equal(server.requests.length, 1);
  assertPost(server.requests[0]);
  const c = server.requests[0].body.conversations[0];
  assert.equal(c.email, "second@example.test");
  assert.deepEqual(c.rows.map((r) => [r.day, r.requests, "email" in r]), [["2026-03-15", 1, false]]);
  assert.ok(log.includes("2 requests skipped (their Account's email is not known"), log);
});

test("R3e a transcript only on an unknown Account sends nothing", async (t) => {
  const { server, log } = await runHook(t, { sample: "counting.jsonl", accountFile: "claude-other-signed-in.json" });
  assert.equal(server.requests.length, 0);
  assert.ok(log.includes("no Account email found"), log);
});

test("R1b a request counts once when its entries are interleaved or carry only the message id", async (t) => {
  const { server } = await runHook(t, { sample: "interleaved.jsonl" });
  assert.equal(server.requests.length, 1);
  assertPost(server.requests[0]);
  assert.deepEqual(server.requests[0].body.conversations[0].rows, [{
    day: "2026-03-14", model: "claude-opus-5-5", agent: "main", requests: 4, input: 36, cache_write: 0, cache_write_1h: 0, cache_read: 0, output: 110,
    max_context: 20, tool_calls: 1, tool_errors: 0, first_at: "2026-03-14T10:00:00.000Z", last_at: "2026-03-14T10:00:20.000Z",
  }]);
});

// Project: a folder name only, from the first cwd in the transcript.
async function projectTest(t, setup, hookCwdFn) {
  // Build the folders in a temp root first, then run with the cwd they give.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "reporter-proj-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cwd = setup(root);
  const { server } = await runHook(t, { sample: "counting.jsonl", cwd, hookCwd: hookCwdFn ? hookCwdFn(root) : undefined });
  assert.equal(server.requests.length, 1);
  assertPost(server.requests[0]);
  const project = server.requests[0].body.conversations[0].project;
  assert.ok(!/[\\/]/.test(project), "project has a separator: " + project);
  assert.ok(!project.includes("reporter-proj-"), "project holds the temp root");
  return project;
}

test("R4a Project is the git repository folder name", async (t) => {
  const project = await projectTest(t, (root) => {
    fs.mkdirSync(path.join(root, "repos", "plain-repo", ".git"), { recursive: true });
    return path.join(root, "repos", "plain-repo", "src", "deep");
  });
  assert.equal(project, "plain-repo");
});

test("R4b Project of a linked worktree is the main repository folder name", async (t) => {
  const project = await projectTest(t, (root) => {
    const main = path.join(root, "repos", "main-repo", ".git");
    fs.mkdirSync(path.join(main, "worktrees", "wt1"), { recursive: true });
    fs.writeFileSync(path.join(main, "worktrees", "wt1", "commondir"), "../..\n");
    fs.mkdirSync(path.join(root, "repos", "wt-checkout", "sub"), { recursive: true });
    fs.writeFileSync(path.join(root, "repos", "wt-checkout", ".git"), "gitdir: " + path.join(main, "worktrees", "wt1") + "\n");
    return path.join(root, "repos", "wt-checkout", "sub");
  });
  assert.equal(project, "main-repo");
});

test("R4c Project outside a repository is the folder's own name", async (t) => {
  const project = await projectTest(t, (root) => path.join(root, "loose", "folder-x"));
  assert.equal(project, "folder-x");
});

test("R4d Project of a filesystem root is root", async (t) => {
  const { server } = await runHook(t, { sample: "counting.jsonl", cwd: path.parse(os.tmpdir()).root });
  assertPost(server.requests[0]);
  assert.equal(server.requests[0].body.conversations[0].project, "root");
});

test("R4e the transcript's own cwd wins over the hook cwd", async (t) => {
  const project = await projectTest(t, (root) => path.join(root, "loose", "folder-x"), (root) => path.join(root, "elsewhere", "other-name"));
  assert.equal(project, "folder-x");
});

test("R5a Machine is the hostname when config has none", async (t) => {
  const { server } = await runHook(t, { sample: "counting.jsonl" });
  assert.equal(server.requests[0].body.conversations[0].machine, cleanName(os.hostname()));
});

test("R5b Machine from config", async (t) => {
  const { server } = await runHook(t, { sample: "counting.jsonl", machine: "studio-pc" });
  assert.equal(server.requests[0].body.conversations[0].machine, "studio-pc");
});

test("R6a dry run prints the exact payload and sends nothing", async (t) => {
  const e = makeEnv();
  const server = await startServer("ok");
  const e2 = makeEnv({ config: { endpoint: server.url, key: TEST_KEY } });
  t.after(async () => { await server.close(); e.cleanup(); e2.cleanup(); });
  for (const env of [e, e2]) {
    const p = useSample("counting.jsonl", path.join(env.root, "transcripts"), { CWD: path.join(env.root, "work", "sample-project") });
    const r = await runReporter(["--dry-run", "--transcript", p, "--session-id", "conv-1"], { env: env.env });
    assert.equal(r.code, 0);
    assert.deepEqual(JSON.parse(r.stdout), r1Body());
    assert.ok(r.stdout.startsWith("{\n  "), "two-space indented JSON");
  }
  assert.equal(server.requests.length, 0);
});

test("R6b dry run reads hook input from stdin like a real run", async (t) => {
  const e = makeEnv();
  t.after(() => e.cleanup());
  const cwd = path.join(e.root, "work", "sample-project");
  const p = useSample("counting.jsonl", path.join(e.root, "transcripts"), { CWD: cwd });
  const r = await runReporter(["--dry-run"], { env: e.env, stdin: hookInput({ session_id: "conv-1", transcript_path: p, cwd }) });
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.stdout), r1Body());
});

test("R7 the Conversation id falls back to the transcript file name", async (t) => {
  const { server } = await runHook(t, { sample: "counting.jsonl", sessionId: null, fileName: "abc-123.jsonl" });
  assertPost(server.requests[0]);
  assert.equal(server.requests[0].body.conversations[0].id, "abc-123");
});

test("R8a requests dated out of range are skipped and logged", async (t) => {
  const { server, log } = await runHook(t, { sample: "dates.jsonl" });
  assertPost(server.requests[0]);
  const rows = server.requests[0].body.conversations[0].rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].day, "2026-03-14");
  assert.ok(log.includes("2 requests skipped"), log);
});

test("R8b at most the 500 most recent rows are sent", async (t) => {
  const generate = (cwd) => {
    const lines = [];
    const start = Date.UTC(2025, 0, 1);
    for (let i = 0; i < 501; i++) {
      const at = new Date(start + i * 86400000 + 36000000).toISOString();
      lines.push(JSON.stringify({
        type: "assistant", requestId: "req_" + i, timestamp: at, cwd, version: "2.1.3",
        message: { id: "msg_" + i, model: "claude-opus-5-5", content: [{ type: "text", text: "x" }], usage: { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 1 } },
      }));
    }
    return lines.join("\n") + "\n";
  };
  const { server, log } = await runHook(t, { generate });
  assert.equal(server.requests.length, 1);
  assertPost(server.requests[0]);
  const rows = server.requests[0].body.conversations[0].rows;
  assert.equal(rows.length, 500);
  assert.ok(!rows.some((r) => r.day === "2025-01-01"));
  assert.ok(log.includes("only the 500 most recent sent"), log);
});

test("R11 token figures over the server's limit are capped, so the report is still accepted", async (t) => {
  const generate = (cwd) => [0, 1].map((i) => JSON.stringify({
    type: "assistant", requestId: "req_big_" + i, timestamp: `2026-03-14T10:0${i}:00.000Z`, cwd, version: "2.1.3",
    message: { id: "msg_big_" + i, model: "claude-opus-5-5", content: [{ type: "text", text: "x" }], usage: { input_tokens: 2e12, cache_creation_input_tokens: 6e11, cache_read_input_tokens: 6e11, output_tokens: 6e11 } },
  })).join("\n") + "\n";
  const { server } = await runHook(t, { generate });
  assert.equal(server.requests.length, 1);
  assertPost(server.requests[0]);
  const row = server.requests[0].body.conversations[0].rows[0];
  assert.equal(row.requests, 2);
  for (const k of ["input", "cache_write", "cache_read", "output", "max_context"]) assert.equal(row[k], 1e12, k);
});

test("R9 the version keeps only the allowed characters", async (t) => {
  const { server } = await runHook(t, { sample: "counting.jsonl", edit: (txt) => txt.split('"version":"2.1.3"').join('"version":"2.1.3 (beta)"') });
  assertPost(server.requests[0]);
  assert.equal(server.requests[0].body.conversations[0].version, "2.1.3beta");
});

test("R10 sub-agent work inside the main transcript counts as agent kind sub", async (t) => {
  const { server } = await runHook(t, { sample: "sidechain.jsonl" });
  assertPost(server.requests[0]);
  const rows = server.requests[0].body.conversations[0].rows;
  assert.deepEqual(rows.map((r) => [r.agent, r.requests]), [["main", 1], ["sub", 1]]);
});

test("the samples folder holds only small files", () => {
  for (const f of fs.readdirSync(SAMPLES)) assert.ok(fs.statSync(path.join(SAMPLES, f)).size < 20000, f);
});
