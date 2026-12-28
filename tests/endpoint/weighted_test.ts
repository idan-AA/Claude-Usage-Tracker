// Endpoint tests for Weighted tokens, estimated weekly Points and coverage in Insights.
// They call the served function over HTTP only. Nothing here imports from supabase/functions/.
// dbQuery is used only to add this file's own Accounts and Limit snapshots (the function has no way
// to create them); results are never read through it, and nothing is deleted.
// Every name (Account, Project, Machine, model) is unique per run, so figures are exact even when
// rows from earlier runs are still in the database.
//
// Seed (all times UTC, "days ago" at the given hour and minute). Weights are in claude_usage_weights().
//   A  a1 opus-5-5  1000 in, 100 out                       Weighted 1500
//      a2 sonnet-4-6 400 in, 800 cw, 10000 cr, 320 out     Weighted 3000
//      weekly snapshots 10:00 10, 10:05 12, 10:10 15, 10:15 15 -> 5 Points, 10 min Active time, all covered
//   B  b1 fable-5-2  100 in, 2000 cr, 50 out               Weighted 800
//      b2 unknown model (default weights) 200 in           Weighted 200
//      snapshots 14:00 20, 14:05 24, 14:10 24, 16:00 30, 16:05 31 -> 11 Points, 20 min; only 4 Points covered
//   D  snapshots only (2 Points, 5 min), no reports
//   E  reports only (26 Conversations), no snapshots
//   P  personal Account, one Conversation, snapshots 12:00 5, 12:05 9
//   unmatched email: one Conversation of 1000 Weighted tokens
import { assert, assertEquals } from "jsr:@std/assert@1";
import { dbQuery, makeConversation, makeRow, post, setup } from "./helpers.ts";

const env = await setup();
const R = env.run;
const OPTS = { sanitizeOps: false, sanitizeResources: false };

/** UTC midnight `daysAgo` days back plus the given time: a row there never crosses midnight. */
function at(daysAgo: number, hour: number, min = 0): Date {
  const n = new Date();
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() - daysAgo, hour, min));
}

// deno-lint-ignore no-explicit-any
type L = any;

const RESET = at(-5, 0).toISOString(); // the same weekly reset for every snapshot
const MW = `wmc-${R}`;
const PA1 = `wpr-${R}-1`, PA2 = `wpr-${R}-2`, PB = `wpr-${R}-b`, PU = `wpr-${R}-u`, PP = `wpr-${R}-p`, PE = `wpr-${R}-e`;
const MYSTERY = `zz-${R}-mystery`;
const UNMATCHED = `wu-${R}@example.test`;
const id = (s: string) => `w-${R}-${s}`;

const ingest = (conversations: unknown[]) => post("ingest", { conversations }, env.keys.reporter);
const history = (key: string, days = 7) => post("history", { days, tz: "UTC" }, key);
const conv = (key: string, extra: Record<string, unknown> = {}) => post("conversations", { days: 7, tz: "UTC", ...extra }, key);

/** Adds one Claude Account (same insert as helpers.ts) and returns its id and email. */
async function addAccount(label: string, personal: boolean): Promise<{ id: string; email: string; name: string }> {
  const email = `${label}-${R}@example.test`;
  const name = `${label} ${R}`;
  const [row] = await dbQuery<{ id: string }>(
    `insert into claude_usage_accounts (provider, kind, name, account_email, sealed_access, team, personal, last_fetched_at)
     values ('claude', 'setup_token', $1, $2, 'test', 'Team W', $3, '2999-01-01') returning id`,
    [name, email, personal],
  );
  return { id: row.id, email, name };
}

/** One weekly meter per snapshot, [time, percent]. Limit snapshots of a personal Account carry personal true. */
async function seedSnaps(acc: { id: string; email: string; name: string }, personal: boolean, snaps: [Date, number][]): Promise<void> {
  for (const [t, p] of snaps) {
    const meters = [{ key: "seven_day", label: "Weekly / all models", kind: "weekly", percent: p, resets_at: RESET }];
    await dbQuery(
      `insert into claude_usage_history (account_id, provider, account_name, account_email, taken_at, meters, personal)
       values ($1, 'claude', $2, $3, $4::timestamptz, $5::text::jsonb, $6)`,
      [acc.id, acc.name, acc.email, t.toISOString(), JSON.stringify(meters), personal],
    );
  }
}

type Kinds = { input: number; cache_write: number; cache_read: number; output: number };
/** A report row with every token kind and first_at / last_at set explicitly (makeRow defaults are not zero). */
function row(model: string, first: Date, last: Date, k: Kinds) {
  return makeRow(first, {
    model,
    first_at: first.toISOString(),
    last_at: last.toISOString(),
    requests: 1,
    input: k.input,
    cache_write: k.cache_write,
    cache_read: k.cache_read,
    output: k.output,
    max_context: k.input + k.cache_write + k.cache_read,
    tool_calls: 0,
    tool_errors: 0,
  });
}
const kinds = (input: number, cache_write: number, cache_read: number, output: number): Kinds => ({ input, cache_write, cache_read, output });

