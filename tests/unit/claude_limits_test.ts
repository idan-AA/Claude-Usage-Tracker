// DB-free tests of the function's Limits module (meterRows and claudeCard).
// They use hand-made provider responses and assert only on what the two functions return.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { DROPPED_FROM_HISTORY, SAMPLES, T, type SampleName } from "../fixtures/claude_usage_samples.ts";

// The function serves at import, so Deno.serve is replaced first, and the database client gets a
// dead local URL it never calls. Both must happen before the dynamic import below.
Deno.env.set("SUPABASE_URL", "http://127.0.0.1:9");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "unit-test");
// deno-lint-ignore no-explicit-any
(Deno as any).serve = () => ({ finished: Promise.resolve(), shutdown() {} });
const fn: typeof import("../../supabase/functions/claude-usage/index.ts") =
  await import(new URL("../../supabase/functions/claude-usage/index.ts", import.meta.url).href);
const before: Record<string, { key: string }[]> = JSON.parse(
  await Deno.readTextFile(new URL("../fixtures/history_rows_before.json", import.meta.url)),
);

const keys = (n: SampleName, withCredits = true) => fn.claudeCard(SAMPLES[n], withCredits).limits.map((r) => r.key);
const row = (n: SampleName, key: string, withCredits = true) => {
  const r = fn.claudeCard(SAMPLES[n], withCredits).limits.find((x) => x.key === key);
  assert(r, `${n} has a ${key} row`);
  return r;
};

Deno.test("U1 history rows are unchanged apart from the deduped Model limit", () => {
  for (const n of Object.keys(SAMPLES) as SampleName[]) {
    const dropped = DROPPED_FROM_HISTORY[n] ?? [];
    const expected = before[n].filter((r) => !dropped.includes(r.key));
    assertEquals(fn.meterRows(SAMPLES[n]), expected, `sample ${n}`);
  }
});

Deno.test("U2 the placeholder and a percent-less Extra usage never reach history", () => {
  assert(!fn.meterRows(SAMPLES.no_session).some((r) => r.key === "five_hour"));
  assert(!fn.meterRows(SAMPLES.extra_no_percent).some((r) => r.key === "extra_usage"));
});

Deno.test("U3 full card for an admin", () => {
  const card = fn.claudeCard(SAMPLES.full, true);
  const base = { no_session: false, not_in_use: false, critical: false };
  assertEquals(card.limits, [
    { key: "five_hour", label: "Session (5-hour)", kind: "session", percent: 41.7, resets_at: T.S, blocks: true, ...base },
    { key: "seven_day", label: "Weekly / all models", kind: "weekly", percent: 62.5, resets_at: T.W, blocks: true, ...base },
    { key: "scoped:Fable", label: "Weekly / Fable", kind: "other", percent: 29.8, resets_at: T.W, blocks: false, ...base },
    { key: "seven_day_opus", label: "Weekly / Opus", kind: "other", percent: 10, resets_at: T.W, blocks: false, ...base },
    {
      key: "extra_usage", label: "Extra usage", kind: "extra", percent: 12.5, resets_at: null, blocks: false, ...base,
      used_credits: 250, monthly_limit: 2000,
    },
  ]);
  assertEquals(card.availability, { percent: 62.5, blocked: false, until: null });
  assertEquals(card.session_resets_at, T.S);
  assertEquals(card.product_shares, [
    { key: "claude_code", label: "Claude Code", percent: 70 },
    { key: "chat", label: "Chat", percent: 30 },
  ]);
});

Deno.test("U4 a full Model limit does not block", () => {
  const card = fn.claudeCard(SAMPLES.model_full, true);
  assertEquals(card.availability, { percent: 60, blocked: false, until: null });
  const r = row("model_full", "scoped:Fable");
  assertEquals(r.percent, 100);
  assertEquals(r.blocks, false);
  assertEquals(r.critical, true);
});

Deno.test("U5 a full Session or Weekly limit blocks until its reset", () => {
  assertEquals(fn.claudeCard(SAMPLES.session_full, true).availability, { percent: 100, blocked: true, until: T.S });
  assertEquals(fn.claudeCard(SAMPLES.weekly_full, true).availability, { percent: 100, blocked: true, until: T.W });
  assertEquals(fn.claudeCard(SAMPLES.both_full, true).availability.until, T.W);
});

