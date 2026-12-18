process.env.TZ = "America/New_York";
/* Capacity and Suggestion, each tested alone and through computeIns.
   Hand-made data: made-up Accounts and ids only, no real names, emails or tokens. */
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const M = require(path.join(__dirname, "..", "..", "netlify-deploy", "insights-measures.js"));

const DAY = 86400000;
const NOW = "2026-12-17T15:00:00.000Z";
const SINCE = "2026-11-17T15:00:00.000Z";
const now = Date.parse(NOW), since = Date.parse(SINCE);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + " is not " + b);
const LV = { under: 30, moreH: 2 };

const A = "c3000000-0000-4000-8000-000000000001";
const B = "c3000000-0000-4000-8000-000000000002";
const C = "c3000000-0000-4000-8000-000000000003";
const acc = (id, name) => ({ id, name, provider: "claude", team: "", monthly_cost: null, plan: "max", personal: false });
const tot = (a, o) => Object.assign({ a, w: 100, s: 0, x: 0, u: 0, act: 0, blk: 0, hs: 0, hw: 0 }, o || {});
const day = (a, d) => ({ a, d, w: 5, s: 0, x: 0, u: 0, act: 60, blk: 0 });
const weekly = (a, e, peak) => ({ a, k: "seven_day", l: "Weekly / all models", kind: "weekly", e, mins: null, peak, f: e, la: e, n: 10, hit: null });
function history(o) {
  return {
    days: 30, now: NOW, previous: null,
    accounts: o.accounts,
    report: { since: SINCE, until: NOW, first_at: "2026-11-01T15:00:00.000Z", names: o.names || [], totals: o.totals || [], daily: o.daily || [],
      heat: [], surfaces: [], events: [], windows: o.windows || [] },
  };
}

test("trackedDays: full range, part of the range from the first day, a removed Account up to its last check, and none of it", () => {
  assert.strictEqual(M.trackedDays({ since, now, days: 30, first: undefined, removed: false, last: null }), 30);
  assert.strictEqual(M.trackedDays({ since, now, days: 30, first: since - 3 * DAY, removed: false, last: null }), 30);
  assert.strictEqual(M.trackedDays({ since, now, days: 30, first: now - 10 * DAY, removed: false, last: null }), 10);
  near(M.trackedDays({ since, now, days: 30, first: undefined, removed: true, last: since + 5 * DAY }), 5 + 5 / 1440);
  /* pinned as today (Decision 10): an Account removed before the range still counts one hour, never less */
  assert.strictEqual(M.trackedDays({ since, now, days: 30, first: undefined, removed: true, last: since - 2 * DAY }), 1 / 24);
  assert.strictEqual(M.trackedDays({ since, now, days: 30, first: undefined, removed: false, last: since - 2 * DAY }), 30);
});

test("capacity is 100 Weekly limit points for each 7 days tracked", () => {
  assert.strictEqual(M.capacity([]), 0);
  near(M.capacity([{ tracked: 7 }, { tracked: 3.5 }]), 150);
});

test("Capacity in computeIns: full range, part of the range, and an Account tracked for none of it", () => {
  const d = history({
    accounts: [acc(A, "Account Full"), acc(B, "Account Part"), acc(C, "Account None")],
    totals: [tot(A), tot(B)],
    daily: [day(A, "2026-11-17"), day(B, "2026-12-07"), day(B, "2026-12-09")],
  });
  const c = M.computeIns(d, "", LV, NOW);
  const full = c.rows.find((r) => r.a.id === A), part = c.rows.find((r) => r.a.id === B);
  assert.strictEqual(full.tracked, 30);
  /* first local day 2026-12-07 starts at 05:00 UTC in New York: 10 days and 10 hours before now */
  near(part.tracked, 10 + 10 / 24);
  assert.strictEqual(c.rows.some((r) => r.a.id === C), false);
  near(c.capacity, (30 + 10 + 10 / 24) / 7 * 100);
  near(c.capacity, M.capacity(c.rows));
});

test("weeklyUse: average and highest of the ended Limit windows, else the current peak", () => {
  const w = (endMs, peak) => ({ end: endMs, peak });
  assert.deepStrictEqual(M.weeklyUse([w(now - 7 * DAY, 40), w(now - 14 * DAY, 20), w(now + DAY, 90)], now), { avgWk: 30, maxWk: 40, cur: 90 });
  assert.deepStrictEqual(M.weeklyUse([w(now + DAY, 90), w(now + 8 * DAY, 5)], now), { avgWk: 90, maxWk: null, cur: 90 });
  assert.deepStrictEqual(M.weeklyUse([], now), { avgWk: null, maxWk: null, cur: null });
});

