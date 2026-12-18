// Endpoint tests for the main agent versus sub-agent split in Insights (Conversations part, v 4).
// They call the served function over HTTP only. Nothing here imports from supabase/functions/.
// dbQuery is used only to add this file's own Accounts and Limit snapshots (the function has no way
// to create them); results are never read through it, and nothing is deleted.
// Every name (Account, Project, Machine, Conversation) is unique per run, so figures are exact even
// when rows from earlier runs are still in the database.
//
// Seed (all times UTC, "days ago" at the given hour and minute). Weights are in claude_usage_weights().
//   A  (shared Account), Machine amc-R
//      c1 day 2, Project 1: main opus-5-5    10:00-10:30 req 2, 1000 in, 100 out          total 1100, Weighted 1500
//                           sub  sonnet-5-5  10:05-10:20 req 3, 400 in, 800 cw, 10000 cr, 320 out
//                                                                                        total 11520, Weighted 1750
//      c2 day 1, Project 1: main opus-5-5    09:00-09:10 req 1, 200 in, 20 out            total 220, Weighted 300
//      c3 day 1, Project 2: sub  haiku-5-5   11:00-11:05 req 4, 1000 in, 1000 out        total 2000, Weighted 150
//      c4 day 9, Project 1: sub  haiku-5-5   10:00-10:05 req 5, 100 in, 100 out          total 200, Weighted 15
//      weekly snapshots 10:00 10, 10:05 12, 10:10 15, 10:15 15 on day 2 -> 5 Points, all covered
//   P  personal Account: c5 day 1 with a main and a sub row
//   unmatched email: c6 day 1, a sub row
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
const MC = `amc-${R}`;
const P1 = `apr-${R}-1`, P2 = `apr-${R}-2`, PP = `apr-${R}-p`, PU = `apr-${R}-u`;
const UNMATCHED = `au-${R}@example.test`;
const id = (s: string) => `ag-${R}-${s}`;

const ingest = (conversations: unknown[]) => post("ingest", { conversations }, env.keys.reporter);
const history = (key: string, days = 7) => post("history", { days, tz: "UTC" }, key);
const conv = (key: string, extra: Record<string, unknown> = {}) => post("conversations", { days: 7, tz: "UTC", ...extra }, key);
const n = (v: unknown) => Number(v);

/** Adds one Claude Account (same insert as helpers.ts) and returns its id and email. */
async function addAccount(label: string, personal: boolean): Promise<{ id: string; email: string; name: string }> {
  const email = `${label}-${R}@example.test`;
  const name = `${label} ${R}`;
  const [row] = await dbQuery<{ id: string }>(
    `insert into claude_usage_accounts (provider, kind, name, account_email, sealed_access, team, personal, last_fetched_at)
     values ('claude', 'setup_token', $1, $2, 'test', 'Team G', $3, '2999-01-01') returning id`,
    [name, email, personal],
  );
  return { id: row.id, email, name };
}

/** One weekly meter per snapshot, [time, percent]. */
async function seedSnaps(acc: { id: string; email: string; name: string }, snaps: [Date, number][]): Promise<void> {
  for (const [t, p] of snaps) {
    const meters = [{ key: "seven_day", label: "Weekly / all models", kind: "weekly", percent: p, resets_at: RESET }];
    await dbQuery(
      `insert into claude_usage_history (account_id, provider, account_name, account_email, taken_at, meters, personal)
       values ($1, 'claude', $2, $3, $4::timestamptz, $5::text::jsonb, false)`,
      [acc.id, acc.name, acc.email, t.toISOString(), JSON.stringify(meters)],
    );
  }
}

/** A report row with every token kind, the agent kind and first_at / last_at set explicitly. */
function row(agent: "main" | "sub", model: string, first: Date, last: Date, requests: number, input: number, cache_write: number, cache_read: number, output: number) {
  return makeRow(first, {
    model,
    agent,
    first_at: first.toISOString(),
    last_at: last.toISOString(),
    requests,
    input,
    cache_write,
    cache_read,
    output,
    max_context: input + cache_write + cache_read,
    tool_calls: 0,
    tool_errors: 0,
  });
}

