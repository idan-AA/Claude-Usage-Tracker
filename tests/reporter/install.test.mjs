// Tests for `install`. Every case works only inside a temp root made by makeEnv; the real Claude folder is never touched.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { SCRIPT, TEST_KEY, makeEnv, useSample, startServer, closedPortUrl, runReporter, hookInput, assertPost } from "./helpers.mjs";

const START_SETTINGS = {
  model: "opus",
  permissions: { allow: ["Bash(ls:*)"] },
  hooks: {
    PreToolUse: [{ matcher: "Bash", hooks: [{ type: "command", command: "echo pre" }] }],
    Stop: [{ hooks: [{ type: "command", command: "echo stop" }] }],
  },
};

const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const settingsFile = (e) => path.join(e.claudeDir, "settings.json");
const reporterFolder = (e) => path.join(e.claudeDir, "usage-reporter");
const toSlash = (p) => p.split(path.sep).join("/");

async function setup(t, { mode = "ok", settings = START_SETTINGS, config = null } = {}) {
  const server = await startServer(mode);
  const e = makeEnv({ settings, config });
  t.after(async () => { await server.close(); e.cleanup(); });
  return { server, e };
}

const installArgs = (url, extra = []) => ["install", "--endpoint", url, "--key", TEST_KEY, ...extra];

test("I1 install adds both hooks, config, copy and backup without disturbing other settings", async (t) => {
  const { server, e } = await setup(t);
  const original = fs.readFileSync(settingsFile(e), "utf8");
  const startedAt = Date.now();
  const r = await runReporter(installArgs(server.url), { env: e.env });
  const endedAt = Date.now();
  assert.equal(r.code, 0, r.stderr);
  assert.equal(server.requests.length, 1);
  assert.deepEqual(server.requests[0].body, { action: "ingest", conversations: [] });
  assert.equal(server.requests[0].headers["x-dashboard-key"], TEST_KEY);

  const s = readJson(settingsFile(e));
  assert.equal(s.model, "opus");
  assert.deepEqual(s.permissions, START_SETTINGS.permissions);
  assert.deepEqual(s.hooks.PreToolUse, START_SETTINGS.hooks.PreToolUse);
  assert.equal(s.hooks.Stop.length, 2);
  assert.deepEqual(s.hooks.Stop[0], START_SETTINGS.hooks.Stop[0]);
  assert.equal(s.hooks.SessionEnd.length, 1);
  const target = path.join(reporterFolder(e), "claude-usage-reporter.mjs");
  for (const group of [s.hooks.Stop[1], s.hooks.SessionEnd[0]]) {
    assert.equal(group.hooks.length, 1);
    const h = group.hooks[0];
    assert.equal(h.type, "command");
    assert.equal(h.command, `node "${toSlash(target)}"`);
    assert.ok(h.command.endsWith('claude-usage-reporter.mjs"'));
    assert.equal(h.timeout, 30);
  }
  const cfgFile = path.join(reporterFolder(e), "config.json");
  const { installedAt, ...cfgRest } = readJson(cfgFile);
  assert.deepEqual(cfgRest, { endpoint: server.url, key: TEST_KEY });
  const installedMs = Date.parse(installedAt);
  assert.ok(!Number.isNaN(installedMs) && installedMs >= startedAt - 1000 && installedMs <= endedAt + 1000, "installedAt is the install time");
  assert.deepEqual(Object.keys(readJson(cfgFile)), ["endpoint", "key", "installedAt"]);
  if (process.platform !== "win32") assert.equal(fs.statSync(cfgFile).mode & 0o777, 0o600);
  assert.ok(fs.readFileSync(target).equals(fs.readFileSync(SCRIPT)));
  assert.equal(fs.readFileSync(path.join(e.claudeDir, "settings.json.before-usage-reporter"), "utf8"), original);
  assert.equal(fs.existsSync(path.join(reporterFolder(e), "reporter.log")), false, "install never writes to the log");
  assert.equal(fs.existsSync(path.join(e.claudeDir, "settings.local.json")), false);
});

