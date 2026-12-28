// Endpoint tests for Conversation reports (ingest) and the Conversations part of Insights.
// They call the served function over HTTP only. Nothing here imports from supabase/functions/
// or reads the Conversation tables: rows are looked up through the owner, admin and viewer
// `history` responses by the ids this run created. dbQuery is used only for keys.
import { assert, assertEquals, assertNotEquals } from "jsr:@std/assert@1";
import { applySchema, type ConversationIn, dbQuery, makeConversation, makeRow, post, type RowIn, setup } from "./helpers.ts";

const env = await setup();
const OPTS = { sanitizeOps: false, sanitizeResources: false };

/** UTC midnight `daysAgo` days back plus the given time: a row there never crosses midnight. */
function at(daysAgo: number, hour: number, min = 0): Date {
  const n = new Date();
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() - daysAgo, hour, min));
}

/**
 * Output tokens for Conversations the owner must see among ALL runs' unmatched rows. The owner
 * view groups every unmatched Conversation (no Account) into one group capped at 25 and sorted
 * by total tokens, so older runs' rows share it. A huge value that grows with time keeps this
 * run's rows on top, because later runs get larger numbers (the limit is 1e12).
 */
function bigOut(): number {
  return 100_000_000_000 + (Date.now() - 1_700_000_000_000);
}

const ingest = (conversations: unknown[], key: string | null = env.keys.reporter) => post("ingest", { conversations }, key);
const history = (key: string, days = 30, tz = "UTC") => post("history", { days, tz }, key);
const ownerHistory = () => history(env.keys.owner);

// deno-lint-ignore no-explicit-any
const findTop = (json: any, id: string): any => json?.conversations?.top?.find((x: any) => x.c === id);

async function assertAbsent(ids: string[]): Promise<void> {
  const r = await ownerHistory();
  assertEquals(r.status, 200);
  for (const id of ids) assertEquals(findTop(r.json, id), undefined, `${id} should not be stored`);
}

/** One valid Conversation for the shared Account, starting `daysAgo` days back at 02:00 UTC. */
const sharedConv = (daysAgo = 2, over: Partial<ConversationIn> = {}, rowOver: Partial<RowIn> = {}) =>
  makeConversation(env.shared.email, [makeRow(at(daysAgo, 2), rowOver)], over);

Deno.test("T1 the database script is safe to run twice more", OPTS, async () => {
  const c = sharedConv(2);
  assertEquals((await ingest([c])).status, 200);
  const readKeys = () =>
    dbQuery("select dashboard_key, view_key, owner_key, reporter_key from claude_usage_config where id = 1");
  const keysBefore = JSON.stringify(await readKeys());
  const before = findTop((await ownerHistory()).json, c.id);
  assert(before, "ingested Conversation is in Insights");
  await applySchema();
  await applySchema();
  assertEquals(JSON.stringify(await readKeys()), keysBefore);
  assertEquals(findTop((await ownerHistory()).json, c.id), before);
});

Deno.test("T2 the Reporter key does nothing but ingest", OPTS, async () => {
  const [before] = await dbQuery<{ view_key: string }>("select view_key from claude_usage_config where id = 1");
  const actions = [
    "ping", "list", "history", "get_view_key", "rotate_view_key", "codex_start", "codex_cancel", "codex_finish",
    "start", "finish", "set_meta", "snapshot", "rename", "reorder", "set_prefs", "delete", "nope",
  ];
  for (const action of actions) {
    const r = await post(action, {}, env.keys.reporter);
    assertEquals(r.status, 403, `action ${action}`);
    assertEquals(r.json?.error, "This is a Reporter key. It can only send Conversation reports.", `action ${action}`);
  }
  const [after] = await dbQuery<{ view_key: string }>("select view_key from claude_usage_config where id = 1");
  assertEquals(after.view_key, before.view_key);
  assertEquals(env.keys.viewer, before.view_key);
});

Deno.test("T3 only the Reporter key may ingest", OPTS, async () => {
  const c = sharedConv(2);
  const owner = await ingest([c], env.keys.owner);
  assertEquals(owner.status, 403);
  assertEquals(owner.json?.error, "Only the Reporter key can send Conversation reports.");
  assertEquals((await ingest([c], env.keys.admin)).status, 403);
  assertEquals((await ingest([c], env.keys.viewer)).status, 403);
  assertEquals((await ingest([c], "wrong-key")).status, 401);
  await assertAbsent([c.id]);
});

