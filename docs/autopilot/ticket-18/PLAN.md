# Ticket #18 plan: raw provider response removed from the account list (spec #13)
Approved: 2026-12-17, Defaulted (run-autopilot, non-interactive; coordinator started the run for spec #13's remaining tickets)

## Mission and goal of this cycle

Spec #13 wants one place that turns a provider usage response into the **Limits** of an **Account**. Tickets #16 (PR #26) and #17 (PR #28) made the edge function send finished Limits for both providers and made the cards draw them. This cycle builds ticket #18 only, the last ticket of the Limits half.

After this cycle:
- The account list (`action: "list"`) sends NO role the raw provider response: the `usage` field is gone from every Account.
- The spend row ("Usage credits ($)", kind `spend`, the dollar figure the function reads from the Claude response and history already stores) is sent to the owner and admins only, as a new top-level field `spend`. Viewers get no `spend` key and, as since #16, Extra usage without credit amounts. The card does not draw spend (it never has; see D10).
- The page's own reading of provider responses is deleted: `allMeters`, `limitsOf`, `scopeLabel`, `LEGACY`, `HANDLED_KINDS`, `isMeter` and the old `hiddenLabel`. Nothing in the page script reads an Account's `usage` (new gate G10). Insights was checked too: it reads no Account `usage` today (it reads `d.accounts` from the `history` action, which never carried `usage`).
- "Customize limits" lists the Limits the page received (keys and labels from `a.limits`), plus every hidden key no Account reports right now, shown in a plain readable form of the key. Keys never change, so previously hidden Limits stay hidden.
- Function `VERSION` goes from 5 to 6. The page requires 6 to draw Limits; against an older function it shows its existing "older than this page" message and no Limits, with no fallback.
- README: deploy the function first, then the page, and why; the view-only promise covers the account list.
- Endpoint tests cover what each role receives; new DB-free unit tests cover the same through the exported `publicView`.

Deliberately NOT in this cycle: the Insights measures module (spec #13 second half); any change to history rows, `meterRows`, `claudeRows`, `codexRows`, `maybeSnapshot` (it keeps storing the raw response hourly in history: stored data, unchanged); any SQL; any deploy; any change to PR #22's branch.

Environment: no Docker, no Supabase CLI, no Deno binary. Checked today on base `bf36ef5`: `npx -y deno@2.1.4 check supabase/functions/claude-usage/index.ts tests/endpoint/*.ts tests/unit/*.ts tests/fixtures/*.ts` exits 0, and `npx -y deno@2.1.4 test --allow-env --allow-read tests/unit/` gives 26 passed. Endpoint tests are written and type-checked here and run on a Docker machine.

Base commit for every "before" comparison: `bf36ef5` (tip of `autopilot/ticket-17-codex-limits`). Production `main` (`2c1980a`) runs function version 4 and a page that reads `a.usage`.

Worktree root for every command below: `C:/Users/Idan Malka/Desktop/Netlify/.claude/worktrees/ticket-18` (Git Bash). Scratchpad for scripts and M1 files: `C:/Users/Idan Malka/AppData/Local/Temp/claude/s/102617407158/scratchpad/t18/` (outside the repo, never committed).

## Done test for the cycle

Runs here. The manager runs these after each wave:

- G1 Type check, exit 0: `npx -y deno@2.1.4 check supabase/functions/claude-usage/index.ts tests/endpoint/*.ts tests/unit/*.ts tests/fixtures/*.ts`
- G2 DB-free unit tests pass: `npx -y deno@2.1.4 test --allow-env --allow-read tests/unit/` gives the 26 existing tests (U1 to U14, C1 to C12, unchanged, so history rows are byte-identical) plus R1 to R7 (after Wave 2), all passing.
- G3 Schema and report SQL unchanged: `git diff bf36ef5 -- supabase/migrations/` prints nothing.
- G4 The page script parses: `node -e "const fs=require('fs');const s=fs.readFileSync('netlify-deploy/index.html','utf8');const m=s.match(/<script>([\s\S]*?)<\/script>/);fs.writeFileSync(process.argv[1],m[1])" "$TEMP/page-check-18.js" && node --check "$TEMP/page-check-18.js"` exits 0.
- G5 No em or en dashes added: `git diff bf36ef5 | grep -E '^\+' | LC_ALL=C.UTF-8 grep -nP '[\x{2013}\x{2014}]'` prints nothing.
- G6 "session" in added lines only means the **Session limit**: `git diff bf36ef5 | grep -E '^\+' | grep -in session` (reviewer reads every line; `sessionReset`, `session_resets_at`, `kind: "session"`, "Session limit", "Session (5-hour)" are fine).
- G7 Only owned files changed: `git diff bf36ef5 --stat` lists exactly `supabase/functions/claude-usage/index.ts`, `netlify-deploy/index.html`, `tests/unit/roles_test.ts`, `tests/endpoint/roles_test.ts`, `tests/endpoint/claude_limits_test.ts`, `tests/endpoint/codex_limits_test.ts`, `tests/endpoint/claude_usage_test.ts`, `README.md`, plus `docs/autopilot/ticket-18/*`.
- G8 #16 and #17 proof files untouched: `git diff bf36ef5 -- tests/fixtures/ tests/unit/claude_limits_test.ts tests/unit/codex_limits_test.ts tests/endpoint/helpers.ts` prints nothing. The three endpoint files edited in Slice 2.1 change only the lines named there: `git diff bf36ef5 --numstat -- tests/endpoint/claude_limits_test.ts tests/endpoint/codex_limits_test.ts tests/endpoint/claude_usage_test.ts` shows `1 1`, `1 1` and `2 2`.
- G9 No raw response in the list: `sed -n '/^export function publicView/,/^}/p' supabase/functions/claude-usage/index.ts | grep -nE '\busage:'` prints nothing, and the same `sed` piped to `grep -oE '(codexCard|claudeCard|spendRow)\(a\.last_usage|last_usage' | sort | uniq -c` shows exactly one each of `codexCard(a.last_usage`, `claudeCard(a.last_usage` and `spendRow(a.last_usage` and no bare `last_usage` (so the only reads left are those three arguments), and `grep -c '^export function publicView' supabase/functions/claude-usage/index.ts` prints `1`.
- G10 No read of an Account's raw usage in the page script: `grep -nE '\.usage\b|\[ *["'"'"']usage["'"'"'] *\]|allMeters|limitsOf|scopeLabel|LEGACY|HANDLED_KINDS|isMeter|hiddenLabel|fiveHourReset|codex_windows|utilization_precise|seven_day_breakdown|is_enabled|weekly_scoped|weekly_all' netlify-deploy/index.html` prints nothing.
- G11 Versions: `grep -c '^const VERSION = 6;' supabase/functions/claude-usage/index.ts` prints `1`; `grep -c '^const LIMITS_VERSION = 6;' netlify-deploy/index.html` prints `1`; `git diff bf36ef5 -- netlify-deploy/index.html | grep -E '^[+-].*NEED_VERSION'` prints nothing.
- G12 Function diff confined: `git diff -U0 bf36ef5 -- supabase/functions/claude-usage/index.ts | grep '^@@'` shows hunks only at the `VERSION` line (17), the module comment (lines 367 to 368), right after `codexCard` (after line 562), the `type Role` line (47) and `publicView` (lines 626 to 642). No hunk inside `claudeRows`, `codexRows`, `meterRows`, `availabilityOf`, `claudeCard`, `codexCard`, `maybeSnapshot`, `refreshAccount`, `list` or `history`.
- G13 Page diff confined: `git diff bf36ef5 -- netlify-deploy/index.html` has hunks only in the "usage model" block (lines 527 to 611), `fiveHourReset` (642 to 645), `resetTs` (671 to 675), `load` (797 to 803) and `limitOptions` (906 to 915).
- M1 By hand in a real browser, owner, admin and viewer, both providers, with the hosted function blocked outright: see "M1 procedure" under Gates.

Needs Docker (owner, before merge), exactly as README "Running the tests":
- D1 `supabase start`; D2 `supabase functions serve claude-usage --no-verify-jwt`; D3 `npx -y deno@2.1.4 test --allow-net --allow-env --allow-read tests/endpoint/`: every test passes, including the new `roles_test.ts` and the edited E1, X1, T8, T13.
- D4 By hand against the local stack (README step 6): owner, admin and viewer keys; Claude and Codex cards; the three sorts; "Customize limits".

Acceptance criteria of #18 mapped to slices and proofs:

| # | Acceptance criterion | Built in | Proven by |
|---|---|---|---|
| 1 | No role receives the raw provider response in the account list | 1.1 | R1, R7; L1; E1, X1 (edited); G9 |
| 2 | A viewer key receives no spend row and no credit amounts; an admin key receives both | 1.1 | R2, R3, R5, R6; L2, L3 |
| 3 | Viewers still see every Limit, percent and reset time, and that Extra usage is on and how full it is | 1.1 (unchanged card builders) | R4; L4; M1 viewer step |
| 4 | The page code that built Limits, availability and the Session limit reset from raw usage is gone, for both providers | 1.2 | G10, G13; M1 |
| 5 | "Customize limits" lists the same Limits the cards show, and still lists a previously hidden Limit that no Account reports | 1.2 | M1 Customize step |
| 6 | Limits hidden before this change are still hidden after it | 1.2 (keys unchanged, prefs untouched) | M1 (hidden keys from today's prefs stay hidden); U1, C1 (keys unchanged) |
| 7 | The function version is bumped and the page requires it; with an older function the page shows the redeploy message | 1.1, 1.2 | G11; L5; M1 old function step |
| 8 | The README says to deploy the function first, then the page | 2.1 | Reviewer reads README "Deploying" |
| 9 | Endpoint tests cover what each role receives | 2.1 | L1 to L5 (D3 on Docker; type-checked here by G1) |
| 10 | Dashboard checked by hand as owner, admin and viewer, both providers, three sorts and "Customize limits" | 3.1 | M1 (here, function blocked) and D4 (Docker, owner) |

## Decisions (owner signs off every row)

| # | Question | Options (recommended first) | Who decides | Sign-off |
|---|---|---|---|---|
| S1 | Spec #13 Implementation Decisions that apply to #18: every Account in the list carries its Limits and no longer carries the raw provider response, for every role; the spend row goes only to admins and the owner; Extra usage goes to viewers with its percent and without credit amounts; the function version goes up and the page requires it; with an older function the page shows its existing "function is older than this page" message and no Limits, never falling back to raw responses; deploy order is the function first, then the page, and the README says so; "Customize limits" builds its list from the rows received plus hidden keys not currently reported, showing a plain readable form of the key (the one place the page derives text from a key, display only); keys and the stored history format do not change; no build step; samples hand-made. | As listed | Owner | Signed in grilling (spec #13) |
| C-17 | Decisions D1 to D9 and P1 to P18 of `docs/autopilot/ticket-16/PLAN.md` and `docs/autopilot/ticket-17/PLAN.md` (export plus dynamic import for DB-free tests, golden history proof, no spend row in `limits`, viewer credit stripping, snake_case fields, display order, markers, labels in history wording, Codex Session and Weekly rule, test layout, merge gate without Docker, `isClaude` deleted). D1 and D7 (old function detected by a missing `limits` array) are extended by D11 below; D6 (Customize untouched) is replaced by D12 as the spec planned; nothing else changes. | As in #16 and #17 | Owner | Carried over from #16/#17 |
| D10 | "The spend row" today: the function reads `usage.spend` in `claudeRows` and history stores it as `{ key: "spend", label: "Usage credits ($)", kind: "spend", percent, resets_at: null, used_usd }`. It is NOT in `limits` (#16 D4), and the page never draws it (`allMeters` ignores `spend`; the only page use of dollars is Insights' "usage credits" from the report, already stripped for viewers). Until now owner and admins received it only inside the raw `usage`. How do they receive it once `usage` is gone? | A) New top-level Account field `spend`: for owner and admin it is the history spend row (same fields, same order) or `null` when the response has none (and always `null` for Codex); viewers get no `spend` key at all. Built by a new `spendRow(usage)` that reads `claudeRows` (no second reader). The card does not draw it, so nothing visible changes. B) Drop spend from the list for every role (nobody draws it; Insights already carries usage credits for admins). Simpler, but goes against the signed spec text "the spend row is sent only to admins and the owner" and criterion 2 ("an admin key receives both"). C) Put it in `limits` for admins, drawn as a new bar (visible change; #16 D4 option B). | Owner | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| D11 | How the page detects an older function now that the version goes up (today: any Account without a `limits` array, #16 D1 and #17 D7) | A) Both, version first: page constant `LIMITS_VERSION = 6`. In `load()`, when the server's version is below 6 the page drops `limits`, `availability`, `session_resets_at` and `product_shares` from every Account before drawing, so cards show "No usage data yet", chips "n/a", and nothing is drawn from any other field. `limitsMissing()` is true when the version is below 6 OR any Account lacks a `limits` array; admins then see the existing, unchanged message "The Supabase function is older than this page, so account limits are not shown. Redeploy supabase/functions/claude-usage, then reload." Viewers see no banner (as today for every setup message). B) Version only for the banner, but draw any `limits` an older function happens to send (only an unreleased #16 or #17 build does; the page would not really "require" 6). C) Keep the field check only, no version requirement (fails criterion 7). | Owner | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| D12 | "Customize limits" list contents and order | A) In order: every row of every Account's `a.limits` (Accounts in `state.accounts` order, rows in card order), key and label exactly as received, first label wins for a repeated key, `extra_usage` skipped here; then every key in `state.prefs.hidden` not listed yet (except `extra_usage` and `breakdown`) with its readable form (P19); then always `["extra_usage", "Extra usage"]` and `["breakdown", "Where weekly usage went"]` last, as today. The two fixed first entries of today ("Session (5-hour)", "Weekly" with a middle dot) go: they appear through the rows when any Account reports them, or through the hidden keys. B) Keep the two fixed first entries (they would show for a Codex-only team and with the old middle dot). | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P19 | Readable form of a hidden key that no Account reports (display only, the one place the page derives text from a key) | Planner recommends a page function `keyText(k)` that matches the function's label wording where the key allows it: `five_hour` gives "Session (5-hour)"; `seven_day` gives "Weekly / all models"; `seven_day_<x>` gives "Weekly / " + humanize(x); `scoped:<name>` gives "Weekly / <name>"; `limit:<kind>:<scope>` gives humanize(kind) + (" / " + scope when scope is not empty); `codex:<bucket>:<slot>` gives humanize(bucket) + " / " + humanize(slot); anything else humanize(key). No middle dot anywhere. No extra marker text. | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P20 | `fiveHourReset` is a misleading name (it returns the Session limit reset for both providers) | Planner recommends renaming it to `sessionReset` (2 lines: its definition and its one call in `resetTs`). PR #22 does not call it; it only anchors an insert next to it, and that hunk already conflicts after #16. | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P21 | DB-free unit tests of what each role receives | Planner recommends: add the `export` keyword to `publicView` and to `type Role` (no behaviour change; `publicView` touches no database), add `export function spendRow` and `export type SpendRow`, and a NEW file `tests/unit/roles_test.ts` (R1 to R7) with the same import pattern as `tests/unit/claude_limits_test.ts`. #16 and #17 unit files stay byte-identical. | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P22 | Existing endpoint assertions that this ticket makes wrong | Planner recommends the smallest edits, everything else in those files untouched: E1 (`tests/endpoint/claude_limits_test.ts` line 60) and X1 (`tests/endpoint/codex_limits_test.ts` line 62) flip from "the raw response is still sent" to `assert(!("usage" in a), "the raw response is not sent")`; T8 and T13 (`tests/endpoint/claude_usage_test.ts` lines 181 and 279) change `assertEquals(r.json.version, 5)` to `assert(r.json.version >= 5, "function version 5 or later")`, so a later bump does not break tests about Conversations. New role tests go in a NEW file `tests/endpoint/roles_test.ts`, where L1 and L5 assert exactly 6. | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P23 | Version numbers and other open PRs | Planner recommends function `VERSION = 6` and page `LIMITS_VERSION = 6`. Checked every open PR diff: #14 (ticket #2) took 5 (already in this stack); #23 (ticket #10, its D8) and #25 (ticket #6, its D4) explicitly do not bump; #22 (ticket #12) and #24 (ticket #3) do not touch the function or any version check. So 6 is free. The PR body gets a "Versions" note: 6 means "account list without raw responses; Limits required"; if another PR bumps first, renumber at merge so each number means one thing and `LIMITS_VERSION` equals this change's number. | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P24 | README wording | Planner recommends two additions and nothing else: under "Deploying", after "Deploy in this order: ...", one paragraph: "Deploy the function before the page. A new page against an older function shows a banner asking you to redeploy the function, and no limits on the cards. An older page against the new function shows "No usage data yet" on every card until the page is deployed too."; and in the Insights paragraph that ends "View-only links can open Insights but never see costs or dollar figures.", add: "The account list keeps the same promise: view-only links get no usage credits in dollars and no Extra usage credit amounts, and no role gets the provider's raw usage response." | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |
| P25 | How M1 keeps the hosted function unreachable (chrome-devtools offers no request blocking tool here, and offline emulation let CORS preflights out in #17) | Planner recommends: never open the committed page in the browser. M1 opens a TEMPORARY copy in the scratchpad whose `const API` is rewritten to the dead local address `http://127.0.0.1:9/blocked`, then replaces the page's `call` function with a fake that answers from hand-made JSON, so the drawing path including `load()` runs with no network at all. The network log must show no request of any method (including OPTIONS) to `jxrqisrrjsddmpikzdml.supabase.co`. The committed function URL is never changed. | Planner recommends | Defaulted (run-autopilot, non-interactive): option A / recommendation |

Nothing in this plan is irreversible: no SQL, no database write, no deploy, no secret, no production setting is touched. No row is "DO NOT DEFAULT". D10 and D11 are the owner-visible choices; the deploy order note under Risks is for the owner's next deploy, not this cycle.

## Waves

Shared interfaces used by more than one slice. Builders copy these exactly.

**I-1. Function exports in `supabase/functions/claude-usage/index.ts`** (Slice 1.1 writes; Slice 2.1 imports in the unit test; Slice 1.2 reads the JSON only)
```ts
const VERSION = 6;                                   // was 5
export type Role = "owner" | "admin" | "viewer" | "reporter";   // was not exported
export type SpendRow = { key: "spend"; label: string; kind: "spend"; percent: number; resets_at: null; used_usd: number };
export function spendRow(usage: unknown): SpendRow | null;     // new
export function publicView(a: any, role: Role = "admin");      // was not exported; no `usage` field; `spend` for owner and admin
// unchanged: LimitRow, Availability, ProductShare, AccountCard, meterRows, claudeCard, codexCard
```

**I-2. One Account in the list (`action: "list"`), field order exactly as `publicView` returns it.** The `usage` field that sat between `tier` and `fetched_at` is gone for every role. Owner and admin get a last field `spend`; viewers get no `spend` key. Worked example, Claude sample `full` from `tests/fixtures/claude_usage_samples.ts` (`base` = `"no_session": false, "not_in_use": false, "critical": false`):

Admin or owner:
```json
{
  "id": "c-full", "name": "Claude full", "email": "claude-full@example.test", "kind": "setup_token", "tail": "abcd",
  "provider": "claude", "plan": "Max", "tier": "", "fetched_at": "2030-01-06T12:00:00Z", "error": null, "needs_reauth": false,
  "team": "Team A", "monthly_cost": 100, "personal": false,
  "limits": [
    { "key": "five_hour", "label": "Session (5-hour)", "kind": "session", "percent": 41.7, "resets_at": "2030-01-06T15:00:00Z", "blocks": true, base },
    { "key": "seven_day", "label": "Weekly / all models", "kind": "weekly", "percent": 62.5, "resets_at": "2030-01-09T08:00:00Z", "blocks": true, base },
    { "key": "scoped:Fable", "label": "Weekly / Fable", "kind": "other", "percent": 29.8, "resets_at": "2030-01-09T08:00:00Z", "blocks": false, base },
    { "key": "seven_day_opus", "label": "Weekly / Opus", "kind": "other", "percent": 10, "resets_at": "2030-01-09T08:00:00Z", "blocks": false, base },
    { "key": "extra_usage", "label": "Extra usage", "kind": "extra", "percent": 12.5, "resets_at": null, "blocks": false, base, "used_credits": 250, "monthly_limit": 2000 }
  ],
  "availability": { "percent": 62.5, "blocked": false, "until": null },
  "session_resets_at": "2030-01-06T15:00:00Z",
  "product_shares": [ { "key": "claude_code", "label": "Claude Code", "percent": 70 }, { "key": "chat", "label": "Chat", "percent": 30 } ],
  "spend": { "key": "spend", "label": "Usage credits ($)", "kind": "spend", "percent": 5, "resets_at": null, "used_usd": 12.34 }
}
```
Viewer, same Account: `"email": ""`, `"tail": ""`, `"monthly_cost": null`; the `extra_usage` row has no `used_credits` and no `monthly_limit` keys; every other Limit, `availability`, `session_resets_at` and `product_shares` identical to admin; NO `spend` key.

Codex Account (sample `normal`): the four card fields exactly as #17 I-2; owner and admin also `"spend": null`; viewer no `spend` key. A Claude Account whose response has no `spend` (for example sample `session_full`, or `last_usage` null): owner and admin `"spend": null`.

**I-3. Page constants and helpers** (Slice 1.2 only; listed so the reviewer can check them)
```js
const LIMITS_VERSION = 6;   /* the function must be at least this version to send Limits (and no raw responses) */
function limitsMissing();   /* true when state.server is set and (version < LIMITS_VERSION or any Account lacks a limits array) */
function sessionReset(a);   /* renamed from fiveHourReset, same body */
function keyText(k);        /* P19 */
function limitOptions();    /* D12 */
```

---

### Wave 1: the function and the page (parallel: yes)

#### Slice 1.1: The list sends Limits, never the raw response; spend for owner and admin only
- Files owned: `supabase/functions/claude-usage/index.ts`
- Build (only these places change; everything else in the file stays byte-identical):
  1. Line 16 to 17: `const VERSION = 6;`. Change the comment above it to: "// Bump when the page needs something new from this function; the page warns when they don't match. 6: the account list sends Limits and no raw usage responses."
  2. Line 47: `type Role = ...` becomes `export type Role = ...` (same union).
  3. Module comment, lines 367 to 368: after the line ending "codexRows the only code that reads stored Codex windows. Blocked is decided once, in availabilityOf." add one line: "// The account list never sends a raw usage response to anyone; the spend row (spendRow) goes to the owner and admins only."
  4. Right after the closing `}` of `codexCard` (line 562), add:
     ```ts
     export type SpendRow = { key: "spend"; label: string; kind: "spend"; percent: number; resets_at: null; used_usd: number };
     // The spend row (usage credits in dollars), exactly as history stores it, or null when the response has none.
     export function spendRow(usage: unknown): SpendRow | null {
       const r = claudeRows(usage).find((x) => x.kind === "spend");
       if (!r || !isNum(r.percent) || !isNum(r.facts.used_usd)) return null;
       return { key: "spend", label: r.label, kind: "spend", percent: r.percent, resets_at: null, used_usd: r.facts.used_usd };
     }
     ```
  5. `publicView` (lines 626 to 642): add `export` before `function publicView`. In the returned object delete `usage: a.last_usage, ` from the line that starts with `usage:` so it reads `fetched_at: a.last_fetched_at, error: a.last_error, needs_reauth: !!a.needs_reauth,`. After the `...(a.provider === "codex" ? codexCard(...) : claudeCard(...)),` line add:
     ```ts
         // Dollar figures go to the owner and admins only. The raw usage response goes to no one.
         ...(admin ? { spend: a.provider === "codex" ? null : spendRow(a.last_usage) } : {}),
     ```
  6. Do NOT change `claudeRows`, `codexRows`, `meterRows`, `availabilityOf`, `claudeCard`, `codexCard`, `maybeSnapshot` (it keeps storing the raw response in history), `refreshAccount`, `list`, `history`, `setupState` or any action. `maybeSnapshot` and `history` call `publicView(acc).plan`; that still works.
- Firm rules: everything stays in this one file; the only import stays `npm:@supabase/supabase-js@2`; no SQL; Limit keys and labels unchanged; "session" only for the Session limit; no em or en dashes.
- Interfaces: I-1, I-2.
- Edge cases: `spendRow(null)`, `spendRow({})`, `spendRow(CODEX_SAMPLES.normal)` all return `null` (claudeRows gives no spend row for them); a response with `spend.used.amount_minor` 0 and `enabled` not `true` gives no spend row today, so `null`; the spend row's field order must equal the history row's (`key, label, kind, percent, resets_at, used_usd`) so R6 can compare with `JSON.stringify`; viewers must get no `spend` KEY, not `spend: null`; `publicView` must not gain any other field.
- Skills to read: `matt-pocock:codebase-design`, `debugging-discipline` (run G1 right after editing).
- Done when: G1, G9, G11 (function half) and G12 pass; `npx -y deno@2.1.4 test --allow-env --allow-read tests/unit/` still gives 26 passed (history byte-identical); a scratch Deno script (env vars set, `Deno.serve` replaced, dynamic import as in `tests/unit/claude_limits_test.ts`) prints `Object.keys(fn.publicView(acc, "admin"))` and `Object.keys(fn.publicView(acc, "viewer"))` for a hand-made Claude Account with `last_usage: SAMPLES.full`, and they match R7; report the script and its output.

#### Slice 1.2: The page draws only what it is given; Customize from the Limits received
- Files owned: `netlify-deploy/index.html`
- Build (only these places change; line numbers are on base `bf36ef5`):
  1. "usage model" block, lines 527 to 611. Delete `LEGACY` (528 to 533), `HANDLED_KINDS` (534), `isMeter` (540), `limitsOf` (548), `scopeLabel` (549 to 556) and `allMeters` with its comment (557 to 611). Keep `humanize`, `isNum`, `hiddenSet`, `sortMode` as they are. Change the comment `/* usage model */` to `/* Limits: drawn exactly as the function sends them */`. Replace line 541 with:
     ```js
     const LIMITS_VERSION = 6; /* the function must be at least this version to send Limits (and no raw responses) */
     function limitsMissing() {
       const sv = state.server;
       return !!sv && (!(sv.version >= LIMITS_VERSION) || state.accounts.some((a) => !Array.isArray(a.limits)));
     }
     ```
  2. `fiveHourReset` (642 to 645) becomes `function sessionReset(a) {` with the same body; in `resetTs` (line 674) `return fiveHourReset(a);` becomes `return sessionReset(a);` (P20).
  3. `load()`: right after the line `state.server = { version: Number(data.version) || 1, setup: data.setup || null };` add:
     ```js
         /* An older function: draw no Limits at all, and never fall back to anything else it sent */
         if (!(state.server.version >= LIMITS_VERSION)) state.accounts = state.accounts.map((a) => Object.assign({}, a, { limits: undefined, availability: undefined, session_resets_at: undefined, product_shares: undefined }));
     ```
     (D11. `setupBanner()` is NOT edited: its existing third check already returns the existing "account limits are not shown" message when `limitsMissing()` is true.)
  4. `limitOptions()` (906 to 915) replaced by:
     ```js
     /* display only: a readable name for a hidden key that no Account reports right now (the one place the page reads a key) */
     function keyText(k) {
       const p = String(k).split(":"), rest = (i) => p.slice(i).join(":");
       if (k === "five_hour") return "Session (5-hour)";
       if (k === "seven_day") return "Weekly / all models";
       if (/^seven_day_/.test(k)) return "Weekly / " + humanize(k.slice(10));
       if (p[0] === "scoped" && p.length > 1) return "Weekly / " + rest(1);
       if (p[0] === "limit" && p.length > 1) return humanize(p[1] || "limit") + (rest(2) ? " / " + rest(2) : "");
       if (p[0] === "codex" && p.length > 2) return humanize(p[1]) + " / " + humanize(rest(2));
       return humanize(k);
     }
     /* the Limits the cards show, then hidden ones no Account reports now, then Extra usage and the product bar */
     function limitOptions() {
       const opts = [], seen = new Set(["extra_usage", "breakdown"]);
       const add = (k, l) => { if (!seen.has(k)) { seen.add(k); opts.push([k, l]); } };
       state.accounts.forEach((a) => (Array.isArray(a.limits) ? a.limits : []).forEach((r) => { if (r && r.key) add(String(r.key), String(r.label || r.key)); }));
       hiddenSet().forEach((k) => add(k, keyText(k)));
       opts.push(["extra_usage", "Extra usage"], ["breakdown", "Where weekly usage went"]);
       return opts;
     }
     ```
     `openCustomize`, the `custList` change handler and `savePrefsSoon` are NOT edited: keys and the saved `state.prefs.hidden` format stay exactly as they are, so Limits hidden before stay hidden.
  5. Nothing else: `buildMeters`, `breakdownRows`, `avail`, `meterHtml`, `cardHtml`, `chipsHtml`, `sortedAccounts`, `setupBanner`, `render`, `tick`, Insights, CSS and HTML are not edited.
- Firm rules: no build step, no new file, no CSS; every server value keeps going through `esc()` (`openCustomize` already escapes labels); "session" only for the Session limit; no em or en dashes; never change `const API`.
- Interfaces: reads I-2 only; I-3.
- Edge cases: a hidden key that an Account reports is listed once, with the function's label, unchecked; a hidden key nobody reports is listed with `keyText` and unchecked; ticking it removes it from `hidden` exactly as today; `extra_usage` and `breakdown` are always listed last even if hidden (as today); an Account with `limits` undefined (older function) adds nothing; a viewer never opens Customize (button hidden, `openCustomize` returns early); a key with odd characters is escaped by `openCustomize`; Insights keeps reading only the `history` action (no Account `usage` read there, checked by G10).
- Skills to read: `build-with-the-user-in-mind`, `debugging-discipline` (G4 right after the large deletion).
- Done when: G4, G5, G10, G11 (page half) and G13 pass; the page diff is under 150 changed lines; `grep -n "keyText\|LIMITS_VERSION\|sessionReset" netlify-deploy/index.html` shows the definitions and their uses only.

---

### Wave 2: tests and README (parallel: no, one slice)

#### Slice 2.1: What each role receives, tested; README deploy order
- Files owned: `tests/unit/roles_test.ts` (new), `tests/endpoint/roles_test.ts` (new), `tests/endpoint/claude_limits_test.ts` (line 60 only), `tests/endpoint/codex_limits_test.ts` (line 62 only), `tests/endpoint/claude_usage_test.ts` (lines 181 and 279 only), `README.md`
- Build:
  1. `tests/unit/roles_test.ts` (DB-free, runs here). Top exactly like `tests/unit/claude_limits_test.ts` (first comment line "DB-free tests of what the account list sends each role (publicView and spendRow)."; env vars, `Deno.serve` replaced, dynamic import of the function with its comment). Imports `{ SAMPLES, T }` from `../fixtures/claude_usage_samples.ts` and `{ CODEX_SAMPLES }` from `../fixtures/codex_usage_samples.ts`. Hand-made Account builder (made-up values only):
     ```ts
     const acc = (provider: "claude" | "codex", usage: unknown) => ({
       id: "acc-" + provider, name: "Sample " + provider, provider, kind: provider === "codex" ? "oauth" : "setup_token",
       account_email: "sample@example.test", token_tail: "abcd", last_usage: usage, last_fetched_at: "2030-01-06T12:00:00Z",
       last_error: null, needs_reauth: false, team: "Team A", monthly_cost: 100, personal: false,
       last_profile: provider === "codex" ? { plan: "plus" } : { account: { has_claude_max: true } },
     });
     const ROLES = ["owner", "admin", "viewer"] as const;
     const SPEND = { key: "spend", label: "Usage credits ($)", kind: "spend", percent: 5, resets_at: null, used_usd: 12.34 };
     ```
     Tests, each `Deno.test` named with its id:
     - R1 No role gets the raw response: for every role and for `acc("claude", SAMPLES.full)`, `acc("codex", CODEX_SAMPLES.normal)` and `acc("claude", null)`, `!("usage" in fn.publicView(a, role))`.
     - R2 Viewer gets no dollar figures: `fn.publicView(acc("claude", SAMPLES.full), "viewer")` has no `spend` key; its `extra_usage` row has `percent` 12.5 and neither `used_credits` nor `monthly_limit`; `monthly_cost` is `null`.
     - R3 Owner and admin get both: for `owner` and `admin`, `spend` deep-equals `SPEND`; the `extra_usage` row has `used_credits` 250 and `monthly_limit` 2000.
     - R4 Viewer sees every Limit: viewer and admin views of `acc("claude", SAMPLES.full)` have deep-equal `availability`, `session_resets_at`, `product_shares`, and `limits` equal once `used_credits` and `monthly_limit` are removed from the admin rows; the same for `acc("codex", CODEX_SAMPLES.normal)` with `limits` deep-equal as they are.
     - R5 No spend gives null for owner and admin: `spend` is `null` for `acc("claude", SAMPLES.session_full)`, `acc("claude", null)` and `acc("codex", CODEX_SAMPLES.normal)`; the viewer view of each has no `spend` key.
     - R6 The spend row is the history row: `JSON.stringify(fn.spendRow(SAMPLES.full))` equals `JSON.stringify(fn.meterRows(SAMPLES.full).find((r) => r.key === "spend"))`; `fn.spendRow(null)`, `fn.spendRow({})` and `fn.spendRow(CODEX_SAMPLES.normal)` are `null`.
     - R7 Exact fields: `Object.keys(fn.publicView(acc("claude", SAMPLES.full), "admin"))` equals `["id", "name", "email", "kind", "tail", "provider", "plan", "tier", "fetched_at", "error", "needs_reauth", "team", "monthly_cost", "personal", "limits", "availability", "session_resets_at", "product_shares", "spend"]`; owner the same; viewer the same without `"spend"`; and the Codex Account gives the same three lists.
  2. `tests/endpoint/roles_test.ts` (Docker only; type-checked here). Same structure as `tests/endpoint/codex_limits_test.ts`: first comment line "Endpoint tests for what the account list sends each role (owner, admin, viewer)."; imports only `./helpers.ts` (`setup`, `post`, `dbQuery`), the two fixture files and `jsr:@std/assert@1`; never imports from `supabase/functions/`. `const env = await setup();`, `OPTS = { sanitizeOps: false, sanitizeResources: false }`. Seed two Accounts at module top with the same insert as the other files: Claude `full` (`provider 'claude'`, `kind 'setup_token'`, name `Roles full ${env.run}`, email `roles-full-${env.run}@example.test`) and Codex `normal` (`'codex'`, `'oauth'`, `Roles codex ${env.run}`, `roles-codex-${env.run}@example.test`), `last_fetched_at '2999-01-01'`. Look Accounts up by the ids created here. Tests:
     - L1 No role gets the raw response: for `env.keys.owner`, `env.keys.admin`, `env.keys.viewer`: `post("list", {}, key)` is 200, `json.version` equals 6, and NO Account in `json.accounts` (all of them, not only ours) has a `usage` key.
     - L2 Viewer: the Claude Account has no `spend` key, its `extra_usage` row has `percent` 12.5 and neither `used_credits` nor `monthly_limit`; no Account in the viewer list has a `spend` key.
     - L3 Owner and admin: the Claude Account's `spend` deep-equals the `SPEND` row of R3; its `extra_usage` row has 250 and 2000; the Codex Account's `spend` is `null`.
     - L4 Viewer sees every Limit: as R4, between the viewer and admin lists, for both seeded Accounts.
     - L5 Ping: `post("ping", {}, key)` gives `version` 6 for owner, admin and viewer.
  3. `tests/endpoint/claude_limits_test.ts` line 60: `assert(a.usage && typeof a.usage === "object", "the raw response is still sent");` becomes `assert(!("usage" in a), "the raw response is not sent");`. `tests/endpoint/codex_limits_test.ts` line 62: the same replacement. Nothing else in either file.
  4. `tests/endpoint/claude_usage_test.ts` lines 181 and 279: `assertEquals(r.json.version, 5);` becomes `assert(r.json.version >= 5, "function version 5 or later");` (`assert` is already imported on line 5; nothing else in the file changes).
  5. `README.md`: the two additions of P24, nothing else.
- Firm rules: made-up names and `example.test` emails only; no real tokens or keys; endpoint tests never call a provider (`last_fetched_at` far in the future); no em or en dashes; "session" only for the Session limit.
- Interfaces: I-1, I-2; `tests/endpoint/helpers.ts` and all fixtures are read, never edited.
- Edge cases: the unit test must set env vars and replace `Deno.serve` BEFORE the dynamic import and must not need `--allow-net`; `publicView`'s `role` argument takes the literal strings; Accounts from earlier endpoint runs exist, so L1 and L2 loop over every Account but L3 and L4 look up only this run's ids; the owner list also contains personal Accounts (fine for L1).
- Skills to read: `matt-pocock:tdd`, `standard-testing-strategy`.
- Done when: G1, G2 (26 plus R1 to R7 passing), G7 and G8 pass; every R and L case exists by name.

---

### Wave 3: gate, M1 and corrections (parallel: no)

#### Slice 3.1: Gate run and fixes
- Files owned: any file from Waves 1 and 2 that a gate points at (one builder, sequential).
- Build: run G1 to G13, then M1; fix only what fails; re-run until green. Reviewer pass: acceptance table row by row; I-2 field by field for each role; no `usage` in the list for any role; `spendRow` reads `claudeRows` (no second reader of the response); history untouched (U1, C1, G12); page has no raw usage read (G10); Customize keeps keys.
- Interfaces: none new.
- Edge cases: if G1 fails only with the two known `crypto.subtle.importKey` errors, the wrong Deno version was used (must be 2.1.4); do not "fix" them.
- Skills to read: `verification-before-completion`, `requesting-code-review`, `browser-verification`.
- Done when: G1 to G13 and M1 pass; reviewer sign-off; the PR body lists D1 to D4 as "not yet run, needs Docker", has the "Versions" note (P23) and the "Coordination with open PRs" section below.

## Coordination with open PRs

This section goes into the PR body as written, under its own heading.

**PR #22 (ticket #12, forecast on cards and in Insights) reads the raw response.** Its page code adds `weeklyMeterOf(usage)`, which for Codex reads `usage.codex_windows` (bucket `Codex`, `minutes === 10080`) and for Claude calls `allMeters(usage)` and takes the `seven_day` meter. It is called with `a.usage` in two places: `forecastFor(a)` (`const wk = weeklyMeterOf(a.usage), av = avail(a);`), which feeds the card's forecast line (`forecastLineHtml`) and, in Insights, the "Reaches weekly limit" cell (`fcCellHtml`) and the "soon" list in "What the data says" (both through `forecastFor(state.accounts.find(...))`); and `cardHtml` (`const wkKey = (weeklyMeterOf(a.usage) || {}).key`), to place the line under the weekly meter. Its `cardHtml` also still calls `buildMeters(a.usage)` and `breakdownHtml(a.usage)` from before #16 (already a conflict with #16). After #18, `a.usage` is undefined and `allMeters` no longer exists. `weeklyMeterOf(undefined)` returns `null` at its first guard, so nothing crashes, but the forecast silently disappears from every card and from Insights. It must be changed at merge to read the weekly row the function sends:
```js
/* the account's Weekly limit right now, from the Limits the function sent */
function weeklyMeterOf(a) {
  const r = (a && Array.isArray(a.limits) ? a.limits : []).find((x) => x && x.kind === "weekly" && isNum(x.percent));
  return r ? { key: r.key, p: r.percent, resetsAt: r.resets_at || null } : null;
}
```
called as `weeklyMeterOf(a)` in `forecastFor` and `cardHtml`, with `buildMeters(a)` and `breakdownHtml(a)` as on this branch. The rule is the same as #12's: kind `weekly` is only `seven_day` for Claude and only the main bucket's 10080-minute window for Codex. This branch plans no change to #22's branch.

**Versions.** This PR sets function `VERSION = 6` and page `LIMITS_VERSION = 6` ("account list without raw responses; Limits required"). Open PRs checked: #14 (ticket #2) set 5, already below this branch; #23 (ticket #10, its D8) and #25 (ticket #6, its D4) do not bump; #22 (ticket #12) and #24 (ticket #3) do not touch the function or any version check. If any PR bumps `VERSION` before this one merges, renumber at merge so each number means one thing, and keep `LIMITS_VERSION` equal to this change's number. `tests/endpoint/claude_usage_test.ts` T8 and T13 now accept any version from 5 up.

**Other callers of the list action.** None relies on `usage`: the 5-minute `pg_cron` job calls `snapshot`, which only counts Accounts; `worker/server.mjs` is a separate prototype that never calls the function; the Reporter in #24 only sends `ingest`; #23's and #25's endpoint tests call `list` only to read `prefs`; #14's T2 calls `list` with the Reporter key and expects 403. The only other `usage` readers were this repo's own E1 and X1, edited here.

**History is unchanged.** `maybeSnapshot` still stores the raw response in `claude_usage_history.usage` once an hour; the history rows and the report SQL are byte-identical (U1, C1, G3, G12).

## Risks and things out of scope

Risks:
- **Deploy order in production.** Production runs function 4 and a page that draws from `a.usage`. Deploying this function before the page leaves every card on the live page at "No usage data yet" until the page is deployed too (spec accepted this). Deploy both in one sitting, function first. Deploying the page first shows the redeploy banner and empty cards until the function follows.
- **PR #22 loses its forecast silently** if merged after this without the change above. The PR body note is the guard; nothing in this branch can catch it.
- **Endpoint tests cannot run here.** L1 to L5 and the edited E1, X1, T8, T13 are only type-checked. R1 to R7 run the same `publicView` DB-free and M1 draws it, so what stays unproven until D3 is the HTTP wiring and the `jsonb` round trip.
- **Stacked branch.** This branch sits on PR #28, on PR #26, on PR #14. Review fixes on those may need re-applying here; overlap is `publicView`, the page's "usage model" block and `limitOptions`.
- **Spend in real responses was never observed** (spec Further Notes). If real responses carry no `spend`, owner and admin simply get `spend: null`.
- **Visible changes to expect, not bugs:** "Customize limits" names use "/" instead of the middle dot and no longer lists codename fields or the old fixed first two entries when no Account reports them; a hidden key nobody reports shows as, for example, "Weekly / Gone" or "Fast model / Primary"; against an older function the cards show "No usage data yet" even if that function sent Limits.

Out of scope: the Insights measures module (spec #13 second half); history format, report SQL, `maybeSnapshot`; drawing spend on the card; any SQL, deploy or database write; any change to PR #22's branch.

This is well under one day of build work (one function slice of about 15 lines, one page slice of about 100 changed lines, mostly deletions, one test slice). The plan does not stretch it.

## Gates

G1 to G13 and D1 to D4 are listed under "Done test for the cycle". Ticket-specific ones are G9 (no raw response in `publicView`), G10 (no raw usage read in the page), G11 (versions), G12 and G13 (diffs confined), and M1.

**M1 procedure** (manager, after Wave 2, `browser-verification` skill; the hosted function must stay unreachable the whole time, P25):
1. In `t18/m1/`, write `accounts.ts`: set `SUPABASE_URL=http://127.0.0.1:9` and `SUPABASE_SERVICE_ROLE_KEY=unit-test` with `Deno.env.set`, replace `Deno.serve` with a no-op, dynamically import the WORKTREE `supabase/functions/claude-usage/index.ts`, `tests/fixtures/claude_usage_samples.ts` and `tests/fixtures/codex_usage_samples.ts` (file URLs), take the role from `Deno.args[0]`, and print `JSON.stringify(raw.map((a) => fn.publicView(a, role)))` where `raw` is hand-made Accounts built like R's `acc()` (ids `c-<sample>` and `x-<sample>`, names `Claude <sample>` and `Codex <sample>`, `last_fetched_at` now) for Claude samples `full`, `model_full`, `session_full`, `no_session`, `not_in_use`, `extra_no_percent` and Codex samples `normal`, `extra_full`, `swapped`, `empty`. Run it with `npx -y deno@2.1.4 run --allow-env --allow-read` three times into `accounts-owner.json`, `accounts-admin.json`, `accounts-viewer.json`. Confirm with `grep -c '"usage"'` that each file has 0, and `grep -c '"spend"'` that only the viewer file has 0.
2. Copy the page: `sed 's#https://jxrqisrrjsddmpikzdml.supabase.co/functions/v1/claude-usage#http://127.0.0.1:9/blocked#' netlify-deploy/index.html > <t18>/m1/index.html`, then `grep -c jxrqisrrjsddmpikzdml <t18>/m1/index.html` must print `0`. Never open `netlify-deploy/index.html` itself in the browser (its start-up ping would reach the hosted function). Close any tab that has it open.
3. Open `file:///C:/Users/Idan%20Malka/AppData/Local/Temp/claude/s/102617407158/scratchpad/t18/m1/index.html`. Its start-up call fails against the dead address and the key gate shows. With `evaluate_script`, replace the network layer and start the app (`call` is a top-level function of the page script, so it can be reassigned):
   `const FAKE = { accounts: <accounts-admin.json>, role: "admin", version: 6, now: new Date().toISOString(), prefs: { sort: "custom", hidden: ["seven_day_opus", "codex:fast_model:secondary", "scoped:Gone", "limit:daily_app:Retired", "codex:old_bucket:primary"] }, setup: { reconnect: true, history: true, report: true, personal: true, conversations: true } }; call = async (action) => action === "list" ? JSON.parse(JSON.stringify(FAKE)) : action === "ping" ? { ok: true, role: FAKE.role, version: FAKE.version } : { ok: true }; state.key = "m1"; state.role = "admin"; startApp();`
   This runs the real `load()` and drawing path with no network.
4. Admin, desktop width, screenshot: cards as after #17 (Claude `full` with Session, Weekly / all models, Weekly / Fable, Extra usage "250 of 2000 used", product bar; no "Weekly / Opus" bar because it is hidden; Codex `normal` three bars; Codex `extra_full` without "fast_model / Weekly" because it is hidden). No setup banner. `evaluate_script`: `state.accounts.every((a) => !("usage" in a))` is `true`; `state.accounts.find((a) => a.id === "c-full").spend.used_usd` is `12.34`; and nothing on any card shows "12.34" or "Usage credits".
5. Sorts: switch to "Most room", "Soonest reset", "Name" (and back to "Custom"); each order follows `availability.percent`, the reset (`until` for blocked, else `session_resets_at`) and the name, with `n/a` and missing resets last; the "Most room" tag sits on the lowest Account under 100%.
6. "Customize limits" (button `custBtn`): the list shows the received labels with "/" and no middle dot, no codename field (no `harbor_lantern`), "Weekly / Opus" and "fast_model / Weekly" unchecked (hidden keys that Accounts report keep the function's label), "Weekly / Gone", "Daily app / Retired" and "Old bucket / Primary" unchecked (hidden keys nobody reports, readable form), then "Extra usage" and "Where weekly usage went" last. Tick "Weekly / Opus": its bar comes back on Claude `full`. Untick it again: it hides. Tick "Weekly / Gone", close and reopen the dialog: "Weekly / Gone" is no longer listed. Screenshot the dialog.
7. 390px wide (`resize_page`), screenshot: cards, chips and the Customize dialog fit, nothing overflows.
8. Owner: reload the copy, repeat step 3 with `accounts-owner.json`, `role: "owner"`, `state.role = "owner"`: same as admin plus the "Owner" badge and "Make personal" buttons.
9. Viewer: reload, repeat step 3 with `accounts-viewer.json`, `role: "viewer"`, `state.role = "viewer"`: every Limit, percent and reset as admin; Claude `full` Extra usage shows 12.5% with no "of ... used" line; `extra_no_percent` shows "Extra usage" "Enabled"; no Customize button; `state.accounts.every((a) => !("usage" in a) && !("spend" in a))` is `true`; the sort select works (stored locally). Screenshot at desktop and 390px.
10. Older function: reload, repeat step 3 as admin with `version: 5` (same accounts, which carry `limits`): the setup banner reads exactly "The Supabase function is older than this page, so account limits are not shown. Redeploy supabase/functions/claude-usage, then reload."; every card shows "No usage data yet" and every chip "n/a". Then with `version: 5` and accounts that have only `id`, `name`, `provider`, `plan` and a `usage` object (for example `SAMPLES.full` and `CODEX_SAMPLES.normal`): same banner, every card "No usage data yet": nothing is drawn from `usage`.
11. Network proof: `list_network_requests` (all resource types) shows NO request of any method, OPTIONS included, to `jxrqisrrjsddmpikzdml.supabase.co`; the only API attempts are to `127.0.0.1:9` from the start-up calls in steps 3, 8, 9 and 10. Record the request list in the review notes. If any request reached the hosted host, M1 fails and the run stops for the owner.
12. Keep screenshots and JSON in `t18/m1/`; nothing from M1 is committed.
