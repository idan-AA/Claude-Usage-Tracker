process.env.TZ = "America/New_York";
/* cost, unused spend, trends and the rebalance finding, each tested alone and through computeIns.
   Hand-made data: made-up Accounts, ids and prices only, no real names, emails or tokens. */
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const M = require(path.join(__dirname, "..", "..", "netlify-deploy", "insights-measures.js"));

const DAY = 86400000;
const NOW = "2026-12-17T15:00:00.000Z";
const SINCE28 = "2026-11-19T15:00:00.000Z";
const now = Date.parse(NOW);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + " is not " + b);
const LV = { under: 30, moreH: 2 };

const A = "e5000000-0000-4000-8000-000000000001";
const B = "e5000000-0000-4000-8000-000000000002";
const C = "e5000000-0000-4000-8000-000000000003";
const D = "e5000000-0000-4000-8000-000000000004";
const acc = (id, name, provider, cost) => ({ id, name, provider, team: "", monthly_cost: cost, plan: "max", personal: false });
const tot = (a, w, u) => ({ a, w, s: 0, x: 0, u: u || 0, act: 0, blk: 0, hs: 0, hw: 0 });
/* 28 days, so each Account tracked for the whole range has a Capacity of 400 */
function history(accounts, totals) {
  return {
    days: 28, now: NOW, previous: null, accounts,
    report: { since: SINCE28, until: NOW, first_at: "2026-10-01T15:00:00.000Z", names: [], totals, daily: [], heat: [], surfaces: [], events: [], windows: [] },
  };
}

test("periodCost, costPerWeekUsed, subscriptionCost and totalCost", () => {
  near(M.periodCost(200, 30.44), 200);
  assert.strictEqual(M.periodCost(null, 30), null);
  assert.strictEqual(M.periodCost(0, 30), 0, "a price of 0 is still a price");
  assert.strictEqual(M.costPerWeekUsed(100, 50), 200);
  assert.strictEqual(M.costPerWeekUsed(100, 0), null);
  assert.strictEqual(M.costPerWeekUsed(null, 50), null);
  assert.strictEqual(M.subscriptionCost([{ periodCost: null }]), null);
  assert.strictEqual(M.subscriptionCost([{ periodCost: 10 }, { periodCost: null }, { periodCost: 5 }]), 15);
  assert.strictEqual(M.totalCost(null, 0), null);
  assert.strictEqual(M.totalCost(null, 12), 12);
  assert.strictEqual(M.totalCost(30, 0), 30);
  assert.strictEqual(M.totalCost(30, 12), 42);
});

test("unusedSpend: the priced Capacity nobody used, per provider", () => {
  assert.strictEqual(M.unusedSpend([]), null);
  assert.strictEqual(M.unusedSpend([{ sub: null, costCap: 0, costUsed: 0 }]), null);
  assert.strictEqual(M.unusedSpend([{ sub: 100, costCap: 400, costUsed: 100 }, { sub: 20, costCap: 400, costUsed: 500 }]), 75);
});

test("cost and unused spend with prices on some Accounts and not others", () => {
  const d = history(
    [acc(A, "Account Priced", "claude", 200), acc(B, "Account Unpriced", "claude", null), acc(C, "Account Codex Priced", "codex", 20)],
    [tot(A, 100), tot(B, 400, 12), tot(C, 400)]);
  const c = M.computeIns(d, "", LV, NOW);
  const r = (id) => c.rows.find((x) => x.a.id === id);
  const pA = 200 * 28 / 30.44, pC = 20 * 28 / 30.44;
  near(r(A).periodCost, pA);
  assert.strictEqual(r(B).periodCost, null);
  assert.strictEqual(r(B).costPerWeekUsed, null);
  near(r(A).costPerWeekUsed, pA / 1);
  near(c.sub, pA + pC);
  near(c.cost, pA + pC + 12);
  const claude = c.byProv.find((b) => b.p === "claude"), codex = c.byProv.find((b) => b.p === "codex");
  near(claude.capacity, 800);
  near(claude.costCap, 400);
  assert.strictEqual(claude.costUsed, 100, "the unpriced Account's points do not count against the priced Capacity");
  near(codex.costCap, 400);
  /* Claude: 3/4 of the priced Capacity unused; Codex: used past its Capacity, so nothing unused */
  near(c.unused, pA * 0.75);
  near(c.unused, M.unusedSpend(c.byProv));
});

