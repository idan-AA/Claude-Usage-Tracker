// Endpoint tests for what the account list sends each role (owner, admin, viewer).
// They call the served function over HTTP only and never import from supabase/functions/.
// Each hand-made provider response is stored in last_usage of a test Account whose
// last_fetched_at is far in the future, so the function answers from the stored response and
// never calls a provider.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { SAMPLES } from "../fixtures/claude_usage_samples.ts";
import { CODEX_SAMPLES } from "../fixtures/codex_usage_samples.ts";
import { dbQuery, post, setup } from "./helpers.ts";

const env = await setup();
const OPTS = { sanitizeOps: false, sanitizeResources: false };

const SPEND = { key: "spend", label: "Usage credits ($)", kind: "spend", percent: 5, resets_at: null, used_usd: 12.34 };

// One Claude and one Codex Account, made up for this run. Looked up later by the ids created here.
const [claude] = await dbQuery<{ id: string }>(
  `insert into claude_usage_accounts (provider, kind, name, account_email, sealed_access, last_fetched_at, last_usage)
   values ('claude', 'setup_token', $1, $2, 'test', '2999-01-01', $3::text::jsonb) returning id`,
  [`Roles full ${env.run}`, `roles-full-${env.run}@example.test`, JSON.stringify(SAMPLES.full)],
);
const [codex] = await dbQuery<{ id: string }>(
  `insert into claude_usage_accounts (provider, kind, name, account_email, sealed_access, last_fetched_at, last_usage)
   values ('codex', 'oauth', $1, $2, 'test', '2999-01-01', $3::text::jsonb) returning id`,
  [`Roles codex ${env.run}`, `roles-codex-${env.run}@example.test`, JSON.stringify(CODEX_SAMPLES.normal)],
);

// deno-lint-ignore no-explicit-any
type Row = any;

async function list(key: string): Promise<Row> {
  const r = await post("list", {}, key);
  assertEquals(r.status, 200);
  return r.json;
}

function find(json: Row, id: string): Row {
  const a = json.accounts.find((x: Row) => x.id === id);
  assert(a, "the seeded Account is in the list");
  return a;
}

const extra = (a: Row): Row => a.limits.find((r: Row) => r.key === "extra_usage");
const withoutCredits = (rows: Row[]): Row[] =>
  rows.map((r) => {
    const { used_credits: _u, monthly_limit: _m, ...rest } = r;
    return rest;
  });

Deno.test("L1 no role gets the raw response", OPTS, async () => {
  for (const key of [env.keys.owner, env.keys.admin, env.keys.viewer]) {
    const json = await list(key);
    assertEquals(json.version, 7);
    assert(json.accounts.length >= 2, "the list has Accounts");
    for (const a of json.accounts) assert(!("usage" in a), `Account ${a.id} has no usage`);
  }
});

Deno.test("L2 a viewer gets no spend row and no credit amounts", OPTS, async () => {
  const json = await list(env.keys.viewer);
  for (const a of json.accounts) assert(!("spend" in a), `Account ${a.id} has no spend`);
  const e = extra(find(json, claude.id));
  assertEquals(e.percent, 12.5);
  assert(!("used_credits" in e), "no used_credits");
  assert(!("monthly_limit" in e), "no monthly_limit");
});

Deno.test("L3 owner and admin get the spend row and the credit amounts", OPTS, async () => {
  for (const key of [env.keys.owner, env.keys.admin]) {
    const json = await list(key);
    const c = find(json, claude.id);
    assertEquals(c.spend, SPEND);
    assertEquals(extra(c).used_credits, 250);
    assertEquals(extra(c).monthly_limit, 2000);
    assertEquals(find(json, codex.id).spend, null);
  }
});

Deno.test("L4 a viewer sees every Limit, availability, reset and share an admin sees", OPTS, async () => {
  const viewer = await list(env.keys.viewer);
  const admin = await list(env.keys.admin);
  for (const id of [claude.id, codex.id]) {
    const v = find(viewer, id), a = find(admin, id);
    assertEquals(v.availability, a.availability);
    assertEquals(v.session_resets_at, a.session_resets_at);
    assertEquals(v.product_shares, a.product_shares);
    assertEquals(v.limits, withoutCredits(a.limits));
  }
});

Deno.test("L5 ping reports version 7 to every role", OPTS, async () => {
  for (const key of [env.keys.owner, env.keys.admin, env.keys.viewer]) {
    const r = await post("ping", {}, key);
    assertEquals(r.status, 200);
    assertEquals(r.json.version, 7);
  }
});
