# Ticket #17 plan: Codex account cards drawn from the function's Limits (spec #13)
Approved: 2026-12-17, Defaulted (run-autopilot, non-interactive; owner started the run with "/run-autopilot: find the order and do it")

## Mission and goal of this cycle

Spec #13 wants one place that turns a provider usage response into the **Limits** of an **Account**, so the dashboard and **Insights** stop giving two answers. Ticket #16 (PR #26, open, this branch's base) did it for Claude. This cycle builds ticket #17 only: the Codex half of the dashboard.

After this cycle:
- The edge function has ONE reader of stored Codex windows (`codexRows`). History (`meterRows`) and the new `codexCard` both use it. Stored Codex history rows keep exactly their current shape and values.
- Every **Account**, Claude or Codex, carries the same four fields in the account list: `limits`, `availability`, `session_resets_at`, `product_shares` (always `[]` for Codex: only Claude reports **Products**).
- The rule "which rows count toward **Blocked**, and the availability worked out from them" exists once in the function and is used by both card builders.
- For Codex, only the main bucket's windows (bucket `Codex`, keys `codex:codex:*`) can make an **Account** **Blocked**: the window of 600 minutes or less is the **Session limit**, the 10080-minute one is the **Weekly limit**. Additional Codex **Limits** are shown and never block.
- The page draws Codex cards, banner, chips, "most room" and "soonest reset" sorts and the "Most room" tag from those fields, with one code path for both providers. It no longer picks the Codex **Session limit** by its slot name (`codex:codex:primary`).