test("no prices: no subscription cost and no unused spend; usage credits alone still make a cost", () => {
  const none = M.computeIns(history([acc(A, "Account One", "claude", null)], [tot(A, 100)]), "", LV, NOW);
  assert.strictEqual(none.sub, null);
  assert.strictEqual(none.unused, null);
  assert.strictEqual(none.cost, null);
  const credits = M.computeIns(history([acc(A, "Account One", "claude", null)], [tot(A, 100, 12)]), "", LV, NOW);
  assert.strictEqual(credits.cost, 12);
  assert.strictEqual(credits.unused, null);
});

test("trends: compared only when tracking ran for the whole previous period", () => {
  const since = "2026-11-17T15:00:00.000Z", sinceMs = Date.parse(since);
  const rep = (firstMs) => ({ since, first_at: firstMs == null ? null : new Date(firstMs).toISOString() });
  const edge = sinceMs - 30 * DAY + DAY;
  assert.strictEqual(M.trendsComparable(rep(edge), {}, 30), true);
  assert.strictEqual(M.trendsComparable(rep(edge + 1), {}, 30), false);
  assert.strictEqual(M.trendsComparable(rep(edge), null, 30), false);
  assert.strictEqual(M.trendsComparable(rep(null), {}, 30), false);
});

test("trends: the previous period's figures", () => {
  assert.strictEqual(M.trends(null, false), null);
  const ptot = [{ w: 10, blk: 60, blkw: 30, act: 5, hs: 1, hw: 2 }, { w: 5, blk: 0, act: 1, hs: 0, hw: 0 }];
  assert.deepStrictEqual(M.trends(ptot, true), { W: 15, BLK: 60, BLKW: 30, ACT: 6, HW: 2, HITS: 3 });
  assert.deepStrictEqual(M.trends(ptot, false), { W: 15, BLK: 60, BLKW: 60, ACT: 6, HW: 2, HITS: 3 });
});

test("trends in computeIns: shown with a fully tracked previous period, per provider too", () => {
  const d = history([acc(A, "Account One", "claude", null), acc(C, "Account Codex", "codex", null)], [tot(A, 100), tot(C, 50)]);
  d.previous = { names: [], totals: [tot(A, 40), tot(C, 70)] };
  const c = M.computeIns(d, "", LV, NOW);
  assert.deepStrictEqual(c.P_, { W: 110, BLK: 0, BLKW: 0, ACT: 0, HW: 0, HITS: 0 });
  assert.deepStrictEqual(c.byProv.map((b) => [b.p, b.PW]), [["claude", 40], ["codex", 70]]);
  d.report.first_at = "2026-12-01T15:00:00.000Z";
  const late = M.computeIns(d, "", LV, NOW);
  assert.strictEqual(late.P_, null);
  assert.deepStrictEqual(late.byProv.map((b) => b.PW), [null, null]);
});

test("rebalance finding: Blocked minutes paired with a same-provider Account under the level that same week", () => {
  const E = "2026-12-10T15:00:00.000Z", end = Date.parse(E);
  const accs = M.insAccounts({ report: { names: [{ a: D, n: "Account Removed", pr: "claude", last: null }] },
    accounts: [acc(A, "Account Busy", "claude", null), acc(B, "Account Quiet", "claude", null), acc(C, "Account Codex", "codex", null)] });
  const wk = (a, peak, e) => ({ a, k: "seven_day", kind: "weekly", e: e || E, end: Date.parse(e || E), peak });
  const ev = (a, startMs, min) => ({ a, start: new Date(startMs).toISOString(), min });
  /* the removed Account D comes first and ties with B on minutes, so D would win without the removed-Account rule */
  const windows = [wk(D, 5), wk(B, 10), wk(C, 5), wk(A, 100)];
  const f = M.rebalanceFinding([ev(A, end - 2 * DAY, 120), ev(A, end - DAY, 30), ev(A, end + DAY, 500)], windows, accs, now, 30);
  assert.strictEqual(f.from, accs.get(A));
  assert.strictEqual(f.to, accs.get(B));
  assert.strictEqual(f.weekStart, end - 7 * DAY);
  assert.strictEqual(f.peak, 10);
  assert.strictEqual(f.min, 150);
  assert.strictEqual(M.rebalanceFinding([ev(A, end - DAY, 60)], [wk(B, 30)], accs, now, 30), null, "at the level is not under it");
  assert.strictEqual(M.rebalanceFinding([ev(A, end - DAY, 60)], [wk(B, 10)], accs, end - 1, 30), null, "the week has not ended");
  assert.strictEqual(M.rebalanceFinding([ev(A, end - DAY, 0)], [wk(B, 10)], accs, now, 30), null, "no Blocked minutes");
  assert.strictEqual(M.rebalanceFinding([ev(C, end - DAY, 60)], [wk(B, 10)], accs, now, 30), null, "another provider");
});
