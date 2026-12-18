// Endpoint tests for the Conversation breakdowns in Insights: usage by Project, Model mix, usage by
// Machine, the large-context list and the `conversations` filter action.
// They call the served function over HTTP only. Nothing here imports from supabase/functions/
// or reads the Conversation tables. dbQuery is used once, to give one Machine a display name.
// Every name (Project, Machine, model) is unique per run, so totals are exact even when rows from
// earlier runs are still in the database.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { dbQuery, makeConversation, makeRow, post, type RowIn, setup } from "./helpers.ts";

const env = await setup();
const R = env.run;
const OPTS = { sanitizeOps: false, sanitizeResources: false };

/** UTC midnight `daysAgo` days back plus the given time: a row there never crosses midnight. */
function at(daysAgo: number, hour: number, min = 0): Date {
  const n = new Date();
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() - daysAgo, hour, min));
}

/** Output tokens for Conversations the owner must see among ALL runs' unmatched rows (same idea as claude_usage_test.ts). */
function bigOut(): number {
  return 100_000_000_000 + (Date.now() - 1_700_000_000_000);
}

const P1 = `bp-${R}-1`, P2 = `bp-${R}-2`, P3 = `bp-${R}-3`, P5 = `bp-${R}-5`, PX = `bp-${R}-x`;
const M1 = `bm-${R}-1`, M2 = `bm-${R}-2`, M3 = `bm-${R}-3`, MX = `bm-${R}-x`;
const MA = `claude-test-${R}-opus-a`, MB = `claude-test-${R}-sonnet-b`, MC = `claude-test-${R}-haiku-c`, MXm = `claude-test-${R}-x`;

const ingest = (conversations: unknown[], key: string | null = env.keys.reporter) => post("ingest", { conversations }, key);
const history = (key: string, days = 30, tz = "UTC") => post("history", { days, tz }, key);
// deno-lint-ignore no-explicit-any
const conv = (key: string, extra: Record<string, any> = {}) => post("conversations", { days: 30, tz: "UTC", ...extra }, key);

type Tally = { req: number; in: number; cw: number; cr: number; out: number; tot: number };
/** Sums of the given rows, in the field names of the report. */
function tally(rows: RowIn[]): Tally {
  const s = (k: keyof RowIn) => rows.reduce((a, r) => a + Number(r[k]), 0);
  const t = { req: s("requests"), in: s("input"), cw: s("cache_write"), cr: s("cache_read"), out: s("output"), tot: 0 };
  t.tot = t.in + t.cw + t.cr + t.out;
  return t;
}
const pick = (e: Tally): Tally => ({ req: e.req, in: e.in, cw: e.cw, cr: e.cr, out: e.out, tot: e.tot });

// deno-lint-ignore no-explicit-any
type L = any;
/** The one entry of `list` for the shared Account whose `field` equals `value` (fails when not exactly one). */
function entry(json: L, list: string, field: string, value: string, a: string | null = env.shared.id): L {
  const hits = json.conversations[list].filter((x: L) => x.a === a && x[field] === value);
  assertEquals(hits.length, 1, `${list} ${field}=${value} for ${a}`);
  return hits[0];
}
const inTop = (json: L, id: string): L => json.conversations.top.find((x: L) => x.c === id);
const inBig = (json: L, id: string): L => json.conversations.big.find((x: L) => x.c === id);

// B1 seed: posted once, awaited by the tests that need it.
const s1 = (id: string, rows: RowIn[], project: string, machine: string) =>
  makeConversation(env.shared.email, rows, { id: `t-${R}-${id}`, project, machine });
