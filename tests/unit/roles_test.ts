// DB-free tests of what the account list sends each role (publicView and spendRow).
// They use hand-made provider responses and assert only on what the functions return.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { SAMPLES } from "../fixtures/claude_usage_samples.ts";
import { CODEX_SAMPLES } from "../fixtures/codex_usage_samples.ts";

// The function serves at import, so Deno.serve is replaced first, and the database client gets a
// dead local URL it never calls. Both must happen before the dynamic import below.
Deno.env.set("SUPABASE_URL", "http://127.0.0.1:9");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "unit-test");
// deno-lint-ignore no-explicit-any
(Deno as any).serve = () => ({ finished: Promise.resolve(), shutdown() {} });
const fn: typeof import("../../supabase/functions/claude-usage/index.ts") =
  await import(new URL("../../supabase/functions/claude-usage/index.ts", import.meta.url).href);

const acc = (provider: "claude" | "codex", usage: unknown) => ({
  id: "acc-" + provider, name: "Sample " + provider, provider, kind: provider === "codex" ? "oauth" : "setup_token",
  account_email: "sample@example.test", token_tail: "abcd", last_usage: usage, last_fetched_at: "2030-01-06T12:00:00Z",
  last_error: null, needs_reauth: false, team: "Team A", monthly_cost: 100, personal: false,
  last_profile: provider === "codex" ? { plan: "plus" } : { account: { has_claude_max: true } },
});
const ROLES = ["owner", "admin", "viewer"] as const;
const SPEND = { key: "spend", label: "Usage credits ($)", kind: "spend", percent: 5, resets_at: null, used_usd: 12.34 };

// deno-lint-ignore no-explicit-any
type Row = any;
const extra = (a: Row): Row => a.limits.find((r: Row) => r.key === "extra_usage");
const withoutCredits = (rows: Row[]): Row[] =>
  rows.map((r) => {
    const { used_credits: _u, monthly_limit: _m, ...rest } = r;
    return rest;
  });

Deno.test("R1 no role gets the raw response", () => {
  const accounts = [acc("claude", SAMPLES.full), acc("codex", CODEX_SAMPLES.normal), acc("claude", null)];
  for (const role of ROLES) {
    for (const a of accounts) {
      assert(!("usage" in fn.publicView(a, role)), `${role} view of ${a.provider} has no usage`);
    }
  }
});

Deno.test("R2 a viewer gets no dollar figures", () => {
  const v = fn.publicView(acc("claude", SAMPLES.full), "viewer");
  assert(!("spend" in v), "no spend key");
  const e = extra(v);
  assertEquals(e.percent, 12.5);
  assert(!("used_credits" in e), "no used_credits");
  assert(!("monthly_limit" in e), "no monthly_limit");
  assertEquals(v.monthly_cost, null);
});

Deno.test("R3 owner and admin get the spend row and the credit amounts", () => {
  for (const role of ["owner", "admin"] as const) {
    const v = fn.publicView(acc("claude", SAMPLES.full), role);
    assertEquals(v.spend, SPEND, role);
    const e = extra(v);
    assertEquals(e.used_credits, 250, role);
    assertEquals(e.monthly_limit, 2000, role);
  }
});

Deno.test("R4 a viewer sees every Limit, availability, reset and share an admin sees", () => {
  const c = acc("claude", SAMPLES.full);
  const cv = fn.publicView(c, "viewer"), ca = fn.publicView(c, "admin");
  assertEquals(cv.availability, ca.availability);
  assertEquals(cv.session_resets_at, ca.session_resets_at);
  assertEquals(cv.product_shares, ca.product_shares);
  assertEquals(cv.limits, withoutCredits(ca.limits));

  const x = acc("codex", CODEX_SAMPLES.normal);
  const xv = fn.publicView(x, "viewer"), xa = fn.publicView(x, "admin");
  assertEquals(xv.availability, xa.availability);
  assertEquals(xv.session_resets_at, xa.session_resets_at);
  assertEquals(xv.product_shares, xa.product_shares);
  assertEquals(xv.limits, xa.limits);
});

Deno.test("R5 no spend gives null for owner and admin and no key for a viewer", () => {
  const accounts = [acc("claude", SAMPLES.session_full), acc("claude", null), acc("codex", CODEX_SAMPLES.normal)];
  for (const a of accounts) {
    for (const role of ["owner", "admin"] as const) {
      const v = fn.publicView(a, role);
      assert("spend" in v, `${role} view of ${a.provider} has a spend key`);
      assertEquals(v.spend, null, `${role} view of ${a.provider}`);
    }
    assert(!("spend" in fn.publicView(a, "viewer")), `viewer view of ${a.provider} has no spend key`);
  }
});

Deno.test("R6 the spend row is the row that history stores", () => {
  const stored = fn.meterRows(SAMPLES.full).find((r) => r.key === "spend");
  assert(stored, "history stores a spend row for the full sample");
  assertEquals(JSON.stringify(fn.spendRow(SAMPLES.full)), JSON.stringify(stored));
  assertEquals(fn.spendRow(null), null);
  assertEquals(fn.spendRow({}), null);
  assertEquals(fn.spendRow(CODEX_SAMPLES.normal), null);
});

Deno.test("R7 each role gets exactly these fields, in this order", () => {
  const common = [
    "id", "name", "email", "kind", "tail", "provider", "plan", "tier", "fetched_at", "error", "needs_reauth",
    "team", "monthly_cost", "personal", "limits", "availability", "session_resets_at", "product_shares",
  ];
  for (const a of [acc("claude", SAMPLES.full), acc("codex", CODEX_SAMPLES.normal)]) {
    assertEquals(Object.keys(fn.publicView(a, "admin")), [...common, "spend"], `admin ${a.provider}`);
    assertEquals(Object.keys(fn.publicView(a, "owner")), [...common, "spend"], `owner ${a.provider}`);
    assertEquals(Object.keys(fn.publicView(a, "viewer")), common, `viewer ${a.provider}`);
  }
});
