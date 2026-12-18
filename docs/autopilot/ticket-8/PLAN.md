# Ticket #8 plan: Machines in Costs & teams: Reporter key, setup and Machine list (spec #1)
Approved: 2026-12-17 by owner (run-autopilot, non-interactive)

## Mission and goal of this cycle

Spec #1 wants Insights to show what uses the Limits so usage can be cut. Tickets #2, #6 and #7 built Conversation reports, the "Where can usage be cut?" section, breakdowns, Weighted tokens and coverage. This branch (`autopilot/ticket-8-machines`, worktree `.claude/worktrees/ticket-8`) starts at 0a51f6a, the tip of `autopilot/ticket-7-weighted-tokens` (PR #30). The PR base is `autopilot/ticket-7-weighted-tokens`.

This ticket (#8) gives the admin everything to put a Machine on the dashboard and keep an eye on it, inside "Costs & teams":
- **Reporter key**: see it (masked until "Show"), copy it, replace it. Replacing it stops the old key at once, on every isolate of the function.
- **Setup command**: three copyable lines with the endpoint and the key filled in.
- **Machine list**: each Machine, when it last reported, its Claude Code version, Conversations in the last 30 days, a "Not reporting for N days" mark after 3 days, and a display name field. The display name already flows into Insights through the SQL `mc` field.
- **Empty state** in "Where can usage be cut?": when no Conversation report exists for the range in view, one plain sentence and a pointer to the setup steps, instead of tables of zeros.
- **Hide names switch** (for everyone): when on, viewers (view key and public view) get neutral labels such as `Project 7QKD2M` and `Machine K3F9TA` in every response, and click-to-narrow still works by label. Real names never reach a viewer's browser.
- **Privacy**: Machines that only reported for Personal accounts or unmatched emails are listed only for the owner key; for admin, a mixed Machine's figures come only from shared rows.

Out of scope (do not build): findings, Suggestions text and CSV exports (#9; it builds CSV in the page from the same responses, so the server side contract below is what keeps names hidden there); Working hours (#10); Capacity per provider (#11); forecast (#12); the Reporter itself (#3, PR #24); sub-agent split (#5); view key cross-isolate caching (existing behaviour, page already says "within about a minute").

Environment: no Docker, no Supabase CLI, no psql, no Deno binary; `npx -y deno@2.1.4` works. Baseline G1 was run by the planner at 0a51f6a on 2026-12-17: exit 0. The SQL and the endpoint tests cannot run here. The machine is short on memory: at most one deno process at a time (each slice says who may run deno).

Parallel work and where this plan stays out of the way:
- #10 (PR #23) adds a Working hours block after the `thMore` row and before `costStatus` in the `costDlg` HTML, and wiring before `/* share (admin) */`. This plan puts the Machines HTML block BEFORE `<h3 class="th-head">Suggestions</h3>` and its wiring in a new section directly before `/* boot */`. It never edits `$("insCosts").onclick`; it adds its own `addEventListener("click", ...)`, as #10 does.
- #16 (PR #26, other session) inserts one line after `if (!(sv.version >= 5)) ...` in `setupBanner()`. This plan inserts its two lines AFTER the `if (st.reconnect === false || ...)` line, two lines away.
- #16 edits `index.ts` in `meterRows`, `codexUsage` and `publicView`. This plan does not touch those.
- #19 (PR #27, on main) moves Insights measures into `insights-measures.js`. Not in this stack; the Conversations region and Costs & teams are not moved by it (risk noted).

## Done test for the cycle

Diff base for every gate: `origin/autopilot/ticket-7-weighted-tokens` (currently 0a51f6a). Run from the worktree root in Git Bash.

Runs here:
- G1 Type check, exit 0: `npx -y deno@2.1.4 check supabase/functions/claude-usage/index.ts tests/endpoint/helpers.ts tests/endpoint/claude_usage_test.ts tests/endpoint/breakdowns_test.ts tests/endpoint/weighted_test.ts tests/endpoint/machines_test.ts` (before Wave 2 exists, drop the last file).
- G2 No destructive SQL added: `git diff origin/autopilot/ticket-7-weighted-tokens -- supabase/migrations/202612030001_schema.sql | grep -E '^\+' | grep -inE '\b(drop|delete|truncate)\b'` prints nothing.
- G3 Cron still last: `tail -n 16 supabase/migrations/202612030001_schema.sql | grep -c "cron.schedule"` prints 1; the line numbers from `grep -n "create or replace function public.claude_usage_machine_list\|create or replace function public.claude_usage_conversation_names" supabase/migrations/202612030001_schema.sql` are both smaller than `grep -n "select cron.schedule(" ...`.
- G4 ACLs: each of these prints 1:
  - `grep -c "revoke all on function public.claude_usage_machine_list(boolean) from public, anon, authenticated;"`
  - `grep -c "grant execute on function public.claude_usage_machine_list(boolean) to service_role;"`
  - `grep -c "revoke all on function public.claude_usage_conversation_names(timestamptz, timestamptz, boolean) from public, anon, authenticated;"`
  - `grep -c "grant execute on function public.claude_usage_conversation_names(timestamptz, timestamptz, boolean) to service_role;"`
  - and `grep -c "set search_path = public"` is 2 more than at the diff base. The report's signature line and its revoke/grant lines are unchanged.
- G5 Page script parses: `node -e "const fs=require('fs');const s=fs.readFileSync('netlify-deploy/index.html','utf8');const m=s.match(/<script>([\s\S]*?)<\/script>/);fs.writeFileSync(process.argv[1],m[1])" "$TEMP/page-check.js" && node --check "$TEMP/page-check.js"` exits 0.
- G6 No em or en dashes added: `git diff origin/autopilot/ticket-7-weighted-tokens | grep -E '^\+' | LC_ALL=C.UTF-8 grep -nP '[\x{2013}\x{2014}]'` prints nothing.
- G7 "session" in added lines only means the Session limit: `git diff origin/autopilot/ticket-7-weighted-tokens | grep -E '^\+' | grep -in session` (reviewer reads it; expected empty).
- G8 Only owned files changed: `git diff origin/autopilot/ticket-7-weighted-tokens --stat` lists only `supabase/migrations/202612030001_schema.sql`, `supabase/functions/claude-usage/index.ts`, `netlify-deploy/index.html`, `tests/endpoint/machines_test.ts`, `tests/endpoint/claude_usage_test.ts`, `README.md`, `GLOSSARY.md`, plus `docs/autopilot/ticket-8/*`. `tests/endpoint/helpers.ts` is unchanged.
- G9 Page render harness (Slice 1.3 writes it in the scratchpad, never committed; reviewer reruns it): exit 0 with the cases listed in Slice 1.3.
- G10 Region check (reviewer reads hunk headers from `git diff origin/autopilot/ticket-7-weighted-tokens -U0 -- <file> | grep -E '^@@'`):
  - page: hunks only in (a) the `costDlg` HTML directly before `<h3 class="th-head">Suggestions</h3>`, (b) `setupBanner()` after the `if (st.reconnect === false ...` line, (c) the Conversations region (`/* Conversations: "Where can usage be cut?" */` up to `function accountsHtml(c)`), (d) one new section directly before `/* boot */`;
  - function: hunks only at `const VERSION`, `setupState()`, `history()`, `conversations()`, a new block between `conversations()` and `Deno.serve`, the role lines at the top of `Deno.serve`, the `set_prefs` case and new `case` lines in the admin `switch`;
  - SQL: hunks only in the comment block and the `'top'` and `'big'` objects of `claude_usage_conversations_report`, and one new block between that report's grant line and the cron comment block.
- G11 Key never leaks (reviewer): `grep -n "reporter_key\|reporterKeyNow" supabase/functions/claude-usage/index.ts` shows the key only in `reporterKeyNow()`, the `get_reporter_key` and `rotate_reporter_key` cases and the existing `cfg()`; `git diff origin/autopilot/ticket-7-weighted-tokens -- supabase/functions/claude-usage/index.ts | grep -E '^\+' | grep -n "console\."` prints nothing.
- G12 Browser check (manager, Wave 3): see "Browser check" below.

Needs Docker (owner, before merge), exactly as README "Running the tests":
- D1 `supabase start`; D2 `supabase functions serve claude-usage --no-verify-jwt`; D3 `npx -y deno@2.1.4 test --allow-net --allow-env --allow-read tests/endpoint/`: every test in all five files passes; D4 by hand: the page against the local stack as owner, admin and viewer, hide names on and off.

Acceptance criteria of #8 mapped to slices and tests:

| # | Acceptance criterion | Built in | Proven by |
|---|---|---|---|
| 1 | Admin and owner see, copy and replace the Reporter key; replacing stops the old key at once | 1.2, 1.3 | M1, M10, M11, M12; G12 |
| 2 | Setup command, ready to copy, endpoint filled in | 1.3 | G9 (command text), G12 |
| 3 | Machine list with last report and display name; display name used everywhere | 1.1, 1.2, 1.3 | M3, M4, M5; G9, G12 |
| 4 | A Machine that has not reported for a while is marked | 1.3 | G9 ("Not reporting for 4 days"), G12 |
| 5 | No report in range: plain sentence and pointer to setup, no zeros | 1.3 | G9 cases 4 to 6, G12 |
| 6 | Hide names switch; viewers get neutral labels; real names never reach the browser | 1.1, 1.2, 1.3 | M6, M7, M8, M9; G9, G12 |
| 7 | Personal-only and unmatched-only Machines listed only for the owner key | 1.1, 1.2 | M3, M4 |
| 8 | Endpoint tests: key rotation, machine list, rename, hide names | 2.1 | M1 to M12 (D3) |

## Role rule, where it is enforced, which test

| Rule | Enforced at | Test |
|---|---|---|
| Reporter key readable only by admin and owner | `get_reporter_key` lives in the admin `switch` (after the viewer branch and the reporter branch) | M1 |
| Reporter key never in another response, error or log | only `get_reporter_key`/`rotate_reporter_key` return it; no `console.*` added (G11) | M2 |
| Replacing the key stops the old one at once, on every isolate | `Deno.serve`: a key that matches none of owner/admin/view is compared with `reporterKeyNow()` (fresh read, no cache) | M10 (rotate by action), M11 (changed in the database directly, as another isolate would) |
| The new key works at once | same fresh read | M10, M11 |
| Reporter key can only ingest, including every new action | reporter branch in `Deno.serve` (unchanged) | M12 |
| Machine list and rename: admin and owner only | new cases in the admin `switch`; the viewer branch returns 403 for anything not listed | M3, M5 |
| Personal-only or unmatched-only Machines: owner only | SQL `claude_usage_machine_list(p_personal)`: admin gets only Machines with at least one shared row | M3 |
| Admin figures for a mixed Machine come only from shared rows | same SQL: `at`, `first`, `ver`, `n30` from shared rows when `p_personal` is false | M4 |
| Admin cannot rename (or learn of) a Machine it cannot list | `rename_machine` checks the name against `claude_usage_machine_list(role === "owner")`; same error as an unknown name | M5 |
| Hide names and display names: only admin and owner change them | `set_hide_names`, `rename_machine` in the admin `switch`; `set_prefs` keeps the stored `hide_names` whatever the body says | M5, M8, M9 |
| Viewers get neutral labels in every response that carries a Project or Machine | `history()` and `conversations()` call `neutralize()` for role viewer when `hideNamesOn()` | M6 |
| Labels stable within a view and across tables | one keyed function `neutral(kind, name)`; same name gives the same label everywhere | M6 |
| Ordering does not leak names | `neutralize()` re-sorts `projects` and `machines` by `wt`, `tot`, then label | M7 |
| Labels not derivable from a guessed name | HMAC with a key derived from the server-held seal key | reviewer reads `neutral()` |
| A viewer can narrow by label; a real name is rejected like an unknown label | `conversations()`: with names hidden, `project`/`machine` must be a label and map back through `claude_usage_conversation_names` | M8 |
| Hide names fails closed | `hideNamesOn()` returns true when prefs cannot be read | reviewer reads |
| Public view gets the same treatment as the view key | both are role "viewer" in `Deno.serve` (one code path) | reviewer reads; M6 covers the role |
| Display name used everywhere a Machine is shown | SQL `mc` (top, big, machines) and the machine list; page shows `mc` | M5; G9 |
| Attacker-controlled names are escaped on the page | every new HTML builder uses `esc()` | G9 case 3 (hostile names) |

## Decisions (owner signs off every row)

| # | Question | Options (recommended first) | Who decides | Sign-off |
|---|---|---|---|---|
| D1 | How "replacing stops the old key at once" holds across function isolates (each caches the config for 60 s) | A) The owner, admin and view keys are still matched against the cached config. A key that matches none of them is compared with the Reporter key read fresh from the database on every such request. So the old key fails and the new key works at once on every isolate. Cost: one small read per ingest and per wrong key (ingest runs once per Claude Code turn, so this is low). B) Re-read only when a key matches the cached Reporter key: the old key stops at once, but a new key can be refused for up to a minute on another isolate, so a Machine's first report after a key change may fail. C) Keep the cache and say "within a minute" (does not meet the criterion). | Owner (security) | Manager default (option A), owner to confirm in PR |
| D2 | Neutral label format and how it is made | A) `Project ` or `Machine ` plus 6 characters (A to Z, 2 to 7) from an HMAC of the stored name, keyed with a secret derived from the server-held seal key. The same name always gets the same label (across tables, reloads and ranges), and nobody without the secret can check a guess. 30 bits: two names sharing a label is about 1 in 10,000 even with 500 names; then the filter answers "Unknown Project." for that label. B) Numbered labels by rank in each response ("Project 1") plus a separate opaque id for filtering: changes between ranges and needs a new field. C) A plain hash of the name: a viewer could hash guessed names. | Owner (privacy) | Manager default (option A), owner to confirm in PR |
| D3 | Where the switch lives and who can change it | A) `prefs.hide_names` (the preferences blob, as the spec says), changed only by a new action `set_hide_names`. `set_prefs` keeps the stored value whatever the page sends, so a page loaded before someone turned it on can never turn it off by saving another setting. B) Through `set_prefs` like the other preferences (a stale admin page could switch it off silently). | Owner (privacy) | Manager default (option A), owner to confirm in PR |
| D4 | Machine list for viewers | A) Admin and owner only (`machines` action; viewers get 403), as the spec puts it under "Costs & teams" for admins. B) Viewers too, without the version field. | Owner | Manager default (option A), owner to confirm in PR |
| D5 | What admin sees for a Machine that reported shared and personal work | A) Admin sees it, but its "last reported", "first seen", version and Conversation count come only from shared rows, so personal activity timing does not show. Owner sees the Machine's real last report. Machines with only personal or unmatched rows are listed only for the owner, marked "Only you see this Machine". B) Admin sees the Machine's real last report time (leaks when personal work happened). | Owner (privacy) | Manager default (option A), owner to confirm in PR |
| D6 | When a Machine is marked as not reporting | A) After 3 days without a report (a weekend does not trigger it). The mark reads "Not reporting for N days". B) After 1 day. C) After 7 days. | Owner | Manager default (option A), owner to confirm in PR |
| D7 | Rename rules | A) New action `rename_machine {name, display_name}`. The display name is trimmed, 0 to 60 characters, no control characters and no invisible or direction-changing characters. Empty clears it, so the Machine shows its reported name again. Admin can rename only Machines in its own list; any other name gets "That Machine does not exist." B) The same without clearing. | Planner recommends | Manager default (option A), owner to confirm in PR |
| D8 | How the Reporter script gets onto a Machine | A) The page shows three lines to run in a terminal: `git clone https://github.com/idan-AA/Claude-Usage-Tracker`, `cd Claude-Usage-Tracker`, then the install command with `--endpoint` and `--key` filled in. The repository is public; install copies the script into `~/.claude/usage-reporter/`, so the copy can be deleted afterwards. A link points to the README section "Setting up the Reporter on a Machine". B) A one-line download from raw.githubusercontent.com: needs the Reporter on main first and a different command per operating system. C) Serve the script from the Netlify site: a second copy that can drift. | Owner | Manager default (option A), owner to confirm in PR |
| D9 | Empty state wording and pointer | A) No report ever: "No Machine has sent Conversation reports yet, so there is nothing to show here." No report in this range (and no click filter on): "No Conversation reports in this range" (plus " for this selection" when a Team or Account filter is on) + ". This is not zero usage: only Machines with the Reporter set up send reports." Admin gets a "Set up a Machine" button that opens Costs & teams at the Machines block; viewers get "An admin sets up the Reporter on each Machine under Costs & teams." Coverage, breakdowns and the large-context list are not shown in that state. B) Keep the blocks and only add the sentence. | Owner | Manager default (option A), owner to confirm in PR |
| D10 | How the key is shown | A) Masked by default with a "Show key" toggle; the setup command shows the key masked the same way; both Copy buttons copy the real value; the key is cleared from the page when the dialog closes. Replacing needs a second click within 5 s ("Click again: every Machine stops reporting until set up again"), like the view link. B) Shown in plain text. | Planner recommends | Manager default (option A), owner to confirm in PR |
| D11 | Function version and setup check | A) `VERSION` 5 to 6. `setup.machines` is true when both new SQL functions answer. The banner says "Redeploy the function" when the version is under 6 and "Run the database script again" when `setup.machines` is false. | Planner recommends | Manager default (option A), owner to confirm in PR |
| D12 | Machine column of the Conversation tables, for neutral labels | A) The SQL adds `k` (the Machine name as reported) to each `top` and `big` row (additive; result stays v 3), so the label always comes from the stored name and matches the Machine table and the filter. B) Map the display name back to a stored name in the function (two Machines can share a display name). | Planner recommends | Manager default (option A), owner to confirm in PR |
| D13 | Filter values a viewer may send while names are hidden | A) Only labels. A real name and an unknown label get the same answer, HTTP 400 "Unknown Project." (or "Unknown Machine."), so a viewer cannot confirm a guess. Models are not hidden (the spec hides Project and Machine names only). B) Accept both. | Owner (privacy) | Manager default (option A), owner to confirm in PR |
| D14 | Note to viewers when names are hidden | A) The viewer's section shows "Project and Machine names are hidden on view-only links." (the response carries `hidden_names: true`). B) No note. | Planner recommends | Manager default (option A), owner to confirm in PR |
| D15 | Test isolation | A) Tests that change shared settings put them back in `finally`: the Reporter key is restored with one `update claude_usage_config` through `dbQuery`, `hide_names` is switched off and other prefs restored. Rotation tests run last in the file. | Planner recommends | Manager default (option A), owner to confirm in PR |
| S1 | Spec decisions carried over unchanged: a Reporter key that is accepted for ingest only; admin and owner read and replace it with new actions, like the view key; a Machines table with name as reported, display name and last report time; personal and unmatched rows are visible only to the owner key, and every other role gets results as if they did not exist; a hide-names preference in the preferences blob, and when it is on, viewers get neutral labels; RLS on, no policies, rights revoked from public roles, only the edge function reads; one database script, safe to run again; the function version is bumped and the setup check covers the new parts; glossary words (Machine, Reporter, Reporter key, Project, Conversation, Account, Personal account, Insights; "session" only for the Session limit). | As listed | Owner | Signed in grilling |

