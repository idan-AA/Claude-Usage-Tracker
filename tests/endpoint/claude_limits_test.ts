// Endpoint tests for the Limits that the account list sends with each Claude Account (Codex in codex_limits_test.ts).
// They call the served function over HTTP only and never import from supabase/functions/.
// Each hand-made provider response is stored in last_usage of a test Account whose
// last_fetched_at is far in the future, so the function answers from the stored response and
// never calls a provider.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { SAMPLES, type SampleName, T } from "../fixtures/claude_usage_samples.ts";
import { dbQuery, post, setup } from "./helpers.ts";

const env = await setup();
const OPTS = { sanitizeOps: false, sanitizeResources: false };

const CLAUDE_SAMPLES = (Object.keys(SAMPLES) as SampleName[]).filter((n) => n !== "codex");

// One Claude Account per sample, made up for this run. Looked up later by the ids created here.
const ids: Record<string, string> = {};
for (const n of CLAUDE_SAMPLES) {
  const [r] = await dbQuery<{ id: string }>(
    `insert into claude_usage_accounts (provider, kind, name, account_email, sealed_access, last_fetched_at, last_usage)
     values ('claude', 'setup_token', $1, $2, 'test', '2999-01-01', $3::text::jsonb) returning id`,
    [`Limits ${n} ${env.run}`, `limits-${n}-${env.run}@example.test`, JSON.stringify(SAMPLES[n])],
  );
  ids[n] = r.id;
}

const list = (key: string) => post("list", {}, key);

// deno-lint-ignore no-explicit-any
async function account(n: SampleName, key: string = env.keys.admin): Promise<any> {
  const r = await list(key);
  assertEquals(r.status, 200);
  // deno-lint-ignore no-explicit-any
  const a = r.json.accounts.find((x: any) => x.id === ids[n]);
  assert(a, `${n} Account is in the list`);
  return a;
}

// deno-lint-ignore no-explicit-any
const keysOf = (a: any): string[] => a.limits.map((r: { key: string }) => r.key);

Deno.test("E1 a full response gives the Limits, availability, reset and shares", OPTS, async () => {
  const a = await account("full");
  const base = { no_session: false, not_in_use: false, critical: false };
  assertEquals(a.limits, [
    { key: "five_hour", label: "Session (5-hour)", kind: "session", percent: 41.7, resets_at: T.S, blocks: true, ...base },
    { key: "seven_day", label: "Weekly / all models", kind: "weekly", percent: 62.5, resets_at: T.W, blocks: true, ...base },
    { key: "scoped:Fable", label: "Weekly / Fable", kind: "other", percent: 29.8, resets_at: T.W, blocks: false, ...base },
    { key: "seven_day_opus", label: "Weekly / Opus", kind: "other", percent: 10, resets_at: T.W, blocks: false, ...base },
    {
      key: "extra_usage", label: "Extra usage", kind: "extra", percent: 12.5, resets_at: null, blocks: false, ...base,
      used_credits: 250, monthly_limit: 2000,
    },
  ]);
  assertEquals(a.availability, { percent: 62.5, blocked: false, until: null });
  assertEquals(a.session_resets_at, T.S);
  assertEquals(a.product_shares, [
    { key: "claude_code", label: "Claude Code", percent: 70 },
    { key: "chat", label: "Chat", percent: 30 },
  ]);
  assert(a.usage && typeof a.usage === "object", "the raw response is still sent");
});

Deno.test("E2 a full Model limit does not block", OPTS, async () => {
  const a = await account("model_full");
  assertEquals(a.availability, { percent: 60, blocked: false, until: null });
  const r = a.limits.find((x: { key: string }) => x.key === "scoped:Fable");
  assertEquals(r.percent, 100);
  assertEquals(r.blocks, false);
});

Deno.test("E3 a full Session or Weekly limit blocks until its reset", OPTS, async () => {
  assertEquals((await account("session_full")).availability, { percent: 100, blocked: true, until: T.S });
  assertEquals((await account("weekly_full")).availability, { percent: 100, blocked: true, until: T.W });
  assertEquals((await account("both_full")).availability.until, T.W);
});

Deno.test("E4 a Limit sent in more than one form appears once", OPTS, async () => {
  assertEquals(keysOf(await account("session_twice")), ["five_hour", "seven_day"]);
  assertEquals(keysOf(await account("codenames")), ["five_hour", "seven_day"]);
  assertEquals(keysOf(await account("model_dup")), ["five_hour", "seven_day", "scoped:Fable"]);
});

Deno.test("E5 the precise percent is used", OPTS, async () => {
  const a = await account("precise");
  assertEquals(a.limits.find((x: { key: string }) => x.key === "five_hour").percent, 99.6);
  assertEquals(a.availability.blocked, false);
});

Deno.test("E6 no Session limit and not in use markers", OPTS, async () => {
  const none = await account("no_session");
  const first = none.limits[0];
  assertEquals(first.key, "five_hour");
  assertEquals(first.label, "Session (5-hour)");
  assertEquals(first.kind, "session");
  assertEquals(first.percent, 0);
  assertEquals(first.resets_at, null);
  assertEquals(first.blocks, true);
  assertEquals(first.no_session, true);
  assertEquals(none.availability.percent, 30);
  assertEquals(none.availability.blocked, false);
  assertEquals(none.session_resets_at, null);

  const used = await account("not_in_use");
  // deno-lint-ignore no-explicit-any
  const byKey = (k: string) => used.limits.find((x: any) => x.key === k);
  assertEquals(byKey("scoped:Fable").not_in_use, true);
  const app = byKey("limit:daily_app:Cowork");
  assertEquals(app.label, "Daily app / Cowork");
  assertEquals(app.percent, 100);
  assertEquals(app.critical, true);
  assertEquals(app.blocks, false);
  assertEquals(used.availability.blocked, false);
  assertEquals(used.availability.percent, 20);
});

Deno.test("E7 Extra usage credits go to the owner and admin, not the viewer", OPTS, async () => {
  for (const key of [env.keys.owner, env.keys.admin]) {
    const x = (await account("full", key)).limits.find((r: { key: string }) => r.key === "extra_usage");
    assertEquals(x.used_credits, 250);
    assertEquals(x.monthly_limit, 2000);
  }
  const x = (await account("full", env.keys.viewer)).limits.find((r: { key: string }) => r.key === "extra_usage");
  assert(x, "viewer still sees the Extra usage row");
  assertEquals(x.percent, 12.5);
  assert(!("used_credits" in x), "viewer has no used_credits");
  assert(!("monthly_limit" in x), "viewer has no monthly_limit");
});

Deno.test("E8 a Codex Account with no usage yet gets an empty card in the same shape", OPTS, async () => {
  const r = await list(env.keys.admin);
  assertEquals(r.status, 200);
  // deno-lint-ignore no-explicit-any
  const a = r.json.accounts.find((x: any) => x.id === env.codex.id);
  assert(a, "the Codex Account is in the list");
  assertEquals(a.limits, []);
  assertEquals(a.availability, { percent: null, blocked: false, until: null });
  assertEquals(a.session_resets_at, null);
  assertEquals(a.product_shares, []);
});
