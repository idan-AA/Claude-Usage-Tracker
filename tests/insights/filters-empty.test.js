process.env.TZ = "America/New_York";
/* The Team filter and the Account filter each narrow every figure, and empty report data says "no data".
   Hand-made data: made-up Accounts, Teams and ids only, no real names, emails or tokens. */
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { toPlain } = require("./capture.js");
const M = require(path.join(__dirname, "..", "..", "netlify-deploy", "insights-measures.js"));

const NOW = "2026-12-17T15:00:00.000Z";
const SINCE = "2026-11-17T15:00:00.000Z";
const LV = { under: 30, moreH: 2 };
const E1 = "2026-12-10T15:00:00.000Z", E2 = "2026-12-03T15:00:00.000Z";

const A = "f6000000-0000-4000-8000-000000000001";
const B = "f6000000-0000-4000-8000-000000000002";
const C = "f6000000-0000-4000-8000-000000000003";
const D = "f6000000-0000-4000-8000-000000000004";
const IDS = [A, B, C, D];
const TEAM = { [A]: "Red", [B]: "Blue", [C]: "Red", [D]: "Blue" };
const PROV = { [A]: "claude", [B]: "claude", [C]: "codex", [D]: "claude" };
const COST = { [A]: 200, [B]: null, [C]: 20, [D]: 100 };

/* every kind of report row for each Account, with different numbers per Account, so any row that leaks through a filter changes a figure */
function history() {
  const n = (a) => IDS.indexOf(a) + 1;
  const win = (a, k, kind, e, peak, hit) => ({ a, k, l: k === "model:fable" ? "Fable" : k, kind, e, mins: kind === "session" ? 300 : null, peak, f: e, la: e, n: 10, hit: hit || null });
  const windows = [], daily = [], heat = [], surfaces = [], events = [];
  for (const a of IDS) {
    const i = n(a);
    windows.push(win(a, "seven_day", "weekly", E1, i === 4 ? 10 : 20 * i), win(a, "seven_day", "weekly", E2, 15 * i, i === 2 ? "2026-12-02T15:00:00.000Z" : null),
      win(a, "five_hour", "session", "2026-12-09T20:00:00.000Z", 100, "2026-12-09T18:00:00.000Z"));
    if (PROV[a] === "claude") windows.push(win(a, "model:fable", "model", E1, 5 * i), win(a, "scoped:Fable", "other", E1, 30 * i > 100 ? 100 : 30 * i, i === 4 ? "2026-12-09T15:00:00.000Z" : null));
    daily.push({ a, d: "2026-11-2" + i, w: 3 * i, s: i, x: 0, u: 0, act: 10 * i, blk: 7 * i, blkw: 2 * i });
    heat.push({ a, dow: i, h: i + 8, w: 2 * i });
    surfaces.push({ a, k: "surface:chat", l: "Chat", kind: "surface", p: 4 * i }, { a, k: i % 2 ? "codex:secondary" : "scoped:Opus", l: "x", kind: "other", p: 6 * i });
    events.push({ a, start: "2026-12-0" + (4 + i) + "T12:00:00.000Z", end: "2026-12-0" + (4 + i) + "T14:00:00.000Z", min: 30 * i, l: "Weekly / all models" });
  }
  return {
    days: 30, now: NOW,
    accounts: IDS.map((a) => ({ id: a, name: "Account " + n(a), provider: PROV[a], team: TEAM[a], monthly_cost: COST[a], plan: "max", personal: false })),
    previous: { names: IDS.map((a) => ({ a, n: "Account " + n(a), pr: PROV[a] })), totals: IDS.map((a) => ({ a, w: 11 * n(a), s: 0, x: 0, u: 0, act: n(a), blk: 9 * n(a), blkw: n(a), hs: 1, hw: n(a) % 2 })) },
    report: {
      since: SINCE, until: NOW, first_at: "2026-10-01T15:00:00.000Z", snapshots: 100, wh: { days: [1, 2, 3, 4, 5], from: 9, to: 18 },
      names: IDS.map((a) => ({ a, n: "Account " + n(a), pr: PROV[a], plan: "max", last: NOW })),
      totals: IDS.map((a) => ({ a, w: 50 * n(a), s: 4 * n(a), x: n(a), u: n(a) === 2 ? 9 : 0, act: 100 * n(a), blk: 70 * n(a), blkw: 20 * n(a), hs: n(a), hw: n(a) === 2 ? 1 : 0 })),
      daily, heat, surfaces, events, windows,
    },
  };
}