## Waves

Shared interfaces used by more than one slice. Builders copy these exactly.

**I-1. New SQL function `public.claude_usage_machine_list(p_personal boolean default false) returns jsonb`.** Language sql, stable, `set search_path = public`. Result:
```json
{ "v": 1, "now": "2026-12-17T10:00:00Z",
  "machines": [ { "k": "office-pc", "d": "Front desk", "mc": "Front desk", "at": "...", "first": "...", "ver": "2.1.0", "n30": 4, "own": false } ] }
```
- One entry per Machine this caller may see. `k` = name as reported; `d` = display name (`""` when unset); `mc` = `d` when not empty, else `k`.
- Owner (`p_personal` true): every row of `claude_usage_machines`; `at` = `last_reported_at`, `first` = `first_seen_at`, `ver` = `last_version`; `n30` = distinct Conversations with `last_at` in the last 30 days (all rows); `own` = true when the Machine has no shared row.
- Admin (`p_personal` false): only Machines with at least one shared row; `at` = max(`updated_at`), `first` = min(`received_at`), `ver` = `client_version` of the latest (by `last_at`) shared row, `n30` counts shared rows only; no `own` key.
- A shared row = its lower-cased email matches a Claude Account (earliest created wins) and no Claude Account with that email is personal. Exactly the `pick`/`priv` rule of `claude_usage_conversations_report`.
- Ordered by `at` desc, then `k`. `machines` is `[]` when empty, never null.