const c1 = s1("b1", [
  makeRow(at(1, 3), { model: MA, requests: 3, input: 10, cache_write: 20, cache_read: 30, output: 40, max_context: 60 }),
  makeRow(at(2, 3), { model: MB, requests: 5, input: 1, cache_write: 2, cache_read: 3, output: 4, max_context: 6 }),
], P1, M1);
const c2 = s1("b2", [
  makeRow(at(1, 5), { model: MA, requests: 7, input: 100, cache_write: 200, cache_read: 300, output: 400, max_context: 600 }),
], P1, M2);
const c3 = s1("b3", [
  makeRow(at(3, 4), { model: MB, agent: "sub", requests: 11, input: 1000, cache_write: 2000, cache_read: 3000, output: 4000, max_context: 6000 }),
], P2, M1);
let seeded: Promise<void> | null = null;
function seed(): Promise<void> {
  seeded ??= (async () => {
    const r = await ingest([c1, c2, c3]);
    assertEquals(r.status, 200, JSON.stringify(r.json));
    await dbQuery("update claude_usage_machines set display_name = $1 where name = $2", ["Desk " + R, M2]);
  })();
  return seeded;
}

// B5 seed: a large and a larger-than-default Conversation, posted once.
const cHi = makeConversation(env.shared.email, [
  makeRow(at(2, 9), { model: MA, cache_read: 450_000, max_context: 450_000 }),
], { id: `t-${R}-hi`, project: P5 });
const cLo = makeConversation(env.shared.email, [
  makeRow(at(2, 10), { model: MA, cache_read: 300_000, max_context: 300_000 }),
], { id: `t-${R}-lo`, project: P5 });
let seededBig: Promise<void> | null = null;
function seedBig(): Promise<void> {
  seededBig ??= (async () => {
    const r = await ingest([cHi, cLo]);
    assertEquals(r.status, 200, JSON.stringify(r.json));
  })();
  return seededBig;
}

Deno.test("B1 totals by Project, model and Machine", OPTS, async () => {
  await seed();
  const c1rows = c1.rows, c2rows = c2.rows, c3rows = c3.rows;
  for (const key of [env.keys.admin, env.keys.owner]) {
    const j = (await history(key)).json;
    assert(j.conversations.v >= 2, "report is version 2 or later");
    const p1 = entry(j, "projects", "pr", P1);
    assertEquals([p1.n, p1.ctx, pick(p1)], [2, 600, { ...tally([...c1rows, ...c2rows]) }]);
    assertEquals(pick(p1), { req: 15, in: 111, cw: 222, cr: 333, out: 444, tot: 1110 });
    const p2 = entry(j, "projects", "pr", P2);
    assertEquals([p2.n, p2.ctx, pick(p2)], [1, 6000, tally(c3rows)]);
    assertEquals(pick(p2), { req: 11, in: 1000, cw: 2000, cr: 3000, out: 4000, tot: 10000 });

    const ma = entry(j, "models", "m", MA);
    assertEquals([ma.n, pick(ma)], [2, tally([c1rows[0], ...c2rows])]);
    assertEquals(pick(ma), { req: 10, in: 110, cw: 220, cr: 330, out: 440, tot: 1100 });
    const mb = entry(j, "models", "m", MB);
    assertEquals([mb.n, pick(mb)], [2, tally([c1rows[1], ...c3rows])]);
    assertEquals(pick(mb), { req: 16, in: 1001, cw: 2002, cr: 3003, out: 4004, tot: 10010 });

    const m1 = entry(j, "machines", "k", M1);
    assertEquals([m1.mc, m1.n, pick(m1)], [M1, 2, tally([...c1rows, ...c3rows])]);
    assertEquals(pick(m1), { req: 19, in: 1011, cw: 2022, cr: 3033, out: 4044, tot: 10110 });
    const m2 = entry(j, "machines", "k", M2);
    assertEquals([m2.mc, m2.n, m2.req, m2.tot], ["Desk " + R, 1, 7, 1000]);
  }
});