/* the same history with only the given Accounts in it */
function only(d, ids) {
  const k = (x) => ids.includes(x.a);
  const out = JSON.parse(JSON.stringify(d));
  out.accounts = out.accounts.filter((a) => ids.includes(a.id));
  for (const f of ["names", "totals", "daily", "heat", "surfaces", "events", "windows"]) out.report[f] = out.report[f].filter(k);
  out.previous.names = out.previous.names.filter(k);
  out.previous.totals = out.previous.totals.filter(k);
  return out;
}

/* every figure of the result, as plain JSON; R (the report as given) and accs (everyone, for the filter list) are not figures */
/* every result field but R and accs, taken from the captured field list so a new field is listed in one place only */
const FIGURES = require("./expected.json").fields.filter((f) => f !== "R" && f !== "accs");
const figures = (c) => Object.fromEntries(FIGURES.map((f) => [f, JSON.parse(JSON.stringify(toPlain(c[f])))]));

test("FIGURES lists every field but R and accs", () => {
  const c = M.computeIns(history(), "", LV, NOW);
  assert.deepStrictEqual(Object.keys(c).filter((f) => f !== "R" && f !== "accs"), FIGURES);
});

for (const [name, filter, ids] of [["the Team filter", "team:Red", [A, C]], ["the other Team", "team:Blue", [B, D]], ["the Account filter", "id:" + B, [B]], ["the Account filter on a Codex Account", "id:" + C, [C]]]) {
  test(name + " narrows every figure to its Accounts", () => {
    const all = figures(M.computeIns(history(), "", LV, NOW));
    const narrowed = figures(M.computeIns(history(), filter, LV, NOW));
    const alone = figures(M.computeIns(only(history(), ids), "", LV, NOW));
    for (const f of FIGURES) assert.deepStrictEqual(narrowed[f], alone[f], f);
    for (const f of ["rows", "W", "BLK", "BLKW", "ACT", "HS", "capacity", "byDay", "grid", "surfaces", "other", "events", "wins", "daily", "P_"]) {
      assert.notDeepStrictEqual(narrowed[f], all[f], f + " is narrowed");
    }
  });
}

test("the test history exercises the figures it narrows", () => {
  const c = M.computeIns(history(), "", LV, NOW);
  assert.ok(c.cost > 0 && c.unused > 0 && c.sub > 0, "cost and unused spend");
  assert.ok(c.models.length === 1 && c.models[0].share && c.models[0].cap, "models");
  assert.ok(c.rebalance, "rebalance finding");
  assert.ok(c.P_, "trends");
  assert.ok(c.rows.some((r) => r.sugg === "more") && c.rows.some((r) => r.sugg !== "more"), "Suggestions");
});

test("empty report data: figures that say no data", () => {
  const d = { days: 30, now: NOW, accounts: [], previous: null, report: { since: SINCE, until: NOW } };
  const c = M.computeIns(d, "", LV, NOW);
  assert.deepStrictEqual(c.rows, []);
  assert.deepStrictEqual(c.byProv, []);
  assert.strictEqual(c.capacity, 0, "the page shows a Capacity of 0 as n/a");
  for (const f of ["cost", "sub", "unused", "P_", "rebalance", "wh"]) assert.strictEqual(c[f], null, f);
  for (const f of ["models", "surfaces", "other", "events", "wins", "daily"]) assert.deepStrictEqual(c[f], [], f);
  assert.strictEqual(c.has5h, false);
  /* today these sums are 0, not "no data": pinned as they are; changing them is a figure change left for a later ticket */
  for (const f of ["W", "X", "U", "BLK", "BLKW", "ACT", "HS", "HW"]) assert.strictEqual(c[f], 0, f);
});

test("a filter with no Account in it: the same no-data figures", () => {
  const c = M.computeIns(history(), "id:f6000000-0000-4000-8000-0000000000ff", LV, NOW);
  assert.deepStrictEqual(c.rows, []);
  assert.deepStrictEqual(c.byProv, []);
  assert.strictEqual(c.capacity, 0);
  for (const f of ["cost", "sub", "unused", "rebalance"]) assert.strictEqual(c[f], null, f);
  assert.deepStrictEqual(c.models, []);
  /* trends: the previous period has no totals in view, so they compare against zeros; pinned as today */
  assert.deepStrictEqual(c.P_, { W: 0, BLK: 0, BLKW: 0, ACT: 0, HW: 0, HITS: 0 });
});