type Seeded = { A: string; B: string; D: string; P: string; E: string };
let seeded: Promise<Seeded> | null = null;
function seed(): Promise<Seeded> {
  seeded ??= (async () => {
    const wa = await addAccount("wa", false);
    const wb = await addAccount("wb", false);
    const wd = await addAccount("wd", false);
    const wp = await addAccount("wp", true);
    const we = await addAccount("we", false);

    const mk = (email: string, cid: string, project: string, r: ReturnType<typeof row>[]) =>
      makeConversation(email, r, { id: id(cid), project, machine: MW });
    const convs = [
      mk(wa.email, "a1", PA1, [row("claude-opus-5-5", at(2, 10, 1), at(2, 10, 8), kinds(1000, 0, 0, 100))]),
      mk(wa.email, "a2", PA2, [row("claude-sonnet-4-6", at(2, 10, 6), at(2, 10, 9), kinds(400, 800, 10000, 320))]),
      mk(wb.email, "b1", PB, [row("claude-fable-5-2", at(2, 14, 1), at(2, 14, 4), kinds(100, 0, 2000, 50))]),
      mk(wb.email, "b2", PB, [row(MYSTERY, at(2, 14, 2), at(2, 14, 3), kinds(200, 0, 0, 0))]),
      mk(UNMATCHED, "u1", PU, [row("claude-opus-5-5", at(2, 10, 2), at(2, 10, 3), kinds(1000, 0, 0, 0))]),
      mk(wp.email, "p1", PP, [row("claude-opus-5-5", at(2, 12, 1), at(2, 12, 3), kinds(500, 0, 0, 0))]),
      mk(we.email, "e1", PE, [row("claude-opus-5-5", at(3, 9, 0), at(3, 9, 0), kinds(0, 0, 0, 20000))]),
    ];
    for (let i = 0; i < 25; i++) {
      convs.push(mk(we.email, `f${i + 1}`, PE, [row("claude-opus-5-5", at(3, 8, i), at(3, 8, i), kinds(0, 0, 1_000_000, 0))]));
    }
    const r = await ingest(convs);
    assertEquals(r.status, 200, JSON.stringify(r.json));

    await seedSnaps(wa, false, [[at(2, 10, 0), 10], [at(2, 10, 5), 12], [at(2, 10, 10), 15], [at(2, 10, 15), 15]]);
    await seedSnaps(wb, false, [[at(2, 14, 0), 20], [at(2, 14, 5), 24], [at(2, 14, 10), 24], [at(2, 16, 0), 30], [at(2, 16, 5), 31]]);
    await seedSnaps(wp, true, [[at(2, 12, 0), 5], [at(2, 12, 5), 9]]);
    await seedSnaps(wd, false, [[at(2, 18, 0), 1], [at(2, 18, 5), 3]]);
    return { A: wa.id, B: wb.id, D: wd.id, P: wp.id, E: we.id };
  })();
  return seeded;
}

/** The one `cov` entry for an Account, with its numbers as numbers (undefined when there is none). */
function cov(json: L, a: string): { w: number; wc: number; act: number; actc: number; wt: number } | undefined {
  const hits = json.conversations.cov.filter((x: L) => x.a === a);
  assert(hits.length <= 1, `at most one cov entry for ${a}`);
  if (!hits.length) return undefined;
  const x = hits[0];
  return { w: Number(x.w), wc: Number(x.wc), act: Number(x.act), actc: Number(x.actc), wt: Number(x.wt) };
}
/** The one `top` row of a Conversation (undefined when absent). */
function top(json: L, c: string): L {
  const hits = json.conversations.top.filter((x: L) => x.c === c);
  assert(hits.length <= 1, `at most one top row for ${c}`);
  return hits[0];
}
/** The one group entry of `list` for an Account whose `field` equals `value`. */
function group(json: L, list: string, a: string, field: string, value: string): L {
  const hits = json.conversations[list].filter((x: L) => x.a === a && x[field] === value);
  assertEquals(hits.length, 1, `${list} ${field}=${value}`);
  return hits[0];
}
function totals(json: L, a: string): L {
  const hits = json.report.totals.filter((x: L) => x.a === a);
  assertEquals(hits.length, 1, `report.totals for ${a}`);
  return hits[0];
}
const n = (v: unknown) => Number(v);

