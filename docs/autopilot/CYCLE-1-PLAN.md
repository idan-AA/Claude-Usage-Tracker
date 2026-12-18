# Cycle 1 plan: a posted Conversation report shows in Insights (ticket #2)
Approved: 2026-12-17 by owner (run-autopilot, non-interactive)

## Mission and goal of this cycle

Spec #1 ("Conversation-level usage tracking") wants Insights to show what uses the Limits so usage can be cut. This cycle builds ticket #2 only: the first end-to-end path. A batch of Conversation reports posted by hand with the new Reporter key is stored, and Insights shows a "top Conversations" table in a new "Where can usage be cut?" section above "More detail".

It also lays the foundation tickets #3 to #12 build on, so those need no table change and no new key handling:
- the glossary terms
- the Conversation usage table (all fields the Reporter will ever send, per the spec) and the Machines table
- the Reporter key, generated once by the database script, accepted for exactly one action (`ingest`)
- one SQL read function (`claude_usage_conversations_report`) whose JSON result later tickets extend, with a `p_opts jsonb` parameter so they never need to change its signature
- the endpoint test setup (Deno test runner, a small helper module, a local Supabase config that can never call production)

Out of this cycle (later tickets, do not build): the Reporter script (#3, #4), sub-agent totals and UI (#5), by Project / Model mix / by Machine / large-context list (#6), Weighted tokens and estimates (#7), Machines UI, Reporter key show/replace, setup command, hide-names (#8), findings and CSV (#9), Working hours blocked time (#10), Capacity per provider (#11), forecast (#12).

Environment: this machine has no Docker, no Supabase CLI, no Deno binary. `npx -y deno@2.1.4` works (checked: `deno check` of the current function passes cleanly on 2.1.4, the Deno line the Supabase Edge Runtime uses; 2.9.9 reports 2 errors that already exist on main and are not ours). The endpoint tests are written and type-checked here, and run on a machine with Docker. A trial install of PGlite (in-process Postgres) was blocked by auto mode, so nothing in this plan depends on running SQL here.

## Done test for the cycle

The cycle is done when all of the following hold.

Runs here (Windows, no Docker). The manager runs these after each wave. Run them from the worktree root in Git Bash:
- G1 Type check, exit 0, no errors:
  `npx -y deno@2.1.4 check supabase/functions/claude-usage/index.ts tests/endpoint/helpers.ts tests/endpoint/claude_usage_test.ts`
- G2 No destructive SQL added: `git diff main -- supabase/migrations/202612030001_schema.sql | grep -E '^\+' | grep -inE '\b(drop|delete|truncate)\b'` prints nothing.
- G3 The cron schedule is still the last statement of the schema: `tail -n 16 supabase/migrations/202612030001_schema.sql | grep -c "cron.schedule"` prints 1.
- G4 Every new table is locked: `grep -cE "alter table public.claude_usage_(conversations|machines) +enable row level security" supabase/migrations/202612030001_schema.sql` prints 2, and `grep -cE "revoke all on public.claude_usage_(conversations|machines) +from anon, authenticated" supabase/migrations/202612030001_schema.sql` prints 2. (Slice 1.2 writes these statements on one line each, in exactly that form.)
- G5 The page script still parses:
  `node -e "const fs=require('fs');const s=fs.readFileSync('netlify-deploy/index.html','utf8');const m=s.match(/<script>([\s\S]*?)<\/script>/);fs.writeFileSync(process.argv[1],m[1])" "$TEMP/page-check.js" && node --check "$TEMP/page-check.js"` exits 0.
- G6 No em or en dashes added anywhere: `git diff main | grep -E '^\+' | LC_ALL=C.UTF-8 grep -nP '[\x{2013}\x{2014}]'` prints nothing (the UTF-8 locale is required in Git Bash, otherwise grep errors; the page already has 13 such lines on main, which this checks only for added lines).
- G7 The word "session" in added lines only refers to the Session limit: `git diff main | grep -E '^\+' | grep -in session` shows no line that uses "session" for a Conversation (reviewer reads the output).
- G8 No secrets, no real transcripts: `git diff main --stat` lists only the files owned in this plan.

Needs Docker (owner or a Docker machine, before merge). Steps exactly as the new README section "Running the tests" says:
- D1 `supabase start` (with the new `supabase/config.toml`: migrations and seed are off, so nothing is applied automatically)
- D2 in a second terminal: `supabase functions serve claude-usage --no-verify-jwt`
- D3 `npx -y deno@2.1.4 test --allow-net --allow-env --allow-read tests/endpoint/`: every test passes
- D4 by hand, optional: the page against the local stack (README explains the temporary, never-committed API URL edit), checked as owner, admin and viewer.

Acceptance criteria of #2 mapped to slices and tests:

| # | Acceptance criterion | Built in | Proven by |
|---|---|---|---|
| 1 | Glossary terms; code and page use them | 1.1, 2.1, 2.2 | GLOSSARY diff; G7; reviewer reads new strings |
| 2 | DB script: two tables, Reporter key once, locked, safe twice | 1.2 | G2, G3, G4; test T1 (script twice, keys and rows unchanged) |
| 3 | Ingest action, strict validation, bad batch rejected whole | 2.1 (+1.2 ingest SQL) | tests T4, T5, T6 |
| 4 | Reporter key only ingests; admin, owner, viewer, wrong key cannot | 2.1 | tests T2, T3 |
| 5 | Cumulative: same report twice changes nothing; later replaces | 1.2, 2.1 | test T7 |
| 6 | Insights returns top Conversations with all listed fields, range and time zone | 1.2, 2.1 | tests T8, T9 |
| 7 | Page section above "More detail", follows range, Team, Account | 2.2 | G5; D4 by hand |
| 8 | Email match at read time; personal and unmatched owner-only, absent from totals | 1.2, 2.1 | tests T10, T11 |
| 9 | Viewers get no cost field | 2.1 | test T12 |
| 10 | VERSION bumped; setup check covers new tables; banner covers it | 2.1, 2.2 | test T13; G5 |
| 11 | Endpoint tests; README says how to run | 1.3, 2.3, 1.1 | D3; README section present |

## Decisions (owner signs off every row)

| # | Question | Options (recommended first) | Who decides | Sign-off |
|---|---|---|---|---|
| D1 | How does the page get the Conversation part of Insights? | A) The existing `history` action gains a `conversations` part (one request, one loading state, same range and role handling; a failed part returns `null` instead of failing all of Insights). B) A separate `conversations` action. | Owner | Manager default, owner to confirm in PR (recommended option) |
| D2 | What ranks "top Conversations" until Weighted tokens arrive in #7? | A) Total tokens: fresh input + cache writes + cache reads + output, labelled as such. B) Output tokens only. C) All kinds except cache reads. | Owner | Manager default, owner to confirm in PR (recommended option) |
| D3 | A Conversation reported for the email of a removed Account: who sees it? | A) Matched to the removed Account through its most recent Limit history row in the range (minus 8 days), so admins keep seeing it, as Limit history is kept today (spec story 51); its personal flag comes from that row. B) Treated as unmatched, owner only. | Owner | Manager default (B, overriding the planner: the acceptance criterion says rows matching no Account are owner-only, and a removed Account no longer exists; safer default, easy to relax later), owner to confirm in PR |
| D4 | Who may call `ingest`? | A) Only the Reporter key; owner, admin and viewer get 403. B) Owner and admin too. | Owner | Manager default, owner to confirm in PR (recommended option) |
| D5 | Reporter key read and rotate actions (`get_reporter_key`, `rotate_reporter_key`) | A) Defer to #8 (Machines in Costs & teams), which owns showing and replacing it; until then the README says `select reporter_key from claude_usage_config;`. B) Add them now without UI. | Owner | Manager default, owner to confirm in PR (recommended option) |
| D6 | A report with a field the function does not know | A) Reject the whole batch (strict; a Reporter bug that adds prompt text fails loudly instead of being silently dropped). B) Ignore unknown fields. | Owner | Manager default, owner to confirm in PR (recommended option) |
| D7 | A report older than what is stored (a retry arriving late) | A) Replace a stored row only when the new `last_at` is the same or later; otherwise leave it and count it as unchanged. B) Always replace. | Owner | Manager default, owner to confirm in PR (recommended option) |
| D8 | Run the SQL here without Docker (PGlite or embedded Postgres as a dev dependency)? | A) No this cycle: the install was blocked here and stubbing pg_cron, pg_net and the Supabase roles is fragile; the Docker run (D3) is the SQL proof. B) Owner allows the dev dependency; a time-boxed optional smoke script runs the schema twice. | Owner | Manager default, owner to confirm in PR (recommended option) |
| D9 | Local Supabase must never call production | A) `supabase/config.toml` turns off auto-migrations and seeding; the test helper applies the schema itself with the cron `url := '...'` replaced by `http://127.0.0.1:9/disabled`, then unschedules the job; the helper refuses to run against any non-local database or function URL. B) Move the cron statement into its own file (breaks "one database script"). | Owner | Manager default, owner to confirm in PR (recommended option) |
| D10 | Merge gate when no Docker machine is at hand | A) PR opens with G1 to G8 green and D1 to D3 listed as "not yet run"; owner runs D1 to D3 before merging. B) PR waits until D3 has run. | Owner | Manager default, owner to confirm in PR (recommended option) |
| P1 | Ingest limits | Planner recommends: 0 to 200 Conversations per batch; 1 to 500 rows per Conversation; 2,000 rows per batch; body up to 1,000,000 characters (413 above); strings and numbers as in Slice 2.1. | Planner recommends | Manager default, owner to confirm in PR (recommended option) |
| P2 | Ingest response | Planner recommends: `{ ok, conversations, rows, inserted, updated, unchanged }`, never stored data. | Planner recommends | Manager default, owner to confirm in PR (recommended option) |
| P3 | Upsert the Machines table on ingest now? | Planner recommends: yes, inside the same database call (name, last reported time, last Claude Code version), so #8 finds data waiting. The `display_name` is never touched by ingest. | Planner recommends | Manager default, owner to confirm in PR (recommended option) |
| P4 | A Conversation that switched Accounts partway (spec story 36) | Planner recommends: email at Conversation level, with an optional per-row `email` that overrides it. No table change later. | Planner recommends | Manager default, owner to confirm in PR (recommended option) |
| P5 | How many top Conversations | Planner recommends: the database returns the top 25 per matched Account (so any Team or Account filter on the page still has its true top 20) plus a count per Account; the page shows 20 and "Showing 20 of N". | Planner recommends | Manager default, owner to confirm in PR (recommended option) |
| P6 | Per-Conversation fields | Planner recommends: grouped by (Conversation id, matched Account); start = earliest `first_at`, length = latest `last_at` minus start in minutes, both over the rows inside the range; models ordered by their total tokens; Project and Machine from the latest row; Machine shown by its display name when set. | Planner recommends | Manager default, owner to confirm in PR (recommended option) |
| P7 | Which rows count for a range | Planner recommends: a row counts when its activity overlaps the range (`last_at >= since` and `first_at < until`); the time zone is validated and echoed (no per-day output in this ticket). | Planner recommends | Manager default, owner to confirm in PR (recommended option) |
| P8 | Matching Accounts | Planner recommends: Claude Accounts only (a Codex Account often has the same email), case-insensitive, non-empty email; if two Accounts share an email, the earliest created wins and the row is personal if any of them is personal. | Planner recommends | Manager default, owner to confirm in PR (recommended option) |
| P9 | Empty batch | Planner recommends: accepted, returns zeros, writes nothing (lets the #3 install command check its key without a second action). | Planner recommends | Manager default, owner to confirm in PR (recommended option) |
| P10 | Project names that look like paths | Planner recommends: reject a Project containing `/` or `\` (the server enforces "never a full path"). | Planner recommends | Manager default, owner to confirm in PR (recommended option) |
| P11 | Viewers and emails | Planner recommends: viewers get no email field in Conversation rows (as account emails are hidden from them today); unmatched rows go to the owner only, with the email so the owner can see which Account is not connected. | Planner recommends | Manager default, owner to confirm in PR (recommended option) |
| P12 | Page with Conversation reports but no Limit snapshots in the range | Planner recommends: still show the "Where can usage be cut?" section under the existing "No history in this range yet" note. | Planner recommends | Manager default, owner to confirm in PR (recommended option) |
| P13 | Test tooling | Planner recommends: Deno's built-in runner pinned to `deno@2.1.4`; files in `tests/endpoint/`; imports pinned inline (`jsr:@std/assert@1`, `npm:postgres@3.4.5`); no `deno.json` (keeps Supabase deploys untouched). Tests make unique ids and emails per run instead of deleting rows. | Planner recommends | Manager default, owner to confirm in PR (recommended option) |
| P14 | Local Postgres major version in `config.toml` | Planner recommends: 17; owner confirms the hosted version in the Supabase dashboard and the builder matches it if different. | Planner recommends | Manager default, owner to confirm in PR (recommended option) |
| S1 | Spec decisions carried over unchanged: the 8 glossary terms; "session" keeps meaning the Session limit; Reporter key in the single-row config, generated once, accepted only for ingest; cumulative idempotent reports keyed by (Conversation id, UTC day, model, agent kind); strict validation, bad batch rejected whole, returns counts never data; aggregation in the database; email match at read time, case-insensitive; personal and unmatched rows owner-only and absent from all totals for other roles; viewers get no cost fields; RLS on, no policies, revoked from anon and authenticated; no foreign key to Accounts; one database script safe to run repeatedly; VERSION bump plus setup check; endpoint tests over HTTP against a local Supabase, asserting external behaviour only. | As listed | Owner | Signed in grilling 2026-12-17 |

## Waves

Shared interfaces used by more than one slice. Builders copy these exactly.

**I-1. Table `public.claude_usage_conversations`** (Slice 1.2 creates; 2.1 writes through I-3; 2.3 never touches it directly)

| column | type | notes |
|---|---|---|
| conversation_id | text not null | Claude Code's session id |
| day | date not null | UTC day |
| model | text not null | |
| agent | text not null, check in ('main','sub') | agent kind |
| account_email | text not null | as reported; matched case-insensitively at read time |
| project | text not null default '' | folder name only |
| machine | text not null default '' | name as reported |
| client_version | text not null default '' | Claude Code version |
| requests | integer not null default 0 | |
| input_tokens, cache_write_tokens, cache_read_tokens, output_tokens | bigint not null default 0 | |
| max_context | bigint not null default 0 | largest input + cache tokens in one request |
| tool_calls, tool_errors | integer not null default 0 | |
| first_at, last_at | timestamptz not null | activity inside this row |
| received_at | timestamptz not null default now() | first stored |
| updated_at | timestamptz not null default now() | last changed |

Primary key `(conversation_id, day, model, agent)`. Indexes: `claude_usage_conversations_day_idx on (day)`, `claude_usage_conversations_email_idx on (lower(account_email))`. No foreign key.

**I-2. Table `public.claude_usage_machines`**: `name text primary key` (as reported), `display_name text not null default ''`, `first_seen_at timestamptz not null default now()`, `last_reported_at timestamptz not null default now()`, `last_version text not null default ''`.

**I-3. SQL `public.claude_usage_ingest(p_rows jsonb) returns jsonb`**. `p_rows` is a JSON array of objects whose keys are exactly the I-1 column names `conversation_id, day, model, agent, account_email, project, machine, client_version, requests, input_tokens, cache_write_tokens, cache_read_tokens, output_tokens, max_context, tool_calls, tool_errors, first_at, last_at` (already validated by the function). Returns `{"inserted": int, "updated": int, "unchanged": int}`; inserted + updated + unchanged = number of rows given. Empty array returns all zeros and writes nothing.

**I-4. SQL `public.claude_usage_conversations_report(p_since timestamptz, p_until timestamptz, p_tz text default 'UTC', p_personal boolean default false, p_opts jsonb default '{}'::jsonb) returns jsonb`**. `p_opts.top` = rows per Account, integer, default 25, clamped 1 to 100. Result:
```json
{
  "v": 1,
  "since": "...", "until": "...", "tz": "Europe/Berlin",
  "any": true,
  "counts": [ { "a": "uuid-or-null", "n": 12 } ],
  "top": [ {
    "c": "conversation id",
    "a": "matched account id, or null when unmatched (owner only)",
    "an": "matched account name, or null",
    "e": "account email of the latest row",
    "p": false,
    "pr": "Project", "mc": "Machine (display name if set, else as reported)",
    "ms": ["claude-opus-4-5-20251101", "claude-haiku-4-5"],
    "start": "timestamptz", "end": "timestamptz", "mins": 95,
    "req": 140, "in": 1200, "cw": 50000, "cr": 3400000, "out": 41000, "tot": 3492200,
    "ctx": 180000, "tools": 220, "terr": 4, "sub": false
  } ]
}
```
`any` = at least one row visible to this caller exists, in any range. `counts` = number of Conversations in the range per matched Account (null for unmatched). `top` is ordered by `tot` descending (ties: `start` ascending), at most `top` rows per Account. `p` = the row's Account is personal (only ever true for the owner). `sub` = any of its rows has agent `sub`. Personal and unmatched rows are left out before any aggregation unless `p_personal`.

**I-5. HTTP `ingest` request** (header `x-dashboard-key: <Reporter key>`):
```json
{ "action": "ingest",
  "conversations": [ {
    "id": "0b9c2f6e-3c1d-4a3e-9f1a-2d7c5e8b1a40",
    "email": "dev@example.com",
    "project": "claude-usage-tracker",
    "machine": "office-pc",
    "version": "2.1.3",
    "rows": [ {
      "day": "2026-12-17", "model": "claude-opus-4-5-20251101", "agent": "main",
      "requests": 40, "input": 1200, "cache_write": 50000, "cache_read": 3400000, "output": 41000,
      "max_context": 180000, "tool_calls": 60, "tool_errors": 1,
      "first_at": "2026-12-17T09:00:00Z", "last_at": "2026-12-17T10:35:00Z",
      "email": "optional override for this row"
    } ]
  } ] }
```
Success 200: `{ "ok": true, "conversations": 1, "rows": 1, "inserted": 1, "updated": 0, "unchanged": 0 }`. Errors: 400 `{ "error": "<path>: <problem>" }` for a bad batch (nothing stored); 413 for a body over 1,000,000 characters; 403 for the wrong role; 401 for a wrong key.

**I-6. HTTP `history` response** gains one key: `conversations`: the I-4 object (with `e` removed from every `top` row for viewers), or `null` when the database part is missing or failed. All existing keys unchanged. `version` becomes 5.

**I-7. `list` response** `setup` gains `conversations: boolean` (true when both new tables, the report function and the `reporter_key` column exist).

**I-8. Role rules**: role from the key in this order: owner key, admin key, view key, Reporter key, then empty key with public view = viewer, else 401. Reporter: only `ingest`; every other action (including `ping` and unknown ones) returns 403 `{ "error": "This is a Reporter key. It can only send Conversation reports." }` before anything else runs. Owner and admin calling `ingest`: 403 `{ "error": "Only the Reporter key can send Conversation reports." }`. Viewer calling `ingest`: the existing 403 "This is a view-only link.".

---

### Wave 1: foundations (parallel: yes)

#### Slice 1.1: Glossary and README
- Files owned: `GLOSSARY.md`, `README.md`
- Build:
  - GLOSSARY.md: add a section `## Conversations` after `## Measures`, same format as the file (bold term, colon, definition, `_Avoid_:` line). Terms and definitions (from the spec):
    - **Conversation**: one Claude Code session on one machine, identified by Claude Code's session id. "Session" in this project means the **Session limit**. _Avoid_: session, chat, run
    - **Reporter**: the script on a **Machine** that sends **Conversation** summaries to the dashboard. _Avoid_: collector, agent, hook
    - **Machine**: a computer running the **Reporter**. _Avoid_: host, device, client
    - **Project**: the folder a **Conversation** ran in, sent as the folder's name only (the git root folder's name inside a repository). _Avoid_: repo, workspace, path
    - **Model mix**: how reported tokens split across models. Distinct from **Model share**, which is the provider's Fable-versus-other split of **Weekly limit** points. _Avoid_: model breakdown, model share
    - **Weighted tokens**: one estimated figure for a **Conversation** that weighs each token kind and model. An estimate, not the provider's count. _Avoid_: cost, credits, score
    - **Reporter key**: a key that can only send **Conversation** reports. _Avoid_: API key, machine key, token
    - **Working hours**: the hours and weekdays the admin sets, used for the second **Blocked** figure. _Avoid_: office hours, business hours
    - Also edit **Active time**: change its `_Avoid_:` line to `Busy time` and add the sentence "Not the same as **Working hours**."
  - README.md:
    - In "Insights (usage history)", add one bullet after "By account": **Where can usage be cut?**: the Conversations that used the most tokens in the range, from Conversation reports (see below). Shown to viewers too, without emails.
    - New section `## Conversation reports` (after "Insights", before "Deploying"): what a Conversation report is (one summary per Conversation per UTC day, model and agent kind; token counts by kind, requests, largest context, tool calls; never prompt text, replies, tool input or output, file names or contents); the Reporter key (`select reporter_key from claude_usage_config;`, generated once by the database script, can only send reports; replacing it from the page comes with the Machines screen); a by-hand demo: a `curl -X POST` to the function URL with header `x-dashboard-key: $REPORTER_KEY`, `content-type: application/json` and the I-5 example body with made-up data; the limits from Slice 2.1; that sending the same report again changes nothing, a later report replaces the earlier one, and an older report is ignored; that reports are matched to Claude Accounts by email when Insights is read, and reports for a Personal account or an email that matches no Account are shown only with the owner key.
    - In "Deploying" step 1, add that the script also creates the Conversation tables and the Reporter key. Add a line: deploy in this order: database script, then function, then page; the page's banner says which is missing.
    - New section `## Running the tests` (end of file), exactly these steps:
      1. Needs Docker, the Supabase CLI and Node (for `npx deno`). Nothing here touches the hosted project.
      2. `supabase start`. `supabase/config.toml` turns off automatic migrations and seeding, so the local database starts empty and no scheduled job is created.
      3. In a second terminal: `supabase functions serve claude-usage --no-verify-jwt`.
      4. `npx -y deno@2.1.4 test --allow-net --allow-env --allow-read tests/endpoint/`. The tests apply the database script twice (with the scheduled job's URL replaced by a dead local address and the job removed), read the local keys, add test Accounts and post test reports. They refuse to run unless the database and function URLs are local. Defaults: `TEST_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres`, `TEST_FUNCTION_URL=http://127.0.0.1:54321/functions/v1/claude-usage`.
      5. Each run adds new test rows with fresh ids. To start clean: `supabase db reset`.
      6. Without Docker you can still type-check: `npx -y deno@2.1.4 check supabase/functions/claude-usage/index.ts tests/endpoint/*.ts`.
      7. Checking the page by hand: temporarily set `const API` in `netlify-deploy/index.html` to `http://127.0.0.1:54321/functions/v1/claude-usage`, open the file in a browser, sign in with the local owner, admin and view keys. Never commit that change.
      8. `supabase stop` when done.
- Interfaces: README command lines must match Slices 1.3 and 2.3 exactly (env var names `TEST_DB_URL`, `TEST_FUNCTION_URL`; test folder `tests/endpoint/`; Deno `2.1.4`).
- Edge cases: no em or en dashes; keep the README's plain style; the curl example uses made-up emails (`dev@example.com`) and a placeholder key `$REPORTER_KEY`, never a real key.
- Skills to read: `matt-pocock:domain-modeling`, `setup-writing-style` if present in the repo context (otherwise follow the README's existing tone).
- Done when: all 8 terms are in GLOSSARY.md under `## Conversations` with `_Avoid_` lines; Active time no longer lists "working hours" as avoid; README has the two new sections and the deploy order line; `git diff main -- GLOSSARY.md README.md | grep -E '^\+' | LC_ALL=C.UTF-8 grep -nP '[\x{2013}\x{2014}]'` prints nothing.

#### Slice 1.2: Database script
- Files owned: `supabase/migrations/202612030001_schema.sql`
- Build: add, in this order, keeping the file runnable twice on an existing installation and the cron block as the very last statement:
  1. Right after the owner key update (line 39 to 42 area): `alter table public.claude_usage_config add column if not exists reporter_key text;` and `update public.claude_usage_config set reporter_key = encode(extensions.gen_random_bytes(24), 'hex') where reporter_key is null;` with a comment "Reporter key, generated once. It can only send Conversation reports. Get it with: select reporter_key from claude_usage_config;"
  2. A new section before the cron section (after the `claude_usage_report` grants), headed with a comment block explaining Conversation reports, that the table holds cumulative totals per (Conversation, UTC day, model, agent kind) replaced by each later report, has no foreign key so removing an Account keeps them, and is matched to Accounts by email at read time.
  3. `create table if not exists` for I-1 (agent check inline) and I-2, the two I-1 indexes with `create index if not exists`, then for both tables `alter table ... enable row level security;` and `revoke all on ... from anon, authenticated;`.
  4. `create or replace function public.claude_usage_ingest(p_rows jsonb) returns jsonb language plpgsql volatile set search_path = public` implementing I-3:
     - `with r as (select * from jsonb_populate_recordset(null::public.claude_usage_conversations, p_rows))`, insert the 18 listed columns (not `received_at`, `updated_at`) `on conflict (conversation_id, day, model, agent) do update set` every one of the non-key listed columns `= excluded.<col>` plus `updated_at = now()`, `where excluded.last_at >= c.last_at and (c.account_email, c.project, c.machine, c.client_version, c.requests, c.input_tokens, c.cache_write_tokens, c.cache_read_tokens, c.output_tokens, c.max_context, c.tool_calls, c.tool_errors, c.first_at, c.last_at) is distinct from (excluded.account_email, ... same list)`, `returning (xmax = 0) as ins`; count inserted (`ins`) and updated (`not ins`) into variables; unchanged = `jsonb_array_length(p_rows)` minus both.
     - Then upsert Machines: `insert into public.claude_usage_machines as m (name, last_reported_at, last_version) select distinct on (machine) machine, now(), client_version from <the same recordset> where machine <> '' order by machine, last_at desc on conflict (name) do update set last_reported_at = now(), last_version = excluded.last_version;` (never touches `display_name` or `first_seen_at`).
     - Return `jsonb_build_object('inserted', ..., 'updated', ..., 'unchanged', ...)`. An empty or null array returns zeros without writing.
     - `revoke all on function public.claude_usage_ingest(jsonb) from public, anon, authenticated; grant execute on function public.claude_usage_ingest(jsonb) to service_role;`
  5. `create or replace function public.claude_usage_conversations_report(p_since timestamptz, p_until timestamptz, p_tz text default 'UTC', p_personal boolean default false, p_opts jsonb default '{}'::jsonb) returns jsonb language sql stable set search_path = public` implementing I-4 with these CTEs:
     - `acc_now`: Claude Accounts (`provider = 'claude'`, `account_email <> ''`): `lower(account_email) em, id, name, personal, created_at as at, 0 as src`.
     - (Decision D3 is B: there is NO `acc_gone` CTE. A report whose email matches no current Claude Account, including the email of a removed Account, is unmatched and owner-only.)
     - `pick`: `distinct on (em)` over `acc_now`, ordered by `em, at` (earliest created). `priv`: `em, bool_or(personal)` over `acc_now`.
     - `r`: conversation rows with `day >= (p_since at time zone 'UTC')::date - 1 and day <= (p_until at time zone 'UTC')::date and last_at >= p_since and first_at < p_until`, left joined to `pick` and `priv` on `lower(account_email)`, kept when `p_personal or (pick.id is not null and not coalesce(priv.bool_or, false))`.
     - `conv`: group `r` by `(conversation_id, pick.id)`: name, latest email, latest project, latest machine (by `last_at`), sums of requests and the four token kinds, `tot` = sum of the four, `max(max_context)`, sums of tool calls and errors, `min(first_at)`, `max(last_at)`, `mins = round(extract(epoch from max(last_at) - min(first_at)) / 60)`, `bool_or(agent = 'sub')`, personal flag, models as `jsonb_agg` of model names ordered by that model's token total descending (use a sub-aggregate per (conversation, account, model) first).
     - Machine label: left join `claude_usage_machines` on name; `coalesce(nullif(display_name, ''), machine)`.
     - `ranked`: `row_number() over (partition by account id order by tot desc, start)`; keep `rn <= least(greatest(coalesce((p_opts->>'top')::int, 25), 1), 100)`.
     - `any`: `exists` over all conversation rows (no range) with the same visibility rule.
     - Output exactly the I-4 keys; `'[]'` for empty arrays; `v` = 1.
     - `revoke all on function public.claude_usage_conversations_report(timestamptz, timestamptz, text, boolean, jsonb) from public, anon, authenticated; grant execute ... to service_role;`
- Interfaces: I-1, I-2, I-3, I-4 exactly. Slice 2.1 calls `db.rpc("claude_usage_ingest", { p_rows })` and `db.rpc("claude_usage_conversations_report", { p_since, p_until, p_tz, p_personal, p_opts: { top: 25 } })`.
- Edge cases: no `drop`, `delete`, `truncate` anywhere in added lines (G2); the existing `drop function if exists public.claude_usage_report(...)` line stays as is; every new object uses `if not exists` or `create or replace`; `extensions.gen_random_bytes` (schema-qualified, like the existing keys); a null `p_rows` must not error; unmatched rows have `a` null and must group together per Conversation; the Codex Account with the same email as a report must not match; do not change the cron block or its URL; keep comments in the file's plain style.
- Skills to read: `security-rls-permissions`, `database-write-safety` (for the "safe to run twice" rules; this slice never runs SQL against any database).
- Done when: G2, G3 and G4 pass; a reviewer reading the diff finds every added statement idempotent; the function signatures match I-3 and I-4 character for character.

#### Slice 1.3: Local Supabase config and test helper
- Files owned: `supabase/config.toml`, `tests/endpoint/helpers.ts`
- Build:
  - `supabase/config.toml`, minimal:
    ```toml
    # Local development and tests only (supabase start). Production deploys are unchanged:
    # the function is deployed with --no-verify-jwt, matching verify_jwt = false below.
    project_id = "claude-usage-tracker"

    [api]
    port = 54321

    [db]
    port = 54322
    major_version = 17

    [db.migrations]
    # Off on purpose: the database script schedules a job that calls the hosted function.
    # The tests apply the script themselves with that URL replaced. See README "Running the tests".
    enabled = false

    [db.seed]
    enabled = false

    [studio]
    enabled = false

    [functions.claude-usage]
    verify_jwt = false
    ```
  - `tests/endpoint/helpers.ts` (Deno, under ~250 lines), imports `npm:postgres@3.4.5` and nothing else outside the standard library. Exports:
    ```ts
    export const FUNCTION_URL: string; // Deno.env TEST_FUNCTION_URL ?? "http://127.0.0.1:54321/functions/v1/claude-usage"
    export const DB_URL: string;       // Deno.env TEST_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
    export type Keys = { owner: string; admin: string; viewer: string; reporter: string };
    export type TestAccount = { id: string; email: string; name: string };
    export type Env = {
      keys: Keys;
      run: string; // 8 random hex chars, unique per process
      shared: TestAccount;   // Claude, team "Team A", not personal
      personal: TestAccount; // Claude, personal
      codex: TestAccount;    // provider codex; reports for its email must count as unmatched
      removed: TestAccount;  // only a claude_usage_history row exists (account id not in accounts)
      unmatchedEmail: string;
    };
    export function assertLocal(): void;               // throws unless both URLs' hosts are 127.0.0.1, localhost or ::1
    export async function applySchema(): Promise<void>; // see below
    export async function setup(): Promise<Env>;        // once per process (cached promise)
    export async function dbQuery<T>(text: string, params?: unknown[]): Promise<T[]>; // opens, queries, closes
    export async function post(action: string, body: Record<string, unknown>, key: string | null): Promise<{ status: number; json: any }>;
    export function utcDay(t: Date): string;           // "YYYY-MM-DD"
    export type RowIn = { day: string; model: string; agent: "main" | "sub"; requests: number; input: number; cache_write: number; cache_read: number; output: number; max_context: number; tool_calls: number; tool_errors: number; first_at: string; last_at: string; email?: string };
    export type ConversationIn = { id: string; email: string; project: string; machine: string; version: string; rows: RowIn[] };
    export function makeRow(at: Date, over?: Partial<RowIn>): RowIn;  // valid row whose first_at = at, last_at = at + 30 min clamped to the same UTC day, day = utcDay(at)
    export function makeConversation(email: string, rows: RowIn[], over?: Partial<ConversationIn>): ConversationIn; // id = `t-${run}-${counter}`, project `proj-${run}`, machine `pc-${run}`, version "2.1.0"
    ```
  - `applySchema()`: calls `assertLocal()`; reads `supabase/migrations/202612030001_schema.sql` (path resolved relative to this file with `new URL("../../supabase/migrations/202612030001_schema.sql", import.meta.url)`); replaces every match of `/url := '[^']*'/g` with `url := 'http://127.0.0.1:9/disabled'` and throws if the number of matches is not exactly 1; runs the text with `sql.unsafe(text)` (one multi-statement simple query); then runs `select cron.unschedule(jobid) from cron.job where jobname = 'claude-usage-snapshot'`; then throws if `select count(*) from cron.job where command ilike '%supabase.co%'` is not 0. Always closes the connection.
  - `setup()`: `assertLocal()`; `applySchema()` twice (spec: runs twice in a row without error); reads the four keys from `claude_usage_config` (`dashboard_key`, `view_key`, `owner_key`, `reporter_key`); inserts the four test Accounts with `dbQuery`: `claude_usage_accounts` rows (`kind 'setup_token'`, `sealed_access 'test'`, `last_fetched_at '2999-01-01'` so the function never calls a provider for them, emails `shared-${run}@example.test` etc., names `Shared ${run}` etc., `team 'Team A'` for shared, `personal true` for personal, `provider 'codex'` for codex); for `removed`, inserts one `claude_usage_history` row (`account_id` = a new uuid, `provider 'claude'`, `account_name`, `account_email`, `taken_at = now() - interval '1 day'`, `meters '[]'`, `personal false`) and no account row. `unmatchedEmail = nobody-${run}@example.test`.
  - `post()`: `fetch(FUNCTION_URL, { method: "POST", headers: { "content-type": "application/json", ...(key == null ? {} : { "x-dashboard-key": key }) }, body: JSON.stringify({ action, ...body }) })`; returns status and parsed JSON (or `null` if not JSON). Always consumes the body.
- Interfaces: exports above exactly; Slice 2.3 imports only these. Env var names `TEST_DB_URL`, `TEST_FUNCTION_URL`.
- Edge cases: never run any SQL unless `assertLocal()` passes; never delete or truncate anything (unique ids per run instead); the helper must not import from `supabase/functions/` (tests assert on the HTTP seam only); `sql.end()` after every use so Deno's sanitizers see no open sockets; mixed-case email tests rely on `email` being stored as sent.
- Skills to read: `database-write-safety` (local-only guard), `matt-pocock:tdd`.
- Done when: G1 passes for `tests/endpoint/helpers.ts`; a reviewer confirms `applySchema` cannot run against a non-local URL and fails closed if the cron URL is not replaced exactly once.

---

### Wave 2: function, page and tests (parallel: yes)

#### Slice 2.1: Edge function
- Files owned: `supabase/functions/claude-usage/index.ts`
- Build:
  1. `VERSION = 5`. Header comment: add the Reporter key (can only send Conversation reports).
  2. `type Role = "owner" | "admin" | "viewer" | "reporter"`. `cfg()` also keeps `reporter: data.reporter_key || ""` and `reporterCol: "reporter_key" in data`.
  3. Request body: replace `await req.json().catch(() => ({}))` with: read `await req.text()`; if longer than 1,000,000 characters return `json({ error: "Request too large." }, 413)`; parse with `JSON.parse` in try/catch; if the result is not a plain object use `{}`.
  4. Role resolution per I-8 (Reporter key checked after the view key, with `safeEq`). Immediately after the 401 check and body parse: `if (role === "reporter") return body.action === "ingest" ? json(await ingest(body)) : json({ error: "This is a Reporter key. It can only send Conversation reports." }, 403);`. In the admin and owner `switch`: `case "ingest": return json({ error: "Only the Reporter key can send Conversation reports." }, 403);`. The viewer branch is unchanged.
  5. `function validateIngest(body: any): Record<string, unknown>[]` (pure, in index.ts, no second file: the README allows pasting index.ts into the dashboard). Throws `Error("<path>: <problem>")` on the first problem; returns the I-3 rows. Rules:
     - top-level keys allowed: `action`, `conversations`; anything else rejects (D6 A). `conversations` must be an array of 0 to 200 items.
     - Conversation keys allowed: `id, email, project, machine, version, rows`, all required. `id`: string 1 to 128 chars matching `/^[A-Za-z0-9][A-Za-z0-9._:-]*$/`; no two Conversations with the same id in a batch. `email`: string 3 to 254 chars matching `/^[^\s@]+@[^\s@]+$/`. `project`: 1 to 200 chars, no control characters (`/[\u0000-\u001f\u007f]/`), no `/` or `\` (P10). `machine`: 1 to 200 chars, no control characters. `version`: 0 to 40 chars matching `/^[A-Za-z0-9._+-]*$/`. `rows`: array of 1 to 500.
     - Row keys allowed: `day, model, agent, requests, input, cache_write, cache_read, output, max_context, tool_calls, tool_errors, first_at, last_at` required, `email` optional (same rule as above). `day`: `/^\d{4}-\d{2}-\d{2}$/`, a real calendar date, from `2025-01-01` to tomorrow (UTC). `model`: 1 to 100 chars of printable ASCII without spaces (`/^[\x21-\x7e]+$/`). `agent`: `"main"` or `"sub"`. `requests`: integer 1 to 10,000,000. `input, cache_write, cache_read, output, max_context`: integers 0 to 1,000,000,000,000 (`Number.isSafeInteger`). `tool_calls, tool_errors`: integers 0 to 10,000,000, `tool_errors <= tool_calls`. `max_context <= input + cache_write + cache_read`. `first_at, last_at`: strings up to 40 chars ending in `Z` or a `+hh:mm`/`-hh:mm` offset that parse with `Date`; `first_at <= last_at`; both fall on `day` in UTC; `last_at` no later than now + 10 minutes. No two rows of one Conversation share (`day`, `model`, `agent`).
     - total rows in the batch at most 2,000.
     - Output per row: `conversation_id = id`, `account_email = row.email ?? conv.email`, `project`, `machine`, `client_version = version`, `requests`, `input_tokens = input`, `cache_write_tokens = cache_write`, `cache_read_tokens = cache_read`, `output_tokens = output`, `max_context`, `tool_calls`, `tool_errors`, `first_at` and `last_at` as `new Date(x).toISOString()`, `day`, `model`, `agent`.
  6. `async function ingest(body)`: `const rows = validateIngest(body)`; if `rows.length === 0` return `{ ok: true, conversations: 0, rows: 0, inserted: 0, updated: 0, unchanged: 0 }` without calling the database; else `db.rpc("claude_usage_ingest", { p_rows: rows })`; on error throw `Error("Could not store the reports. Run the database script again if this persists. (" + error.message + ")")`; return `{ ok: true, conversations: body.conversations.length, rows: rows.length, ...data }`. Never returns stored rows.
  7. `history()`: run a third query in the same `Promise.all`: `db.rpc("claude_usage_conversations_report", { p_since: <same as cur>, p_until: <same as cur>, p_tz: tz, p_personal, p_opts: { top: 25 } })`. `conversations = conv.error ? null : conv.data`. For non-admin roles (`!canEdit(role)`) delete `e` from every `conversations.top` row. Add `conversations` to the returned object (I-6). Errors in this part never fail the whole response.
  8. `setupState()`: add `conversations: !c.error && !mc.error && !cr.error && (await cfg()).reporterCol` where `c = db.from("claude_usage_conversations").select("conversation_id").limit(1)`, `mc = db.from("claude_usage_machines").select("name").limit(1)`, `cr = db.rpc("claude_usage_conversations_report", { p_since: nowIso, p_until: nowIso, p_tz: "UTC", p_personal: false })`.
  9. Use the glossary words in every new message and comment (Conversation, Reporter, Reporter key, Machine, Project); "session" is not used for a Conversation.
- Interfaces: I-3, I-4 (callers), I-5, I-6, I-7, I-8.
- Edge cases: the Reporter branch runs before any other code that could reach a provider (no `list`, no `refreshAccount`); `ingest` of a batch with one bad row anywhere stores nothing (validation finishes before the single database call); `max_context` sum check uses plain numbers (safe because each is at most 1e12); a body that is valid JSON but an array or `null` becomes `{}` and then fails with "unknown action" or the role message; the `cfg()` cache (60 s) is unchanged; `history` for viewers keeps deleting `u` as today; do not touch the existing provider code, Reconnect or snapshot paths; keep `npm:@supabase/supabase-js@2` as the only import.
- Skills to read: `security-rls-permissions` (role gating), `debugging-discipline` (large edit check: run G1 after editing), `standard-api-design`.
- Done when: G1 passes; a reviewer can trace each I-8 rule to one line; `validateIngest` rejects every case listed in Slice 2.3 T4 to T6 by reading; `VERSION` is 5.

#### Slice 2.2: Page
- Files owned: `netlify-deploy/index.html`
- Build:
  1. `setupBanner()`: add `|| st.conversations === false` to the database condition (same message).
  2. New helpers near the Insights helpers: `fmtTok(n)` (under 1,000: the number; under 1e6: `r1(n/1e3) + "K"`; under 1e9: `r1(n/1e6) + "M"`; else `r1(n/1e9) + "B"`), `shortModel(m)` (strip a leading `claude-` and a trailing `-YYYYMMDD`).
  3. New `function convHtml(d)` returning one `.ins-sec` block titled "Where can usage be cut?":
     - `const C = d.conversations;` If `C === undefined`: admins get a note "The Supabase function is older than this page: redeploy supabase/functions/claude-usage to see which Conversations used the most."; viewers get `""`. If `C === null`: admins get "The database is missing the Conversation tables: run supabase/migrations/202612030001_schema.sql again (safe to re-run)."; viewers get `""`.
     - Filter: `const accs = insAccounts(d); const keep = (a) => a ? inFilter(accs.get(a) || { id: a, team: "" }) : INS.filter === "";` Apply to `C.top` and `C.counts`. Rows stay in server order (by total tokens).
     - If `!C.any`: text "No Machine has sent Conversation reports yet." If no rows after filtering: "No Conversation reports in this range" plus " for this selection" when a filter is set, then ".".
     - Otherwise a `.tbl` table (inside `.tbl-wrap`) of the first 20 rows with columns: Project (bold, with a `.gone` line "Conversation " + first 8 characters of `c`, full id in `data-tip`), Account (matched: an `acct-link` button with `data-ins-acct` so the existing click handler filters to it, name from `accs.get(a).name` or `an`; plus a small "Personal" `.gone` note when `p`; unmatched: "Not connected" with the email in a `.gone` line), Machine, Models (`ms.map(shortModel).join(", ")`, full names in `data-tip`), Started (`fmtWhen(start)`), Length (`dur(mins)`), Requests, Input, Cache writes, Cache reads, Output, Total, Largest context. Numbers right-aligned (`class="r"`) with `fmtTok`, exact value via `toLocaleString()` in `data-tip`.
     - Sub line: "Conversations reported by each Machine's Reporter, ranked by total tokens (fresh input, cache writes, cache reads and output). Figures cover the part of each Conversation inside this range."
     - Below the table when more exist: "Showing 20 of N Conversations." where N = sum of filtered `counts[].n`.
     - Every value from the server goes through `esc()` (Project and Machine names come from Machines and must be treated as untrusted).
  4. `renderIns()`: insert `convHtml(d)` between `accountsHtml(c)` and `'<h3 class="det-head">More detail</h3>'`. In the early return for `!d.report.snapshots`, append `convHtml(d)` after the existing "No history" block when `d.conversations && d.conversations.top && d.conversations.top.length` (P12).
  5. Nothing else changes: no new CSS unless a class is truly missing (reuse `.ins-sec`, `.tbl`, `.gone`, `.acct-link`, `.note`, `.empty-note`); no new CSV option (that is #9); no cost column.
- Interfaces: reads I-6 and I-7 only.
- Edge cases: viewers have no `e`, so the unmatched branch never renders for them (they never receive unmatched rows); a matched Account missing from `insAccounts` still shows by `an`; very long Project or Machine names are cut visually by the existing `white-space: nowrap` plus `.tbl-wrap` scroll (no truncation logic needed); the range select already reloads Insights, so the section follows the range for free; Team and Account filters re-render through `renderIns()`; no em or en dashes in new strings (no empty cells occur in this table).
- Skills to read: `build-with-the-user-in-mind`, `standard-error-handling-ux`.
- Done when: G5 and G6 pass; a reviewer reading `renderIns` sees the section exactly between "By account" and "More detail"; every interpolated server value is wrapped in `esc()`.

#### Slice 2.3: Endpoint tests
- Files owned: `tests/endpoint/claude_usage_test.ts`
- Build: one Deno test module (under ~400 lines) importing only `./helpers.ts` and `jsr:@std/assert@1`. Top level: `const env = await setup();`. Every `Deno.test` uses `{ sanitizeOps: false, sanitizeResources: false }`. All data uses ids and emails from `env` and `makeConversation`, and every assertion looks rows up by those ids (other runs' rows may exist). Owner view = `post("history", { days: 30, tz: "UTC" }, env.keys.owner)`. Tests:
  - T1 Script twice: read the four keys and the stored row for one ingested Conversation (via owner `history`), call `applySchema()` twice more, read again: keys identical, the Conversation's `top` entry deep-equal.
  - T2 Reporter key does nothing else: for each action in `["ping","list","history","get_view_key","rotate_view_key","codex_start","codex_cancel","codex_finish","start","finish","set_meta","snapshot","rename","reorder","set_prefs","delete","nope"]` with the Reporter key: status 403. Afterwards `view_key` in the database is unchanged.
  - T3 Others cannot ingest: one valid batch posted with owner, admin, viewer keys: 403 each; with `"wrong-key"`: 401; then owner `history` shows that Conversation absent.
  - T4 Shape rejected whole: a batch of two Conversations, the second with each of these faults (one sub-test per fault): missing `output`; `output: -1`; `output: 1.5`; `output: "10"`; `agent: "helper"`; `day: "2026-02-30"`; `first_at` on a different UTC day than `day`; `first_at` after `last_at`; `tool_errors > tool_calls`; `max_context` larger than input + cache tokens; unknown row key `prompt`; unknown Conversation key `cwd`; `project: "C:/work/app"`; empty `machine`; `email: "not-an-email"`; duplicate row key; duplicate Conversation id. Each: status 400 and the first (valid) Conversation is absent from owner `history`.
  - T5 Sizes: 201 Conversations: 400; a Conversation with 501 rows: 400; a `project` of 201 characters: 400; a body over 1,000,000 characters (pad a string field to 1,000,001 characters): 413. None stored.
  - T6 Empty batch: `{ conversations: [] }` with the Reporter key: 200 with all counts 0.
  - T7 Cumulative: post a Conversation (one row, output 100): `inserted 1`. Post the same body again: `inserted 0, updated 0, unchanged 1`, and owner `history` entry identical. Post the same row with output 150 and a later `last_at`: `updated 1`, `history` shows `out` 150. Post output 120 with an earlier `last_at`: `unchanged 1`, still 150.
  - T8 Fields: post one Conversation for `env.shared` with two models and two rows on two UTC days (both inside 30 days) and one `sub` row; owner `history` top entry has `a = env.shared.id`, `pr`, `mc`, `ms` (both models, larger first), `start` = earliest `first_at`, `mins` = whole minutes from earliest `first_at` to latest `last_at`, `req`, `in`, `cw`, `cr`, `out` = sums, `tot` = sum of the four, `ctx` = largest `max_context`, `sub` true; `version` is 5.
  - T9 Range and time zone: one Conversation 3 days ago and one 10 days ago (both for `env.shared`): `days: 7` contains only the first; `days: 30` contains both; `tz: "Asia/Tokyo"` is echoed in `conversations.tz`; `tz: "Not/AZone"` comes back as `"UTC"`.
  - T10 Privacy: Conversations for `env.shared` (email sent in mixed case), `env.personal`, `env.codex.email`, `env.unmatchedEmail`, `env.removed`. Owner: all five present; personal has `p` true; codex, unmatched and removed have `a` null (D3 B: a removed Account's email is unmatched). Admin and viewer: only shared present (`a` = its id), and the `counts` entries sum to the visible ones only (no count for personal, codex, unmatched or removed; no entry with `a` null).
  - T11 Switching to personal hides the past: owner `set_meta` `{ id: env.shared.id, personal: true }`; admin `history` no longer has the shared Conversation and its count is gone; owner sets it back to shared and admin sees it again.
  - T12 Viewers get no cost field: viewer `history`: `JSON.stringify(json.conversations)` contains no key matching `/cost|usd|price|"e":/i`; admin rows do carry `e`.
  - T13 Setup check: admin `list`: `version` 5 and `setup.conversations === true`.
- Interfaces: only `tests/endpoint/helpers.ts` exports and the HTTP shapes I-5 to I-8. No import from the function, no direct reads of the new tables (assertions go through HTTP; `dbQuery` only for reading keys and `view_key`, as `setup()` does).
- Edge cases: T11 must restore the shared flag even when an assertion fails (use try/finally); T2 must not leave a rotated view key (it is 403, but assert it); timestamps generated with `makeRow(new Date(Date.now() - N * 86400000))` so they never cross midnight UTC (`makeRow` clamps); no real transcript content anywhere, made-up names only.
- Skills to read: `matt-pocock:tdd`, `standard-testing-strategy`.
- Done when: G1 passes for this file; every row of the acceptance table above that names a test has that test; on a Docker machine D3 passes (recorded in the PR as run or not yet run, per D10).

---

### Wave 3: gate and corrections (parallel: no)

#### Slice 3.1: Gate run and fixes
- Files owned: any file from Waves 1 and 2 that a gate failure points at (one builder, sequential).
- Build: run G1 to G8 from the worktree root; fix only what fails; re-run until green. Then the reviewer pass: checks the acceptance table, I-8 role rules line by line, `esc()` on every new page value, idempotency of every new SQL statement, and glossary words in new strings.
- Interfaces: none new.
- Edge cases: if G1 fails only with the two pre-existing `crypto.subtle.importKey` errors, the wrong Deno version was used (must be 2.1.4); do not "fix" them.
- Skills to read: `verification-before-completion`, `requesting-code-review`.
- Done when: G1 to G8 pass; reviewer sign-off; the PR description lists D1 to D3 as run or "not yet run, needs Docker".

## Risks and things out of scope

Risks:
- **None of the new SQL runs on this machine.** The schema additions, `claude_usage_ingest` and `claude_usage_conversations_report` are only proven by the Docker run (D3). A syntax or logic error would show only there or in production. Mitigation: D10 (owner runs D1 to D3 before merge), D8 option B if the owner wants a no-Docker check, and the reviewer reads every SQL line.
- **`[db.migrations] enabled = false` depends on the Supabase CLI version.** Older CLIs may not know the key and could apply `supabase/migrations/` on `supabase start`, which would schedule a job calling the hosted function every 5 minutes (it would get 401, but it is still a call to production). Mitigation: README tells the tester to use a current CLI and, right after `supabase start`, run `select jobname from cron.job;` and stop if `claude-usage-snapshot` exists; the test helper also unschedules it and fails closed if any job still targets `supabase.co`.
- **Function deployed before the database script** returns `conversations: null` and `setup.conversations: false`; the banner tells the admin to run the script. Deploy order is written in the README.
- **Production page versus function skew.** The new page with the old function shows the "redeploy" note in the section only for admins; the old page with the new function ignores the new key. No breakage either way.
- **Range is row-level.** A Conversation partly inside the range shows only its in-range rows; written in the section's sub line.
- **Strict unknown-field rejection (D6 A)** means a future Reporter that adds a field needs the function deployed first. Later tickets must ship function changes before Reporter changes.
- **Page manual check** needs a temporary local edit of `const API`; the reviewer must confirm it is not committed (G8).
- Pre-existing: `deno check` on Deno 2.9.9 reports two type errors in `hmac` and `aesKey`; not touched this cycle.

Out of scope (later tickets): the Reporter script and its tests (#3, #4); sub-agent totals and UI (#5; the `sub` flag and `agent` column are stored now); by Project, Model mix, by Machine, large-context list and threshold (#6); Weighted tokens, estimated Points, coverage, sort by Weighted tokens (#7); Reporter key show, copy and replace, setup command, Machines list and rename, hide-names switch, the fuller empty state with setup steps (#8); findings, Suggestion text and CSV exports (#9); Working hours blocked time (#10); Capacity per provider (#11); forecast (#12). Also out: any deploy, any SQL against the hosted database, deleting the worker prototype.

This is about 1.5 days of build work for one ticket; the plan does not stretch it.
