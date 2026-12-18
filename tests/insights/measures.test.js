process.env.TZ = "America/New_York";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { loadSample, scenarioInput, runModule, toPlain } = require("./capture.js");
const expected = require("./expected.json");

const modulePath = path.join(__dirname, "..", "..", "netlify-deploy", "insights-measures.js");
const { computeIns, inFilter } = require(modulePath);
const sample = loadSample();
const results = runModule(sample);

const FIELDS = ["R", "accs", "rows", "W", "X", "U", "BLK", "BLKW", "hasW", "wh", "ACT", "HS", "HW", "capacity", "byProv", "cost", "sub", "unused", "P_", "dayKeys", "byDay", "grid", "surfaces", "other", "models", "events", "wins", "now", "days", "daily", "has5h", "th", "rebalance"];

for (const scenario of sample.scenarios) {
  test("figures match the capture from the page: " + scenario.name, () => {
    assert.deepStrictEqual(JSON.parse(JSON.stringify(toPlain(results[scenario.name]))), expected.scenarios[scenario.name]);
  });
}

test("scenario names in expected.json equal the sample's, in order", () => {
  assert.deepStrictEqual(Object.keys(expected.scenarios), sample.scenarios.map((s) => s.name));
});

test("the result keeps exactly its 33 fields", () => {
  assert.deepStrictEqual(expected.fields, FIELDS);
  for (const name of Object.keys(results)) assert.deepStrictEqual(Object.keys(results[name]), FIELDS, name);
});

test("identity relations the renderers rely on", () => {
  for (const name of Object.keys(results)) {
    const r = results[name];
    const accounts = Array.from(r.accs.values());
    for (const m of r.models) for (const per of m.per) assert.ok(r.rows.includes(per.r), name + ": models per row is a row");
    for (const row of r.rows) if (r.accs.has(row.a.id)) assert.strictEqual(r.accs.get(row.a.id), row.a, name + ": row account is the accs entry");
    if (r.rebalance) {
      assert.ok(accounts.includes(r.rebalance.from), name + ": rebalance.from is an account");
      assert.ok(accounts.includes(r.rebalance.to), name + ": rebalance.to is an account");
    }
  }
});

test("purity: same output twice, and the input is not changed", () => {
  for (const scenario of sample.scenarios) {
    const input = scenarioInput(sample, scenario);
    const before = JSON.stringify(input);
    const one = JSON.stringify(toPlain(computeIns(input, scenario.filter, scenario.th, input.now)));
    const two = JSON.stringify(toPlain(computeIns(input, scenario.filter, scenario.th, input.now)));
    assert.strictEqual(one, two, scenario.name);
    assert.strictEqual(JSON.stringify(input), before, scenario.name + ": input unchanged");
  }
});

test("the module reads no page state", () => {
  const src = fs.readFileSync(modulePath, "utf8");
  assert.doesNotMatch(src, /\b(document|localStorage|INS|state|thresholds)\b|window\.|Date\.now\(|new Date\(\)/);
});

test("inFilter matches accounts by team and by id", () => {
  const accs = sample.histories.main.accounts;
  const byName = (n) => accs.find((a) => a.name === n);
  const a = byName("Account A"), b = byName("Account B"), c = byName("Account C");
  assert.strictEqual(inFilter(a, ""), true);
  assert.strictEqual(inFilter(undefined, "team:Design"), false);
  assert.strictEqual(inFilter(a, "team:Design"), true);
  assert.strictEqual(inFilter(b, "team:Design"), true);
  assert.strictEqual(inFilter(c, "team:Design"), false);
  assert.strictEqual(inFilter(c, "id:" + c.id), true);
  assert.strictEqual(inFilter(a, "id:" + c.id), false);
});
