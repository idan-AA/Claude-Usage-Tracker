// DB-free tests of the function's Codex Limits (meterRows and codexCard).
// They use hand-made stored Codex windows and assert only on what the functions return.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { CODEX_SAMPLES, CT, type CodexSampleName } from "../fixtures/codex_usage_samples.ts";

// The function serves at import, so Deno.serve is replaced first, and the database client gets a
// dead local URL it never calls. Both must happen before the dynamic import below.
Deno.env.set("SUPABASE_URL", "http://127.0.0.1:9");
Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "unit-test");
// deno-lint-ignore no-explicit-any
(Deno as any).serve = () => ({ finished: Promise.resolve(), shutdown() {} });
const fn: typeof import("../../supabase/functions/claude-usage/index.ts") =
  await import(new URL("../../supabase/functions/claude-usage/index.ts", import.meta.url).href);
const before: Record<string, { key: string; label: string }[]> = JSON.parse(
  await Deno.readTextFile(new URL("../fixtures/codex_history_rows_before.json", import.meta.url)),
);

const NAMES = Object.keys(CODEX_SAMPLES) as CodexSampleName[];
const base = { no_session: false, not_in_use: false, critical: false };
const EMPTY = {
  limits: [],
  availability: { percent: null, blocked: false, until: null },
  session_resets_at: null,
  product_shares: [],
};
const keys = (n: CodexSampleName) => fn.codexCard(CODEX_SAMPLES[n]).limits.map((r) => r.key);
const row = (n: CodexSampleName, key: string) => {
  const r = fn.codexCard(CODEX_SAMPLES[n]).limits.find((x) => x.key === key);
  assert(r, `${n} has a ${key} row`);
  return r;
};

Deno.test("C1 history rows are unchanged", () => {
  for (const n of NAMES) {
    assertEquals(JSON.stringify(fn.meterRows(CODEX_SAMPLES[n])), JSON.stringify(before[n]), `sample ${n}`);
  }
});

Deno.test("C2 normal card", () => {
  const card = fn.codexCard(CODEX_SAMPLES.normal);
  assertEquals(card.limits, [
    { key: "codex:codex:primary", label: "Codex / 5-hour", kind: "session", percent: 25, resets_at: CT.S, blocks: true, ...base },
    { key: "codex:codex:secondary", label: "Codex / Weekly", kind: "weekly", percent: 40, resets_at: CT.W, blocks: true, ...base },
    { key: "codex:fast_model:primary", label: "fast_model / 5-hour", kind: "other", percent: 60, resets_at: CT.S2, blocks: false, ...base },
  ]);
  assertEquals(card.availability, { percent: 40, blocked: false, until: null });
  assertEquals(card.session_resets_at, CT.S);
  assertEquals(card.product_shares, []);
});

Deno.test("C3 a full Session or Weekly limit blocks until its reset", () => {
  assertEquals(fn.codexCard(CODEX_SAMPLES.session_full).availability, { percent: 100, blocked: true, until: CT.S });
  assertEquals(fn.codexCard(CODEX_SAMPLES.weekly_full).availability, { percent: 100, blocked: true, until: CT.W });
  assertEquals(fn.codexCard(CODEX_SAMPLES.both_full).availability, { percent: 100, blocked: true, until: CT.W });
});

Deno.test("C4 a full additional Limit does not block", () => {
  const card = fn.codexCard(CODEX_SAMPLES.extra_full);
  assertEquals(keys("extra_full"), [
    "codex:codex:primary",
    "codex:codex:secondary",
    "codex:fast_model:primary",
    "codex:fast_model:secondary",
  ]);
  for (const k of ["codex:fast_model:primary", "codex:fast_model:secondary"]) {
    const r = row("extra_full", k);
    assertEquals(r.percent, 100);
    assertEquals(r.kind, "other");
    assertEquals(r.blocks, false);
  }
  assertEquals(card.availability, { percent: 45, blocked: false, until: null });
  assertEquals(card.session_resets_at, CT.S);
});