**I-2. New SQL function `public.claude_usage_conversation_names(p_since timestamptz, p_until timestamptz, p_personal boolean default false) returns jsonb`.** Language sql, stable, `set search_path = public`. Result `{ "pr": ["a", "b"], "mc": ["office-pc"] }`: the distinct `project` and distinct `machine` values of the rows `claude_usage_conversations_report` would count for the same range and visibility (same `day` and `first_at`/`last_at` conditions and the same visibility rule), each sorted, `[]` when none. Used only by the function to map a neutral label back to a name.

**I-3. Report change.** `claude_usage_conversations_report` adds `'k', mach` to each `top` row and each `big` row. Nothing else changes; `v` stays 3.

**I-4. Function actions (all POST `{ action, ... }`, header `x-dashboard-key`).** Errors are `{ "error": text }`.

| Action | Request | Response 200 | Who | Errors |
|---|---|---|---|---|
| `get_reporter_key` | `{}` | `{ "reporter_key": "<48 hex>" }` (read fresh from the database) | admin, owner | 400 "The Reporter key is not set up yet: run the database script again." when the column is missing or empty |
| `rotate_reporter_key` | `{}` | `{ "reporter_key": "<new 48 hex>" }` | admin, owner | 400 with the database message if the update fails |
| `machines` | `{}` | `{ "now": iso, "machines": [I-1 entries] }` | admin (shared Machines), owner (all) | 400 "Machines are not set up yet: run the database script again." |
| `rename_machine` | `{ "name": string, "display_name": string }` | `{ "ok": true, "k": name, "d": trimmed, "mc": trimmed or name }` | admin (Machines in its list), owner (all) | 400 "That Machine does not exist." (unknown, not visible, or `name` not a 1 to 200 character string); 400 "A display name must be text of at most 60 characters, with no control or invisible characters." |
| `set_hide_names` | `{ "on": true or false }` | `{ "ok": true, "hide_names": on }` | admin, owner | 400 "on must be true or false." |
| `set_prefs` (changed) | as today | as today | admin, owner (unchanged) | as today; the stored `hide_names` is kept, the body's is ignored |

Viewers get 403 "This is a view-only link." for every new action (existing viewer branch). The Reporter key gets 403 "This is a Reporter key. It can only send Conversation reports." for every new action (existing reporter branch).

**I-5. Neutral labels in viewer responses.** When the caller's role is viewer and `prefs.hide_names === true` (read fresh each request; unreadable counts as true):
- `conversations.top[]` and `conversations.big[]`: `pr` = label of `pr`; `mc` and `k` = label of `k` (when a row has no `k`, an older database, label of `mc`).
- `conversations.projects[]`: `pr` = label. `conversations.machines[]`: `k` and `mc` = label of `k`.
- `projects` and `machines` are re-sorted by `Number(wt)` desc, `Number(tot)` desc, then label ascending (missing numbers count as 0).
- An empty name stays `""` (the page shows "No Project").
- `conversations.hidden_names` = true.
- Label = `"Project "` or `"Machine "` + 6 characters of RFC 4648 base32 (`A` to `Z`, `2` to `7`, upper case) taken from the first 30 bits of `HMAC-SHA256(K, kind + "\u0000" + name)`, where `kind` is `"pr"` or `"mc"` and `K` = `HMAC-SHA256(seal key bytes, "neutral-names:v1")`. Regexes: `/^Project [A-Z2-7]{6}$/`, `/^Machine [A-Z2-7]{6}$/`.
- Contract for #9: every Project and Machine string a viewer's page holds comes from these responses, so CSV built in the page is neutral too. #9 must not add any new server field carrying a Project or Machine name without passing it through `neutralize()`.

**I-6. Page state.** `state.prefs.hide_names` (boolean, from `list`), updated by the page after a successful `set_hide_names`. No other new global state, except module-level `let` variables in the new page section (named `mach...`).

---

### Wave 1: database, function and page (parallel: yes)