Deno.test("B2 the range limits the breakdowns", OPTS, async () => {
  const row = (daysAgo: number, over: Partial<RowIn>) => makeRow(at(daysAgo, 6), { model: MC, ...over });
  const r4 = row(3, { requests: 2, input: 1, cache_write: 2, cache_read: 3, output: 4, max_context: 6 });
  const r5 = row(10, { requests: 4, input: 10, cache_write: 20, cache_read: 30, output: 40, max_context: 60 });
  const c4 = makeConversation(env.shared.email, [r4], { id: `t-${R}-b4`, project: P3, machine: M3 });
  const c5 = makeConversation(env.shared.email, [r5], { id: `t-${R}-b5`, project: P3, machine: M3 });
  assertEquals((await ingest([c4, c5])).status, 200);

  const week = (await history(env.keys.admin, 7)).json;
  assertEquals(entry(week, "projects", "pr", P3).n, 1);
  assertEquals(pick(entry(week, "projects", "pr", P3)), tally([r4]));
  assertEquals(entry(week, "models", "m", MC).n, 1);
  assertEquals(pick(entry(week, "models", "m", MC)), tally([r4]));
  assertEquals(entry(week, "machines", "k", M3).n, 1);
  assertEquals(pick(entry(week, "machines", "k", M3)), tally([r4]));

  const month = (await history(env.keys.admin, 30)).json;
  assertEquals(entry(month, "projects", "pr", P3).n, 2);
  assertEquals(pick(entry(month, "projects", "pr", P3)), tally([r4, r5]));
  assertEquals(entry(month, "models", "m", MC).n, 2);
  assertEquals(pick(entry(month, "models", "m", MC)), tally([r4, r5]));
  assertEquals(entry(month, "machines", "k", M3).n, 2);
  assertEquals(pick(entry(month, "machines", "k", M3)), tally([r4, r5]));
});

Deno.test("B3 the time zone changes no breakdown", OPTS, async () => {
  await seed();
  const zones = ["UTC", "Asia/Tokyo", "Pacific/Kiritimati"];
  const views = [];
  for (const tz of zones) {
    const r = await history(env.keys.admin, 30, tz);
    assertEquals(r.status, 200);
    assertEquals(r.json.conversations.tz, tz);
    views.push([
      entry(r.json, "projects", "pr", P1), entry(r.json, "projects", "pr", P2),
      entry(r.json, "models", "m", MA), entry(r.json, "models", "m", MB),
      entry(r.json, "machines", "k", M1), entry(r.json, "machines", "k", M2),
    ]);
  }
  assertEquals(views[1], views[0]);
  assertEquals(views[2], views[0]);
  assertEquals((await history(env.keys.admin, 30, "Not/AZone")).json.conversations.tz, "UTC");
  const c = await conv(env.keys.admin, { tz: "Not/AZone" });
  assertEquals(c.status, 200);
  assertEquals(c.json.tz, "UTC");
  assertEquals(c.json.conversations.tz, "UTC");
});

