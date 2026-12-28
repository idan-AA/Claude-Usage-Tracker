// Only the allow-listed fields leave the Machine. The marker sample plants text in every place that must stay private.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { TEST_KEY, makeEnv, useSample, runReporter, assertPost, runHook } from "./helpers.mjs";

const CONV_KEYS = ["email", "id", "machine", "project", "rows", "version"];
const ROW_KEYS = ["agent", "cache_read", "cache_write", "cache_write_1h", "day", "first_at", "input", "last_at", "max_context", "model", "output", "requests", "tool_calls", "tool_errors"];
const MARKER = "ZZMARKER7731";
const CWD_PARTS = [MARKER + "-parent", "secret-project"];

test("P1 the posted body holds only allow-listed fields and no marker", async (t) => {
  const { server, e, log } = await runHook(t, { sample: "privacy.jsonl", cwdRel: CWD_PARTS });
  assert.equal(server.requests.length, 1);
  assertPost(server.requests[0]);
  const req = server.requests[0];
  const paths = [path.join(e.root, CWD_PARTS[0]), e.root];
  // Also the JSON-escaped form, so a Windows path (backslashes doubled in JSON) is really looked for.
  for (const bad of [MARKER, "98.7654", "costUSD", ...paths, ...paths.map((p) => JSON.stringify(p).slice(1, -1)), TEST_KEY]) {
    assert.ok(!req.raw.includes(bad), "body contains " + bad);
  }
  const c = req.body.conversations[0];
  assert.equal(c.project, "secret-project");
  assert.deepEqual(Object.keys(req.body).sort(), ["action", "conversations"]);
  assert.deepEqual(Object.keys(c).sort(), CONV_KEYS);
  for (const r of c.rows) {
    const keys = Object.keys(r).filter((k) => k !== "email").sort();
    assert.deepEqual(keys, ROW_KEYS);
  }
  for (const bad of [MARKER, TEST_KEY, "98.7654"]) assert.ok(!log.includes(bad), "log contains " + bad);
});

test("P2 a dry run prints no marker and no temp folder path", async (t) => {
  const e = makeEnv();
  t.after(() => e.cleanup());
  const cwd = path.join(e.root, ...CWD_PARTS);
  const p = useSample("privacy.jsonl", path.join(e.root, "transcripts"), { CWD: cwd });
  const r = await runReporter(["--dry-run", "--transcript", p, "--session-id", "conv-1"], { env: e.env });
  assert.equal(r.code, 0);
  for (const out of [r.stdout, r.stderr]) {
    assert.ok(!out.includes(MARKER), "output contains the marker");
    assert.ok(!out.includes(e.root), "output contains the temp root");
  }
  assert.equal(JSON.parse(r.stdout).conversations[0].project, "secret-project");
});