Deno.test("T4 a bad batch is rejected whole", OPTS, async (t) => {
  // deno-lint-ignore no-explicit-any
  const faults: Record<string, (second: any, first: ConversationIn) => void> = {
    "missing output": (s) => delete s.rows[0].output,
    "output -1": (s) => s.rows[0].output = -1,
    "output 1.5": (s) => s.rows[0].output = 1.5,
    'output "10"': (s) => s.rows[0].output = "10",
    'agent "helper"': (s) => s.rows[0].agent = "helper",
    'day "2026-02-30"': (s) => s.rows[0].day = "2026-02-30",
    "first_at on a different UTC day": (s) => s.rows[0].first_at = at(3, 23).toISOString(),
    "first_at after last_at": (s) => s.rows[0].first_at = at(2, 2, 45).toISOString(),
    "tool_errors above tool_calls": (s) => s.rows[0].tool_errors = 6,
    "max_context above input and cache tokens": (s) => s.rows[0].max_context = 999_999,
    "cache_write_1h above cache_write": (s) => s.rows[0].cache_write_1h = 1001,
    "unknown row key prompt": (s) => s.rows[0].prompt = "x",
    "unknown Conversation key cwd": (s) => s.cwd = "x",
    "project that is a path": (s) => s.project = "C:/work/app",
    "empty machine": (s) => s.machine = "",
    "email not an email": (s) => s.email = "not-an-email",
    "duplicate row key": (s) => s.rows.push(structuredClone(s.rows[0])),
    "duplicate Conversation id": (s, f) => s.id = f.id,
  };
  for (const [name, mutate] of Object.entries(faults)) {
    await t.step(name, async () => {
      const first = sharedConv(2);
      const second = structuredClone(sharedConv(2));
      mutate(second, first);
      const r = await ingest([first, second]);
      assertEquals(r.status, 400, JSON.stringify(r.json));
      assert(typeof r.json?.error === "string" && r.json.error.length > 0);
      await assertAbsent([first.id]);
    });
  }
});

Deno.test("T5 size limits", OPTS, async () => {
  const many = Array.from({ length: 201 }, () => sharedConv(2));
  assertEquals((await ingest(many)).status, 400);

  const rows = Array.from({ length: 501 }, (_, i) => makeRow(at(2, 2), { model: `m-${env.run}-${i}` }));
  const longRows = makeConversation(env.shared.email, rows);
  assertEquals((await ingest([longRows])).status, 400);

  const longProject = sharedConv(2, { project: "p".repeat(201) });
  assertEquals((await ingest([longProject])).status, 400);

  const huge = sharedConv(2, { project: "p".repeat(1_000_001) });
  assertEquals((await ingest([huge])).status, 413);

  await assertAbsent([many[0].id, longRows.id, longProject.id, huge.id]);
});

Deno.test("T6 an empty batch is accepted and stores nothing", OPTS, async () => {
  const r = await ingest([]);
  assertEquals(r.status, 200);
  assertEquals(r.json, { ok: true, conversations: 0, rows: 0, inserted: 0, updated: 0, unchanged: 0 });
});

Deno.test("T7 reports are cumulative and an older one is ignored", OPTS, async () => {
  const c = makeConversation(env.shared.email, [makeRow(at(2, 4), { output: 100 })]);
  const first = await ingest([c]);
  assertEquals(first.status, 200);
  assertEquals(first.json, { ok: true, conversations: 1, rows: 1, inserted: 1, updated: 0, unchanged: 0 });
  const entry = findTop((await ownerHistory()).json, c.id);
  assertEquals(entry?.out, 100);

  const again = await ingest([c]);
  assertEquals([again.json.inserted, again.json.updated, again.json.unchanged], [0, 0, 1]);
  assertEquals(findTop((await ownerHistory()).json, c.id), entry);

  const later = structuredClone(c);
  later.rows[0].output = 150;
  later.rows[0].last_at = at(2, 5).toISOString();
  const up = await ingest([later]);
  assertEquals([up.json.inserted, up.json.updated, up.json.unchanged], [0, 1, 0]);
  assertEquals(findTop((await ownerHistory()).json, c.id)?.out, 150);

  const older = structuredClone(c);
  older.rows[0].output = 120;
  older.rows[0].last_at = at(2, 4, 45).toISOString();
  const stale = await ingest([older]);
  assertEquals([stale.json.inserted, stale.json.updated, stale.json.unchanged], [0, 0, 1]);
  assertEquals(findTop((await ownerHistory()).json, c.id)?.out, 150);
});

Deno.test("T8 a Conversation shows every field", OPTS, async () => {
  const opus = "claude-opus-4-5-20251101";
  const haiku = "claude-haiku-4-5";
  const small = { input: 10, cache_write: 100, cache_read: 500, output: 20, max_context: 600 };
  const rows = [
    makeRow(at(3, 2), { model: opus }),
    makeRow(at(3, 3), { model: haiku, agent: "sub", ...small }),
    makeRow(at(2, 5), { model: haiku, ...small }),
  ];
  const c = makeConversation(env.shared.email, rows);
  assertEquals((await ingest([c])).status, 200);
  const r = await ownerHistory();
  assert(r.json.version >= 5, "function version");
  const e = findTop(r.json, c.id);
  assert(e, "Conversation present");
  const sum = (k: keyof RowIn) => rows.reduce((s, x) => s + Number(x[k]), 0);
  assertEquals(e.a, env.shared.id);
  assertEquals(e.pr, c.project);
  assertEquals(e.mc, c.machine);
  assertEquals(e.ms, [opus, haiku]);
  assertEquals(Date.parse(e.start), Date.parse(rows[0].first_at));
  assertEquals(Date.parse(e.end), Date.parse(rows[2].last_at));
  assertEquals(e.mins, Math.round((Date.parse(rows[2].last_at) - Date.parse(rows[0].first_at)) / 60000));
  assertEquals([e.req, e.in, e.cw, e.cr, e.out], [sum("requests"), sum("input"), sum("cache_write"), sum("cache_read"), sum("output")]);
  assertEquals(e.tot, sum("input") + sum("cache_write") + sum("cache_read") + sum("output"));
  assertEquals(e.ctx, 4000);
  assertEquals([e.tools, e.terr], [sum("tool_calls"), sum("tool_errors")]);
  assertEquals(e.sub, true);
});