Deno.test("B4 personal and unmatched usage is owner only", OPTS, async () => {
  const mk = (email: string, tag: string) => {
    const v = bigOut();
    return makeConversation(email, [makeRow(at(2, 8), { model: MXm, cache_read: v, max_context: v })], {
      id: `t-${R}-x-${tag}`,
      project: PX,
      machine: MX,
    });
  };
  const personal = mk(env.personal.email, "p"), codex = mk(env.codex.email, "c");
  const unmatched = mk(env.unmatchedEmail, "u"), removed = mk(env.removed.email, "r");
  assertEquals((await ingest([personal, codex, unmatched, removed])).status, 200);
  const ids = [personal.id, codex.id, unmatched.id, removed.id];

  const o = (await history(env.keys.owner)).json;
  const prx = o.conversations.projects.filter((x: L) => x.pr === PX);
  assertEquals(prx.find((x: L) => x.a === env.personal.id)?.n, 1);
  assertEquals(prx.find((x: L) => x.a === null)?.n, 3);
  assert(o.conversations.models.some((x: L) => x.m === MXm), "owner sees the model");
  assert(o.conversations.machines.some((x: L) => x.k === MX), "owner sees the Machine");
  for (const id of ids) assert(inBig(o, id), `owner big list has ${id}`);

  for (const key of [env.keys.admin, env.keys.viewer]) {
    const j = (await history(key)).json.conversations;
    assertEquals(j.projects.filter((x: L) => x.pr === PX).length, 0);
    assertEquals(j.models.filter((x: L) => x.m === MXm).length, 0);
    assertEquals(j.machines.filter((x: L) => x.k === MX).length, 0);
    for (const id of ids) {
      assertEquals(j.top.find((x: L) => x.c === id), undefined);
      assertEquals(j.big.find((x: L) => x.c === id), undefined);
    }
    for (const list of ["counts", "projects", "models", "machines", "big", "bigc"]) {
      assertEquals(j[list].filter((x: L) => x.a === null).length, 0, `no unmatched entry in ${list}`);
    }
    assertEquals(j.bigc.filter((x: L) => x.a === env.personal.id).length, 0);

    const f = (await conv(key, { project: PX })).json.conversations;
    for (const id of ids) {
      assertEquals(f.top.find((x: L) => x.c === id), undefined);
      assertEquals(f.big.find((x: L) => x.c === id), undefined);
    }
    assertEquals(f.counts.length, 0);
  }
  const f = (await conv(env.keys.owner, { project: PX })).json.conversations;
  for (const id of ids) assert(f.top.find((x: L) => x.c === id), `owner filter finds ${id}`);
});

Deno.test("B5 the large-context mark", OPTS, async () => {
  await seedBig();
  const setPrefs = (prefs: Record<string, unknown>, key = env.keys.admin) => post("set_prefs", { prefs }, key);
  const orig = (await post("list", {}, env.keys.admin)).json.prefs ?? {};
  try {
    assertEquals((await setPrefs({ ...orig, conv_large_ctx: 400_000 })).status, 200);
    const a = (await history(env.keys.admin)).json.conversations;
    assertEquals(a.big_ctx, 400_000);
    assert(a.big.find((x: L) => x.c === cHi.id), "c_hi is above the mark");
    assertEquals(a.big.find((x: L) => x.c === cLo.id), undefined);
    assert((a.bigc.find((x: L) => x.a === env.shared.id)?.n ?? 0) >= 1);
    assertEquals((await history(env.keys.viewer)).json.conversations.big_ctx, 400_000);

    assertEquals((await setPrefs({ ...orig, conv_large_ctx: 250_000 })).status, 200);
    const b = (await history(env.keys.admin)).json.conversations;
    const hi = b.big.findIndex((x: L) => x.c === cHi.id), lo = b.big.findIndex((x: L) => x.c === cLo.id);
    assert(hi >= 0 && lo >= 0, "both are above 250000");
    assert(hi < lo, "largest context first");

    for (const [value, want] of [["abc", 150_000], [5, 1000], [99_999_999_999, 10_000_000]]) {
      assertEquals((await setPrefs({ ...orig, conv_large_ctx: value })).status, 200);
      assertEquals((await history(env.keys.admin)).json.conversations.big_ctx, want, `value ${value}`);
    }
    const { conv_large_ctx: _removed, ...without } = orig;
    assertEquals((await setPrefs(without)).status, 200);
    assertEquals((await history(env.keys.admin)).json.conversations.big_ctx, 150_000);

    assertEquals((await setPrefs({ ...orig, conv_large_ctx: 123 }, env.keys.viewer)).status, 403);
    assertEquals((await history(env.keys.admin)).json.conversations.big_ctx, 150_000);
  } finally {
    assertEquals((await post("set_prefs", { prefs: orig }, env.keys.admin)).status, 200);
  }
});