test("I2 installing again changes nothing and keeps the first backup", async (t) => {
  const { server, e } = await setup(t);
  const original = fs.readFileSync(settingsFile(e), "utf8");
  assert.equal((await runReporter(installArgs(server.url), { env: e.env })).code, 0);
  const first = fs.readFileSync(settingsFile(e), "utf8");
  const installedFirst = readJson(path.join(reporterFolder(e), "config.json")).installedAt;
  assert.ok(installedFirst);
  assert.equal((await runReporter(installArgs(server.url), { env: e.env })).code, 0);
  assert.equal(readJson(path.join(reporterFolder(e), "config.json")).installedAt, installedFirst);
  assert.deepEqual(readJson(settingsFile(e)), JSON.parse(first));
  assert.equal(fs.readFileSync(path.join(e.claudeDir, "settings.json.before-usage-reporter"), "utf8"), original);
});

test("I3 invalid settings.json is refused before anything else happens", async (t) => {
  const { server, e } = await setup(t, { settings: '{ "hooks": ' });
  const r = await runReporter(installArgs(server.url), { env: e.env });
  assert.equal(r.code, 1);
  assert.match(r.stderr, /not valid JSON/);
  assert.equal(fs.readFileSync(settingsFile(e), "utf8"), '{ "hooks": ');
  assert.equal(fs.existsSync(reporterFolder(e)), false);
  assert.equal(server.requests.length, 0);
});

for (const status of [401, 403]) {
  test(`I4 a ${status} from the key check stops the install`, async (t) => {
    const { server, e } = await setup(t, { mode: status });
    const original = fs.readFileSync(settingsFile(e), "utf8");
    const r = await runReporter(installArgs(server.url), { env: e.env });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /refused/);
    assert.match(r.stderr, new RegExp(String(status)));
    assert.equal(fs.readFileSync(settingsFile(e), "utf8"), original);
    assert.equal(fs.existsSync(path.join(reporterFolder(e), "config.json")), false);
    assert.equal(fs.existsSync(path.join(reporterFolder(e), "claude-usage-reporter.mjs")), false);
  });
}

test("I5 an unreachable endpoint only warns", async (t) => {
  const { e } = await setup(t);
  const url = await closedPortUrl();
  const r = await runReporter(installArgs(url), { env: e.env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout + r.stderr, /installing anyway/);
  const s = readJson(settingsFile(e));
  assert.equal(s.hooks.SessionEnd.length, 1);
  assert.equal(readJson(path.join(reporterFolder(e), "config.json")).endpoint, url);
});

test("I6 --no-check sends nothing; a non http endpoint writes nothing", async (t) => {
  const { server, e } = await setup(t);
  const r = await runReporter(installArgs(server.url, ["--no-check"]), { env: e.env });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(server.requests.length, 0);
  assert.ok(fs.existsSync(path.join(reporterFolder(e), "config.json")));
  assert.equal(readJson(settingsFile(e)).hooks.SessionEnd.length, 1);

  const bad = await setup(t);
  const original = fs.readFileSync(settingsFile(bad.e), "utf8");
  const r2 = await runReporter(installArgs("ftp://x"), { env: bad.e.env });
  assert.equal(r2.code, 1);
  assert.match(r2.stderr, /http or https/);
  assert.equal(fs.readFileSync(settingsFile(bad.e), "utf8"), original);
  assert.equal(fs.existsSync(reporterFolder(bad.e)), false);
});

test("I7 the installed copy runs as the hook and posts the Conversation", async (t) => {
  const { server, e } = await setup(t);
  assert.equal((await runReporter(installArgs(server.url), { env: e.env })).code, 0);
  const cwd = path.join(e.root, "work", "sample-project");
  const transcript = useSample("counting.jsonl", path.join(e.root, "transcripts"), { CWD: cwd });
  const copy = path.join(reporterFolder(e), "claude-usage-reporter.mjs");
  const r = await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [copy], { env: e.env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let out = "", err = "";
    child.stdout.on("data", (c) => { out += c; });
    child.stderr.on("data", (c) => { err += c; });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, out, err }));
    child.stdin.end(hookInput({ session_id: "conv-1", transcript_path: transcript, cwd }));
  });
  assert.equal(r.code, 0, r.err);
  assert.equal(r.out, "");
  assert.equal(server.requests.length, 2);
  const req = server.requests[1];
  assertPost(req);
  const conv = req.body.conversations[0];
  assert.equal(conv.id, "conv-1");
  assert.equal(conv.email, "first@example.test");
  assert.equal(conv.rows.length, 1);
  assert.equal(conv.rows[0].requests, 3);
  assert.equal(conv.rows[0].cache_read, 3300);
  assert.equal(conv.rows[0].tool_errors, 1);
});

