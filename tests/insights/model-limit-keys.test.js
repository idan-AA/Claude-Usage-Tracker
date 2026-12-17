process.env.TZ = "America/New_York";
/* Insights tells a model's own Model limit, the "other" Limits and the Products apart by stored kind and key, never by label.
   Hand-made data: one made-up Claude Account, no real names, emails or tokens. Kept apart from sample.json so expected.json is not re-captured. */
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { computeIns } = require(path.join(__dirname, "..", "..", "netlify-deploy", "insights-measures.js"));

const A = "b2000000-0000-4000-8000-000000000001";
const NOW = "2026-12-17T15:00:00.000Z";
const WEEK_END = "2026-12-10T15:00:00.000Z";
const HIT = "2026-12-09T15:00:00.000Z";
const win = (k, l, kind, peak, hit, e) => ({ a: A, k, l, kind, e: e || WEEK_END, mins: null, peak, f: "2026-12-03T15:00:00.000Z", la: e || WEEK_END, n: 10, hit: hit || null });
const surf = (k, l, kind, p) => ({ a: A, k, l, kind, p });
function history(windows, surfaces) {
  return {
    days: 30, now: NOW,
    accounts: [{ id: A, name: "Account K", provider: "claude", team: "", monthly_cost: null, plan: "max", personal: false }],
    previous: null,
    report: {
      since: "2026-11-17T15:00:00.000Z", until: NOW, first_at: "2026-11-01T15:00:00.000Z",
      names: [{ a: A, n: "Account K", pr: "claude", plan: "max", last: NOW }],
      totals: [{ a: A, w: 50, s: 0, x: 0, u: 0, act: 0, blk: 0, hs: 0, hw: 0 }],
      daily: [], heat: [], events: [], windows, surfaces: surfaces || [],
    },
  };
}
const run = (d) => computeIns(d, "", { under: 30, moreH: 2 }, d.now);
const weekly = win("seven_day", "Weekly / all models", "weekly", 80);
const fable = win("model:fable", "Fable", "model", 20);
const fullCap = { avg: 100, peak: 100, hits: 1, atCap: 1440 };

test("a Model limit with a differently worded label is still found by key", () => {
  const c = run(history([weekly, fable, win("scoped:Fable", "Weekly limit: Fable", "other", 100, HIT)]));
  assert.strictEqual(c.models.length, 1);
  assert.strictEqual(c.models[0].name, "Fable");
  assert.strictEqual(c.models[0].share.pct, 25);
  assert.deepStrictEqual(c.models[0].cap, fullCap);
  assert.deepStrictEqual(c.models[0].per[0].cap, fullCap);
});

test("the old-style seven_day_<model> key is the same model's Model limit, also for a name of two words", () => {
  const one = run(history([weekly, fable, win("seven_day_fable", "Fable cap", "other", 100, HIT)]));
  assert.deepStrictEqual(one.models[0].cap, fullCap);
  const two = run(history([weekly, win("model:claude fable", "Claude Fable", "model", 20), win("seven_day_claude_fable", "Weekly / Claude fable", "other", 100, HIT)]));
  assert.strictEqual(two.models[0].name, "Claude Fable");
  assert.deepStrictEqual(two.models[0].cap, fullCap);
});

test("a Limit whose label only looks like the model's is not taken as its Model limit", () => {
  const c = run(history([weekly, fable, win("limit:weekly_other:Fable", "Weekly / Fable", "other", 100, HIT)]));
  assert.strictEqual(c.models[0].cap, null);
});

test("one model per key; its name is the label of its latest window", () => {
  const older = win("model:fable", "Fable (old name)", "model", 10, null, "2026-12-03T15:00:00.000Z");
  const c = run(history([win("seven_day", "Weekly / all models", "weekly", 40, null, "2026-12-03T15:00:00.000Z"), older, weekly, fable]));
  assert.strictEqual(c.models.length, 1);
  assert.strictEqual(c.models[0].name, "Fable");
  assert.strictEqual(c.models[0].share.pct, 25);
});

test("the other Limits leave out the model's own Model limit by key, not by label", () => {
  const c = run(history([weekly, fable], [
    surf("scoped:Fable", "Weekly limit: Fable", "other", 12),
    surf("seven_day_fable", "Weekly / Fable", "other", 3),
    surf("limit:weekly_other:Fable", "Weekly / Fable", "other", 7),
    surf("scoped:Opus", "Weekly / Opus", "other", 5),
  ]));
  assert.deepStrictEqual(c.other.map((o) => o.k), ["limit:weekly_other:Fable", "scoped:Opus"]);
});

test("Products are told apart by kind and key, not label", () => {
  const c = run(history([weekly], [
    surf("surface:claude_code", "Claude Code", "surface", 10),
    surf("surface:claude_code", "Code (renamed)", "surface", 4),
    surf("surface:chat", "Claude Code", "surface", 6),
    surf("scoped:Chat", "Chat", "other", 9),
  ]));
  assert.deepStrictEqual(c.surfaces.map((s) => [s.key, s.label, s.total]), [["claude_code", "Claude Code", 14], ["chat", "Claude Code", 6]]);
});