#### Slice 1.1: SQL: Machine list, name lookup and `k` on Conversation rows
- Files owned: `supabase/migrations/202612030001_schema.sql`, only: (a) the comment block above `claude_usage_conversations_report` (one added line), (b) the `'top'` and `'big'` `jsonb_build_object` calls in that function, (c) one new block inserted after `grant execute on function public.claude_usage_conversations_report(timestamptz, timestamptz, text, boolean, jsonb) to service_role;` and its blank line, before the `-- ----` line that starts the cron comment. Nothing else.
- Build:
  1. Comment: after the line `--           tot their sum, ctx largest context, tools/terr tool calls and errors, sub has sub-agent rows` add `--           k the Machine name as reported (mc is the display name when one is set)`.
  2. In `'top'`: change `'pr', pr, 'mc', mc, 'ms', ms,` to `'pr', pr, 'mc', mc, 'k', mach, 'ms', ms,`. Same edit in `'big'`. (`mach` is already a column of `conv`, so of `cme`, `ranked` and `bg`.)
  3. New block (comment style as the file; no dashes in prose):
     ```sql
     -- ---------------------------------------------------------------------------
     -- Machines for Costs & teams, as JSON. The owner (p_personal true) gets every Machine with its own
     -- last report time. Everyone else gets only Machines with at least one shared report (matched to a
     -- Claude Account that is not personal, the same rule as claude_usage_conversations_report), and
     -- their times, version and counts come from shared reports only, so personal activity never shows.
     --   machines  k name as reported, d display name, mc display name or k, at last report, first first
     --             report, ver Claude Code version, n30 Conversations in the last 30 days, own (owner only)
     --             true when the Machine has no shared report; latest report first.
     create or replace function public.claude_usage_machine_list(p_personal boolean default false)
     returns jsonb
     language sql stable
     set search_path = public
     as $fn$
     with
     acc_now as (
       select lower(account_email) as em, id, personal, created_at as at
         from public.claude_usage_accounts
        where provider = 'claude' and account_email <> ''
     ),
     pick as (select distinct on (em) em, id from acc_now order by em, at, id),
     priv as (select em, bool_or(personal) as pers from acc_now group by em),
     r as (
       select c.machine, c.conversation_id, c.client_version, c.last_at, c.updated_at, c.received_at,
              (pick.id is not null and not coalesce(priv.pers, false)) as shared
         from public.claude_usage_conversations c
         left join pick on pick.em = lower(c.account_email)
         left join priv on priv.em = lower(c.account_email)
     ),
     vis as (
       select machine,
              max(updated_at) as at, min(received_at) as first,
              (array_agg(client_version order by last_at desc))[1] as ver,
              count(distinct conversation_id) filter (where last_at >= now() - interval '30 days') as n30,
              bool_or(shared) as sh
         from r
        where p_personal or shared
        group by machine
     ),
     lst as (
       select m.name as k, m.display_name as d,
              coalesce(nullif(m.display_name, ''), m.name) as mc,
              case when p_personal then m.last_reported_at else vis.at end as at,
              case when p_personal then m.first_seen_at else vis.first end as first,
              case when p_personal then m.last_version else vis.ver end as ver,
              coalesce(vis.n30, 0) as n30,
              not coalesce(vis.sh, false) as own
         from public.claude_usage_machines m
         left join vis on vis.machine = m.name
        where p_personal or vis.machine is not null
     )
     select jsonb_build_object(
       'v', 1,
       'now', now(),
       'machines', (select coalesce(jsonb_agg(
           jsonb_build_object('k', k, 'd', d, 'mc', mc, 'at', at, 'first', first, 'ver', ver, 'n30', n30)
           || case when p_personal then jsonb_build_object('own', own) else '{}'::jsonb end
           order by at desc nulls last, k), '[]'::jsonb)
         from lst)
     );
     $fn$;

     revoke all on function public.claude_usage_machine_list(boolean) from public, anon, authenticated;
     grant execute on function public.claude_usage_machine_list(boolean) to service_role;

     -- The distinct Project and Machine names of the reports claude_usage_conversations_report counts
     -- for this range and caller. The edge function uses it to turn a neutral label back into a name.
     create or replace function public.claude_usage_conversation_names(
       p_since timestamptz, p_until timestamptz, p_personal boolean default false
     ) returns jsonb
     language sql stable
     set search_path = public
     as $fn$
     with
     acc_now as (
       select lower(account_email) as em, id, personal, created_at as at
         from public.claude_usage_accounts
        where provider = 'claude' and account_email <> ''
     ),
     pick as (select distinct on (em) em, id from acc_now order by em, at, id),
     priv as (select em, bool_or(personal) as pers from acc_now group by em),
     rv as (
       select c.project, c.machine
         from public.claude_usage_conversations c
         left join pick on pick.em = lower(c.account_email)
         left join priv on priv.em = lower(c.account_email)
        where c.day >= (p_since at time zone 'UTC')::date - 1 and c.day <= (p_until at time zone 'UTC')::date
          and c.last_at >= p_since and c.first_at < p_until
          and (p_personal or (pick.id is not null and not coalesce(priv.pers, false)))
     )
     select jsonb_build_object(
       'pr', (select coalesce(jsonb_agg(p order by p), '[]'::jsonb) from (select distinct project as p from rv) q),
       'mc', (select coalesce(jsonb_agg(m order by m), '[]'::jsonb) from (select distinct machine as m from rv) q)
     );
     $fn$;

     revoke all on function public.claude_usage_conversation_names(timestamptz, timestamptz, boolean) from public, anon, authenticated;
     grant execute on function public.claude_usage_conversation_names(timestamptz, timestamptz, boolean) to service_role;
     ```
- Interfaces: I-1, I-2, I-3.
- Edge cases: no `drop`, `delete`, `truncate` (G2). Both functions return `jsonb`, so later changes can use `create or replace`. `now()` inside a stable function is fine. The `rv` range conditions are copied character for character from the report's `rv` (keep them identical; a reviewer diffs them). A Machine row with no Conversation rows (all its reports were older than stored rows) is listed for the owner only, with `n30` 0 and `own` true. `jsonb_build_object` keys `at`, `first` are JSON keys only. The cron block is untouched and stays last (G3).
- Skills to read: `security-rls-permissions` (section "CRITICAL: SECURITY DEFINER Function ACLs": these are not security definer; still revoke from public roles and grant to service_role only), `query-efficiency` (one grouped pass, no per-row subquery), `database-write-safety` (re-runnable script; this slice runs no SQL).
- Done when: G2, G3, G4 pass; the reviewer finds the `pick`/`priv` rule identical to the report's; no deno run.