Deno.test("W1 shape and weights", OPTS, async () => {
  await seed();
  const j = (await history(env.keys.admin)).json;
  assert(j.conversations.v >= 3, "report is version 3 or later");
  assert(Array.isArray(j.conversations.cov));
  assert(Array.isArray(j.conversations.wts));
  const wts = j.conversations.wts;
  assertEquals(wts.length, 16);
  assertEquals(wts[0], { l: "Fable 5.2", in: 2, cw: 2.5, cw1h: 4, cr: 0.05, out: 10 });
  assertEquals(wts[wts.length - 1], { l: "Any other model (default)", in: 1, cw: 1.25, cw1h: 2, cr: 0.05, out: 5 });
  assert(j.conversations.top.length > 0);
  for (const r of j.conversations.top) assertEquals(typeof r.wt, "number", `wt of ${r.c}`);
});

Deno.test("W2 Weighted tokens per model", OPTS, async () => {
  await seed();
  const j = (await history(env.keys.admin)).json;
  const want: [string, number, number][] = [["a1", 1500, 1100], ["a2", 3000, 11520], ["b1", 800, 2150], ["b2", 200, 200]];
  for (const [c, wt, tot] of want) {
    const r = top(j, id(c));
    assert(r, `top row ${c}`);
    assertEquals([n(r.wt), n(r.tot)], [wt, tot], c);
  }
});

Deno.test("W2b 1-hour cache writes and newer models", OPTS, async () => {
  // Owner key and one Project of an unmatched email, so no other test's figures move.
  const PN = `wpr-${R}-n`;
  const cases: [string, string, number, number][] = [
    // id, model, 1-hour part of 800 cache writes (plus 1000 cache reads), Weighted tokens
    ["n1", "claude-opus-5-5", 0, 1050],
    ["n2", "claude-opus-5-5", 800, 1650],
    ["n3", "claude-opus-5-6", 400, 1350],
    ["n4", "claude-sonnet-5-6", 0, 525],
    ["n5", "claude-opus-5", 0, 1375],
    ["n6", "claude-opus-5-20260101", 0, 1375],
    ["n7", "claude-opus-5-7", 0, 1050], // not listed: the family's "Other" row, not Opus 5
    ["n8", "claude-sonnet-5-10", 0, 525],
  ];
  const r = await ingest(cases.map(([c, model, h]) =>
    makeConversation(UNMATCHED, [{ ...row(model, at(2, 11, 1), at(2, 11, 2), kinds(0, 800, 1000, 0)), cache_write_1h: h }], { id: id(c), project: PN, machine: MW })
  ));
  assertEquals(r.status, 200, JSON.stringify(r.json));
  const j = (await conv(env.keys.owner, { project: PN })).json;
  for (const [c, model, , wt] of cases) assertEquals(n(top(j, id(c)).wt), wt, `${c} ${model}`);
});

Deno.test("W3 fully covered Account", OPTS, async () => {
  const s = await seed();
  const j = (await history(env.keys.admin)).json;
  assertEquals(cov(j, s.A), { w: 5, wc: 5, act: 10, actc: 10, wt: 4500 });
  assertEquals([n(top(j, id("a1")).ep), n(top(j, id("a2")).ep)], [1.67, 3.33]);
  // One window: this report's weekly Points and Active time equal claude_usage_report's totals.
  const t = totals(j, s.A);
  assertEquals([n(t.w), n(t.act)], [5, 10]);
  assertEquals([n(t.w), n(t.act)], [cov(j, s.A)!.w, cov(j, s.A)!.act]);
});

Deno.test("W4 partly covered Account", OPTS, async () => {
  const s = await seed();
  const j = (await history(env.keys.admin)).json;
  assertEquals(cov(j, s.B), { w: 11, wc: 4, act: 20, actc: 5, wt: 1000 });
  const b1 = n(top(j, id("b1")).ep), b2 = n(top(j, id("b2")).ep);
  assertEquals([b1, b2], [3.2, 0.8]);
  // Only the covered 4 Points are shared; the other 7 are not spread over the Conversations.
  assertEquals(Math.round((b1 + b2) * 100) / 100, 4);
  const t = totals(j, s.B);
  assertEquals([n(t.w), n(t.act)], [11, 20]);
  assertEquals([n(t.w), n(t.act)], [cov(j, s.B)!.w, cov(j, s.B)!.act]);
});

Deno.test("W5 no reports and no Limit snapshots", OPTS, async () => {
  const s = await seed();
  const j = (await history(env.keys.admin)).json;
  assertEquals(cov(j, s.D), { w: 2, wc: 0, act: 5, actc: 0, wt: 0 });
  assertEquals(j.conversations.top.filter((x: L) => x.a === s.D).length, 0);
  assertEquals(cov(j, s.E), { w: 0, wc: 0, act: 0, actc: 0, wt: 1350000 });
});

