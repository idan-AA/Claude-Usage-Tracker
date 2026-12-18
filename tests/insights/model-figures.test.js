process.env.TZ = "America/New_York";
/* Model share and the Model limit statistics, each tested alone and through computeIns; a Codex Account stays out of the model figures.
   Hand-made data: made-up Accounts and ids only, no real names, emails or tokens. */
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const M = require(path.join(__dirname, "..", "..", "netlify-deploy", "insights-measures.js"));

const DAY = 86400000, HOUR = 3600000;
const NOW = "2026-12-17T15:00:00.000Z";
const SINCE = "2026-11-17T15:00:00.000Z";
const now = Date.parse(NOW), since = Date.parse(SINCE);
const iso = (ms) => new Date(ms).toISOString();
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + " is not " + b);

const A = "d4000000-0000-4000-8000-000000000001";
const B = "d4000000-0000-4000-8000-000000000002";
const X = "d4000000-0000-4000-8000-000000000003";
const E1 = "2026-12-10T15:00:00.000Z", E2 = "2026-12-03T15:00:00.000Z";
/* a Limit window as computeIns holds it: the report row plus end in ms */
const win = (a, k, kind, e, peak, hit) => ({ a, k, l: k, kind, e, end: Date.parse(e), mins: null, peak, f: e, la: e, n: 10, hit: hit || null });
const weekly = (a, e, peak) => win(a, "seven_day", "weekly", e, peak);
const fable = (a, e, peak) => Object.assign(win(a, "model:fable", "model", e, peak), { l: "Fable" });
const cap = (a, e, peak, hit) => win(a, "scoped:Fable", "other", e, peak, hit);

test("Model share for one Account", () => {
  assert.deepStrictEqual(M.modelShare([weekly(A, E1, 80), fable(A, E1, 20)]), { m: 20, all: 80, pct: 25 });
  /* the model's points never count above the Weekly limit window's peak */
  assert.deepStrictEqual(M.modelShare([weekly(A, E1, 80), fable(A, E1, 95)]), { m: 80, all: 80, pct: 100 });
});

test("Model share for several Accounts, and picked for one", () => {
  const ws = [weekly(A, E1, 80), fable(A, E1, 20), weekly(B, E1, 40), fable(B, E1, 30)];
  const s = M.modelShare(ws);
  assert.strictEqual(s.m, 50);
  assert.strictEqual(s.all, 120);
  near(s.pct, 50 / 120 * 100);
  assert.deepStrictEqual(M.modelShare(ws, (w) => w.a === B), { m: 30, all: 40, pct: 75 });
});

test("Model share leaves out a model Limit window with no matching Weekly limit window", () => {
  /* same end but another Account, or same Account but another end: neither matches */
  assert.strictEqual(M.modelShare([fable(A, E1, 20), weekly(B, E1, 80)]), null);
  assert.strictEqual(M.modelShare([fable(A, E1, 20), weekly(A, E2, 80)]), null);
  assert.deepStrictEqual(M.modelShare([weekly(A, E1, 80), fable(A, E1, 20), fable(A, E2, 50)]), { m: 20, all: 80, pct: 25 });
});

test("Model limit statistics: average, peak, hits inside the range, time at 100%", () => {
  const ws = [
    cap(A, E2, 100, iso(Date.parse(E2) - DAY)),
    cap(A, E1, 60),
    /* still running: counts for peak, hits and time at 100% up to now, not for the average */
    cap(A, iso(now + 2 * DAY), 100, iso(now - 2 * HOUR)),
    /* reached 100% before the range started: not a hit in the range, but its time at 100% still counts */
    cap(A, iso(since + DAY), 100, iso(since - DAY)),
  ];
  const s = M.modelLimitStats(ws, "fable", now, since);
  near(s.avg, (100 + 60 + 100) / 3);
  assert.strictEqual(s.peak, 100);
  assert.strictEqual(s.hits, 2);
  near(s.atCap, 1440 + 120 + 2880);
});