#### Slice 1.2: Function: key actions, Machines, hide names, VERSION 6
- Files owned: `supabase/functions/claude-usage/index.ts`.
- Build:
  1. `const VERSION = 6;`
  2. New block between the end of `conversations()` and `Deno.serve(`, with a short comment per function:
     - `async function reporterKeyNow(): Promise<string>`: `const { data, error } = await db.from("claude_usage_config").select("reporter_key").eq("id", 1).maybeSingle(); return error || !data ? "" : String(data.reporter_key || "");` Never cached. Comment: "Read on every use so a replaced key stops (and a new one works) at once on every isolate."
     - `async function hideNamesOn(): Promise<boolean>`: read `prefs` of config row 1 fresh; return `true` on error or missing row (fail closed); else `data.prefs?.hide_names === true`.
     - `const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let labelKey: CryptoKey | null = null;`
     - `async function neutral(kind: "pr" | "mc", name: unknown): Promise<string>`: `""` for a non-string or empty name. Otherwise derive `labelKey` once per isolate: `importKey("raw", await hmac((await cfg()).seal, "neutral-names:v1"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])`; sign `enc.encode(kind + "\u0000" + name)`; take the first 30 bits as 6 base32 characters (bit order: most significant first, the standard base32 encoding of the first 4 bytes, first 6 characters); return `(kind === "pr" ? "Project " : "Machine ") + code`.
     - `async function neutralize(C: any): Promise<void>`: per I-5. Use a local `Map` cache per call so each distinct name is signed once. Re-sort `projects` and `machines` per I-5. Set `C.hidden_names = true`. Guard every array with `Array.isArray`.
     - `async function unlabel(kind: "pr" | "mc", v: string, names: unknown): Promise<string>`: the error text is `kind === "pr" ? "Unknown Project." : "Unknown Machine."`. Throw it when `v` fails the I-5 regex, when `names` is not an array, or when the number of strings `n` in `names` with `await neutral(kind, n) === v` is not exactly 1. Else return that name.
     - `async function machines(role: Role)`: `db.rpc("claude_usage_machine_list", { p_personal: role === "owner" })`; on error or no data throw "Machines are not set up yet: run the database script again."; return `{ now: data.now, machines: Array.isArray(data.machines) ? data.machines : [] }`.
     - `const BAD_NAME = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;`
     - `async function renameMachine(body: any, role: Role)`: `name` must be a string of 1 to 200 characters, else "That Machine does not exist."; `display_name` must be a string, else the display name error; `d = display_name.trim()`; `d.length > 60 || BAD_NAME.test(d)` gives the display name error (I-4 text). Then `const list = (await machines(role)).machines`; when no entry has `k === name`, throw "That Machine does not exist.". Then `db.from("claude_usage_machines").update({ display_name: d }).eq("name", name)`; throw the database message on error. Return `{ ok: true, k: name, d, mc: d || name }`.
     - `async function setHideNames(body: any)`: `if (typeof body.on !== "boolean") throw new Error("on must be true or false.")`; read prefs (throw on error); `const p = { ...(prefs || {}) }; if (body.on) p.hide_names = true; else delete p.hide_names;` update; throw on error; return `{ ok: true, hide_names: body.on }`.
  3. `history()`: after the existing email strip, add `if (conversations && role === "viewer" && await hideNamesOn()) await neutralize(conversations);`
  4. `conversations()`:
     - Move the `now`/`iso`/`p_since`/`p_until` computation above the filter parsing (same values).
     - After `pr` and `mc` are parsed (before they go into `opts`): `const hidden = role === "viewer" && await hideNamesOn();`. When `hidden` and (`pr` or `mc`): `const { data: nm, error: ne } = await db.rpc("claude_usage_conversation_names", { p_since, p_until, p_personal: false });` On error or no data, throw the existing "Conversation reports are not set up yet: run the database script again." Then `pr = await unlabel("pr", pr, nm.pr)` when `pr`, and `mc = await unlabel("mc", mc, nm.mc)` when `mc`.
     - After the email strip: `if (hidden) await neutralize(data);`.
  5. `setupState()`: two more calls, `db.rpc("claude_usage_machine_list", { p_personal: false })` and `db.rpc("claude_usage_conversation_names", { p_since: now, p_until: now, p_personal: false })`; add `machines: !ml.error && !nm.error` to `v`.
  6. `Deno.serve` role resolution, replacing the current `const { dash, view, owner, reporter, pub } = await cfg();` and `const role ...` lines:
     ```ts
     const { dash, view, owner, pub } = await cfg();
     let role: Role | null = safeEq(key, owner) ? "owner" : safeEq(key, dash) ? "admin" : safeEq(key, view) ? "viewer" : null;
     // The Reporter key is read fresh, so replacing it takes effect at once on every isolate.
     if (!role && key && safeEq(key, await reporterKeyNow())) role = "reporter";
     if (!role && !key && pub) role = "viewer";
     ```
     The rest of the request handling is unchanged.
  7. Admin `switch`, new cases next to the view key cases:
     ```ts
     case "get_reporter_key": {
       const k = await reporterKeyNow();
       if (!k) return json({ error: "The Reporter key is not set up yet: run the database script again." }, 400);
       return json({ reporter_key: k });
     }
     case "rotate_reporter_key": {
       const nk = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
       const { error } = await db.from("claude_usage_config").update({ reporter_key: nk }).eq("id", 1);
       if (error) throw new Error(error.message);
       cfgCache = null;
       return json({ reporter_key: nk });
     }
     case "machines": return json(await machines(role));
     case "rename_machine": return json(await renameMachine(body, role));
     case "set_hide_names": return json(await setHideNames(body));
     ```
  8. `set_prefs`: after the existing shape check, read the stored prefs (throw on error), build `const next = { ...p }; delete next.hide_names; if (cur?.prefs?.hide_names === true) next.hide_names = true;` and store `next`; throw on an update error (today it is ignored). Response unchanged.
  9. Update the header comment line 5 to mention that admin and owner read and replace the Reporter key.
- Interfaces: I-1 to I-5. No change to `list`, `ingest`, `validateIngest`, `publicView`, `meterRows`, `codexUsage`.
- Edge cases:
  - Never log a key or put it in an error.
  - `reporterKeyNow()` returning `""` (old database) means no Reporter role: correct.
  - The viewer branch already sends 403 for every new action. Do not add the new actions there.
  - Admin role check in `history()`/`conversations()` uses `role === "viewer"`, so admin and owner always get real names.
  - `neutralize()` must handle `top`/`big` rows with `k` missing (older database: label of `mc`).
  - A label that hits two names gives "Unknown Project.".
  - `hidden` false: `pr`/`mc` behave exactly as today.
  - `set_hide_names` and `set_prefs` are read then write; the window between is milliseconds (accepted, noted in Risks).
  - `rename_machine` when the `machines` SQL is missing: the "not set up" error.
- Skills to read: `security-rls-permissions`, `standard-security-fortress` (secrets, constant-time compare), `standard-error-handling-ux` (plain error text), `debugging-discipline` (run G1 after the edit).
- Done when: G1 passes without `machines_test.ts` (this slice is the only Wave 1 slice that runs deno, once, at the end); G11 passes; the reviewer finds every item of the "Role rule" table at the place named.