test("I8 no settings.json: it is created with only our hooks and no backup", async (t) => {
  const { server, e } = await setup(t, { settings: null });
  const r = await runReporter(installArgs(server.url), { env: e.env });
  assert.equal(r.code, 0, r.stderr);
  const s = readJson(settingsFile(e));
  assert.deepEqual(Object.keys(s), ["hooks"]);
  assert.deepEqual(Object.keys(s.hooks).sort(), ["SessionEnd", "Stop"]);
  assert.equal(s.hooks.Stop.length, 1);
  assert.equal(s.hooks.SessionEnd.length, 1);
  assert.equal(fs.existsSync(path.join(e.claudeDir, "settings.json.before-usage-reporter")), false);
});

test("I9 the Machine name is kept on a re-run and replaced when given", async (t) => {
  const { server, e } = await setup(t);
  const cfgFile = path.join(reporterFolder(e), "config.json");
  assert.equal((await runReporter(installArgs(server.url, ["--machine", "studio-pc"]), { env: e.env })).code, 0);
  assert.equal(readJson(cfgFile).machine, "studio-pc");
  const installedAt = readJson(cfgFile).installedAt;
  assert.ok(installedAt);
  assert.equal((await runReporter(installArgs(server.url), { env: e.env })).code, 0);
  assert.equal(readJson(cfgFile).machine, "studio-pc");
  assert.equal((await runReporter(installArgs(server.url, ["--machine", "lab-pc"]), { env: e.env })).code, 0);
  assert.equal(readJson(cfgFile).machine, "lab-pc");
  assert.equal(readJson(cfgFile).installedAt, installedAt);
});

test("I10 a hooks.Stop that is not an array is refused and left alone", async (t) => {
  const text = JSON.stringify({ hooks: { Stop: {} } }, null, 2);
  const { server, e } = await setup(t, { settings: text });
  const r = await runReporter(installArgs(server.url), { env: e.env });
  assert.equal(r.code, 1);
  assert.equal(fs.readFileSync(settingsFile(e), "utf8"), text);
  assert.equal(fs.existsSync(reporterFolder(e)), false);
});

test("I11 --node puts that interpreter in the hook command", async (t) => {
  const { server, e } = await setup(t);
  const r = await runReporter(installArgs(server.url, ["--node", "C:/Tools/node.exe"]), { env: e.env });
  assert.equal(r.code, 0, r.stderr);
  const target = toSlash(path.join(reporterFolder(e), "claude-usage-reporter.mjs"));
  const s = readJson(settingsFile(e));
  assert.equal(s.hooks.Stop[1].hooks[0].command, `"C:/Tools/node.exe" "${target}"`);
  assert.equal(s.hooks.SessionEnd[0].hooks[0].command, `"C:/Tools/node.exe" "${target}"`);
});

test("install edge cases: BOM, odd groups kept, an older entry of ours replaced", async (t) => {
  const settings = "\uFEFF" + JSON.stringify({
    hooks: {
      Stop: [
        "not-a-group",
        { matcher: "x" },
        { hooks: [{ type: "command", command: "echo keep" }, { type: "command", command: 'node "/old/place/claude-usage-reporter.mjs"' }] },
        { hooks: [{ type: "command", command: '"/old/node" "/other/claude-usage-reporter.mjs"' }] },
      ],
    },
  }, null, 2);
  const { server, e } = await setup(t, { settings });
  const r = await runReporter(installArgs(server.url), { env: e.env });
  assert.equal(r.code, 0, r.stderr);
  const stop = readJson(settingsFile(e)).hooks.Stop;
  assert.equal(stop.length, 4);
  assert.equal(stop[0], "not-a-group");
  assert.deepEqual(stop[1], { matcher: "x" });
  assert.deepEqual(stop[2].hooks, [{ type: "command", command: "echo keep" }]);
  assert.match(stop[3].hooks[0].command, /usage-reporter\/claude-usage-reporter\.mjs"$/);
  assert.equal(JSON.stringify(stop).split("claude-usage-reporter.mjs").length - 1, 1);
});

test("I12 install prints how to report past Conversations and how to leave a folder out", async (t) => {
  const { server, e } = await setup(t);
  const r = await runReporter(installArgs(server.url), { env: e.env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /backfill --since/);
  assert.match(r.stdout, /opt-out add/);
});
