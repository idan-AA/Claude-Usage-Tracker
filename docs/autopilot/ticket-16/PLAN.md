# Ticket #16 plan: Claude account cards drawn from the function's Limits (spec #13)
Approved: 2026-12-17, Defaulted (run-autopilot, non-interactive; owner started the run with "/run-autopilot: find the order and do it")

## Mission and goal of this cycle

Spec #13 wants one place that turns a provider usage response into the **Limits** of an **Account**, so the dashboard and **Insights** stop giving two answers. This cycle builds ticket #16 only: the Claude half of the dashboard.

After this cycle:
- The edge function's history module (today `meterRows`, lines 361 to 441 of `supabase/functions/claude-usage/index.ts`) is the only code that reads a Claude usage response. It produces one list of rows; history takes its rows from that list (shape unchanged), and the account list sends each Claude **Account** its finished **Limits**, availability, **Session limit** reset time and **Product** shares.
- The page draws Claude cards, the "Limit reached" banner, the chips, the "most room" and "soonest reset" sorts and the "Most room" tag from those fields. A full **Model limit** no longer makes a card look **Blocked**.
- History rows written from the same provider response are byte-for-byte the same as before, apart from a **Model limit** that arrives under an old-style key and as a scoped **Limit** for the same model, which is now stored once. The report SQL does not change.