#### Slice 1.3: Page: Machines block, empty state, hidden-names note, banner
- Files owned: `netlify-deploy/index.html`, only these four places (G10): (a) new HTML directly before `<h3 class="th-head">Suggestions</h3>` inside `#costDlg`; (b) two new lines in `setupBanner()` after the line `if (st.reconnect === false || ...) return "The database is missing ...";` and before `return "";`; (c) the Conversations region (`/* Conversations: "Where can usage be cut?" */` up to `function accountsHtml(c)`), only `convHtml()` and one new helper; (d) one new section `/* Machines in Costs & teams (admin) */` directly before `/* boot */`. No CSS block edits (inline styles only), no change to `$("insCosts").onclick`, `INS`, `state`, `renderIns`, `loadIns`, share dialog or CSV.
- Build:
  1. HTML (a):
     ```html
     <section id="machBox" aria-labelledby="machTitle">
       <h3 class="th-head" id="machTitle">Machines</h3>
       <p class="note">Each Machine runs the Reporter, which sends Conversation reports after each turn in Claude Code. Set one up with the command below.</p>
       <div class="th-row"><label for="machKey">Reporter key</label>
         <input class="field" id="machKey" type="password" readonly spellcheck="false" style="width:auto;flex:1;min-width:0;font-family:ui-monospace,monospace" autocomplete="off" data-1p-ignore data-lpignore="true">
       </div>
       <div class="dlg-actions" style="justify-content:flex-start;flex-wrap:wrap">
         <button class="btn small" id="machKeyShow" type="button" aria-pressed="false">Show key</button>
         <button class="btn small" id="machKeyCopy" type="button">Copy key</button>
         <button class="btn small" id="machKeyNew" type="button">Replace key</button>
       </div>
       <label for="machCmd" class="hint-muted" style="display:block;margin-top:10px;font-size:13px">Setup command: run it in a terminal on the Machine (Node 18 or later)</label>
       <textarea class="field" id="machCmd" rows="4" readonly spellcheck="false" style="width:100%;font-family:ui-monospace,monospace;font-size:12px;resize:vertical" data-1p-ignore data-lpignore="true"></textarea>
       <div class="dlg-actions" style="justify-content:flex-start;flex-wrap:wrap">
         <button class="btn small" id="machCmdCopy" type="button">Copy command</button>
       </div>
       <p class="note">Add <code>--machine "a name"</code> to choose the Machine's name; running it again is safe. Then finish a turn in Claude Code and the Machine shows below. Full steps: <a href="https://github.com/idan-AA/Claude-Usage-Tracker#setting-up-the-reporter-on-a-machine" target="_blank" rel="noopener">Setting up the Reporter on a Machine</a>.</p>
       <div id="machList" class="opt-list" style="margin-top:8px"></div>
       <h3 class="th-head">Names on view-only links</h3>
       <label class="th-row" style="cursor:pointer"><input type="checkbox" id="hideNames"> Hide Project and Machine names from view-only links</label>
       <p class="note">Viewers then see neutral labels such as "Project 7QKD2M" instead. Admins and the owner always see the real names. Open view-only pages change when they reload.</p>
       <div class="share-status" id="machStatus" role="status"></div>
     </section>
     ```
  2. `setupBanner()` (b), the two lines:
     ```js
     if (st.machines === false) return "The database is missing the latest tables. Run supabase/migrations/202612030001_schema.sql in the Supabase SQL editor again (safe to re-run), then reload.";
     if (!(sv.version >= 6)) return "The Supabase function is older than this page, so Machines in Costs & teams and hiding names from view-only links are not available. Redeploy supabase/functions/claude-usage, then reload.";
     ```
  3. Conversations region (c):
     - New helper `function convEmptyHtml(never)`: returns `'<div class="ins-sec" data-sec="conv-top"><h3>Where can usage be cut?</h3><p class="empty-note" style="margin:0">' + text + "</p>" + pointer + "</div>"`, where `text` is D9's first sentence when `never`, else D9's second sentence (with " for this selection" when `INS.filter !== ""`). `pointer` for `isAdmin()`: `'<p class="note"><button type="button" class="btn small" data-conv-setup>Set up a Machine</button></p>'`; for viewers: `'<p class="note">An admin sets up the Reporter on each Machine under Costs &amp; teams.</p>'`.
     - In `convHtml(d)`: replace `if (!C.any) return head + ...;` with `if (!C.any) return convEmptyHtml(true);`. Right after `const total = ...` add `if (!F && total === 0) return convEmptyHtml(false);`. (`head` stays defined; it is still used by the `C == null` branch.)
     - Hidden-names note: when `C.hidden_names === true` (or `src.hidden_names`), add `<p class="note">Project and Machine names are hidden on view-only links.</p>` to `note` before the partial-picture note.
  4. Section (d), all names start with `mach`:
     - `const MACH_REPO = "https://github.com/idan-AA/Claude-Usage-Tracker"; const MACH_STALE_DAYS = 3; let machKeyVal = "", machShown = false, machArmed = false, machArmTimer = null, machDirty = false; const machTimers = {};`
     - `function machCmdText(endpoint, key)`: returns three lines joined by `"\n"`: `"git clone " + MACH_REPO`, `"cd Claude-Usage-Tracker"`, `'node reporter/claude-usage-reporter.mjs install --endpoint "' + endpoint + '" --key "' + key + '"'`. Pure.
     - `function machAgo(at, now)`: whole days between `at` and `now` (`Math.floor((Date.parse(now) - Date.parse(at)) / 86400000)`), `null` when either is missing or not a date.
     - `function machRowHtml(m, now, owner)`: pure, returns one row: `<div class="cost-row" style="grid-template-columns:1fr minmax(0,170px)" data-mach="<esc k>">`. Left cell: `<strong>` esc(`m.mc || m.k`) `</strong>`; when `m.d` is not empty, `<div class="gone">Reported as ` esc(k) `</div>`; `<div class="gone">Last report ` esc(fmtWhen(at)) + (ver ? ", Claude Code " + esc(ver) : "") + ", " + n30 + " Conversations in 30 days" `</div>`; when `machAgo(at, now) >= MACH_STALE_DAYS`: `<span style="display:inline-block;margin-top:2px;font-size:12px;color:var(--warn-text);background:var(--warn-bg);border-radius:6px;padding:1px 6px">Not reporting for N days</span>` (N = the whole days; "1 day" when N is 1); when `owner && m.own`: `<div class="gone">Only you see this Machine: its reports are for Personal accounts or emails not connected to an Account.</div>`. Right cell: `<input class="field" data-mach-name maxlength="60" value="<esc d>" placeholder="<esc k>" aria-label="Display name for <esc k>" autocomplete="off" data-1p-ignore data-lpignore="true">`. Every value through `esc()`.
     - `function machListHtml(list, now, owner)`: `''` header row `<div class="cost-row hint-muted" style="grid-template-columns:1fr minmax(0,170px)"><span>Machine</span><span>Display name</span></div>` + rows; when `list` is empty: `<p class="empty-note">No Machine has sent reports yet. Run the setup command above on a Machine, then finish a turn in Claude Code.</p>`.
     - `function machPaint()`: `$("machKey").type = machShown ? "text" : "password"; $("machKey").value = machKeyVal; $("machCmd").value = machCmdText(API, machShown ? machKeyVal : "********"); $("machKeyShow").textContent = machShown ? "Hide key" : "Show key"; $("machKeyShow").setAttribute("aria-pressed", String(machShown));`
     - `async function machLoad()`: only when `isAdmin()`. Set `machShown = false; machKeyVal = ""; machDirty = false;` disarm; `$("hideNames").checked = state.prefs.hide_names === true;` status "Loading..."; `machPaint()`; then `Promise.allSettled([call("get_reporter_key", {}), call("machines", {})])`. Key ok: `machKeyVal = r.reporter_key`. List ok: `$("machList").innerHTML = machListHtml(r.machines || [], r.now, isOwner())`. Errors: `/unknown action/i` gives "The Supabase function is older than this page: redeploy supabase/functions/claude-usage to manage Machines here."; a 401 calls `lock("Wrong key")`; otherwise the error message. Errors go in `#machStatus`. Repaint; disable the three key buttons and `machCmdCopy` while `machKeyVal` is empty.
     - Wiring: `$("insCosts").addEventListener("click", machLoad);` Show toggles `machShown` and repaints. Copy key and Copy command use `navigator.clipboard.writeText(machKeyVal)` / `writeText(machCmdText(API, machKeyVal))` with the same select-and-"Press Ctrl+C / Cmd+C to copy" fallback as `shareCopy`, and status "Key copied" / "Command copied". Replace key: first click arms (`textContent` "Click again: every Machine stops reporting until set up again", class `danger-armed`, 5 s timer); second click calls `rotate_reporter_key`, sets `machKeyVal`, repaints, and sets status "New key ready. The old key stopped working: run the setup command again on every Machine."; errors go through status and `handleErr` (the same as `shareNew`).
     - Rename: `$("machList").addEventListener("input", ...)` on `[data-mach-name]`: debounce 600 ms per Machine (`machTimers[k]`), status "Saving...", `call("rename_machine", { name: k, display_name: inp.value })`. On success: status "Saved", `machDirty = true`, update that row's bold name to `r.mc` and its "Reported as" line (re-render only that row's left cell via `machRowHtml` is fine). On error: status = message.
     - Hide names: `$("hideNames").addEventListener("change", ...)`: disable the box, `call("set_hide_names", { on: box.checked })`; success: `state.prefs.hide_names = box.checked` (delete the key when false), status "Saved"; failure: put the box back, status = message; finally enable.
     - `$("costDlg").addEventListener("close", ...)`: `machKeyVal = ""; machShown = false;` repaint (clears the key from the page), disarm; `if (machDirty && INS.open) { machDirty = false; loadIns(); }`.
     - Empty-state button: `$("insBody").addEventListener("click", (ev) => { if (!ev.target.closest("[data-conv-setup]") || !isAdmin()) return; $("insCosts").click(); setTimeout(() => { const b = $("machBox"); if (b && b.scrollIntoView) b.scrollIntoView({ block: "start" }); }, 0); });`
- Interfaces: I-4 (actions), I-5 (`hidden_names`, labels need no special handling: the existing code already uses `pr`, `k`, `mc` as given), I-6. Existing globals used read-only: `API`, `state`, `INS`, `esc`, `fmtWhen`, `call`, `lock`, `handleErr`, `isAdmin`, `isOwner`, `loadIns`, `$`.
- Edge cases:
  - The key never goes into `localStorage`, the URL or a `data-` attribute.
  - Masked command uses `********` (no dashes).
  - A hostile `k`, `d`, `ver` renders as text in rows, attributes and placeholder.
  - A viewer never sees `#machBox` (the dialog is admin only; `machLoad` returns early for viewers).
  - `at` null (owner, never reported, impossible today): shows "Last report unknown" and no stale mark.
  - The mark uses the server's `now`, not the browser clock.
  - When the function is v5, `machLoad` shows the redeploy message and the rest of the dialog still works.
  - Rename to the same text as the reported name is allowed.
  - At 390px the rows stack within the dialog (the grid has `minmax(0,170px)`).
- G9 harness (scratchpad, not committed): read the page, extract the script, take the text of the Conversations region plus the new `mach` section's pure functions (`machCmdText`, `machAgo`, `machRowHtml`, `machListHtml`) and the source of `esc`, `r1`, `sum`, `hbar`, `hrs`, `fmtWhen`, `dur`, `insAccounts`, `inFilter`, `detSec`. Stub `state`, `INS`, `isAdmin`, `isOwner`, `API`. Evaluate with `new Function`. Cases:
  1. `machCmdText("https://x.supabase.co/functions/v1/claude-usage", "abc123")` equals the three exact lines, including `--endpoint "https://x.supabase.co/functions/v1/claude-usage" --key "abc123"`.
  2. `machListHtml` with now `2026-12-17T10:00:00Z` and Machines at `2026-12-17T09:00:00Z` (no mark) and `2026-12-13T09:00:00Z` (contains "Not reporting for 4 days"); one with `d` "Front desk" shows "Front desk" and "Reported as office-pc"; owner with `own: true` shows "Only you see this Machine"; admin (owner false) never shows it; an empty list shows "No Machine has sent reports yet".
  3. Hostile `k`, `d`, `ver`, `pr`, `mc` (`<img src=x onerror=alert(1)>` and `"><script>`): output contains `&lt;img` and never `<img` or `<script`.
  4. `convHtml` with `{ any: false }`: admin output contains "No Machine has sent Conversation reports yet" and `data-conv-setup`; viewer output contains "An admin sets up the Reporter" and no `data-conv-setup`.
  5. `convHtml` with `any: true`, `counts: []`, `top: []`, v3: contains "This is not zero usage" and does not contain "Coverage of the reports", "Usage by Project" or "Model mix".
  6. Same as 5 with `INS.filter = "team:X"`: contains "for this selection".
  7. v3 data with `hidden_names: true` and labelled rows: contains "Project and Machine names are hidden on view-only links." and the labels; a normal v3 admin render is unchanged from today (no empty state, tables present).
