// A request copied into a resumed or forked Conversation's file is counted only where it was made.
import test from "node:test";
import assert from "node:assert/strict";
import { runHook, runReporter, assertPost } from "./helpers.mjs";

const rowOf = (c, day) => c.rows.find((r) => r.day === day);
const sumRequests = (...bodies) => bodies.reduce((n, b) => n + b.conversations[0].rows.reduce((m, r) => m + r.requests, 0), 0);

const RESUMED_ROW = {
  day: "2026-03-12", model: "claude-opus-5-5", agent: "main", requests: 2, input: 11, cache_write: 0, cache_write_1h: 0, cache_read: 0, output: 110,
  max_context: 6, tool_calls: 1, tool_errors: 0, first_at: "2026-03-12T14:00:00.000Z", last_at: "2026-03-12T14:05:00.000Z",
};
const ORIGINAL_ROW = {
  day: "2026-03-10", model: "claude-opus-5-5", agent: "main", requests: 3, input: 9, cache_write: 0, cache_write_1h: 0, cache_read: 0, output: 90,
  max_context: 4, tool_calls: 1, tool_errors: 1, first_at: "2026-03-10T09:00:00.000Z", last_at: "2026-03-10T09:10:00.000Z",
};

async function postedBody(t, o) {
  const { server, log, r } = await runHook(t, o);
  assert.equal(r.code, 0);
  assert.equal(server.requests.length, 1);
  assertPost(server.requests[0]);
  return { body: server.requests[0].body, log };
}

test("D1 a resumed Conversation's file counts only its own requests", async (t) => {
  const { body } = await postedBody(t, { sample: "copy-resumed.jsonl" });
  assert.deepEqual(body.conversations[0].rows, [RESUMED_ROW]);
});

test("D2 the original file counts its requests; original plus resumed is 5, not 7", async (t) => {
  const { body: orig } = await postedBody(t, { sample: "copy-original.jsonl", sessionId: "conv-orig" });
  assert.deepEqual(orig.conversations[0].rows, [ORIGINAL_ROW]);
  const { body: res } = await postedBody(t, { sample: "copy-resumed.jsonl", sessionId: "conv-copy" });
  assert.equal(sumRequests(orig, res), 5);
});

test("D3 dry run leaves the copies out and says so on stderr", async (t) => {
  const { server, e, transcript } = await runHook(t, { sample: "copy-resumed.jsonl" });
  const r = await runReporter(["--dry-run", "--transcript", transcript, "--session-id", "conv-1"], { env: e.env });
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.stdout), server.requests[0].body);
  assert.match(r.stderr, /2 requests were copied from an earlier Conversation/);
});

test("D4 a copy with only forkedFrom is still left out; one with neither marker is counted", async (t) => {
  const { body } = await postedBody(t, { sample: "copy-resumed.jsonl", edit: (txt) => txt.split('"requestSessionId":"conv-orig",').join("") });
  const c = body.conversations[0];
  assert.equal(c.rows.length, 2);
  const early = rowOf(c, "2026-03-10");
  assert.equal(early.requests, 1);
  assert.equal(early.input, 3);
  assert.equal(early.output, 30);
  assert.deepEqual(rowOf(c, "2026-03-12"), RESUMED_ROW);
});

test("D5 markers naming the file's own Conversation are not copies", async (t) => {
  const { body } = await postedBody(t, { sample: "copy-resumed.jsonl", edit: (txt) => txt.split("conv-orig").join("conv-copy") });
  const c = body.conversations[0];
  assert.equal(c.rows.length, 2);
  const early = rowOf(c, "2026-03-10");
  assert.equal(early.requests, 2);
  assert.equal(early.tool_calls, 1);
  assert.equal(early.tool_errors, 1);
  assert.deepEqual(rowOf(c, "2026-03-12"), RESUMED_ROW);
});

test("D6 no markers and no sessionId anywhere: nothing is taken for a copy", async (t) => {
  const strip = (txt) => txt.split("\n").map((l) => {
    if (!l.trim()) return l;
    const o = JSON.parse(l);
    delete o.requestSessionId; delete o.forkedFrom; delete o.sessionId;
    return JSON.stringify(o);
  }).join("\n");
  const { body } = await postedBody(t, { sample: "counting.jsonl", edit: strip });
  const c = body.conversations[0];
  assert.equal(c.rows.length, 1);
  assert.equal(c.rows[0].requests, 3);
  assert.equal(c.rows[0].tool_calls, 3);
  assert.equal(c.rows[0].tool_errors, 1);
});