Deno.test("W6 unmatched and personal", OPTS, async () => {
  const s = await seed();
  const owner = (await history(env.keys.owner)).json;
  assertEquals(cov(owner, s.P), { w: 4, wc: 4, act: 5, actc: 5, wt: 500 });
  assertEquals(n(top(owner, id("p1")).ep), 4);
  assert(owner.conversations.cov.every((x: L) => x.a !== null), "no cov entry for an unmatched row");
  // Unmatched rows are only filtered by Project here: other runs may leave many unmatched rows.
  const u = (await conv(env.keys.owner, { project: PU })).json.conversations;
  const u1 = u.top.find((x: L) => x.c === id("u1"));
  assert(u1, "owner sees u1");
  assertEquals([u1.a, n(u1.wt), u1.ep], [null, 1000, null]);

  for (const key of [env.keys.admin, env.keys.viewer]) {
    const j = (await history(key)).json;
    assertEquals(top(j, id("u1")), undefined);
    assertEquals(top(j, id("p1")), undefined);
    assertEquals(cov(j, s.P), undefined);
    assert(j.conversations.cov.every((x: L) => x.a !== null), "no cov entry for a null Account");
    assertEquals(cov(j, s.A), cov(owner, s.A));
    assertEquals(cov(j, s.B), cov(owner, s.B));
    const only = (await conv(key, { project: PU })).json.conversations;
    assertEquals(only.top.length, 0);
  }
});

Deno.test("W7 filters do not change the share", OPTS, async () => {
  const s = await seed();
  const full = (await history(env.keys.admin)).json;

  const byProject = (await conv(env.keys.admin, { project: PA1 })).json;
  const a1 = top(byProject, id("a1"));
  assertEquals([n(a1.wt), n(a1.ep)], [1500, 1.67]);
  assertEquals(top(byProject, id("a2")), undefined);
  assertEquals(cov(byProject, s.A), cov(full, s.A));

  const byModel = (await conv(env.keys.admin, { models: ["claude-sonnet-4-6"] })).json;
  assertEquals(n(top(byModel, id("a2")).ep), 3.33);
  assertEquals(top(byModel, id("a1")), undefined);

  // Unfiltered group entries.
  const g = (list: string, a: string, field: string, value: string) => {
    const x = group(full, list, a, field, value);
    return [n(x.wt), n(x.ep)];
  };
  assertEquals(g("projects", s.A, "pr", PA1), [1500, 1.67]);
  assertEquals(g("projects", s.A, "pr", PA2), [3000, 3.33]);
  assertEquals(g("projects", s.B, "pr", PB), [1000, 4]);
  assertEquals(g("machines", s.A, "k", MW), [4500, 5]);
  assertEquals(g("machines", s.B, "k", MW), [1000, 4]);
  assertEquals(g("models", s.A, "m", "claude-opus-5-5"), [1500, 1.67]);
  assertEquals(g("models", s.B, "m", MYSTERY), [200, 0.8]);
});

Deno.test("W8 top is the union of the best by total and by Weighted tokens", OPTS, async () => {
  const s = await seed();
  const j = (await history(env.keys.admin)).json;
  const rows = j.conversations.top.filter((x: L) => x.a === s.E);
  assertEquals(rows.length, 26);
  const ids = new Set(rows.map((x: L) => x.c));
  assert(ids.has(id("e1")));
  for (let i = 1; i <= 25; i++) assert(ids.has(id(`f${i}`)), `filler f${i}`);
  // e1 (Weighted 100000) comes before the fillers (50000 each) but has the lowest total (20000).
  assertEquals(rows[0].c, id("e1"));
  assertEquals(n(rows[0].wt), 100000);
  assertEquals(n(rows[0].tot), 20000);
  const lowest = Math.min(...rows.map((x: L) => n(x.tot)));
  assertEquals(n(rows[0].tot), lowest);
  for (const r of rows) assertEquals(n(r.ep), 0, `ep of ${r.c}`);
});

Deno.test("W9 a range before the reports", OPTS, async () => {
  const s = await seed();
  const j = (await history(env.keys.admin, 1)).json;
  for (const a of [s.A, s.B, s.D]) assertEquals(cov(j, a), undefined);
  assertEquals(top(j, id("a1")), undefined);
  assertEquals(top(j, id("b1")), undefined);
});

Deno.test("W10 viewers get the figures but no emails", OPTS, async () => {
  const s = await seed();
  const res = await history(env.keys.viewer);
  assertEquals(res.status, 200);
  const j = res.json;
  const a1 = top(j, id("a1"));
  assert(a1 && typeof a1.wt === "number" && a1.ep != null, "a1 has wt and ep");
  assert(cov(j, s.A), "cov for A");
  assert(!JSON.stringify(j.conversations).includes('"e":'), "no emails for viewers");
});