Deliberately NOT in this cycle (the brief and the ticket split it this way):
- The raw provider response (`usage`) is still sent in the account list, to every role. Removing it, the viewer dollar promise, the function version bump and "Customize limits" built from rows are #18.
- Codex cards keep working exactly as today (#17). The function adds the new fields to Claude **Accounts** only.
- The **Insights** measures module (the second half of spec #13).
- Another run is building ticket #12 (a forecast on the account cards). Card code edits here stay inside the functions named in Slice 2.2.

Environment: no Docker, no Supabase CLI, no Deno binary on this machine. `npx -y deno@2.1.4` works (checked today: `deno check` of the function and both test files passes on base commit `96d7340`; importing the function under `deno run` works when `Deno.serve` is replaced and the two Supabase env vars are set first). Endpoint tests are written and type-checked here and run on a Docker machine. A DB-free unit test runs here and is the main proof in this environment.

Base commit for every "before" comparison: `96d7340` (tip of `autopilot/cycle-1-conversation-ingest` when this branch was cut).

## Done test for the cycle

Runs here (Git Bash, from the worktree root `C:/Users/Idan Malka/Desktop/Netlify/.claude/worktrees/ticket-16`). The manager runs these after each wave:

- G1 Type check, exit 0:
  `npx -y deno@2.1.4 check supabase/functions/claude-usage/index.ts tests/endpoint/helpers.ts tests/endpoint/claude_usage_test.ts tests/endpoint/claude_limits_test.ts tests/unit/claude_limits_test.ts tests/fixtures/claude_usage_samples.ts`
  (after Wave 1 only the files that exist yet).
- G2 DB-free unit test passes (after Wave 2):
  `npx -y deno@2.1.4 test --allow-env --allow-read tests/unit/`
- G3 Report SQL and the whole schema unchanged: `git diff 96d7340 -- supabase/migrations/` prints nothing.
- G4 The page script still parses:
  `node -e "const fs=require('fs');const s=fs.readFileSync('netlify-deploy/index.html','utf8');const m=s.match(/<script>([\s\S]*?)<\/script>/);fs.writeFileSync(process.argv[1],m[1])" "$TEMP/page-check.js" && node --check "$TEMP/page-check.js"` exits 0.
- G5 No em or en dashes added: `git diff 96d7340 | grep -E '^\+' | LC_ALL=C.UTF-8 grep -nP '[\x{2013}\x{2014}]'` prints nothing.
- G6 "session" in added lines only means the **Session limit**: `git diff 96d7340 | grep -E '^\+' | grep -in session` (reviewer reads every line; `no_session`, "No active session", `session_resets_at`, `kind: "session"` are all the **Session limit** and are fine).
- G7 Only owned files changed: `git diff 96d7340 --stat` lists exactly: `supabase/functions/claude-usage/index.ts`, `netlify-deploy/index.html`, `tests/fixtures/claude_usage_samples.ts`, `tests/fixtures/history_rows_before.json`, `tests/unit/claude_limits_test.ts`, `tests/endpoint/claude_limits_test.ts`, `README.md`, plus `docs/autopilot/ticket-16/*`.
- G8 The golden "before" file really comes from the base commit: the manager re-runs the capture script from Slice 1.1 (kept in the scratchpad) against `git show 96d7340:supabase/functions/claude-usage/index.ts` and `diff`s the output with `tests/fixtures/history_rows_before.json`: no difference.
- G9 No real data in fixtures: `grep -nE '@|sk-|eyJ|token' tests/fixtures/claude_usage_samples.ts` prints nothing (the samples hold no emails, tokens or keys at all), and the reviewer reads the file.
- M1 DB-free look at the cards in a real browser (manager, after Wave 2, using the `browser-verification` skill): see "M1 procedure" under Gates.

Needs Docker (owner, before merge), exactly as README "Running the tests":
- D1 `supabase start`; D2 `supabase functions serve claude-usage --no-verify-jwt`; D3 `npx -y deno@2.1.4 test --allow-net --allow-env --allow-read tests/endpoint/`: every test passes (the ticket #2 tests and the new `claude_limits_test.ts`).
- D4 By hand against the local stack: cards as owner, admin and viewer (acceptance criterion "checked by hand in a real browser").

Acceptance criteria of #16 mapped to slices and proofs:

| # | Acceptance criterion | Built in | Proven by |
|---|---|---|---|
| 1 | Account list returns Claude Limits with key, label, kind, percent, reset, counts toward Blocked, no active session / not in use / critical markers | 1.2 | U3, U9, U10; E1 |
| 2 | Also availability, Session limit reset time, Product shares | 1.2 | U3, U11; E1 |
| 3 | Full Model limit, Session and Weekly below 100%: not Blocked; own bar full; no banner, no chip | 1.2, 2.2 | U4; E2; M1 |
| 4 | Full Session or Weekly limit: Blocked until its reset; both full: the later | 1.2 | U5; E3 |
| 5 | Session limit in two forms once; unknown names absent; old-style + scoped Model limit once | 1.2 | U6, U7, U8; E4 |
| 6 | Precise percent used (99.6 precise, 100 rounded: not Blocked) | 1.2 | U12; E5 |
| 7 | No Session limit: card row at 0% "No active session", not written to history | 1.2, 2.2 | U9, U2; E6; M1 |
| 8 | Keys unchanged, hidden Limits stay hidden | 1.2, 2.2 | U3 (exact keys), U1 (history keys); M1 hides a key |
| 9 | Labels from the function, in history wording | 1.2, 2.2 | U3; E1 |
| 10 | History rows same as before apart from the deduped Model limit | 1.1, 1.2 | U1 against the golden file; G8 |
| 11 | "Where weekly usage went" and Extra usage still on the card | 1.2, 2.2 | U11, U13; E7; M1 |
| 12 | Endpoint tests cover the above with a seeded stored response | 2.1 | E1 to E8 (D3 on Docker) |
| 13 | Checked by hand as owner, admin and viewer | 2.2 | M1 (DB-free, here) and D4 (Docker, owner) |

## Decisions (owner signs off every row)

| # | Question | Options (recommended first) | Who decides | Sign-off |
|---|---|---|---|---|
| S1 | Spec #13 Implementation Decisions that apply to #16, carried over unchanged: the history module becomes the only reader of a Claude usage response and stays inside the function's single file; its rows keep the history shape and the report function does not change; rows gain "counts toward Blocked", "no active session", "not in use" and "critical", which history ignores; Blocked counts only the Session limit (Claude `five_hour`) and the Weekly limit (Claude `seven_day`), never a Model limit, other scoped Limit or other Limit; with no Session limit a card-only Session limit row at 0% marked "no active session" is produced and never written to history; an old-style key plus a scoped Limit for the same model keeps only the scoped one, in history too; keys stay exactly as today; labels come from the function in history wording ("Weekly / all models"), a visible change from the middle dot; precise percent when given; each Account carries its Limits in display order, its availability (highest percent among counting rows, Blocked, until = latest reset among the full ones), its Session limit reset time and its Product shares (the share, not the Points); Points rows for models and Products are not sent as Limits; the banner, chips, sorts and tag read the availability the function sent; the page keeps ticking reset and "limited until" text locally; visible "Limited" wording stays; no build step; samples are hand-made. | As listed | Owner | Signed in grilling (spec #13) |
| S2 | Ticket split from the brief: the raw response stays in the account list; Codex cards and "Customize limits" work the old way; the version bump is #18. | As listed | Owner | Signed in grilling (spec #13) |
| D1 | How does the new page know the function is too old to send Limits, given the version bump is #18? | A) Field check, no bump: a Claude Account (`provider !== "codex"`) without a `limits` array means the function is older. Admins get the existing banner style "The Supabase function is older than this page, so Claude limits are not shown. Redeploy supabase/functions/claude-usage, then reload."; the card shows "No usage data yet"; the page never falls back to reading `usage`. No `VERSION` change, so no clash with the ticket #12 run, which may bump it. B) Bump `VERSION` to 6 now and gate on it. | Owner | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| D2 | How are the pure Limits functions tested without a database, given `index.ts` calls `Deno.serve` and `createClient` at import? | A) Add the `export` keyword to `meterRows`, `claudeCard` and the new types only (no behaviour change, `Deno.serve` stays unguarded). The DB-free test sets `SUPABASE_URL=http://127.0.0.1:9` and `SUPABASE_SERVICE_ROLE_KEY=unit-test` with `Deno.env.set`, replaces `Deno.serve` with a no-op, then dynamically imports the function. Checked working here on Deno 2.1.4. B) Guard `Deno.serve` with `if (import.meta.main)`. RISKY for production: if the Supabase Edge Runtime does not set `import.meta.main` for the entry module, the deployed function stops answering. Not recommended. C) Scratch-only verification, nothing committed. | Owner | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| D3 | Spec Testing Decisions list "a history row written from the same provider response keeps the same rows" as an endpoint case, but the function only writes history after calling the provider, which the endpoint tests must never do. How is it proven? | A) DB-free unit test U1: `meterRows` on each hand-made sample equals a golden file captured from base commit `96d7340`, minus exactly the deduped old-style row. All other criteria are proven at the endpoint too. B) Add a test-only action that writes a snapshot from the stored response (adds a production code path only tests use). | Owner | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| D4 | The spend row ("Usage credits ($)", kind `spend`): send it in `limits` now? | A) No. `limits` holds only kinds `session`, `weekly`, `other`, `extra`. The card does not show spend today, so the card stays the same; the dollar rules arrive with the raw response removal in #18. B) Send it to owner and admin now (the card would show a new bar). | Owner | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| D5 | Extra usage credit amounts for viewers | A) Strip `used_credits` and `monthly_limit` from the Extra usage row for viewers now (spec rule; viewers see "Extra usage" with its percent and no "X of Y used"). The raw response still carries them until #18. B) Leave for #18. | Owner | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| D6 | "Customize limits" in this ticket | A) Untouched: it keeps listing from the raw response through the old page code (`limitOptions`, `allMeters`, `LEGACY`). Keys are identical, so hiding still works; its labels keep the middle dot until #18. B) Build it from `a.limits` for Claude now. | Owner | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P1 | Output field names | Planner recommends snake_case, matching the existing account fields (`fetched_at`, `needs_reauth`, `monthly_cost`): `limits`, `availability`, `session_resets_at`, `product_shares`; row fields exactly as in interface I-1. | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P2 | Which Accounts get the new fields | Planner recommends: Claude only (`provider !== "codex"`), always present for them, also when `last_usage` is null (`limits: []`, availability all empty). Codex Accounts get none (#17). | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P3 | Display order on the card | Planner recommends today's card order, made explicit: Session limit, Weekly limit, scoped Limits (`scoped:`), old-style weekly keys (`seven_day_*`), other Limits (`limit:`), Extra usage; ties keep the response order. History keeps its own current order (so its change signature does not move). | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P4 | Extra usage with no numeric percent (`utilization` null) | Planner recommends: card row with `percent: null` (the card shows "Enabled" or the credits, as today), never written to history (history skips it today). | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P5 | The placeholder Session limit row | Planner recommends: produced whenever the stored response is an object without a Session limit (same as today's card); `blocks: true`, `no_session: true`; availability ignores it, so an Account with only the placeholder has `percent: null`. | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P6 | Which old-style key matches which scoped Limit | Planner recommends today's page rule: `seven_day_<x>` names model `<x>` in lower case, except `seven_day_oauth_apps`, which names `apps`; it is dropped when a scoped Limit with that display name (lower case) has a percent. | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P7 | "critical" and "not in use" sources | Planner recommends: `critical` = the provider's `severity === "critical"` and `not_in_use` = `is_active === false`, both read from the `limits[]` entry that produced the row; rows from top-level fields have both false. When a Session limit arrives in two forms, the first one read (the top-level field) wins, as in history today. | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P8 | Visible label change for `seven_day_oauth_apps` | Planner recommends accepting the history wording "Weekly / Oauth apps" (the card says "Weekly · apps" today). It follows S1 (labels from the function, in history wording). | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P9 | Test file and fixture locations | Planner recommends: hand-made samples in `tests/fixtures/claude_usage_samples.ts`, golden history rows in `tests/fixtures/history_rows_before.json`, DB-free test in `tests/unit/claude_limits_test.ts`, endpoint tests in a NEW file `tests/endpoint/claude_limits_test.ts` (the ticket #2 test file and `helpers.ts` are not touched). | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P10 | Merge gate without a Docker machine | Planner recommends the cycle 1 rule: the PR opens with G1 to G9 and M1 green and D1 to D4 listed as "not yet run, needs Docker"; the owner runs them before merging. | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |

Nothing in this plan is irreversible: no SQL, no database write, no deploy, no secret is touched. The one production-relevant choice is D2 (option B would risk a dead function and is not recommended).

## Waves

Shared interfaces used by more than one slice. Builders copy these exactly.

**I-1. Types exported from `supabase/functions/claude-usage/index.ts`** (Slice 1.2 writes; 2.1 and 2.2 read)
```ts
export type LimitRow = {
  key: string;            // unchanged keys: "five_hour", "seven_day", "seven_day_<x>", "scoped:<Display name>", "limit:<kind>:<scope>", "extra_usage"
  label: string;          // history wording: "Session (5-hour)", "Weekly / all models", "Weekly / Fable", "Weekly / Opus", "<Kind> / <scope>", "Extra usage"
  kind: "session" | "weekly" | "other" | "extra";
  percent: number | null; // precise when the provider gives one; null only for kind "extra" without a numeric percent
  resets_at: string | null;
  blocks: boolean;        // counts toward Blocked: true only for kind "session" and "weekly"
  no_session: boolean;    // true only on the card-only placeholder Session limit
  not_in_use: boolean;    // provider is_active === false
  critical: boolean;      // provider severity === "critical"
  used_credits?: number;  // kind "extra" only, owner and admin only, only when the provider gives a number
  monthly_limit?: number; // same rule
};
export type Availability = { percent: number | null; blocked: boolean; until: string | null };
export type ProductShare = { key: string; label: string; percent: number };
export type ClaudeCard = { limits: LimitRow[]; availability: Availability; session_resets_at: string | null; product_shares: ProductShare[] };
export function claudeCard(usage: unknown, withCredits: boolean): ClaudeCard;
export function meterRows(usage: any): Record<string, unknown>[]; // history rows; signature and output shape unchanged
```

**I-2. Account list (`action: "list"`) per Account**: every field `publicView` returns today stays (including `usage`). For a Claude Account (`provider !== "codex"`) the object also has the four `ClaudeCard` fields at top level: `limits`, `availability`, `session_resets_at`, `product_shares`. `withCredits` is `canEdit(role)` (owner and admin true, viewer false). Codex Accounts have none of the four.

Example for an admin (sample `full` from I-3):
```json
{
  "id": "...", "name": "...", "provider": "claude", "usage": { "...": "raw, unchanged in #16" },
  "limits": [
    { "key": "five_hour", "label": "Session (5-hour)", "kind": "session", "percent": 41.7, "resets_at": "2030-01-06T15:00:00Z", "blocks": true, "no_session": false, "not_in_use": false, "critical": false },
    { "key": "seven_day", "label": "Weekly / all models", "kind": "weekly", "percent": 62.5, "resets_at": "2030-01-09T08:00:00Z", "blocks": true, "no_session": false, "not_in_use": false, "critical": false },
    { "key": "scoped:Fable", "label": "Weekly / Fable", "kind": "other", "percent": 29.8, "resets_at": "2030-01-09T08:00:00Z", "blocks": false, "no_session": false, "not_in_use": false, "critical": false },
    { "key": "seven_day_opus", "label": "Weekly / Opus", "kind": "other", "percent": 10, "resets_at": "2030-01-09T08:00:00Z", "blocks": false, "no_session": false, "not_in_use": false, "critical": false },
    { "key": "extra_usage", "label": "Extra usage", "kind": "extra", "percent": 12.5, "resets_at": null, "blocks": false, "no_session": false, "not_in_use": false, "critical": false, "used_credits": 250, "monthly_limit": 2000 }
  ],
  "availability": { "percent": 62.5, "blocked": false, "until": null },
  "session_resets_at": "2030-01-06T15:00:00Z",
  "product_shares": [ { "key": "claude_code", "label": "Claude Code", "percent": 70 }, { "key": "chat", "label": "Chat", "percent": 30 } ]
}
```

**I-3. Hand-made samples** `tests/fixtures/claude_usage_samples.ts` (Slice 1.1 writes; 1.2 may read; 2.1 imports). Exports exactly:
```ts
export const T = { S: "2030-01-06T15:00:00Z", S2: "2030-01-06T18:00:00Z", W: "2030-01-09T08:00:00Z" } as const;
export const SAMPLES: Record<SampleName, Record<string, unknown>>;
export type SampleName = "full" | "model_full" | "session_full" | "weekly_full" | "both_full" | "session_twice" | "codenames" | "model_dup" | "precise" | "no_session" | "not_in_use" | "extra_no_percent" | "codex";
export const DROPPED_FROM_HISTORY: Partial<Record<SampleName, string[]>> = { model_dup: ["seven_day_fable"] };
```
Contents (field names are the provider's, as `meterRows` reads them today; every value made up):
- `full`: `five_hour: { utilization: 42, utilization_precise: 41.7, resets_at: T.S }`, `seven_day: { utilization: 63, utilization_precise: 62.5, resets_at: T.W }`, `seven_day_opus: { utilization: 10, resets_at: T.W }`, `harbor_lantern: { utilization: 80, resets_at: T.W }`, `limits: [ { kind: "weekly_scoped", scope: { model: { display_name: "Fable" } }, percent: 30, percent_precise: 29.8, resets_at: T.W, is_active: true, severity: "normal" } ]`, `weekly_scoped_shares: [ { limit_index: 0, allowance_percent_of_weekly: 50 } ]`, `seven_day_breakdown: { rows: [ { key: "claude_code", display_name: "Claude Code", percent: 70, percent_of_limit: 40 }, { key: "chat", display_name: "Chat", percent: 30, percent_of_limit: 20 } ] }`, `extra_usage: { is_enabled: true, utilization: 12.5, used_credits: 250, monthly_limit: 2000 }`, `spend: { enabled: true, used: { amount_minor: 1234, exponent: 2 }, percent: 5 }`.
- `model_full`: `five_hour: { utilization: 40, resets_at: T.S }`, `seven_day: { utilization: 60, resets_at: T.W }`, `limits: [ { kind: "weekly_scoped", scope: { model: { display_name: "Fable" } }, percent: 100, resets_at: T.W, is_active: true, severity: "critical" } ]`.
- `session_full`: `five_hour: { utilization: 100, resets_at: T.S }`, `seven_day: { utilization: 50, resets_at: T.W }`.
- `weekly_full`: `five_hour: { utilization: 20, resets_at: T.S }`, `seven_day: { utilization: 100, resets_at: T.W }`.
- `both_full`: `five_hour: { utilization: 100, resets_at: T.S }`, `seven_day: { utilization: 100, resets_at: T.W }` (T.W is later).
- `session_twice`: `five_hour: { utilization: 30, resets_at: T.S }`, `seven_day: { utilization: 40, resets_at: T.W }`, `limits: [ { kind: "session", percent: 30, resets_at: T.S } ]`.
- `codenames`: `five_hour: { utilization: 10, resets_at: T.S }`, `seven_day: { utilization: 20, resets_at: T.W }`, `harbor_lantern: { utilization: 55, resets_at: T.W }`, `quiet_meadow: { utilization: 5 }`.
- `model_dup`: `five_hour: { utilization: 10, resets_at: T.S }`, `seven_day: { utilization: 50, resets_at: T.W }`, `seven_day_fable: { utilization: 45, resets_at: T.W }`, `limits: [ { kind: "weekly_scoped", scope: { model: { display_name: "Fable" } }, percent: 45, resets_at: T.W } ]`.
- `precise`: `five_hour: { utilization: 100, utilization_precise: 99.6, resets_at: T.S }`, `seven_day: { utilization: 40, resets_at: T.W }`.
- `no_session`: `seven_day: { utilization: 30, resets_at: T.W }`.
- `not_in_use`: `five_hour: { utilization: 10, resets_at: T.S }`, `seven_day: { utilization: 20, resets_at: T.W }`, `limits: [ { kind: "weekly_scoped", scope: { model: { display_name: "Fable" } }, percent: 0, resets_at: T.W, is_active: false }, { kind: "daily_app", scope: { surface: "Cowork" }, percent: 100, resets_at: T.S2, is_active: true, severity: "critical" } ]`.
- `extra_no_percent`: `five_hour: { utilization: 5, resets_at: T.S }`, `seven_day: { utilization: 6, resets_at: T.W }`, `extra_usage: { is_enabled: true, utilization: null, used_credits: 0, monthly_limit: 500 }`.
- `codex`: `{ codex_windows: [ { key: "codex:codex:primary", bucket: "Codex", slot: "primary", minutes: 300, percent: 25, resets_at: T.S }, { key: "codex:codex:secondary", bucket: "Codex", slot: "secondary", minutes: 10080, percent: 40, resets_at: T.W }, { key: "codex:extra_model:primary", bucket: "extra_model", slot: "primary", minutes: 300, percent: 100, resets_at: T.S } ] }` (history only: proves the Codex branch of `meterRows` is unchanged).

**I-4. Golden file** `tests/fixtures/history_rows_before.json`: `{ "<SampleName>": <meterRows(sample) from base commit 96d7340>, ... }` for every sample, `JSON.stringify(obj, null, 2)` plus a trailing newline.

---

### Wave 1: the function (parallel: yes)

#### Slice 1.1: Hand-made samples and the "before" history rows
- Files owned: `tests/fixtures/claude_usage_samples.ts`, `tests/fixtures/history_rows_before.json`
- Build:
  1. Write `tests/fixtures/claude_usage_samples.ts` exactly per I-3 (a header comment: "Hand-made Claude and Codex usage responses for tests. Every value is made up: no emails, names, tokens or keys."). No imports. `SAMPLES` is a `const` object typed `Record<SampleName, Record<string, unknown>>`.
  2. Capture the golden file from the BASE commit (Slice 1.2 is editing `index.ts` at the same time, so never read the working copy). In the scratchpad (`C:/Users/Idan Malka/AppData/Local/Temp/claude/s/102617407158/scratchpad/t16/`, outside the repo):
     - `git -C "C:/Users/Idan Malka/Desktop/Netlify/.claude/worktrees/ticket-16" show 96d7340:supabase/functions/claude-usage/index.ts > base_index.ts` then `printf '\nexport { meterRows };\n' >> base_index.ts`.
     - `capture.ts` (keep this file; the manager reuses it for G8):
       ```ts
       // usage: deno run --allow-env --allow-read capture.ts <file-url of index copy> <file-url of samples>
       Deno.env.set("SUPABASE_URL", "http://127.0.0.1:9");
       Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "unit-test");
       // deno-lint-ignore no-explicit-any
       (Deno as any).serve = () => ({ finished: Promise.resolve(), shutdown() {} });
       const fn = await import(Deno.args[0]);
       const { SAMPLES } = await import(Deno.args[1]);
       const out: Record<string, unknown> = {};
       for (const [name, s] of Object.entries(SAMPLES)) out[name] = fn.meterRows(s);
       console.log(JSON.stringify(out, null, 2));
       ```
     - Run `npx -y deno@2.1.4 run --allow-env --allow-read capture.ts "file:///<scratch>/base_index.ts" "file:///C:/Users/Idan%20Malka/Desktop/Netlify/.claude/worktrees/ticket-16/tests/fixtures/claude_usage_samples.ts" > <repo>/tests/fixtures/history_rows_before.json` (spaces in paths become `%20` in file URLs).
  3. Sanity-read the golden file and confirm by eye: `model_dup` contains BOTH `seven_day_fable` and `scoped:Fable` (the old double); `codenames` contains no `harbor_lantern` or `quiet_meadow`; `no_session` has no `five_hour`; `extra_no_percent` has no `extra_usage`; `full` contains `spend` with `used_usd: 12.34`, `model:fable` with `percent: 14.9`, and two `surface:` rows with `of_limit: true`.
- Interfaces: I-3 exactly (names, values, `T`, `DROPPED_FROM_HISTORY`), I-4.
- Edge cases: the samples must be valid JSON values (no `undefined`, no functions) because Slice 2.1 stores them in a `jsonb` column; no real emails, names, tokens or keys anywhere; do not commit the scratch files.
- Skills to read: `standard-testing-strategy`.
- Done when: G1 passes for the samples file; the golden file has 13 top-level keys, one per sample; the step 3 checks hold; the capture command is written in the builder's report so the manager can repeat it for G8.

#### Slice 1.2: The function's Limits module
- Files owned: `supabase/functions/claude-usage/index.ts`
- Build (replace the Claude part of the history module, lines 361 to 441 today, and extend `publicView`, lines 505 to 520; nothing else in the file changes):
  1. Keep the comment block above the module, and add one line: "The same rows feed the account cards (claudeCard): this is the only code that reads a Claude usage response."
  2. Add the I-1 types (exported) and an internal row type:
     `type ClaudeRow = { key: string; label: string; kind: string; percent: number | null; resets_at: string | null; facts: Record<string, unknown>; blocks: boolean; no_session: boolean; not_in_use: boolean; critical: boolean; card_only: boolean };`
     (`kind` here can also be `model`, `surface`, `spend`; `facts` holds the history extras `of_limit`, `used_usd`, `used_credits`, `monthly_limit` exactly as today.)
  3. `function claudeRows(usage: any): ClaudeRow[]` builds rows in EXACTLY today's history order and with today's keys, labels, kinds, percents and resets, using today's code with these changes only:
     - `push(key, label, kind, p, r, facts?, marks?)` keeps the `seen` and `isNum(p)` checks and sets `blocks = kind === "session" || kind === "weekly"`, `no_session = false`, `card_only = false`, and `not_in_use` / `critical` from `marks` (default false).
     - Before the top-level loop, compute `scopedNames`: for every `l` in `limits` with `l.kind === "weekly_scoped"` and a numeric `isNum(l.percent_precise) ? l.percent_precise : l.percent`, add `(scopeName(l) || "Scoped").toLowerCase()`. (Move the `limits` and `scopeName` declarations above the top-level loop.)
     - In the top-level loop (regex and codename skip unchanged), for a key starting `seven_day_`: `const model = k === "seven_day_oauth_apps" ? "apps" : k.slice(10).toLowerCase(); if (scopedNames.has(model)) continue;` (P6, the spec's dedup).
     - In the `limits` loop, pass marks `{ not_in_use: l.is_active === false, critical: l.severity === "critical" }` for every branch.
     - Model Points, Product rows and spend: unchanged (`blocks` false).
     - Extra usage: `if (x && typeof x === "object" && x.is_enabled === true)`: if `isNum(x.utilization)` push as today; else, if `extra_usage` not yet seen, append a row with `percent: null`, the same facts, and `card_only: true` (P4).
     - At the end, if no row has key `five_hour`, append `{ key: "five_hour", label: "Session (5-hour)", kind: "session", percent: 0, resets_at: null, facts: {}, blocks: true, no_session: true, not_in_use: false, critical: false, card_only: true }` (P5).
     - Return `[]` when `usage` is not a non-null object.
  4. `export function meterRows(usage: any)`: the Codex branch (`codex_windows`) is unchanged and returns first. Otherwise `return claudeRows(usage).filter((r) => !r.card_only).map((r) => ({ key: r.key, label: r.label, kind: r.kind, percent: r.percent, resets_at: r.resets_at, ...r.facts }));` (same object shape and key order as today, so `maybeSnapshot`'s change signature is unchanged except where the dedup removes a row).
  5. `export function claudeCard(usage: unknown, withCredits: boolean): ClaudeCard`:
     - `rows = claudeRows(usage).filter((r) => ["session", "weekly", "other", "extra"].includes(r.kind))` (D4: no spend, no model or Product Points rows).
     - Stable sort by rank: `five_hour` 0, `seven_day` 1, key starts `scoped:` 2, key starts `seven_day_` 3, key starts `limit:` 4, `extra_usage` 5, anything else 4 (P3).
     - Map to `LimitRow` with fields in I-1 order; for `kind === "extra"` and `withCredits`, copy `used_credits` and `monthly_limit` from `facts` when numeric (D5: never for viewers).
     - `availability`: `count = limits.filter((r) => r.blocks && !r.no_session && isNum(r.percent))`. None: `{ percent: null, blocked: false, until: null }`. Else `percent = Math.max(...count.map(p))`, `blocked = percent >= 100`, `until` = the `resets_at` string with the largest `Date.parse` value among counting rows with `percent >= 100` and a parseable `resets_at`, else `null`.
     - `session_resets_at`: the `five_hour` row's `resets_at` when it is not the placeholder, else `null`.
     - `product_shares`: from `usage.seven_day_breakdown.rows` (when an array): keep rows that are objects with numeric `percent > 0`; map `{ key: String(r.key || ""), label: String(r.display_name || r.key || "Other"), percent: r.percent }`; stable sort by `percent` descending (today's page `breakdownRows`).
  6. `publicView(a, role)`: after the existing fields add `...(a.provider === "codex" ? {} : claudeCard(a.last_usage, admin))` (`admin` is already `canEdit(role)` there). The `usage` field stays (S2).
  7. Do NOT change `VERSION` (D1), the Codex code, `codexUsage`, `maybeSnapshot`, `list`, `history`, or any other action.
- Interfaces: I-1, I-2. `meterRows` output must equal I-4 for every sample except the keys in `DROPPED_FROM_HISTORY`.
- Edge cases: `limits` entries that are not objects are skipped (as today); `weekly_scoped_shares` keeps indexing into the RAW `limits` array (do not filter it before indexing); a full `scoped:` or `limit:` row never sets `blocked`; the placeholder never reaches history and never counts for availability; `until` stays `null` when the full row has no reset (the page then shows "Limit reached."); a precise percent of 99.6 is not `>= 100`; `claudeCard(null, …)` returns `{ limits: [], availability: { percent: null, blocked: false, until: null }, session_resets_at: null, product_shares: [] }`; keep `npm:@supabase/supabase-js@2` as the only import; no new file in `supabase/functions/`; the word "session" only for the Session limit.
- Skills to read: `matt-pocock:codebase-design` (deep module, one interface), `debugging-discipline` (large-edit check: run G1 right after editing).
- Done when: G1 passes for `index.ts`; the builder ran `capture.ts`-style output for the NEW file (scratch copy, no `export` append needed) and every sample matches I-4 apart from `seven_day_fable` in `model_dup` (record the diff in the report); `git diff 96d7340 -- supabase/functions/` touches only the module, `publicView` and nothing else.

---

### Wave 2: tests and the page (parallel: yes)

#### Slice 2.1: Unit tests, endpoint tests, README
- Files owned: `tests/unit/claude_limits_test.ts`, `tests/endpoint/claude_limits_test.ts`, `README.md`
- Build:
  1. `tests/unit/claude_limits_test.ts` (DB-free, runs here). Top of file, before any import of the function:
     ```ts
     import { assert, assertEquals } from "jsr:@std/assert@1";
     import { DROPPED_FROM_HISTORY, SAMPLES, T, type SampleName } from "../fixtures/claude_usage_samples.ts";
     Deno.env.set("SUPABASE_URL", "http://127.0.0.1:9");
     Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "unit-test");
     // deno-lint-ignore no-explicit-any
     (Deno as any).serve = () => ({ finished: Promise.resolve(), shutdown() {} });
     const fn: typeof import("../../supabase/functions/claude-usage/index.ts") =
       await import(new URL("../../supabase/functions/claude-usage/index.ts", import.meta.url).href);
     const before = JSON.parse(await Deno.readTextFile(new URL("../fixtures/history_rows_before.json", import.meta.url)));
     ```
     A comment explains: the function serves at import, so `Deno.serve` is replaced and the database client gets a dead local URL it never calls (D2). Tests (each a `Deno.test`), asserting only on `meterRows` and `claudeCard` output:
     - U1 History rows unchanged: for every sample, `fn.meterRows(SAMPLES[n])` deep-equals `before[n].filter((r) => !(DROPPED_FROM_HISTORY[n] ?? []).includes(r.key))`.
     - U2 Placeholder never in history: `meterRows(no_session)` has no `five_hour` row; `meterRows(extra_no_percent)` has no `extra_usage` row.
     - U3 Full card (admin, `withCredits` true): `claudeCard(full, true)` deep-equals the I-2 example's `limits`, `availability`, `session_resets_at`, `product_shares` (keys, labels, kinds, percents, resets, markers, credits; order exactly as listed).
     - U4 Full Model limit: `model_full`: `availability` `{ percent: 60, blocked: false, until: null }`; the `scoped:Fable` row has `percent` 100, `blocks` false, `critical` true.
     - U5 Blocked: `session_full` `{ percent: 100, blocked: true, until: T.S }`; `weekly_full` `{ percent: 100, blocked: true, until: T.W }`; `both_full` `until: T.W`.
     - U6 Session limit in two forms: `session_twice` limits keys are exactly `["five_hour", "seven_day"]`.
     - U7 Unknown names: `codenames` limits keys exactly `["five_hour", "seven_day"]`; `full` has no `harbor_lantern`.
     - U8 Model limit once: `model_dup` limits keys exactly `["five_hour", "seven_day", "scoped:Fable"]`.
     - U9 No Session limit: `no_session` first row `{ key: "five_hour", label: "Session (5-hour)", kind: "session", percent: 0, resets_at: null, blocks: true, no_session: true, ... }`; `availability.percent` 30, `blocked` false; `session_resets_at` null.
     - U10 Not in use and other Limits: `not_in_use`: `scoped:Fable` has `not_in_use` true; `limit:daily_app:Cowork` (label `Daily app / Cowork`) has `percent` 100, `critical` true, `blocks` false; `availability.blocked` false, `percent` 20.
     - U11 Product shares: `full` gives the two shares in I-2 order; `session_full` gives `[]`.
     - U12 Precise percent: `precise` Session row `percent` 99.6, `availability` `{ percent: 99.6, blocked: false, until: null }`.
     - U13 Extra usage: `claudeCard(full, false)` Extra row has no `used_credits` and no `monthly_limit` key; `extra_no_percent` Extra row `percent` null; no row in any card has `kind` `spend`, `model` or `surface`.
     - U14 Empty: `claudeCard(null, true)` equals the empty value from Slice 1.2 edge cases.
  2. `tests/endpoint/claude_limits_test.ts` (runs on Docker only; type-checked here). Imports only `./helpers.ts` (`setup`, `post`, `dbQuery`), `../fixtures/claude_usage_samples.ts` and `jsr:@std/assert@1`; never imports from `supabase/functions/`. `const env = await setup();` and `OPTS = { sanitizeOps: false, sanitizeResources: false }` as in the ticket #2 file. Seeding helper: for a sample name `n`, insert one Claude Account with `dbQuery("insert into claude_usage_accounts (provider, kind, name, account_email, sealed_access, last_fetched_at, last_usage) values ('claude', 'setup_token', $1, $2, 'test', '2999-01-01', $3::jsonb) returning id", [\`Limits ${n} ${env.run}\`, \`limits-${n}-${env.run}@example.test\`, JSON.stringify(SAMPLES[n])])` (the far-future `last_fetched_at` makes the function answer from the stored response and never call the provider). Seed all Claude samples once at module top. `const list = (key) => post("list", {}, key)`; find each Account in `json.accounts` by id. Tests:
     - E1 Full: admin list, `full` Account: `limits`, `availability`, `session_resets_at`, `product_shares` deep-equal the I-2 example; `usage` is still present (S2).
     - E2 Full Model limit: `model_full` not blocked, `scoped:Fable` at 100 with `blocks` false.
     - E3 Blocked: `session_full` until `T.S`; `weekly_full` until `T.W`; `both_full` until `T.W`.
     - E4 Once only: `session_twice` keys `["five_hour","seven_day"]`; `codenames` keys `["five_hour","seven_day"]`; `model_dup` keys `["five_hour","seven_day","scoped:Fable"]`.
     - E5 Precise: `precise` Session `percent` 99.6, not blocked.
     - E6 No Session limit: `no_session` placeholder row as in U9; `not_in_use` markers as in U10.
     - E7 Extra usage by role: admin and owner lists carry `used_credits` 250 and `monthly_limit` 2000 on the `full` Extra row; the viewer list has the Extra row with `percent` 12.5 and neither credit key.
     - E8 Codex untouched: the `env.codex` Account (seeded by `setup()`) has none of `limits`, `availability`, `session_resets_at`, `product_shares`.
  3. `README.md`, section "Running the tests": add a step before the Docker steps: "Without Docker, run the DB-free tests of the function's Limits: `npx -y deno@2.1.4 test --allow-env --allow-read tests/unit/`. They use hand-made provider responses in `tests/fixtures/` and never touch a database or the network." In step 5 (type-check), extend the command to `npx -y deno@2.1.4 check supabase/functions/claude-usage/index.ts tests/endpoint/*.ts tests/unit/*.ts tests/fixtures/*.ts`. Nothing else in the README changes in #16 (the deploy-order note for an old page against a new function belongs to #18).
- Interfaces: I-1 (unit test only), I-2 (both), I-3, I-4; `tests/endpoint/helpers.ts` exports unchanged.
- Edge cases: the unit test must set the env vars and replace `Deno.serve` BEFORE the dynamic import (a static import would start a server); it needs `--allow-env --allow-read` and must not need `--allow-net`; endpoint rows from other runs exist, so always look Accounts up by the ids this run created; no em or en dashes; made-up names only (`example.test`).
- Skills to read: `matt-pocock:tdd`, `standard-testing-strategy`.
- Done when: G1 and G2 pass; every U and E case above exists by name ("U1 ...", "E1 ..."); README steps match the commands in G1 and G2 exactly.

#### Slice 2.2: The page draws Claude cards from the function's Limits
- Files owned: `netlify-deploy/index.html`
- Build (only the functions named here change; `allMeters`, `LEGACY`, `HANDLED_KINDS`, `scopeLabel`, `limitsOf`, `limitOptions` and `openCustomize` stay as they are, D6, and still serve Codex cards and "Customize limits"):
  1. Near `hiddenSet()` (line 541) add `function isClaude(a) { return a.provider !== "codex"; }` and
     `function limitsMissing() { return state.accounts.some((a) => isClaude(a) && !Array.isArray(a.limits)); }`.
  2. `buildMeters(usage, showAll)` (lines 611 to 616) becomes `buildMeters(a, showAll)`: for Claude, `const out = (Array.isArray(a.limits) ? a.limits : []).map((r) => ({ key: r.key, label: r.label, v: { utilization: r.percent, resets_at: r.resets_at, used_credits: r.used_credits, monthly_limit: r.monthly_limit }, crit: !!r.critical, noSession: !!r.no_session, tag: r.not_in_use ? "not in use" : "", extra: r.kind === "extra" }));` for Codex `const out = allMeters(a.usage);`. The hidden filter stays. `meterHtml` is unchanged (it already handles `utilization` null for Extra usage, `crit`, `noSession`, `tag`, and labels are shown as given).
  3. `breakdownRows(usage)` and `breakdownHtml(usage)` (lines 617 to 632) take the Account: `breakdownRows(a)` returns `(isClaude(a) && Array.isArray(a.product_shares) ? a.product_shares : []).map((r, i) => ({ label: String(r.label), p: r.percent, key: String(r.key || ""), i }))` (already ordered by the function); `breakdownHtml(a)` calls `breakdownRows(a)`; the drawing code is unchanged.
  4. `avail(a)` (lines 636 to 653): for Claude, `const v = a.availability; if (!v || typeof v !== "object") return none; const t = v.until ? new Date(v.until).getTime() : NaN; return { p: isNum(v.percent) ? v.percent : null, limited: v.blocked === true, until: isNaN(t) ? null : t };`. The current body stays as the Codex path, unchanged.
  5. `fiveHourReset(a)` (lines 654 to 661): for Claude, `const t = a.session_resets_at ? new Date(a.session_resets_at).getTime() : NaN; return isNaN(t) ? null : t;`. Codex path unchanged.
  6. `cardHtml(a)` (lines 706 to 714): replace `buildMeters(a.usage)` with `buildMeters(a)`, `breakdownHtml(a.usage)` with `breakdownHtml(a)`, `buildMeters(a.usage, true)` with `buildMeters(a, true)`, `breakdownRows(a.usage)` with `breakdownRows(a)`, and the "No usage data yet" condition with `(!a.usage || a.provider === "codex" || (isClaude(a) && !Array.isArray(a.limits))) && !a.error`. Nothing else in `cardHtml` changes (ticket #12 will add a forecast here).
  7. `setupBanner()` (lines 748 to 756): right after the `!(sv.version >= 5)` line add `if (limitsMissing()) return "The Supabase function is older than this page, so Claude limits are not shown. Redeploy supabase/functions/claude-usage, then reload.";` (D1; admins only, as the function already returns "" for viewers).
  8. `chipsHtml`, `sortedAccounts`, `resetTs`, `render`, `tick` are not edited: they read `avail` and `fiveHourReset`, which now follow the function for Claude.
- Interfaces: reads I-2 only.
- Edge cases: never read `a.usage` for a Claude card, banner, chip or sort (only the "No usage data yet" condition and the untouched Customize dialog still look at it); a viewer's Extra usage row has no credits, so `meterHtml` shows the percent bar only; a Claude Account with `limits: []` and no shares shows "No usage data yet" only when `a.usage` is empty, otherwise "All limits hidden" logic is unchanged; the "Limit reached" text on a single bar still appears for any row at 100% or `critical` (spec story 14), but the card banner and the chip follow `availability` only; every server value keeps going through `esc()` (it already does inside `meterHtml` and `breakdownHtml`); no em or en dashes; no new CSS.
- Skills to read: `build-with-the-user-in-mind`, `browser-verification` (for the M1 check the manager runs).
- Done when: G4 and G5 pass; a reviewer reading the diff sees that `avail`, `fiveHourReset`, `buildMeters` and `breakdownRows` have no `a.usage` read on the Claude path; the diff stays inside the functions listed in steps 1 to 7.

---

### Wave 3: gate and corrections (parallel: no)

#### Slice 3.1: Gate run and fixes
- Files owned: any file from Waves 1 and 2 that a gate failure points at (one builder, sequential).
- Build: run G1 to G9, then M1; fix only what fails; re-run until green. Reviewer pass: acceptance table row by row, I-1 and I-2 field by field, the Blocked rule in one place (`claudeCard`), history order and shape unchanged, no `VERSION` change, no Codex change, page diff confined to the listed functions.
- Interfaces: none new.
- Edge cases: if G1 fails only with the two known `crypto.subtle.importKey` errors, the wrong Deno version was used (must be 2.1.4); do not "fix" them.
- Skills to read: `verification-before-completion`, `requesting-code-review`.
- Done when: G1 to G9 and M1 pass; reviewer sign-off; the PR lists D1 to D4 as run or "not yet run, needs Docker" (P10).

## Risks and things out of scope

Risks:
- **Endpoint tests cannot run here.** E1 to E8 are only type-checked; the unit test (U1 to U14) runs the same logic DB-free and the M1 browser check draws real cards from it, so the remaining risk is the `publicView` wiring and the `jsonb` round trip, proven only by D3 on Docker.
- **Stacked branch.** This branch sits on PR #14 (ticket #2). If #14 changes before merge, rebase this branch; the files touched here barely overlap with #14 (only the shared `README.md` test section and `index.ts`, in different functions).
- **Parallel ticket #12 run edits the account cards.** Merge conflicts are likely only in `cardHtml`, `avail` or `fiveHourReset`. Edits here are kept to the listed lines; whoever merges second resolves by keeping both.
- **History change for one case.** Accounts whose response carries both `seven_day_<model>` and a scoped Limit for that model stop storing the old-style row. Insights for past ranges still sees both (older rows are unchanged); the spec accepts this and the Insights half of #13 counts the model once by key.
- **One extra history row per affected Account** right after deploy: the change signature moves only when a deduped row disappears. Harmless.
- **Old page, new function**: the raw response is still sent in #16, so an old page keeps working. **New page, old function**: Claude cards show "No usage data yet" and admins see the redeploy banner (D1). Deploy order stays function first, then page (README already says so).
- **Visible changes to expect, not bugs**: no "Limit reached" banner or "Limited until" chip for a full Model limit; duplicate and codename Limits disappear from Claude cards; labels use "/" instead of the middle dot ("Weekly / Oauth apps" instead of "Weekly · apps", P8); viewers no longer see Extra usage credit amounts on cards (D5). "Customize limits" keeps the middle-dot labels until #18 (D6).

Out of scope: removing the raw response, viewer dollar promise in data, `VERSION` bump, "Customize limits" from rows, page-side deletion of `allMeters` and friends (#18); Codex cards, Codex Session limit rule on the page, Codex fields in the list (#17); the Insights measures module and its tests (spec #13 second half); any SQL, any deploy, any database write; the forecast (#12).

This is about one day of build work. The plan does not stretch it.

## Gates

G1 to G9 and D1 to D4 are listed under "Done test for the cycle". Ticket-specific ones are G2 (DB-free Limits tests), G3 (report SQL diff empty), G8 (golden file from the base commit) and M1.

**M1 procedure** (manager, after Wave 2, DB-free, in a browser opened with the `browser-verification` skill):
1. In the scratchpad, write `cards.ts` that sets the two env vars, replaces `Deno.serve`, imports the worktree `index.ts` and the samples (as in `capture.ts`), and prints a JSON array of accounts: for each Claude sample `n`, `{ id: n, name: n, provider: "claude", plan: "Max", usage: SAMPLES[n], fetched_at: new Date().toISOString(), error: null, needs_reauth: false, ...fn.claudeCard(SAMPLES[n], ADMIN) }` where `ADMIN` comes from the first CLI argument (`admin` or `viewer`). Run it twice to get `accounts-admin.json` and `accounts-viewer.json`.
2. On start-up the page sends a keyless `ping` to the hosted function (and, if public view is on, a viewer `list`). To keep M1 off production, first set the browser to offline with the chrome-devtools `emulate` tool (network conditions "Offline"), then open `file:///C:/Users/Idan%20Malka/Desktop/Netlify/.claude/worktrees/ticket-16/netlify-deploy/index.html`; the ping fails and the key gate shows. If offline emulation is not available, do not run M1 here; leave it to D4. With `evaluate_script`, run: `clearInterval(pollTimer); state.key = null; state.role = "admin"; state.server = { version: 5, setup: {} }; state.prefs = { hidden: ["seven_day_opus"] }; state.accounts = <accounts-admin.json>; state.lastRefresh = Date.now(); $("gate").hidden = true; $("app").hidden = false; render();` (the page makes no network call this way; do not click Refresh).
3. Check and screenshot: `model_full` card shows the Fable bar full with "Limit reached" on that bar, NO card banner, and its chip has no "Limited until"; `session_full`, `weekly_full`, `both_full` show the banner with the right time; `no_session` shows "No active session"; `codenames` and `session_twice` show two bars; `model_dup` shows three; `precise` shows 99.6% and no banner; `full` shows the "Where weekly usage went" bar and "Extra usage" with "250 of 2,000 used", and no Opus bar (hidden by prefs); labels use "/". Switch the sort to "Most room" and "Soonest reset" and confirm the order follows `availability.percent` and `session_resets_at`; the "Most room" tag is on the lowest Account below 100%.
4. Repeat step 2 with `state.role = "viewer"` and `accounts-viewer.json`: the Extra usage bar has no credit line. Owner: `state.role = "owner"`, same as admin.
5. Set `state.accounts` to one Claude account without `limits` and render: the admin banner reads "The Supabase function is older than this page, so Claude limits are not shown..." and the card says "No usage data yet".
6. Record the screenshots in the scratchpad and list them in the review notes. Nothing from M1 is committed.