Deno.test("B6 emails reach only admins and the owner", OPTS, async () => {
  await seedBig();
  // Pin the mark below c_hi's context, whatever the local database had, and put it back afterwards.
  const orig = (await post("list", {}, env.keys.admin)).json.prefs ?? {};
  assertEquals((await post("set_prefs", { prefs: { ...orig, conv_large_ctx: 400_000 } }, env.keys.admin)).status, 200);
  try {
    const viewerHistory = (await history(env.keys.viewer)).json;
    const viewerConv = (await conv(env.keys.viewer)).json;
    for (const j of [viewerHistory, viewerConv]) assert(!JSON.stringify(j.conversations).includes('"e":'), "no email key for viewers");
    const admin = inBig((await history(env.keys.admin)).json, cHi.id);
    assert(admin, "admin big list has c_hi");
    assertEquals("e" in admin, false);
    const owner = inBig((await history(env.keys.owner)).json, cHi.id);
    assert(owner, "owner big list has c_hi");
    assertEquals(owner.e, env.shared.email);
  } finally {
    await post("set_prefs", { prefs: orig }, env.keys.admin);
  }
});

Deno.test("B7 the conversations action narrows the report", OPTS, async () => {
  await seed();
  const sharedN = (j: L): number | undefined => j.conversations.counts.find((x: L) => x.a === env.shared.id)?.n;

  const p1 = await conv(env.keys.admin, { project: P1 });
  assertEquals(p1.status, 200);
  assertEquals(typeof p1.json.version, "number");
  assert(p1.json.conversations.v >= 2, "report is version 2 or later");
  assert(inTop(p1.json, c1.id) && inTop(p1.json, c2.id), "c1 and c2 are in Project P1");
  assertEquals(inTop(p1.json, c3.id), undefined);
  assertEquals(sharedN(p1.json), 2);

  const m2 = (await conv(env.keys.admin, { machine: M2 })).json;
  assert(inTop(m2, c2.id));
  assertEquals(inTop(m2, c1.id), undefined);
  assertEquals(inTop(m2, c3.id), undefined);
  assertEquals(sharedN(m2), 1);

  const ma = (await conv(env.keys.admin, { models: [MA] })).json;
  assert(inTop(ma, c1.id) && inTop(ma, c2.id), "c1 and c2 use model A");
  assertEquals(inTop(ma, c3.id), undefined);
  const row = inTop(ma, c1.id);
  assertEquals(row.ms, [MA]);
  assertEquals([row.tot, row.out], [100, 40]); // only the model A row of c1 counts

  const none = (await conv(env.keys.admin, { models: [MA], project: P2 })).json;
  for (const c of [c1, c2, c3]) assertEquals(inTop(none, c.id), undefined);
  assertEquals(sharedN(none), undefined);

  const viewer = await conv(env.keys.viewer, { project: P1 });
  assertEquals(viewer.status, 200);
  assert(inTop(viewer.json, c1.id), "viewer sees c1");

  const all = (await conv(env.keys.admin)).json;
  const hist = (await history(env.keys.admin)).json;
  assertEquals(entry(all, "projects", "pr", P1), entry(hist, "projects", "pr", P1));
});

Deno.test("B8 bad requests and keys", OPTS, async () => {
  const bad: [string, Record<string, unknown>][] = [
    ["project of 201 characters", { project: "p".repeat(201) }],
    ["project 5", { project: 5 }],
    ["machine of 201 characters", { machine: "m".repeat(201) }],
    ['models "x"', { models: "x" }],
    ["models empty", { models: [] }],
    ["51 models", { models: Array.from({ length: 51 }, (_, i) => `m-${i}`) }],
    ["models [1]", { models: [1] }],
    ["model of 101 characters", { models: ["x".repeat(101)] }],
  ];
  for (const [name, extra] of bad) {
    const r = await conv(env.keys.admin, extra);
    assertEquals(r.status, 400, name);
    assert(typeof r.json?.error === "string" && r.json.error.length > 0, name);
  }
  assertEquals((await conv(env.keys.reporter)).status, 403);
  assertEquals((await conv("wrong-key")).status, 401);

  const j = (await history(env.keys.admin)).json.conversations;
  assertEquals(typeof j.big_ctx, "number");
  for (const list of ["projects", "models", "machines", "big", "bigc"]) assert(Array.isArray(j[list]), `${list} is an array`);
});