- Skills to read: `build-with-the-user-in-mind`, `standard-guided-setup` (setup command and steps), `standard-error-handling-ux`, `standard-accessibility-wcag` (labels, `aria-pressed`, status region), `mobile-view-optimization` (390px).
- Done when: G5, G6, G9 and G10 (page part) pass. Do not run deno.

---

### Wave 2: tests and docs (parallel: yes)

#### Slice 2.1: Endpoint tests for the Reporter key, Machines, rename and hide names
- Files owned: `tests/endpoint/machines_test.ts` (new); `tests/endpoint/claude_usage_test.ts` only the line `assertEquals(r.json.version, 5);` in T13, which becomes `assert(r.json.version >= 5, "function version");` (VERSION is now 6; `assert` is already imported there; check and add it to the import only if missing).
- Build: one Deno test module (under ~450 lines). Imports only `./helpers.ts` (`setup`, `post`, `makeConversation`, `makeRow`, `dbQuery`, types) and `jsr:@std/assert@1`. Top level: `const env = await setup(); const R = env.run; const OPTS = { sanitizeOps: false, sanitizeResources: false };` Copy `at(daysAgo, hour, min)` from `breakdowns_test.ts`. Header comment: calls the function over HTTP only; `dbQuery` is used only to put back or change the Reporter key the way another isolate or a direct edit would, never to read results. Tests run in file order; M10 to M12 change the key and run last.
  - Names (unique per run): Projects `PS = mp-${R}-s`, `PA = mp-${R}-a`, `PB = mp-${R}-b`, `PP = mp-${R}-p`, `PU = mp-${R}-u`. Machines `MS = mm-${R}-s` (shared only), `MP = mm-${R}-p` (personal only), `MU = mm-${R}-u` (unmatched only), `MX = mm-${R}-x` (shared, later also personal), `MA = mm-${R}-a`, `MB = mm-${R}-b`. Display name `DN = Desk ${R}`.
  - Seed (lazy `seed()` promise, ingest with `env.keys.reporter`, each asserts 200):
    - `s1` shared email, Project PS, Machine MS, one row at(2, 9) with `max_context` 200000 and `input` 1000, `cache_write` 0, `cache_read` 199000, `output` 100 (so it is in `big` with the default 150K mark).
    - `sa` shared, Project PA, Machine MA; `sb` shared, Project PB, Machine MB: each one row at(2, 11) with identical tokens (`input` 5000, `cache_write` 0, `cache_read` 0, `output` 500, `max_context` 5000, model `claude-opus-5-5`), so their `wt` and `tot` tie.
    - `sp` personal email, Project PP, Machine MP, row at(2, 12).
    - `su` unmatched email, Project PU, Machine MU, row at(2, 13).
    - `sx` shared, Project PS, Machine MX, row at(2, 14).
  - Local helpers: `hide(on)` posts `set_hide_names` as admin and asserts 200; `machinesOf(key)` returns the `machines` array; `byK(list, k)`; `LABEL_PR = /^Project [A-Z2-7]{6}$/`, `LABEL_MC = /^Machine [A-Z2-7]{6}$/`; `withHidden(fn)` = `try { await hide(true); await fn(); } finally { await hide(false); }`.
  - Tests:
    - M1 Reporter key access: admin and owner `get_reporter_key` give 200 and `reporter_key === env.keys.reporter`; viewer gives 403 with no `reporter_key` field; a wrong key gives 401; viewer and wrong-key `rotate_reporter_key` give 403/401 and the key still ingests (200).
    - M2 Key never elsewhere: for admin, owner and viewer, the text of `ping`, `list`, `history` (days 7), `conversations` (days 7), and for admin/owner `machines` and an error response (`{action: "nope"}`) never contains `env.keys.reporter`.
    - M3 Machine list visibility: admin `machines` contains MS, MX, MA, MB and not MP, MU; owner contains all six; owner's MP and MU have `own === true`, MS has `own === false`; admin entries have no `own` key; viewer and reporter get 403. Each entry has `k`, `mc`, `at`, `n30 >= 1` for MS.
    - M4 Mixed Machine for admin: `const a1 = byK(machinesOf(admin), MX).at`; wait 1100 ms; ingest a personal-email Conversation on MX (Project PP); admin's MX `at` still equals `a1` and admin's `n30` is unchanged; owner's MX `at` is later than `a1`.
    - M5 Rename:
      - admin `rename_machine {name: MS, display_name: "  " + DN + "  "}` gives 200 with `d === DN`, `mc === DN`;
      - `machines` shows `d === DN` and `mc === DN` for MS;
      - admin `history` days 7: the `top` row of `s1` has `mc === DN` and `k === MS`; the `machines` entry with `k === MS` has `mc === DN`; viewer `history` (names not hidden) shows `mc === DN` too;
      - `conversations {days: 7, machine: MS}` still narrows (s1 present, sa absent);
      - bad display names each give 400: 61 characters, `"a\u0007b"`, `"a\u202eb"`, `"a\u200bb"`, `42`;
      - admin renaming MP gives 400 "That Machine does not exist.", the same text as renaming `mm-${R}-none`; owner renaming MP gives 200, then clears it with `""`;
      - viewer and reporter `rename_machine` give 403;
      - finally clear MS with `display_name: ""` and assert `mc === MS`.
    - M6 Hide names for viewers (inside `withHidden`):
      - viewer `list` has `prefs.hide_names === true`;
      - viewer `history` days 7: `conversations.hidden_names === true`; every `top`/`big`/`projects` `pr` is `""` or matches LABEL_PR; every `top`/`big` `mc` and `k` and every `machines` `k`/`mc` is `""` or matches LABEL_MC; the JSON text contains none of `mp-${R}`, `mm-${R}`, `DN` (set DN on MS first in this test and clear it in `finally`);
      - the `top` row of `s1` (found by `c`) has the same `pr` and `mc` as its `big` row; exactly one `projects` entry of the shared Account has that `pr` (it holds `s1` and `sx`, so `n === 2`), and exactly one `machines` entry of the shared Account has `k` equal to that `mc`;
      - two calls give the same labels; PA and PB get different labels;
      - viewer `conversations` days 7 is labelled the same way;
      - admin and owner `history` in the same state still show `PS`, `MS` and no `hidden_names`.
    - M7 Order does not follow names (inside `withHidden`): get the labels of PA and PB from the viewer's `top` rows of `sa` and `sb` (found by Conversation id `c`). In the viewer's `projects`, the entry with the smaller of the two labels comes first. Do the same for MA and MB (labels from the same rows' `mc`) in `machines`.
    - M8 Narrow by label (inside `withHidden`):
      - take the label `L` of `s1`'s `pr` from the viewer's `history`; viewer `conversations {days: 7, project: L}` gives 200, `s1` is present, `sa` is absent, every `top` `pr` equals `L`;
      - the same with `machine:` the label of `s1`'s `mc`;
      - viewer `conversations {project: PS}` (the real name) gives 400 and `error === "Unknown Project."`; `{project: "Project AAAAAA"}` gives the same status and text; `{machine: MS}` gives 400 "Unknown Machine.";
      - admin `conversations {project: PS}` still works.
    - M9 Who can switch it:
      - viewer and reporter `set_hide_names` give 403;
      - `{on: "yes"}` gives 400;
      - with hiding on, admin `set_prefs {prefs: {...orig, hide_names: false}}` gives 200, the viewer is still labelled, and `list` shows `prefs.hide_names === true`;
      - after `hide(false)`, viewer `history` shows the real `PS` and no `hidden_names`;
      - put the original prefs back in `finally` (as breakdowns_test does).
    - M10 Replacing the key (last tests; `finally` puts back the original key with `dbQuery("update claude_usage_config set reporter_key = $1 where id = 1", [env.keys.reporter])`):
      - admin `rotate_reporter_key` gives a new 48-hex-character key `k2 !== env.keys.reporter`;
      - immediately: ingest with the old key gives 401 and with `k2` gives 200;
      - `get_reporter_key` (owner) gives `k2`;
      - after the `finally` restore: the old key ingests (200) and `k2` gives 401.
    - M11 A key changed elsewhere works at once: `dbQuery` sets `reporter_key` to a fresh 48-hex value `k3` (as another isolate's rotate would); immediately the old key gives 401 and `k3` gives 200 and admin `get_reporter_key` gives `k3`; `finally` restores.
    - M12 The Reporter key still does nothing but ingest: for each of `get_reporter_key`, `rotate_reporter_key`, `machines`, `rename_machine`, `set_hide_names`: status 403, error "This is a Reporter key. It can only send Conversation reports.", no `reporter_key` field; afterwards `get_reporter_key` (admin) still returns `env.keys.reporter`.
    - M13 Setup check: admin `list` has `version >= 6` and `setup.machines === true`.
- Interfaces: helpers exports and I-1 to I-5 over HTTP only. No import from the function.
- Edge cases: never delete rows; names unique per run; other runs' Machines may be in the list (always look entries up by `k`); M6's "every label" checks cover other runs' rows too (they must be hidden as well); rows never cross UTC midnight; `finally` blocks always run the restore even when an assertion fails; no test depends on another test's side effects except the lazy seed.
- Skills to read: `matt-pocock:tdd`, `standard-testing-strategy`.
- Done when: G1 passes with this file (this slice runs deno once); every rule in the "Role rule" table that names an M test has an assertion; D3 recorded as run or "not yet run, needs Docker".

#### Slice 2.2: README and GLOSSARY (manager)
- Files owned: `README.md`, `GLOSSARY.md`.
- Build:
  - README "Reporter key" paragraph: replace "Replacing it from the page comes later, with the Machines screen." with: admins and the owner can see, copy and replace it under Insights, Costs & teams, Machines; replacing it stops the old key at once, and every Machine then needs the setup command run again.
  - README, new short paragraph "Machines in Costs & teams": the setup command (clone the public repository, run install with the endpoint and key filled in), the Machine list (last report, version, Conversations in 30 days, "Not reporting" after 3 days, display name used everywhere in Insights), and the privacy rule (Machines with only personal or unmatched reports are listed only for the owner; admin sees a mixed Machine's figures from shared reports only).
  - README, Insights bullet for "Where can usage be cut?": add the empty state ("says so plainly and points to the setup steps when no Machine reports in the range") and the hide-names switch: viewers get labels such as "Project 7QKD2M"; labels are made with a secret on the server, stay the same across tables and reloads, and the real names never reach a viewer's browser; clicking a label still narrows the table.
  - README, deploy section: the function version is now 6; redeploy the function and run the database script again.
  - GLOSSARY, Conversations section:
    - add **Display name**: the name an admin gives a **Machine**; shown everywhere instead of the name the **Reporter** sent. _Avoid_: alias, nickname.
    - add **Neutral label**: what viewers see instead of a **Project** or **Machine** name when names are hidden, such as "Project 7QKD2M". The same name always gets the same label. _Avoid_: alias, pseudonym, hash.
- Edge cases: no dashes; small additive edits (other branches edit these files).
- Done when: G6 passes on these files.

---

### Wave 3: gate, browser check and review (parallel: no)

#### Slice 3.1: Gates, browser check and fixes
- Files owned: any file above that a gate points at.
- Build: run G1 to G11 and fix only what fails. Then the browser check (G12, manager, chrome-devtools MCP per `browser-verification`):
  - Copy `netlify-deploy/index.html` to the scratchpad (never into the repo). Before the main `<script>`, insert a mock that replaces `window.fetch` for the `API` URL and answers by `action` and by the `x-dashboard-key` header:
    - `ping`/`list` give `role` admin or viewer, `version` 6, `setup` all true, and `prefs` with `hide_names` on or off;
    - `history` gives a small report with `snapshots > 0`, and `conversations` v3 with real names for admin and labels plus `hidden_names: true` for the viewer when hiding is on;
    - `get_reporter_key`, `rotate_reporter_key`, `machines` (one fresh, one 4 days old, one with a display name, one hostile `<img>` name), `rename_machine` and `set_hide_names` give I-4 shapes;
    - `conversations` narrowed by label.
  - Set `localStorage.cud_key` per role.
  - Check as admin, desktop and 390px wide:
    - Costs & teams shows Machines with the key masked; Show reveals it in the key field and the command; both Copy buttons work; Replace needs two clicks and shows the new-key message;
    - the 4-day Machine shows "Not reporting for 4 days"; renaming saves and Insights shows the new name after closing;
    - the hostile name shows as text;
    - the hide switch saves;
    - "Where can usage be cut?" with an empty range shows the empty state, and "Set up a Machine" opens the dialog at Machines.
  - Check as viewer, hiding on: labels everywhere, the hidden-names note, clicking a Project label narrows the table, and the page source and network responses contain no real name.
  - Check as viewer, hiding off: real names.
  - Screenshots go to the scratchpad.
- The reviewer checks:
  - the acceptance table and every row of the "Role rule" table at its place;
  - that `reporterKeyNow()` is uncached;
  - that `neutralize()` covers `top`, `big`, `projects` and `machines` (`k` and `mc`) and re-sorts;
  - `unlabel()` error parity;
  - that `set_prefs` keeps `hide_names`;
  - that the SQL visibility rule matches the report's;
  - `esc()` on every new page value;
  - region discipline (G10).
- Done when: all gates are green, the browser check passes, the reviewer signs off, and the PR lists D1 to D4 as run or "not yet run, needs Docker".

## Risks and things out of scope

Risks:
- **The SQL and endpoint tests never run here.** The two new SQL functions, the `k` field and every M test are only proven by D3. Mitigations: the SQL is written out in full above; the reviewer diffs the visibility rule against the report; the owner runs D1 to D3 before merge.
- **The Reporter is not on this branch.** The setup command runs `reporter/claude-usage-reporter.mjs`, which arrives with #3 (PR #24). Until #3 is merged into the branch people clone (main), the command fails with "Cannot find module". Merge #3 before or with this stack, or the owner accepts that the page shows the command early.
- **The clone URL is fixed in the page** (`https://github.com/idan-AA/Claude-Usage-Tracker`). A fork would need to change `MACH_REPO`, as it already changes `API`.
- **One more database read per ingest and per wrong key** (D1). Ingest runs once per Claude Code turn per Machine; the read is one row by primary key. A flood of wrong keys now costs one read each (it cost none before); acceptable for this tool.
- **Read then write on prefs.** `set_prefs` and `set_hide_names` read and then write the blob. Two saves in the same few milliseconds could lose one change. To be fully atomic, it needs a SQL function; not worth it at this scale. Noted in the PR.
- **Labels are stable over time.** A viewer who saw real names before the switch was turned on can match labels to names by their figures. That is inherent: the figures stay visible. Turning the switch on does not change past screenshots or CSV files.
- **Label collisions** (30 bits): two names with one label show the same label, and narrowing by it says "Unknown Project.". About 1 in 10,000 with 500 names in a range.
- **The 100 per Account cap** in `projects`/`machines` breaks exact ties by name in SQL. With names hidden, the entries at the cut could in theory hint at alphabetical order. Only for a tie at position 100; accepted.
- **Merge conflicts.**
  - `setupBanner()`: #16 adds a line two lines above ours.
  - The Costs & teams HTML: ours sits before "Suggestions"; #10's sits after "Needs more at".
  - The `costDlg` close listeners: each ticket adds its own.
  - `index.ts`: #16 edits other functions.
  - The `claude_usage_conversations_report` output: #9 will edit it later.
  - `tests/endpoint/claude_usage_test.ts` T13: changed by one line here.
  - #19 (on main) moves Insights measures to a separate file; the Conversations region and Costs & teams are not moved by it, but a rebase is needed.
- **Stack depth.** This PR sits on #30, which sits on #25 and #14. Any review fix to those in the report's `top`/`big` objects or the Conversations region needs a rebase here.
- **Deploy skew.**
  - A new page with the old function: the banner asks for a redeploy, and the Machines block shows the redeploy message.
  - A new function with the old database: `setup.machines` is false and the banner asks for the database script. `machines` gives the "not set up" error. Hiding names still works, because labels fall back to `mc`. A viewer filter by label fails with "Conversation reports are not set up yet" until the script runs.
  - A new database with the old function: nothing changes.

Out of scope: listed under the mission. Also: any deploy, any SQL against the hosted database, the view key's 60 s cache, CSV and findings (#9).

This is about 1.5 to 2 days of build work: SQL about 110 lines, function about 170, page about 220, tests about 430. The plan does not stretch it.