/* one Account's row: t is its totals row (blk and blkw in minutes, hw Weekly limit hits), tracked in days, avgWk in percent */
const row = (t, tracked, avgWk) => ({ t: Object.assign({ blk: 0, hw: 0 }, t), tracked, avgWk });

test("Suggestion: needs more by Blocked time", () => {
  assert.deepStrictEqual(M.suggestion(row({ blk: 240 }, 14, 90), LV, false), { sugg: "more", why: "Blocked 2h a week on average." });
});

test("Suggestion: needs more by a Weekly limit hit, even with no Blocked time over the level", () => {
  assert.deepStrictEqual(M.suggestion(row({ hw: 1 }, 14, 10), LV, false), { sugg: "more", why: "Blocked 0h a week on average and hit the weekly limit 1×." });
});

test("Suggestion: underused, right-sized, and underused withheld for an Account tracked under a week", () => {
  assert.deepStrictEqual(M.suggestion(row({}, 14, 20), LV, false), { sugg: "less", why: "Uses 20% of its weekly limit on average, under the 30% threshold." });
  assert.deepStrictEqual(M.suggestion(row({}, 14, 50), LV, false), { sugg: "ok", why: "Usage fits the plan." });
  assert.strictEqual(M.suggestion(row({}, 6.9, 20), LV, false).sugg, "ok");
  assert.strictEqual(M.suggestion(row({}, 7, 20), LV, false).sugg, "less");
  assert.strictEqual(M.suggestion(row({}, 14, null), LV, false).sugg, "ok");
});

test("Suggestion: changing the Blocked hours level", () => {
  const r = row({ blk: 240 }, 14, 50);
  assert.strictEqual(M.suggestion(r, { under: 30, moreH: 2 }, false).sugg, "more");
  assert.strictEqual(M.suggestion(r, { under: 30, moreH: 3 }, false).sugg, "ok");
  assert.strictEqual(M.suggestion(r, { under: 60, moreH: 3 }, false).sugg, "less");
  /* under a week tracked, Blocked minutes are not spread: 120 minutes in 3 days is 2 hours a week */
  assert.strictEqual(M.suggestion(row({ blk: 120 }, 3, 50), LV, false).sugg, "more");
});

test("Suggestion: changing the underused level", () => {
  const r = row({}, 14, 40);
  assert.strictEqual(M.suggestion(r, { under: 30, moreH: 2 }, false).sugg, "ok");
  assert.strictEqual(M.suggestion(r, { under: 40, moreH: 2 }, false).sugg, "ok");
  assert.deepStrictEqual(M.suggestion(r, { under: 50, moreH: 2 }, false), { sugg: "less", why: "Uses 40% of its weekly limit on average, under the 50% threshold." });
});

test("Suggestion: with Working hours, only Blocked time inside them counts", () => {
  assert.strictEqual(M.suggestion(row({ blk: 600, blkw: 0 }, 14, 50), LV, true).sugg, "ok");
  assert.deepStrictEqual(M.suggestion(row({ blk: 0, blkw: 240 }, 14, 50), LV, true), { sugg: "more", why: "Blocked 2h a week in working hours on average." });
  assert.strictEqual(M.suggestion(row({ blk: 0, blkw: 240 }, 14, 50), LV, false).sugg, "ok");
});

test("computeIns gives each row the Suggestion of its own row, and withholds underused under a week", () => {
  const d = history({
    accounts: [acc(A, "Account Low"), acc(B, "Account New")],
    totals: [tot(A, { w: 40 }), tot(B, { w: 10 })],
    daily: [day(A, "2026-11-17"), day(B, "2026-12-14")],
    windows: [weekly(A, "2026-12-10T15:00:00.000Z", 20), weekly(A, "2026-12-03T15:00:00.000Z", 20), weekly(B, "2026-12-20T15:00:00.000Z", 5)],
  });
  const c = M.computeIns(d, "", LV, NOW);
  const low = c.rows.find((r) => r.a.id === A), fresh = c.rows.find((r) => r.a.id === B);
  assert.strictEqual(low.sugg, "less");
  assert.ok(fresh.tracked < 7);
  assert.strictEqual(fresh.avgWk, 5);
  assert.strictEqual(fresh.sugg, "ok");
  for (const r of c.rows) assert.deepStrictEqual({ sugg: r.sugg, why: r.why }, M.suggestion(r, LV, c.hasW));
});