Deliberately NOT in this cycle (ticket #18): removing the raw `usage` field from the list, the spend row, the `VERSION` bump, "Customize limits" built from rows. `usage` is still sent to every role. "Customize limits" (`limitOptions`, `openCustomize`, `allMeters` including its `codex_windows` branch, `LEGACY`, `HANDLED_KINDS`, `scopeLabel`, `limitsOf`) stays exactly as it is.

Another run is building ticket #12 (PR #22, a forecast on the account cards; it adds `weeklyMeterOf(a.usage)` which calls `allMeters`, and edits `meterHtml` and `cardHtml`). Page edits here stay inside the functions named in Slice 2.2, and `allMeters` is not touched, so #12's code keeps working after either merge order.

Environment: no Docker, no Supabase CLI, no Deno binary on this machine. `npx -y deno@2.1.4` works (checked today on base `b339b32`: `deno check` of the function and every test file passes; `npx -y deno@2.1.4 test --allow-env --allow-read tests/unit/` gives 14 passed). Endpoint tests are written and type-checked here and run on a Docker machine.

Base commit for every "before" comparison: `b339b32` (tip of `autopilot/ticket-16-claude-limits`). Its Codex branch of `meterRows` is the same code as `96d7340` (moved, not changed).

Worktree root for every command below: `C:/Users/Idan Malka/Desktop/Netlify/.claude/worktrees/ticket-17` (Git Bash). Scratchpad for capture scripts and M1 files: `C:/Users/Idan Malka/AppData/Local/Temp/claude/s/102617407158/scratchpad/t17/` (outside the repo, never committed).

## Done test for the cycle

Runs here. The manager runs these after each wave:

- G1 Type check, exit 0:
  `npx -y deno@2.1.4 check supabase/functions/claude-usage/index.ts tests/endpoint/*.ts tests/unit/*.ts tests/fixtures/*.ts`
  (after Wave 1 the new test files do not exist yet; the glob simply covers what exists).
- G2 DB-free unit tests pass, the 14 Claude ones unchanged plus the new Codex ones (after Wave 2):
  `npx -y deno@2.1.4 test --allow-env --allow-read tests/unit/`
- G3 Report SQL and the whole schema unchanged: `git diff b339b32 -- supabase/migrations/` prints nothing.
- G4 The page script still parses:
  `node -e "const fs=require('fs');const s=fs.readFileSync('netlify-deploy/index.html','utf8');const m=s.match(/<script>([\s\S]*?)<\/script>/);fs.writeFileSync(process.argv[1],m[1])" "$TEMP/page-check-17.js" && node --check "$TEMP/page-check-17.js"` exits 0.
- G5 No em or en dashes added: `git diff b339b32 | grep -E '^\+' | LC_ALL=C.UTF-8 grep -nP '[\x{2013}\x{2014}]'` prints nothing.
- G6 "session" in added lines only means the **Session limit**: `git diff b339b32 | grep -E '^\+' | grep -in session` (reviewer reads every line; `session_resets_at`, `kind: "session"`, "Session limit" are fine).
- G7 Only owned files changed: `git diff b339b32 --stat` lists exactly `supabase/functions/claude-usage/index.ts`, `netlify-deploy/index.html`, `tests/fixtures/codex_usage_samples.ts`, `tests/fixtures/codex_history_rows_before.json`, `tests/unit/codex_limits_test.ts`, `tests/endpoint/codex_limits_test.ts`, `tests/endpoint/claude_limits_test.ts`, `README.md`, plus `docs/autopilot/ticket-17/*`.
- G8 The Codex golden file really comes from the base commit: the manager re-runs `capture-codex.ts` from Slice 1.1 against `git show b339b32:supabase/functions/claude-usage/index.ts` and `diff`s the output with `tests/fixtures/codex_history_rows_before.json`: no difference.
- G9 No real data in fixtures: `grep -nE '@|sk-|eyJ|token' tests/fixtures/codex_usage_samples.ts` prints nothing, and the reviewer reads the file.
- G10 #16's proof files untouched: `git diff b339b32 -- tests/fixtures/claude_usage_samples.ts tests/fixtures/history_rows_before.json tests/unit/claude_limits_test.ts tests/endpoint/helpers.ts` prints nothing (so the Claude golden comparison U1 still runs against the same file and still passes in G2).
- G11 Page diff confined: `git diff b339b32 -- netlify-deploy/index.html` has hunks only inside `isClaude` / `limitsMissing`, `buildMeters`, `breakdownRows`, `avail`, `fiveHourReset`, `cardHtml` and `setupBanner`; and `git diff b339b32 -- netlify-deploy/index.html | grep -E '^\+' | grep -cE 'allMeters|a\.usage|codex'` prints `0`.
- G12 The Blocked rule exists once in the function: `grep -nE '>= 100|< 100' supabase/functions/claude-usage/index.ts` shows lines only inside `availabilityOf`, and `grep -nE '"session" \|\| [a-z.]*kind === "weekly"' supabase/functions/claude-usage/index.ts` shows exactly one line (inside `countsTowardBlocked`).
- G13 No version change: `git diff b339b32 -- supabase/functions/claude-usage/index.ts | grep -E '^[+-].*VERSION'` prints nothing.
- M1 DB-free look at Codex and Claude cards in a real browser (manager, after Wave 2, `browser-verification` skill): see "M1 procedure" under Gates.

Needs Docker (owner, before merge), exactly as README "Running the tests":
- D1 `supabase start`; D2 `supabase functions serve claude-usage --no-verify-jwt`; D3 `npx -y deno@2.1.4 test --allow-net --allow-env --allow-read tests/endpoint/`: every test passes (ticket #2 tests, `claude_limits_test.ts` with the edited E8, and the new `codex_limits_test.ts`).
- D4 By hand against the local stack: Codex and Claude cards as owner, admin and viewer.

Acceptance criteria of #17 mapped to slices and proofs:

| # | Acceptance criterion | Built in | Proven by |
|---|---|---|---|
| 1 | The account list returns each Codex Account's Limits, availability and Session limit reset time in the same shape as for Claude | 1.2 | C2, C11; X1, E8 |
| 2 | The short main window is the Session limit and the 7-day main window is the Weekly limit | 1.2 | C2, C3, C5, C6, C9; X2 |
| 3 | An additional Codex Limit at 100% shows as full on its bar and does not make the Account Blocked | 1.2, 2.2 | C4; X3; M1 |
| 4 | The "soonest reset" sort uses the real Session limit reset for Codex Accounts | 1.2, 2.2 | C5 (`swapped`: Session limit in the `secondary` slot); X2; M1 sort check |
| 5 | Keys and labels unchanged, hidden Limits stay hidden, history rows the same as before | 1.1, 1.2, 2.2 | C1 byte-for-byte against the golden file; G8; X7; M1 hides a Codex key |
| 6 | A Codex Account with no usage yet still shows "No usage data yet" | 1.2, 2.2 | C10; E8, X5; M1 |
| 7 | Endpoint tests cover the criteria above from a seeded Codex Account | 2.1 | X1 to X7, E8 (D3 on Docker; type-checked here by G1) |
| 8 | Codex cards checked by hand in a real browser | 2.2 | M1 (offline, desktop and 390px, Claude cards confirmed unchanged) and D4 (Docker, owner) |

## Decisions (owner signs off every row)

| # | Question | Options (recommended first) | Who decides | Sign-off |
|---|---|---|---|---|
| S1 | Spec #13 Implementation Decisions that apply to #17: the function's module is the only reader of provider usage; history shape and the report function do not change; rows carry "counts toward Blocked" and the card markers; Blocked counts only the Session limit and the Weekly limit; for Codex those are the main bucket's windows (10 hours or less = Session limit, 7-day = Weekly limit); additional Codex buckets never count; keys stay exactly as today; labels come from the function in history wording; each Account carries its Limits in display order, its availability (highest percent among counting rows, Blocked, until = latest reset among the full ones), its Session limit reset time and its Product shares; the page draws what it is given and no longer picks the Codex Session limit by slot name; no build step; samples are hand-made. | As listed | Owner | Signed in grilling (spec #13) |
| S2 | Ticket split: raw `usage` stays in the list; "Customize limits", the spend row and the `VERSION` bump are #18. | As listed | Owner | Signed in grilling (spec #13) |
| C-16 | Decisions D1 to D6 and P1 to P10 of `docs/autopilot/ticket-16/PLAN.md` (field check instead of a version bump, `export` plus dynamic import for DB-free tests, golden file proof of history, no spend row in `limits`, Customize untouched, snake_case field names, display order rule, Extra usage handling, placeholder Claude Session row, old-style key dedup, markers, label wording, test layout, merge gate without Docker). D1 and P2 are extended by D7 and P13 below; nothing else changes. | As in #16 | Owner | Carried over from #16 |
| D7 | Old function detection and banner wording now that Codex Accounts also carry `limits` | A) Any Account, either provider, without a `limits` array means the function is older than the page. Admins see "The Supabase function is older than this page, so account limits are not shown. Redeploy supabase/functions/claude-usage, then reload."; that card shows "No usage data yet"; the page never falls back to reading `usage` for a card, banner, chip or sort. A Codex Account with `limits: []` is "no usage yet": "No usage data yet" and no banner. B) Same as A but keep the wording "Claude limits" (wrong once Codex cards depend on it too). C) Fall back to the raw `usage` for Codex cards when `limits` is missing (keeps a second copy of the rules alive, against S1). | Owner | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| D8 | Which row is the Codex Session limit when two main windows are 600 minutes or less | A) Every main window of 600 minutes or less is a Session limit row (kind `session`, counts toward Blocked), exactly as history already marks them, so the card and Insights always agree; `session_resets_at` is the reset of the first one in response order. B) Only the first is the Session limit; the others become kind `other` on the card (the card would then disagree with the kinds stored in history, which Insights reads). | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| D9 | Placeholder Session limit row for a Codex Account whose main bucket has no short window | A) None. No invented key; the card shows what the provider reported (today's Codex card has no placeholder either); availability comes from the Weekly limit alone. B) Add a card-only `codex:codex:session` row at 0% marked "No active session" (an invented key that "Customize limits" would not list). | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P11 | Codex card display order | Planner recommends: kind `session` first, then `weekly`, then `other`; ties keep response order (stable sort). For a normal response this is today's order (main primary, main secondary, additional buckets). | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P12 | Codex row kinds and markers | Planner recommends: `kind` is exactly the history kind (`session`, `weekly`, `other`; never `extra`); `blocks` comes from the one shared rule (`session` or `weekly`); `no_session`, `not_in_use`, `critical` are always `false` (Codex reports none of them); no `used_credits` or `monthly_limit`. | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P13 | Function exports and names | Planner recommends: keep `claudeCard(usage, withCredits)` and `meterRows(usage)` exactly as exported today (the #16 unit test imports them); add `export function codexCard(usage: unknown): AccountCard`; rename the type `ClaudeCard` to `AccountCard` (nothing outside the function imports the type name); add internal `countsTowardBlocked(kind)`, `availabilityOf(limits)` and `codexRows(windows)`. `publicView` picks the builder by `a.provider === "codex"` (the same test it uses today), so all four fields are always present for every Account. | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P14 | Codex row edge cases | Planner recommends today's history rules, unchanged, for the card too: a window that is not an object or has a non-numeric `percent` is skipped; a main window with `minutes` null, or of any length other than 600 or less or exactly 10080, is kind `other` and never blocks; the label is `<bucket> / <duration>` exactly as history writes it (`Weekly`, `<h>-hour`, `<m>-minute`, or the humanized slot name when minutes is missing); a full Session or Weekly limit with `resets_at` null makes the Account Blocked with `until: null` (the page shows "Limit reached."). | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P15 | Fixture and test layout | Planner recommends NEW files so #16's proof files stay byte-identical (G10): `tests/fixtures/codex_usage_samples.ts`, `tests/fixtures/codex_history_rows_before.json`, `tests/unit/codex_limits_test.ts`, `tests/endpoint/codex_limits_test.ts`; plus the one required edit of E8 in `tests/endpoint/claude_limits_test.ts`. The `codex` sample inside `claude_usage_samples.ts` stays where it is. | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P16 | "No usage data yet" condition on the card | Planner recommends: shown when the card has nothing to draw (no Limits and no Product shares, before or after hiding) AND (`limits` is missing or empty) AND there is no error. One condition for both providers; it no longer reads `a.usage` or `a.provider`. | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P17 | README | Planner recommends one sentence in the "Codex accounts" section stating the Codex Session/Weekly rule and that additional limits never block; no other README change (test commands already cover new files through `tests/unit/` and the globs). | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P18 | Page helper `isClaude` | Planner recommends deleting it: after this ticket no code path branches on provider for the card, and `limitsMissing` checks every Account. | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |

Nothing in this plan is irreversible: no SQL, no database write, no deploy, no secret, no production setting is touched. The only owner-visible behaviour choices are D7 (banner wording) and the visible changes listed under Risks, which follow S1.

## Waves

Shared interfaces used by more than one slice. Builders copy these exactly.

**I-1. Types and functions in `supabase/functions/claude-usage/index.ts`** (Slice 1.2 writes; 2.1 reads exports; 2.2 reads the JSON only)
```ts
// unchanged from #16:
export type LimitRow = { key: string; label: string; kind: "session" | "weekly" | "other" | "extra"; percent: number | null; resets_at: string | null;
  blocks: boolean; no_session: boolean; not_in_use: boolean; critical: boolean; used_credits?: number; monthly_limit?: number };
export type Availability = { percent: number | null; blocked: boolean; until: string | null };
export type ProductShare = { key: string; label: string; percent: number };
// renamed from ClaudeCard (same fields, same order):
export type AccountCard = { limits: LimitRow[]; availability: Availability; session_resets_at: string | null; product_shares: ProductShare[] };
export function meterRows(usage: any): Record<string, unknown>[];           // unchanged signature and output
export function claudeCard(usage: unknown, withCredits: boolean): AccountCard; // unchanged behaviour
export function codexCard(usage: unknown): AccountCard;                     // new
// internal (not exported):
const countsTowardBlocked = (kind: string): boolean => kind === "session" || kind === "weekly";
function availabilityOf(limits: LimitRow[]): Availability;
type CodexRow = { key: string; label: string; kind: "session" | "weekly" | "other"; percent: number; resets_at: string | null; minutes: number | null };
function codexRows(windows: unknown[]): CodexRow[];
```

**I-2. Account list (`action: "list"`) per Account**: every field `publicView` returns today stays (including `usage`). EVERY Account now has the four `AccountCard` fields at top level. For Codex (`a.provider === "codex"`) they come from `codexCard(a.last_usage)`, for every role (Codex rows carry no dollar figures). For Claude nothing changes.

Example, Codex Account, any role, sample `normal` from I-3:
```json
{
  "id": "...", "name": "...", "provider": "codex", "plan": "Codex", "usage": { "codex_windows": ["...raw, unchanged in #17"] },
  "limits": [
    { "key": "codex:codex:primary", "label": "Codex / 5-hour", "kind": "session", "percent": 25, "resets_at": "2030-02-03T15:00:00Z", "blocks": true, "no_session": false, "not_in_use": false, "critical": false },
    { "key": "codex:codex:secondary", "label": "Codex / Weekly", "kind": "weekly", "percent": 40, "resets_at": "2030-02-08T08:00:00Z", "blocks": true, "no_session": false, "not_in_use": false, "critical": false },
    { "key": "codex:fast_model:primary", "label": "fast_model / 5-hour", "kind": "other", "percent": 60, "resets_at": "2030-02-03T16:30:00Z", "blocks": false, "no_session": false, "not_in_use": false, "critical": false }
  ],
  "availability": { "percent": 40, "blocked": false, "until": null },
  "session_resets_at": "2030-02-03T15:00:00Z",
  "product_shares": []
}
```
Codex Account with no usage yet (`last_usage` null, or `{ "codex_windows": [] }`): `"limits": [], "availability": { "percent": null, "blocked": false, "until": null }, "session_resets_at": null, "product_shares": []`.

**I-3. Hand-made samples** `tests/fixtures/codex_usage_samples.ts` (Slice 1.1 writes; 2.1 imports). No imports. Exports exactly:
```ts
export const CT = { S: "2030-02-03T15:00:00Z", S2: "2030-02-03T16:30:00Z", D: "2030-02-04T10:00:00Z", W: "2030-02-08T08:00:00Z" } as const;
export type CodexSampleName = "normal" | "session_full" | "weekly_full" | "both_full" | "extra_full" | "swapped" | "two_short" | "day_window" | "no_reset_full" | "odd" | "empty";
export const CODEX_SAMPLES: Record<CodexSampleName, { codex_windows: unknown[] }>;
```
Every window is written the way `codexUsage` stores it, fields in this order: `{ key, bucket, slot, minutes, percent, resets_at }`. Shorthand below: `M(slot, minutes, percent, resets_at)` = `{ key: "codex:codex:<slot>", bucket: "Codex", slot: "<slot>", minutes, percent, resets_at }` and `F(slot, minutes, percent, resets_at)` = `{ key: "codex:fast_model:<slot>", bucket: "fast_model", slot: "<slot>", minutes, percent, resets_at }`. Write the objects out literally in the file (no helper functions in the fixture).
- `normal`: `[M("primary", 300, 25, CT.S), M("secondary", 10080, 40, CT.W), F("primary", 300, 60, CT.S2)]`
- `session_full`: `[M("primary", 300, 100, CT.S), M("secondary", 10080, 50, CT.W)]`
- `weekly_full`: `[M("primary", 300, 20, CT.S), M("secondary", 10080, 100, CT.W)]`
- `both_full`: `[M("primary", 300, 100, CT.S), M("secondary", 10080, 100, CT.W)]` (CT.W is later)
- `extra_full`: `[M("primary", 300, 30, CT.S), M("secondary", 10080, 45, CT.W), F("primary", 300, 100, CT.S2), F("secondary", 10080, 100, CT.W)]`
- `swapped`: `[M("primary", 10080, 35, CT.W), M("secondary", 300, 55, CT.S)]` (the Session limit is in the `secondary` slot: proves nothing picks it by slot name)
- `two_short`: `[M("primary", 300, 10, CT.S), M("secondary", 90, 100, CT.S2)]`
- `day_window`: `[M("primary", 1440, 100, CT.D), M("secondary", 10080, 30, CT.W)]`
- `no_reset_full`: `[M("primary", 300, 100, null), M("secondary", 10080, 20, CT.W)]`
- `odd`: `[null, M("primary", null, 50, CT.S), M("secondary", 10080, "70", CT.W)]` (a null entry, a main window without minutes, a non-numeric percent)
- `empty`: `[]`

**I-4. Golden file** `tests/fixtures/codex_history_rows_before.json`: `{ "<CodexSampleName>": <meterRows(sample) from base commit b339b32>, ... }` for all 11 samples, `JSON.stringify(obj, null, 2)` plus a trailing newline. Expected by eye (from today's code): `normal` has labels `Codex / 5-hour`, `Codex / Weekly`, `fast_model / 5-hour` with kinds `session`, `weekly`, `other` and a `minutes` field last; `two_short` has kinds `session`, `session` and labels `Codex / 5-hour`, `Codex / 90-minute`; `day_window` first row kind `other`, label `Codex / 24-hour`; `odd` has exactly one row `{ key: "codex:codex:primary", label: "Codex / Primary", kind: "other", percent: 50, resets_at: CT.S, minutes: null }`; `empty` is `[]`.

**I-5. Expected Codex cards** (Slice 2.1 asserts these; Slice 1.2 must produce them). `base` = `{ no_session: false, not_in_use: false, critical: false }`.
- `normal`: I-2 example.
- `session_full`: availability `{ percent: 100, blocked: true, until: CT.S }`; `weekly_full`: `{ percent: 100, blocked: true, until: CT.W }`; `both_full`: `{ percent: 100, blocked: true, until: CT.W }`.
- `extra_full`: keys `["codex:codex:primary", "codex:codex:secondary", "codex:fast_model:primary", "codex:fast_model:secondary"]`; both `fast_model` rows `percent` 100, `kind` `other`, `blocks` false; availability `{ percent: 45, blocked: false, until: null }`; `session_resets_at` CT.S.
- `swapped`: keys `["codex:codex:secondary", "codex:codex:primary"]` (Session limit first); first row label `Codex / 5-hour`, kind `session`; `session_resets_at` CT.S; availability `{ percent: 55, blocked: false, until: null }`.
- `two_short`: both rows kind `session`, `blocks` true, labels `Codex / 5-hour` and `Codex / 90-minute`; availability `{ percent: 100, blocked: true, until: CT.S2 }`; `session_resets_at` CT.S (the first one, D8).
- `day_window`: keys `["codex:codex:secondary", "codex:codex:primary"]` (weekly before other); the `primary` row label `Codex / 24-hour`, kind `other`, `percent` 100, `blocks` false; availability `{ percent: 30, blocked: false, until: null }`; `session_resets_at` null.
- `no_reset_full`: availability `{ percent: 100, blocked: true, until: null }`; `session_resets_at` null.
- `odd`: limits exactly `[{ key: "codex:codex:primary", label: "Codex / Primary", kind: "other", percent: 50, resets_at: CT.S, blocks: false, ...base }]`; availability `{ percent: null, blocked: false, until: null }`; `session_resets_at` null.
- `empty`, `null`, `{}`: the EMPTY card `{ limits: [], availability: { percent: null, blocked: false, until: null }, session_resets_at: null, product_shares: [] }`.

---

### Wave 1: the function and the "before" capture (parallel: yes)

#### Slice 1.1: Hand-made Codex samples and the "before" history rows
- Files owned: `tests/fixtures/codex_usage_samples.ts`, `tests/fixtures/codex_history_rows_before.json`
- Build:
  1. Write `tests/fixtures/codex_usage_samples.ts` exactly per I-3, with the header comment: "Hand-made Codex usage windows for tests, stored the way the function stores them. Every value is made up: no emails, names or keys. Plain JSON only, because endpoint tests store them in a jsonb column." Do not use the words "token", "sk-", "eyJ" or "@" anywhere in the file (G9). `CODEX_SAMPLES` is a `const` typed `Record<CodexSampleName, { codex_windows: unknown[] }>`.
  2. Capture the golden file from the BASE commit (Slice 1.2 edits `index.ts` at the same time, so never read the working copy). In the scratchpad folder `t17/`:
     - `git -C "C:/Users/Idan Malka/Desktop/Netlify/.claude/worktrees/ticket-17" show b339b32:supabase/functions/claude-usage/index.ts > base_index.ts` (it already exports `meterRows`; append nothing).
     - `capture-codex.ts` (keep it; the manager reuses it for G8):
       ```ts
       // usage: deno run --allow-env --allow-read capture-codex.ts <file-url of index copy> <file-url of codex samples>
       Deno.env.set("SUPABASE_URL", "http://127.0.0.1:9");
       Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "unit-test");
       // deno-lint-ignore no-explicit-any
       (Deno as any).serve = () => ({ finished: Promise.resolve(), shutdown() {} });
       const fn = await import(Deno.args[0]);
       const { CODEX_SAMPLES } = await import(Deno.args[1]);
       const out: Record<string, unknown> = {};
       for (const [name, s] of Object.entries(CODEX_SAMPLES)) out[name] = fn.meterRows(s);
       console.log(JSON.stringify(out, null, 2));
       ```
     - Run `npx -y deno@2.1.4 run --allow-env --allow-read capture-codex.ts "file:///C:/Users/Idan%20Malka/AppData/Local/Temp/claude/s/102617407158/scratchpad/t17/base_index.ts" "file:///C:/Users/Idan%20Malka/Desktop/Netlify/.claude/worktrees/ticket-17/tests/fixtures/codex_usage_samples.ts" > "C:/Users/Idan Malka/Desktop/Netlify/.claude/worktrees/ticket-17/tests/fixtures/codex_history_rows_before.json"` (run from inside `t17/`; `console.log` adds the trailing newline).
  3. Sanity-read the golden file and confirm every "expected by eye" point in I-4.
- Interfaces: I-3 exactly (names, values, `CT`), I-4.
- Edge cases: the `odd` sample's `null` entry and string percent `"70"` are deliberate, keep them; `resets_at: null` in `no_reset_full` is JSON null, not a missing field; do not commit the scratch files; do not touch `tests/fixtures/claude_usage_samples.ts` or `history_rows_before.json`.
- Skills to read: `standard-testing-strategy`.
- Done when: G1 passes for the samples file; G9 prints nothing; the golden file has 11 top-level keys; the I-4 checks hold; the exact capture command is in the builder's report.

#### Slice 1.2: One Codex reader, one Blocked rule, Codex cards in the list
- Files owned: `supabase/functions/claude-usage/index.ts`
- Build (only the history module, lines 361 to 531 today, and `publicView`, lines 595 to 611; nothing else in the file changes):
  1. Comment block above the module: replace the line "The same rows feed the account cards (claudeCard): this is the only code that reads a Claude usage response." with two lines: "The same rows feed the account cards (claudeCard, codexCard): claudeRows is the only code that reads a Claude usage response," and "codexRows the only code that reads stored Codex windows. Blocked is decided once, in availabilityOf." (The page's "Customize limits" still reads raw windows until #18; that is page code, not this module.)
  2. Right after `humanize`, add `const countsTowardBlocked = (kind: string): boolean => kind === "session" || kind === "weekly";` with the comment "Only the Session limit and the Weekly limit can make an Account Blocked (glossary).". In `claudeRows`' `push`, replace `blocks: kind === "session" || kind === "weekly"` with `blocks: countsTowardBlocked(kind)`. The two Claude placeholder rows keep their literal `blocks` values (`false` for card-only Extra usage, `true` for the placeholder Session limit).
  3. Rename `export type ClaudeCard` to `export type AccountCard` (same fields, same order); update `claudeCard`'s return type.
  4. Add `type CodexRow` per I-1 and `function codexRows(windows: unknown[]): CodexRow[]` whose body is today's Codex loop from `meterRows`, moved verbatim (same `isNum(w?.percent)` skip, same `main`, `kind`, `dur` expressions, same pushed object with fields in this exact order: `key: w.key, label: \`${w.bucket} / ${dur}\`, kind, percent: w.percent, resets_at: w.resets_at ?? null, minutes: w.minutes ?? null`). Iterate with `for (const w of windows as any[])`. Comment: "A Codex window: the main bucket (Codex) of 600 minutes or less is the Session limit, its 10080-minute window the Weekly limit; anything else, including every additional bucket, is other."
  5. `meterRows`: the Codex branch becomes `if (Array.isArray(usage.codex_windows)) return codexRows(usage.codex_windows);` (still first, before the Claude path). The Claude path is unchanged.
  6. Add `function availabilityOf(limits: LimitRow[]): Availability` containing EXACTLY the availability code now inside `claudeCard` (`counting = limits.filter((r) => r.blocks && !r.no_session && isNum(r.percent))`; none: `{ percent: null, blocked: false, until: null }`; else highest percent, `blocked = percent >= 100`, `until` = the `resets_at` with the largest `Date.parse` among counting rows at `>= 100` with a parseable reset, else `null`). Replace that code in `claudeCard` with `const availability = availabilityOf(limits);`. No other `>= 100` or `< 100` may remain in the file (G12).
  7. Add, after `claudeCard`:
     ```ts
     // What a Codex account card shows, drawn from the same rows as Codex history. Codex reports no Products and no markers.
     export function codexCard(usage: unknown): AccountCard {
       const u = usage as any;
       const windows = u && typeof u === "object" && Array.isArray(u.codex_windows) ? u.codex_windows : [];
       const rank = (k: string) => k === "session" ? 0 : k === "weekly" ? 1 : 2;
       const limits: LimitRow[] = codexRows(windows)
         .map((r, i) => ({ r, i }))
         .sort((a, b) => rank(a.r.kind) - rank(b.r.kind) || a.i - b.i)
         .map(({ r }) => ({
           key: r.key, label: r.label, kind: r.kind, percent: r.percent,
           resets_at: typeof r.resets_at === "string" ? r.resets_at : null,
           blocks: countsTowardBlocked(r.kind), no_session: false, not_in_use: false, critical: false,
         }));
       const session = limits.find((r) => r.kind === "session");
       return { limits, availability: availabilityOf(limits), session_resets_at: session ? session.resets_at : null, product_shares: [] };
     }
     ```
  8. `publicView`: replace `...(a.provider === "codex" ? {} : claudeCard(a.last_usage, admin)),` with `...(a.provider === "codex" ? codexCard(a.last_usage) : claudeCard(a.last_usage, admin)),`. The `usage` field stays (S2).
  9. Do NOT change `VERSION` (G13), `codexUsage`, `maybeSnapshot`, `refreshAccount`, `list`, `history`, any action, or the Claude logic beyond steps 2, 3 and 6.
- Interfaces: I-1, I-2, I-5. `meterRows` output must be byte-identical to I-4 for every Codex sample and to `tests/fixtures/history_rows_before.json` for every Claude sample (minus `DROPPED_FROM_HISTORY`, as U1 already checks).
- Edge cases: `codexRows` must keep `w.key` as stored (do not `String()` it: history would change for odd data); the stable sort must keep response order inside a kind; `availabilityOf` ignores the Claude placeholder (`no_session`) exactly as before; `codexCard` never reads `seven_day_breakdown`, `extra_usage` or anything but `codex_windows`; a Claude-shaped object passed to `codexCard` gives the EMPTY card; keep `npm:@supabase/supabase-js@2` as the only import; no new file in `supabase/functions/`; "session" only for the Session limit.
- Skills to read: `matt-pocock:codebase-design` (one deep module, one interface), `debugging-discipline` (large-edit check: run G1 right after editing).
- Done when: G1 passes for `index.ts`; G12 and G13 pass; the builder ran `capture-codex.ts`-style output against a scratch copy of the NEW `index.ts` and it equals I-4 byte-for-byte (report the `diff` command and its empty output); the existing `npx -y deno@2.1.4 test --allow-env --allow-read tests/unit/` still gives 14 passed; `git diff b339b32 -- supabase/functions/` touches only the module and `publicView`.

---

### Wave 2: tests and the page (parallel: yes)

#### Slice 2.1: Codex unit tests, Codex endpoint tests, E8, README
- Files owned: `tests/unit/codex_limits_test.ts`, `tests/endpoint/codex_limits_test.ts`, `tests/endpoint/claude_limits_test.ts` (E8 only), `README.md`
- Build:
  1. `tests/unit/codex_limits_test.ts` (DB-free, runs here). Same top as `tests/unit/claude_limits_test.ts` (env vars, `Deno.serve` replaced, dynamic import of the function, with its comment), but importing `{ CODEX_SAMPLES, CT, type CodexSampleName } from "../fixtures/codex_usage_samples.ts"` and reading `../fixtures/codex_history_rows_before.json` as `before`. Define `EMPTY` and `base` as in I-5. Tests, each a `Deno.test` named with its id, asserting only on `meterRows`, `codexCard` and (C11 only) `claudeCard` output:
     - C1 History rows unchanged: for every Codex sample, `JSON.stringify(fn.meterRows(CODEX_SAMPLES[n]))` equals `JSON.stringify(before[n])` (byte-for-byte, key order included).
     - C2 Normal card: `fn.codexCard(CODEX_SAMPLES.normal)` deep-equals the I-2 example's four fields.
     - C3 Blocked by the Session or Weekly limit: `session_full`, `weekly_full`, `both_full` availability per I-5.
     - C4 Additional Limit full, not Blocked: `extra_full` per I-5.
     - C5 Session limit not picked by slot: `swapped` per I-5.
     - C6 Other main lengths never block: `day_window` per I-5.
     - C7 Full without a reset: `no_reset_full` per I-5.
     - C8 Odd windows: `odd` per I-5.
     - C9 Two short main windows: `two_short` per I-5.
     - C10 No usage yet: `codexCard(CODEX_SAMPLES.empty)`, `codexCard(null)`, `codexCard({})` each deep-equal `EMPTY`.
     - C11 Same shape as Claude: `Object.keys(fn.codexCard(CODEX_SAMPLES.normal))` equals `Object.keys(fn.claudeCard({}, true))` (`["limits", "availability", "session_resets_at", "product_shares"]`); every `normal` row has exactly the keys `["key", "label", "kind", "percent", "resets_at", "blocks", "no_session", "not_in_use", "critical"]` in that order; `product_shares` is `[]` for every Codex sample.
     - C12 Keys and labels match history: for every Codex sample, the sorted list of `key + " | " + label` from `codexCard(...).limits` equals the sorted list from `before[n]`.
  2. `tests/endpoint/codex_limits_test.ts` (Docker only; type-checked here). Same structure as `tests/endpoint/claude_limits_test.ts`: imports only `./helpers.ts` (`setup`, `post`, `dbQuery`), `../fixtures/codex_usage_samples.ts` and `jsr:@std/assert@1`; never imports from `supabase/functions/`. `const env = await setup();`, `OPTS = { sanitizeOps: false, sanitizeResources: false }`. Seed one Codex Account per sample at module top: `insert into claude_usage_accounts (provider, kind, name, account_email, sealed_access, last_fetched_at, last_usage) values ('codex', 'oauth', $1, $2, 'test', '2999-01-01', $3::jsonb) returning id` with `[\`Codex limits ${n} ${env.run}\`, \`codex-limits-${n}-${env.run}@example.test\`, JSON.stringify(CODEX_SAMPLES[n])]`. Same `account(n, key)` lookup by the ids created here. Read the golden file with `Deno.readTextFile(new URL("../fixtures/codex_history_rows_before.json", import.meta.url))`. Tests:
     - X1 Normal: admin list, `normal` Account: `limits`, `availability`, `session_resets_at`, `product_shares` deep-equal the I-2 example; `provider` is `"codex"`; `usage` is still present (S2).
     - X2 Session and Weekly limits: `session_full` until `CT.S`; `weekly_full` until `CT.W`; `both_full` until `CT.W`; `swapped` first key `codex:codex:secondary` and `session_resets_at` `CT.S`; `two_short` both rows kind `session`, `session_resets_at` `CT.S`.
     - X3 Additional Limit full: `extra_full` per I-5.
     - X4 Other lengths and odd windows: `day_window` and `odd` per I-5; `no_reset_full` blocked with `until` null.
     - X5 No usage yet: the `empty` Account's four fields equal `EMPTY`.
     - X6 Every role sees the same Codex Limits: for `normal`, the owner, admin and viewer lists give deep-equal `limits` and `availability`.
     - X7 Keys and labels match history: for every sample, the sorted `key | label` list from the endpoint equals the one from the golden file.
  3. `tests/endpoint/claude_limits_test.ts`: replace ONLY test E8 with:
     `Deno.test("E8 a Codex Account with no usage yet gets an empty card in the same shape", OPTS, async () => { ... })`: find `env.codex` (seeded by `setup()` with `last_usage` null) in the admin list and `assertEquals` its `limits` to `[]`, `availability` to `{ percent: null, blocked: false, until: null }`, `session_resets_at` to `null`, `product_shares` to `[]`. Update the file's first comment line to "Endpoint tests for the Limits that the account list sends with each Claude Account (Codex in codex_limits_test.ts)." Nothing else in the file changes.
  4. `README.md`, section "Codex accounts", after the paragraph that starts "The function uses the Codex CLI's device-code sign-in": add one paragraph: "On a Codex card, the main bucket's window of 10 hours or less is the Session limit and its 7-day window is the Weekly limit. Only those two can make the account Blocked (the \"Limit reached\" banner and the \"Limited until\" chip). Additional Codex limits are shown on the card and never block it." Nothing else in the README changes.
- Interfaces: I-1 (unit test only), I-2, I-3, I-4, I-5; `tests/endpoint/helpers.ts` is read, never edited.
- Edge cases: the unit test must set the env vars and replace `Deno.serve` BEFORE the dynamic import; it must not need `--allow-net`; endpoint Accounts from earlier runs exist, so always look Accounts up by the ids this run created (and `env.codex.id` for E8); the `odd` sample's `null` window must survive the `jsonb` round trip (it does: JSON null); no em or en dashes; made-up names only (`example.test`).
- Skills to read: `matt-pocock:tdd`, `standard-testing-strategy`.
- Done when: G1, G2 (14 Claude tests plus C1 to C12, all passing), G9 and G10 pass; every C and X case exists by name; E8 is the only change in `claude_limits_test.ts` apart from its first comment line.

#### Slice 2.2: The page draws every card from the function's Limits
- Files owned: `netlify-deploy/index.html`
- Build (only the functions named here change; `allMeters`, `LEGACY`, `HANDLED_KINDS`, `scopeLabel`, `limitsOf`, `isMeter`, `limitOptions`, `openCustomize`, `meterHtml`, `chipsHtml`, `sortedAccounts`, `resetTs`, `render`, `tick` are not edited):
  1. Delete `function isClaude(a) { ... }` (line 541, P18). `limitsMissing()` becomes `function limitsMissing() { return state.accounts.some((a) => !Array.isArray(a.limits)); }`.
  2. `buildMeters(a, showAll)`: `const out = (Array.isArray(a.limits) ? a.limits : []).map((r) => ({ ...same object as today's Claude branch... }));` with no provider branch and no `allMeters` call. The hidden filter stays.
  3. `breakdownRows(a)`: `const rows = Array.isArray(a.product_shares) ? a.product_shares : [];` (the rest unchanged).
  4. `avail(a)`: keep only today's Claude path, without the `if`: `const none = ...; const v = a.availability; if (!v || typeof v !== "object") return none; const t = ...; return { p: ..., limited: v.blocked === true, until: ... };`. Delete the Codex body (the `a.usage` / `allMeters` code).
  5. `fiveHourReset(a)`: keep only today's Claude path, without the `if`: `const t = a.session_resets_at ? new Date(a.session_resets_at).getTime() : NaN; return isNaN(t) ? null : t;`. Delete the `codex:codex:primary` lookup. (Name kept: it is called from `resetTs`, and ticket #12's code may call it too.)
  6. `cardHtml(a)`: change ONLY the "No usage data yet" condition to `else if ((!Array.isArray(a.limits) || !a.limits.length) && !a.error) body = '<div class="empty-note">No usage data yet</div>';` (P16). Nothing else in `cardHtml` changes.
  7. `setupBanner()`: change the `limitsMissing()` message to "The Supabase function is older than this page, so account limits are not shown. Redeploy supabase/functions/claude-usage, then reload." (D7).
- Interfaces: reads I-2 only.
- Edge cases: after the edit, no card, banner, chip or sort reads `a.usage` or `a.provider` (G11); "Customize limits" still lists Codex keys through the untouched `allMeters(a.usage)`, so hiding a Codex Limit still works and the hidden filter in `buildMeters` matches it because keys are unchanged; a Codex Account with an error and no data shows only its error box (as today); a Codex Account with all rows hidden shows "All limits hidden" (as today); every server value keeps going through `esc()` inside `meterHtml`; no new CSS; no em or en dashes.
- Skills to read: `build-with-the-user-in-mind`, `browser-verification` (for the M1 check the manager runs).
- Done when: G4, G5 and G11 pass; `grep -n "isClaude" netlify-deploy/index.html` prints nothing; a reviewer reading the diff sees one path for both providers in `buildMeters`, `breakdownRows`, `avail` and `fiveHourReset`.

---

### Wave 3: gate and corrections (parallel: no)

#### Slice 3.1: Gate run and fixes
- Files owned: any file from Waves 1 and 2 that a gate failure points at (one builder, sequential).
- Build: run G1 to G13, then M1; fix only what fails; re-run until green. Reviewer pass: acceptance table row by row; I-2 and I-5 field by field; `countsTowardBlocked` and `availabilityOf` are the only Blocked logic and both card builders use them; `codexRows` is the only reader of `codex_windows` in the function; history shape unchanged (C1, G8); no `VERSION` change; page diff confined (G11).
- Interfaces: none new.
- Edge cases: if G1 fails only with the two known `crypto.subtle.importKey` errors, the wrong Deno version was used (must be 2.1.4); do not "fix" them.
- Skills to read: `verification-before-completion`, `requesting-code-review`.
- Done when: G1 to G13 and M1 pass; reviewer sign-off; the PR lists D1 to D4 as "not yet run, needs Docker" (carried P10).

## Risks and things out of scope

Risks:
- **Endpoint tests cannot run here.** X1 to X7 and E8 are only type-checked; C1 to C12 run the same logic DB-free and M1 draws real cards from it. What stays unproven until D3 is the `publicView` wiring and the `jsonb` round trip.
- **Stacked branch.** This branch sits on PR #26 (ticket #16), which sits on PR #14. If #26 changes before merge, rebase; overlap is the same module and the same page functions, so review fixes on #26 may need re-applying here.
- **Parallel ticket #12 (PR #22) edits the cards.** It was planned against the pre-#16 page (`buildMeters(a.usage)`, its own `weeklyMeterOf` with a Codex branch over `allMeters`). Conflicts are likely in `cardHtml` only, and #16 already causes them. `allMeters` is kept, so #12's code still runs after merge. Whoever merges second resolves by keeping both.
- **New page, old function** (function still at #16): Codex cards show "No usage data yet" and admins see the redeploy banner (D7). Deploy order stays function first, then page. **Old page, new function**: the raw `usage` is still sent, so the #16 page keeps drawing Codex cards the old way.
- **Visible changes to expect for Codex, not bugs** (they follow S1): an additional bucket at 100% no longer shows the "Limit reached" banner or a "Limited until" chip (its own bar still says "Limit reached"); a main window that is neither 600 minutes or less nor 7 days (for example 24 hours), or has no length, no longer blocks; the chip percent and the "most room" order use only the Session and Weekly limits, so a busy additional bucket no longer pushes a Codex Account down; "soonest reset" uses the real Session limit even when the provider puts it in the `secondary` slot; Codex bars are ordered Session, Weekly, then the rest. The admin banner for an old function says "account limits" instead of "Claude limits".
- **D8 choice**: if OpenAI ever sends two short main windows, both count toward Blocked, as history and Insights already count them. If the owner picks D8 option B instead, Slice 1.2 step 7 changes (rows after the first session row get kind `other` on the card only) and C9, X2 change; history is not affected either way.

Out of scope: removing the raw `usage`, the spend row, the viewer dollar promise in data, the `VERSION` bump, "Customize limits" from rows and deleting `allMeters` and friends (#18); the Insights measures module (spec #13 second half); any SQL, any deploy, any database write; the forecast (#12).

This is under one day of build work. The plan does not stretch it.

## Gates

G1 to G13 and D1 to D4 are listed under "Done test for the cycle". Ticket-specific ones are G8 (Codex golden from the base), G10 (#16 proof files untouched), G11 (page diff confined, no `a.usage` on the card path), G12 (Blocked rule once) and M1.

**M1 procedure** (manager, after Wave 2, DB-free, in a browser opened with the `browser-verification` skill; the page must stay offline and never call the hosted function):
1. In `t17/`, write `cards.ts` that sets the two env vars, replaces `Deno.serve`, imports the worktree `index.ts`, `tests/fixtures/claude_usage_samples.ts` and `tests/fixtures/codex_usage_samples.ts` (as in `capture-codex.ts`), and prints a JSON array of accounts: for each Codex sample `n`, `{ id: "x-" + n, name: "Codex " + n, provider: "codex", plan: "Codex", usage: CODEX_SAMPLES[n], fetched_at: new Date().toISOString(), error: null, needs_reauth: false, ...fn.codexCard(CODEX_SAMPLES[n]) }`; for the Claude samples `full`, `model_full`, `session_full`, `no_session`, the same with `provider: "claude"`, `plan: "Max"` and `...fn.claudeCard(SAMPLES[n], ADMIN)`. `ADMIN` comes from the first CLI argument (`admin` or `viewer`). Run it twice for `accounts-admin.json` and `accounts-viewer.json`.
2. Set the browser to offline FIRST with the chrome-devtools `emulate` tool (network conditions "Offline"), then open `file:///C:/Users/Idan%20Malka/Desktop/Netlify/.claude/worktrees/ticket-17/netlify-deploy/index.html`; the ping fails and the key gate shows. If offline emulation is not available, do not run M1 here; leave it to D4. With `evaluate_script` run: `clearInterval(pollTimer); state.key = null; state.role = "admin"; state.server = { version: 5, setup: {} }; state.prefs = { hidden: ["seven_day_opus", "codex:fast_model:secondary"] }; state.accounts = <accounts-admin.json>; state.lastRefresh = Date.now(); $("gate").hidden = true; $("app").hidden = false; render();` (no network call; do not click Refresh).
3. Check and screenshot at desktop width: `Codex normal` shows three bars in order "Codex / 5-hour", "Codex / Weekly", "fast_model / 5-hour", no banner; `Codex extra_full` shows the "fast_model / 5-hour" bar full with "Limit reached" on that bar, NO card banner, no "Limited until" in its chip, and no "fast_model / Weekly" bar (hidden by prefs); `Codex session_full`, `weekly_full`, `both_full`, `two_short` show the banner with the right time; `Codex no_reset_full` shows "Limit reached."; `Codex day_window` shows the 24-hour bar full and NO banner; `Codex swapped` lists "Codex / 5-hour" first; `Codex odd` shows one bar "Codex / Primary" and chip "n/a"; `Codex empty` says "No usage data yet". Switch the sort to "Soonest reset": `Codex swapped` sorts by `CT.S` (its `secondary` window), and blocked Accounts sort by their `until`; switch to "Most room": order follows `availability.percent`, Accounts with `n/a` last, and the "Most room" tag sits on the lowest Account below 100%. Claude cards look exactly as after #16 (Fable bar full without banner on `model_full`, "No active session" on `no_session`, "Where weekly usage went" and Extra usage on `full`).
4. Resize to 390px wide (`resize_page` or `emulate` viewport) and screenshot the Codex cards: bars and labels fit, nothing overflows.
5. Repeat step 2 with `state.role = "viewer"` and `accounts-viewer.json`: Codex cards identical to admin; Claude `full` Extra usage has no credit line. Owner: `state.role = "owner"`, same as admin.
6. Set `state.accounts` to one Codex Account WITHOUT the four fields (only `id`, `name`, `provider: "codex"`, `usage: CODEX_SAMPLES.normal`) and render: the admin banner reads "The Supabase function is older than this page, so account limits are not shown. Redeploy supabase/functions/claude-usage, then reload." and the card says "No usage data yet".
7. Open "Customize limits" (admin, button `custBtn`): the Codex keys are still listed with today's labels (old page code), and `codex:fast_model:secondary` shows as hidden. Do not save (saving calls the function); close the dialog. Hiding itself is already proven in step 3 through `state.prefs.hidden`.
8. Record the screenshots in `t17/` and list them in the review notes. Nothing from M1 is committed.