type Seeded = { A: string; P: string };
let seeded: Promise<Seeded> | null = null;
function seed(): Promise<Seeded> {
  seeded ??= (async () => {
    const ga = await addAccount("ga", false);
    const gp = await addAccount("gp", true);
    const mk = (email: string, cid: string, project: string, r: ReturnType<typeof row>[]) =>
      makeConversation(email, r, { id: id(cid), project, machine: MC });
    const r = await ingest([
      mk(ga.email, "c1", P1, [
        row("main", "claude-opus-5-5", at(2, 10, 0), at(2, 10, 30), 2, 1000, 0, 0, 100),
        row("sub", "claude-sonnet-5-5", at(2, 10, 5), at(2, 10, 20), 3, 400, 800, 10000, 320),
      ]),
      mk(ga.email, "c2", P1, [row("main", "claude-opus-5-5", at(1, 9, 0), at(1, 9, 10), 1, 200, 0, 0, 20)]),
      mk(ga.email, "c3", P2, [row("sub", "claude-haiku-5-5", at(1, 11, 0), at(1, 11, 5), 4, 1000, 0, 0, 1000)]),
      mk(ga.email, "c4", P1, [row("sub", "claude-haiku-5-5", at(9, 10, 0), at(9, 10, 5), 5, 100, 0, 0, 100)]),
      mk(gp.email, "c5", PP, [
        row("main", "claude-opus-5-5", at(1, 12, 0), at(1, 12, 10), 1, 500, 0, 0, 50),
        row("sub", "claude-opus-5-5", at(1, 12, 2), at(1, 12, 8), 2, 300, 0, 0, 30),
      ]),
      mk(UNMATCHED, "c6", PU, [row("sub", "claude-opus-5-5", at(1, 13, 0), at(1, 13, 5), 1, 100, 0, 0, 10)]),
    ]);
    assertEquals(r.status, 200, JSON.stringify(r.json));
    await seedSnaps(ga, [[at(2, 10, 0), 10], [at(2, 10, 5), 12], [at(2, 10, 10), 15], [at(2, 10, 15), 15]]);
    return { A: ga.id, P: gp.id };
  })();
  return seeded;
}

/** The `agents` rows of an Account as plain numbers, by agent kind. */
function agentsOf(json: L, a: string | null): Record<string, L> {
  const out: Record<string, L> = {};
  for (const x of json.conversations.agents.filter((x: L) => x.a === a)) {
    assert(!(x.ag in out), `one ${x.ag} row for ${a}`);
    out[x.ag] = { ...x, n: n(x.n), req: n(x.req), in: n(x.in), cw: n(x.cw), cr: n(x.cr), out: n(x.out), tot: n(x.tot), wt: n(x.wt), ep: x.ep === null ? null : n(x.ep) };
  }
  return out;
}
const top = (json: L, c: string): L => json.conversations.top.find((x: L) => x.c === c);
/** Runs `fn` with hide names set to `on` (as admin) and restores the earlier value afterwards. */
async function withHideNames(on: boolean, fn: () => Promise<void>): Promise<void> {
  const prefs = (await post("list", {}, env.keys.admin)).json.prefs ?? {};
  const was = prefs.hide_names === true;
  try {
    assertEquals((await post("set_hide_names", { on }, env.keys.admin)).status, 200);
    await fn();
  } finally {
    assertEquals((await post("set_hide_names", { on: was }, env.keys.admin)).status, 200);
  }
}
const sub3 = (t: L) => [n(t.stot), n(t.swt), n(t.sreq)];

const MAIN_A = { a: "", ag: "main", n: 2, req: 3, in: 1200, cw: 0, cr: 0, out: 120, tot: 1320, wt: 1800, ep: 2.43 };
const SUB_A = { a: "", ag: "sub", n: 2, req: 7, in: 1400, cw: 800, cr: 10000, out: 1320, tot: 13520, wt: 1900, ep: 2.57 };

Deno.test("AG1 totals by agent kind for an Account", OPTS, async () => {
  const s = await seed();
  const j = (await history(env.keys.admin)).json;
  assertEquals(j.conversations.v, 4);
  const a = agentsOf(j, s.A);
  assertEquals(Object.keys(a).sort(), ["main", "sub"]);
  assertEquals(a.main, { ...MAIN_A, a: s.A });
  assertEquals(a.sub, { ...SUB_A, a: s.A });
  assertEquals(Object.keys(agentsOf(j, s.P)), [], "no row for the personal Account");
  assert(j.conversations.agents.every((x: L) => x.a !== null), "no unmatched row for the admin");
});

Deno.test("AG2 each Conversation carries its sub-agent part", OPTS, async () => {
  await seed();
  // Narrow by this run's unique Projects so other runs' rows can never push these out of top.
  const p1 = (await conv(env.keys.admin, { project: P1 })).json;
  const p2 = (await conv(env.keys.admin, { project: P2 })).json;
  const c1 = top(p1, id("c1")), c2 = top(p1, id("c2")), c3 = top(p2, id("c3"));
  assert(c1 && c2 && c3, "c1, c2 and c3 are in top");
  assertEquals([sub3(c1), c1.sub], [[11520, 1750, 3], true]);
  assertEquals([sub3(c2), c2.sub], [[0, 0, 0], false]);
  assertEquals([sub3(c3), c3.sub], [[2000, 150, 4], true]);
  assertEquals(top(p1, id("c4")), undefined, "the day 9 Conversation is outside the range");
  const j = (await history(env.keys.admin)).json;
  for (const list of [j.conversations.top, j.conversations.big]) {
    for (const r of list) {
      for (const f of ["stot", "swt", "sreq"]) assertEquals(typeof r[f], "number", `${f} of ${r.c}`);
    }
  }
});