Deno.test("U6 a Session limit sent in two forms appears once", () => {
  assertEquals(keys("session_twice"), ["five_hour", "seven_day"]);
});

Deno.test("U7 unknown names are absent", () => {
  assertEquals(keys("codenames"), ["five_hour", "seven_day"]);
  assert(!keys("full").includes("harbor_lantern"));
});

Deno.test("U8 a Model limit sent in two forms appears once", () => {
  assertEquals(keys("model_dup"), ["five_hour", "seven_day", "scoped:Fable"]);
  // The match ignores case, and the old-style oauth_apps key names the Model limit "Apps".
  const both = {
    five_hour: { utilization: 10, resets_at: T.S },
    seven_day: { utilization: 50, resets_at: T.W },
    seven_day_fable: { utilization: 45, resets_at: T.W },
    seven_day_oauth_apps: { utilization: 20, resets_at: T.W },
    limits: [
      { kind: "weekly_scoped", scope: { model: { display_name: "FABLE" } }, percent: 45, resets_at: T.W },
      { kind: "weekly_scoped", scope: { surface: "Apps" }, percent: 20, resets_at: T.W },
    ],
  };
  const want = ["five_hour", "seven_day", "scoped:FABLE", "scoped:Apps"];
  assertEquals(fn.claudeCard(both, true).limits.map((r) => r.key), want);
  assertEquals(fn.meterRows(both).map((r) => r.key), want);
});

Deno.test("U9 no Session limit gives a card-only placeholder row", () => {
  const card = fn.claudeCard(SAMPLES.no_session, true);
  const first = card.limits[0];
  assertEquals(first.key, "five_hour");
  assertEquals(first.label, "Session (5-hour)");
  assertEquals(first.kind, "session");
  assertEquals(first.percent, 0);
  assertEquals(first.resets_at, null);
  assertEquals(first.blocks, true);
  assertEquals(first.no_session, true);
  assertEquals(card.availability.percent, 30);
  assertEquals(card.availability.blocked, false);
  assertEquals(card.session_resets_at, null);
});

Deno.test("U10 not in use and other Limits", () => {
  const card = fn.claudeCard(SAMPLES.not_in_use, true);
  assertEquals(row("not_in_use", "scoped:Fable").not_in_use, true);
  const app = row("not_in_use", "limit:daily_app:Cowork");
  assertEquals(app.label, "Daily app / Cowork");
  assertEquals(app.percent, 100);
  assertEquals(app.critical, true);
  assertEquals(app.blocks, false);
  assertEquals(card.availability.blocked, false);
  assertEquals(card.availability.percent, 20);
});

Deno.test("U11 Product shares", () => {
  assertEquals(fn.claudeCard(SAMPLES.full, true).product_shares, [
    { key: "claude_code", label: "Claude Code", percent: 70 },
    { key: "chat", label: "Chat", percent: 30 },
  ]);
  assertEquals(fn.claudeCard(SAMPLES.session_full, true).product_shares, []);
});

Deno.test("U12 the precise percent is used", () => {
  const card = fn.claudeCard(SAMPLES.precise, true);
  assertEquals(card.limits.find((r) => r.key === "five_hour")?.percent, 99.6);
  assertEquals(card.availability, { percent: 99.6, blocked: false, until: null });
});

Deno.test("U13 Extra usage credits, and no spend or Points rows", () => {
  const viewer = row("full", "extra_usage", false);
  assert(!("used_credits" in viewer), "viewer Extra row has no used_credits");
  assert(!("monthly_limit" in viewer), "viewer Extra row has no monthly_limit");
  assertEquals(row("extra_no_percent", "extra_usage").percent, null);
  for (const n of Object.keys(SAMPLES) as SampleName[]) {
    for (const r of fn.claudeCard(SAMPLES[n], true).limits) {
      assert(!["spend", "model", "surface"].includes(r.kind), `${n} ${r.key} has kind ${r.kind}`);
    }
  }
});

Deno.test("U14 an empty response gives an empty card", () => {
  assertEquals(fn.claudeCard(null, true), {
    limits: [],
    availability: { percent: null, blocked: false, until: null },
    session_resets_at: null,
    product_shares: [],
  });
});