Deno.test("T9 range and time zone", OPTS, async () => {
  const recent = sharedConv(3);
  const old = sharedConv(10);
  assertEquals((await ingest([recent, old])).status, 200);
  const week = await history(env.keys.owner, 7);
  assert(findTop(week.json, recent.id), "3 days ago is inside 7 days");
  assertEquals(findTop(week.json, old.id), undefined);
  const month = await history(env.keys.owner, 30);
  assert(findTop(month.json, recent.id));
  assert(findTop(month.json, old.id));
  assertEquals((await history(env.keys.owner, 7, "Asia/Tokyo")).json.conversations.tz, "Asia/Tokyo");
  assertEquals((await history(env.keys.owner, 7, "Not/AZone")).json.conversations.tz, "UTC");
});

Deno.test("T10 personal and unmatched Conversations are owner only", OPTS, async () => {
  const mixedCase = env.shared.email[0].toUpperCase() + env.shared.email.slice(1).replace("example", "EXAMPLE");
  const shared = makeConversation(mixedCase, [makeRow(at(2, 6))]);
  const personal = makeConversation(env.personal.email, [makeRow(at(2, 7))]);
  // Very large counts so these rank into the owner's shared top 25 of unmatched rows (see bigOut).
  const big = () => [makeRow(at(2, 8), { output: bigOut() })];
  const codex = makeConversation(env.codex.email, big());
  const unmatched = makeConversation(env.unmatchedEmail, big());
  const removed = makeConversation(env.removed.email, big());
  assertEquals((await ingest([shared, personal, codex, unmatched, removed])).status, 200);

  const o = (await ownerHistory()).json;
  assertEquals(findTop(o, shared.id)?.a, env.shared.id);
  assertEquals(findTop(o, personal.id)?.a, env.personal.id);
  assertEquals(findTop(o, personal.id)?.p, true);
  for (const c of [codex, unmatched, removed]) {
    const e = findTop(o, c.id);
    assert(e, `owner sees ${c.id}`);
    assertEquals(e.a, null);
  }

  for (const key of [env.keys.admin, env.keys.viewer]) {
    const j = (await history(key)).json;
    assertEquals(findTop(j, shared.id)?.a, env.shared.id);
    for (const c of [personal, codex, unmatched, removed]) assertEquals(findTop(j, c.id), undefined);
    const counts: { a: string | null; n: number }[] = j.conversations.counts;
    assertEquals(counts.filter((x) => x.a === null).length, 0);
    assertEquals(counts.filter((x) => x.a === env.personal.id).length, 0);
    const n = counts.find((x) => x.a === env.shared.id)?.n ?? 0;
    assert(n >= j.conversations.top.filter((x: { a: string }) => x.a === env.shared.id).length && n >= 1);
  }
});

Deno.test("T11 making an Account personal hides its past Conversations", OPTS, async () => {
  const c = sharedConv(2);
  assertEquals((await ingest([c])).status, 200);
  const adminSees = async () => (await history(env.keys.admin)).json;
  assert(findTop(await adminSees(), c.id), "visible before");
  try {
    assertEquals((await post("set_meta", { id: env.shared.id, personal: true }, env.keys.owner)).status, 200);
    const hidden = await adminSees();
    assertEquals(findTop(hidden, c.id), undefined);
    assertEquals(hidden.conversations.counts.filter((x: { a: string | null }) => x.a === env.shared.id).length, 0);
    assertEquals(findTop((await ownerHistory()).json, c.id)?.p, true);
  } finally {
    await post("set_meta", { id: env.shared.id, personal: false }, env.keys.owner);
  }
  assert(findTop(await adminSees(), c.id), "visible again after restoring");
});

Deno.test("T12 viewers get no cost field or email", OPTS, async () => {
  const c = sharedConv(2);
  assertEquals((await ingest([c])).status, 200);
  const viewer = (await history(env.keys.viewer)).json;
  assert(findTop(viewer, c.id), "viewer sees the Conversation");
  const text = JSON.stringify(viewer.conversations);
  assert(!/cost|usd|price/i.test(text), "no cost-like key");
  assert(!text.includes('"e":'), "no email key");
  const admin = findTop((await history(env.keys.admin)).json, c.id);
  assertEquals(admin?.e, env.shared.email);
  assertNotEquals(admin?.e, undefined);
});

Deno.test("T13 the setup check covers the Conversation tables", OPTS, async () => {
  const r = await post("list", {}, env.keys.admin);
  assertEquals(r.status, 200);
  assert(r.json.version >= 5, "function version");
  assertEquals(r.json.setup.conversations, true);
});