Deno.test("AG3 personal and unmatched rows are for the owner key only", OPTS, async () => {
  const s = await seed();
  const owner = (await history(env.keys.owner)).json;
  const p = agentsOf(owner, s.P);
  assertEquals(Object.keys(p).sort(), ["main", "sub"]);
  assertEquals([p.main.n, p.main.req, p.main.tot, p.main.wt], [1, 1, 550, 750]);
  assertEquals([p.sub.n, p.sub.req, p.sub.tot, p.sub.wt], [1, 2, 330, 450]);
  // Other runs leave unmatched rows, so narrow to this run's Project.
  const u = (await conv(env.keys.owner, { project: PU })).json;
  const nul = agentsOf(u, null);
  assertEquals(Object.keys(nul), ["sub"]);
  assertEquals([nul.sub.n, nul.sub.req, nul.sub.tot, nul.sub.ep], [1, 1, 110, null]);
  for (const key of [env.keys.admin, env.keys.viewer]) {
    const j = (await history(key)).json;
    assertEquals(Object.keys(agentsOf(j, s.P)), []);
    assert(j.conversations.agents.every((x: L) => x.a !== null), "no unmatched row");
  }
  // A viewer may only filter by a real Project name while hide names is off, so set it off explicitly.
  await withHideNames(false, async () => {
    for (const key of [env.keys.admin, env.keys.viewer]) {
      const only = await conv(key, { project: PU });
      assertEquals(only.status, 200, JSON.stringify(only.json));
      assertEquals(only.json.conversations.agents.length, 0);
    }
  });
});

Deno.test("AG4 a Project filter narrows the totals", OPTS, async () => {
  const s = await seed();
  const j = (await conv(env.keys.admin, { project: P1 })).json;
  const a = agentsOf(j, s.A);
  assertEquals(a.main, { ...MAIN_A, a: s.A });
  assertEquals([a.sub.n, a.sub.req, a.sub.tot, a.sub.wt], [1, 3, 11520, 1750]);
});

Deno.test("AG5 a model filter narrows the totals but not the share base", OPTS, async () => {
  const s = await seed();
  const j = (await conv(env.keys.admin, { models: ["claude-haiku-5-5"] })).json;
  const a = agentsOf(j, s.A);
  assertEquals(Object.keys(a), ["sub"]);
  assertEquals([a.sub.n, a.sub.req, a.sub.tot, a.sub.wt, a.sub.ep], [1, 4, 2000, 150, 0.2]);
});

Deno.test("AG6 the two agent kinds add up to the models", OPTS, async () => {
  const s = await seed();
  const j = (await history(env.keys.admin)).json;
  const a = agentsOf(j, s.A);
  const models = j.conversations.models.filter((x: L) => x.a === s.A);
  const epModels = models.reduce((t: number, x: L) => t + n(x.ep), 0);
  const totModels = models.reduce((t: number, x: L) => t + n(x.tot), 0);
  assert(Math.abs(a.main.ep + a.sub.ep - epModels) <= 0.02, `ep ${a.main.ep} + ${a.sub.ep} vs ${epModels}`);
  assertEquals(a.main.tot + a.sub.tot, totModels);
});

Deno.test("AG7 viewers with hide names get the figures and no names", OPTS, async () => {
  const s = await seed();
  await withHideNames(true, async () => {
    const admin = (await history(env.keys.admin)).json;
    const res = await history(env.keys.viewer);
    assertEquals(res.status, 200);
    const j = res.json;
    assertEquals(j.conversations.hidden_names, true);
    for (const x of j.conversations.agents) {
      assertEquals(Object.keys(x).sort(), ["a", "ag", "cr", "cw", "ep", "in", "n", "out", "req", "tot", "wt"]);
    }
    assertEquals(agentsOf(j, s.A), agentsOf(admin, s.A));
    // Account A is created per run and holds only this run's Conversations (well under the 25 of top),
    // so the viewer's history top lists c1, c2 and c3. The admin side is read by unique Project.
    const adminP1 = (await conv(env.keys.admin, { project: P1 })).json;
    const adminP2 = (await conv(env.keys.admin, { project: P2 })).json;
    for (const [c, from] of [["c1", adminP1], ["c2", adminP1], ["c3", adminP2]] as [string, L][]) {
      const t = top(j, id(c));
      assert(t, `${c} in the viewer's top`);
      for (const f of ["stot", "swt", "sreq"]) assertEquals(typeof t[f], "number", `${f} of ${c}`);
      assertEquals(sub3(t), sub3(top(from, id(c))));
    }
  });
});

Deno.test("AG8 the range decides which rows count", OPTS, async () => {
  const s = await seed();
  const short = agentsOf((await history(env.keys.admin, 7)).json, s.A);
  assertEquals([short.sub.n, short.sub.req], [2, 7]);
  const long = agentsOf((await history(env.keys.admin, 10)).json, s.A);
  assertEquals([long.sub.n, long.sub.req], [3, 12]);
  assertEquals([long.main.n, long.main.req], [2, 3]);
});
