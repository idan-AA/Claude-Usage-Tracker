// Endpoint tests for the Limits that the account list sends with each Codex Account.
// They call the served function over HTTP only and never import from supabase/functions/.
// Each hand-made set of stored Codex windows is saved in last_usage of a test Account whose
// last_fetched_at is far in the future, so the function answers from the stored windows and
// never calls a provider.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { CODEX_SAMPLES, CT, type CodexSampleName } from "../fixtures/codex_usage_samples.ts";
import { dbQuery, post, setup } from "./helpers.ts";

const env = await setup();
const OPTS = { sanitizeOps: false, sanitizeResources: false };

const NAMES = Object.keys(CODEX_SAMPLES) as CodexSampleName[];
const before: Record<string, { key: string; label: string }[]> = JSON.parse(
  await Deno.readTextFile(new URL("../fixtures/codex_history_rows_before.json", import.meta.url)),
);

// One Codex Account per sample, made up for this run. Looked up later by the ids created here.
const ids: Record<string, string> = {};
for (const n of NAMES) {
  const [r] = await dbQuery<{ id: string }>(
    `insert into claude_usage_accounts (provider, kind, name, account_email, sealed_access, last_fetched_at, last_usage)
     values ('codex', 'oauth', $1, $2, 'test', '2999-01-01', $3::text::jsonb) returning id`,
    [`Codex limits ${n} ${env.run}`, `codex-limits-${n}-${env.run}@example.test`, JSON.stringify(CODEX_SAMPLES[n])],
  );
  ids[n] = r.id;
}

const base = { no_session: false, not_in_use: false, critical: false };
const EMPTY = {
  limits: [],
  availability: { percent: null, blocked: false, until: null },
  session_resets_at: null,
  product_shares: [],
};

// deno-lint-ignore no-explicit-any
async function account(n: CodexSampleName, key: string = env.keys.admin): Promise<any> {
  const r = await post("list", {}, key);
  assertEquals(r.status, 200);
  // deno-lint-ignore no-explicit-any
  const a = r.json.accounts.find((x: any) => x.id === ids[n]);
  assert(a, `${n} Account is in the list`);
  return a;
}

// deno-lint-ignore no-explicit-any
const keysOf = (a: any): string[] => a.limits.map((r: { key: string }) => r.key);
const pairs = (rows: { key: string; label: string }[]) => rows.map((r) => `${r.key} | ${r.label}`).sort();

Deno.test("X1 a normal Codex Account gets its Limits, availability, reset and no shares", OPTS, async () => {
  const a = await account("normal");
  assertEquals(a.provider, "codex");
  assertEquals(a.limits, [
    { key: "codex:codex:primary", label: "Codex / 5-hour", kind: "session", percent: 25, resets_at: CT.S, blocks: true, ...base },
    { key: "codex:codex:secondary", label: "Codex / Weekly", kind: "weekly", percent: 40, resets_at: CT.W, blocks: true, ...base },
    { key: "codex:fast_model:primary", label: "fast_model / 5-hour", kind: "other", percent: 60, resets_at: CT.S2, blocks: false, ...base },
  ]);
  assertEquals(a.availability, { percent: 40, blocked: false, until: null });
  assertEquals(a.session_resets_at, CT.S);
  assertEquals(a.product_shares, []);
  assert(a.usage && typeof a.usage === "object", "the raw response is still sent");
});

Deno.test("X2 the Session and Weekly limits decide Blocked and the reset time", OPTS, async () => {
  assertEquals((await account("session_full")).availability, { percent: 100, blocked: true, until: CT.S });
  assertEquals((await account("weekly_full")).availability, { percent: 100, blocked: true, until: CT.W });
  assertEquals((await account("both_full")).availability, { percent: 100, blocked: true, until: CT.W });

  const swapped = await account("swapped");
  assertEquals(keysOf(swapped)[0], "codex:codex:secondary");
  assertEquals(swapped.session_resets_at, CT.S);

  const two = await account("two_short");
  assertEquals(two.limits.map((r: { kind: string }) => r.kind), ["session", "session"]);
  assertEquals(two.session_resets_at, CT.S);
});

Deno.test("X3 a full additional Limit does not block", OPTS, async () => {
  const a = await account("extra_full");
  assertEquals(keysOf(a), [
    "codex:codex:primary",
    "codex:codex:secondary",
    "codex:fast_model:primary",
    "codex:fast_model:secondary",
  ]);
  for (const k of ["codex:fast_model:primary", "codex:fast_model:secondary"]) {
    // deno-lint-ignore no-explicit-any
    const r = a.limits.find((x: any) => x.key === k);
    assertEquals(r.percent, 100);
    assertEquals(r.kind, "other");
    assertEquals(r.blocks, false);
  }
  assertEquals(a.availability, { percent: 45, blocked: false, until: null });
  assertEquals(a.session_resets_at, CT.S);
});

Deno.test("X4 other window lengths and odd windows", OPTS, async () => {
  const day = await account("day_window");
  assertEquals(keysOf(day), ["codex:codex:secondary", "codex:codex:primary"]);
  // deno-lint-ignore no-explicit-any
  const r = day.limits.find((x: any) => x.key === "codex:codex:primary");
  assertEquals(r.label, "Codex / 24-hour");
  assertEquals(r.kind, "other");
  assertEquals(r.percent, 100);
  assertEquals(r.blocks, false);
  assertEquals(day.availability, { percent: 30, blocked: false, until: null });
  assertEquals(day.session_resets_at, null);

  const odd = await account("odd");
  assertEquals(odd.limits, [
    { key: "codex:codex:primary", label: "Codex / Primary", kind: "other", percent: 50, resets_at: CT.S, blocks: false, ...base },
  ]);
  assertEquals(odd.availability, { percent: null, blocked: false, until: null });
  assertEquals(odd.session_resets_at, null);

  const none = await account("no_reset_full");
  assertEquals(none.availability, { percent: 100, blocked: true, until: null });
  assertEquals(none.session_resets_at, null);
});

Deno.test("X5 a Codex Account with no usage yet gets an empty card", OPTS, async () => {
  const a = await account("empty");
  assertEquals(
    { limits: a.limits, availability: a.availability, session_resets_at: a.session_resets_at, product_shares: a.product_shares },
    EMPTY,
  );
});

Deno.test("X6 every role sees the same Codex Limits", OPTS, async () => {
  const owner = await account("normal", env.keys.owner);
  const admin = await account("normal", env.keys.admin);
  const viewer = await account("normal", env.keys.viewer);
  assertEquals(owner.limits, admin.limits);
  assertEquals(viewer.limits, admin.limits);
  assertEquals(owner.availability, admin.availability);
  assertEquals(viewer.availability, admin.availability);
});

Deno.test("X7 keys and labels match history", OPTS, async () => {
  for (const n of NAMES) {
    assertEquals(pairs((await account(n)).limits), pairs(before[n]), `sample ${n}`);
  }
});