test("Model limit statistics: null with no Model limit window, matched by key not label, and picked per Account", () => {
  assert.strictEqual(M.modelLimitStats([weekly(A, E1, 100), fable(A, E1, 40)], "fable", now, since), null);
  const ws = [Object.assign(cap(A, E1, 70), { l: "Weekly limit: Fable (renamed)" }), cap(B, E1, 30), win(A, "seven_day_opus", "other", E1, 99)];
  assert.deepStrictEqual(M.modelLimitStats(ws, "fable", now, since), { avg: 50, peak: 70, hits: 0, atCap: 0 });
  assert.deepStrictEqual(M.modelLimitStats(ws, "fable", now, since, (w) => w.a === B), { avg: 30, peak: 30, hits: 0, atCap: 0 });
  assert.strictEqual(M.modelId("model:Fable"), "fable");
  assert.strictEqual(M.isModelLimitOf(win(A, "seven_day_fable", "other", E1, 1), "fable"), true);
  assert.strictEqual(M.isModelLimitOf(win(A, "limit:weekly_other:Fable", "other", E1, 1), "fable"), false);
});

function history() {
  const acc = (id, name, provider) => ({ id, name, provider, team: "", monthly_cost: null, plan: "max", personal: false });
  return {
    days: 30, now: NOW, previous: null,
    accounts: [acc(A, "Account One", "claude"), acc(B, "Account Two", "claude"), acc(X, "Account Codex", "codex")],
    report: {
      since: SINCE, until: NOW, first_at: "2026-11-01T15:00:00.000Z",
      names: [], daily: [], heat: [], surfaces: [], events: [],
      totals: [A, B, X].map((a) => ({ a, w: a === X ? 300 : 100, s: 0, x: 0, u: 0, act: 0, blk: 0, hs: 0, hw: 0 })),
      windows: [weekly(A, E1, 80), fable(A, E1, 20), cap(A, E1, 100, iso(Date.parse(E1) - DAY)), weekly(B, E1, 40), fable(B, E1, 30),
        weekly(X, E1, 90), win(X, "codex:secondary", "other", E1, 100, iso(Date.parse(E1) - DAY))],
    },
  };
}

test("computeIns: Model share and Model limit statistics overall and per Account come from the named definitions", () => {
  const c = M.computeIns(history(), "", { under: 30, moreH: 2 }, NOW);
  assert.strictEqual(c.models.length, 1);
  const m = c.models[0];
  assert.strictEqual(m.name, "Fable");
  assert.deepStrictEqual(m.share, M.modelShare(c.wins, (w) => M.modelId(w.k) === "fable"));
  assert.deepStrictEqual(m.cap, M.modelLimitStats(c.wins, "fable", c.now, since));
  assert.deepStrictEqual(m.cap, { avg: 100, peak: 100, hits: 1, atCap: 1440 });
  assert.deepStrictEqual(m.per.map((p) => p.r.a.id).sort(), [A, B].sort());
  assert.deepStrictEqual(c.rows.find((r) => r.a.id === A).ms, { m: 20, all: 80, pct: 25 });
});

test("a Codex Account in view does not appear in the model figures", () => {
  const c = M.computeIns(history(), "", { under: 30, moreH: 2 }, NOW);
  const m = c.models[0];
  assert.ok(c.rows.some((r) => r.a.id === X), "the Codex Account is in view");
  assert.strictEqual(m.per.some((p) => p.r.a.id === X), false);
  assert.strictEqual(m.share.all, 120, "the Codex Weekly limit points are not in the Model share");
  assert.strictEqual(c.rows.find((r) => r.a.id === X).ms, null);
  const onlyCodex = M.computeIns(history(), "id:" + X, { under: 30, moreH: 2 }, NOW);
  assert.deepStrictEqual(onlyCodex.models, []);
});