Deno.test("C5 the Session limit is not picked by its slot name", () => {
  const card = fn.codexCard(CODEX_SAMPLES.swapped);
  assertEquals(keys("swapped"), ["codex:codex:secondary", "codex:codex:primary"]);
  assertEquals(card.limits[0].label, "Codex / 5-hour");
  assertEquals(card.limits[0].kind, "session");
  assertEquals(card.session_resets_at, CT.S);
  assertEquals(card.availability, { percent: 55, blocked: false, until: null });
});

Deno.test("C6 main windows of other lengths never block", () => {
  const card = fn.codexCard(CODEX_SAMPLES.day_window);
  assertEquals(keys("day_window"), ["codex:codex:secondary", "codex:codex:primary"]);
  const day = row("day_window", "codex:codex:primary");
  assertEquals(day.label, "Codex / 24-hour");
  assertEquals(day.kind, "other");
  assertEquals(day.percent, 100);
  assertEquals(day.blocks, false);
  assertEquals(card.availability, { percent: 30, blocked: false, until: null });
  assertEquals(card.session_resets_at, null);
});

Deno.test("C7 a full limit without a reset blocks with no end time", () => {
  const card = fn.codexCard(CODEX_SAMPLES.no_reset_full);
  assertEquals(card.availability, { percent: 100, blocked: true, until: null });
  assertEquals(card.session_resets_at, null);
});

Deno.test("C8 odd windows", () => {
  const card = fn.codexCard(CODEX_SAMPLES.odd);
  assertEquals(card.limits, [
    { key: "codex:codex:primary", label: "Codex / Primary", kind: "other", percent: 50, resets_at: CT.S, blocks: false, ...base },
  ]);
  assertEquals(card.availability, { percent: null, blocked: false, until: null });
  assertEquals(card.session_resets_at, null);
});

Deno.test("C9 two short main windows are both Session limits", () => {
  const card = fn.codexCard(CODEX_SAMPLES.two_short);
  assertEquals(card.limits.map((r) => r.kind), ["session", "session"]);
  assertEquals(card.limits.map((r) => r.blocks), [true, true]);
  assertEquals(card.limits.map((r) => r.label), ["Codex / 5-hour", "Codex / 90-minute"]);
  assertEquals(card.availability, { percent: 100, blocked: true, until: CT.S2 });
  assertEquals(card.session_resets_at, CT.S);
});

Deno.test("C10 no usage yet gives an empty card", () => {
  assertEquals(fn.codexCard(CODEX_SAMPLES.empty), EMPTY);
  assertEquals(fn.codexCard(null), EMPTY);
  assertEquals(fn.codexCard({}), EMPTY);
});

Deno.test("C11 same shape as a Claude card", () => {
  assertEquals(Object.keys(fn.codexCard(CODEX_SAMPLES.normal)), Object.keys(fn.claudeCard({}, true)));
  assertEquals(Object.keys(fn.codexCard(CODEX_SAMPLES.normal)), [
    "limits",
    "availability",
    "session_resets_at",
    "product_shares",
  ]);
  for (const r of fn.codexCard(CODEX_SAMPLES.normal).limits) {
    assertEquals(Object.keys(r), [
      "key",
      "label",
      "kind",
      "percent",
      "resets_at",
      "blocks",
      "no_session",
      "not_in_use",
      "critical",
    ]);
  }
  for (const n of NAMES) assertEquals(fn.codexCard(CODEX_SAMPLES[n]).product_shares, [], `sample ${n}`);
});

Deno.test("C12 keys and labels match history", () => {
  const pairs = (rows: { key: string; label: string }[]) => rows.map((r) => `${r.key} | ${r.label}`).sort();
  for (const n of NAMES) {
    assertEquals(pairs(fn.codexCard(CODEX_SAMPLES[n]).limits), pairs(before[n]), `sample ${n}`);
  }
});
