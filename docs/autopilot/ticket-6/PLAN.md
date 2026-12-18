# Ticket #6 plan: Usage by Project, Model mix and Machine (spec #1)
Approved: 2026-12-17 by owner (run-autopilot, non-interactive)

## Mission and goal of this cycle

Spec #1 wants Insights to show what uses the Limits so usage can be cut. Ticket #2 (branch `autopilot/cycle-1-conversation-ingest`, commit 96d7340) built the Conversation tables, the `ingest` action, the database function `claude_usage_conversations_report` and the top Conversations table in the "Where can usage be cut?" section.

This ticket (#6) adds, inside that same section:
- **Usage by Project**: totals per Project for the range, Team and Account in view.
- **Model mix**: how reported tokens split across Opus, Sonnet, Haiku, Fable and other models, for everything in view and per Account, clearly separate from the existing Model share.
- **Usage by Machine**: totals per Machine.
- **Conversations with a large context**: the Conversations whose largest context reached a mark (default 150K tokens) that the admin can change for everyone.
- **Click to narrow**: clicking a Project, a model family or a Machine narrows the top Conversations table to it, with a "Show all" to clear.

All totals are computed in the database from the same filtered row set the top table already uses, so the privacy rule (personal and unmatched rows owner-only) holds for every new figure by construction.

Out of scope (later tickets, do not build): Weighted tokens, estimated Points, coverage (#7); Machines list and rename UI, Reporter key UI, hide-names (#8); findings and CSV (#9); Working hours Blocked (#10); Capacity per provider (#11); forecast (#12); sub-agent split UI (#5).

Parallel work: other agents are editing the same files in other worktrees right now (#10 in `claude_usage_report`, `history`, Costs & teams; #11 and #12 in page tiles and account cards; #3 Reporter script). Every edit in this plan is local and additive:
- SQL: only the body of `claude_usage_conversations_report` (same signature, `create or replace` in place).
- Function: one new function placed after `ingest()`, one line in the viewer branch, one `case` in the switch. `history()`, `setupState()`, `VERSION` are NOT touched.
- Page: only the region that starts at the comment `/* Conversations: "Where can usage be cut?" */` and ends before `function accountsHtml(c)`, plus one new click listener and one new change listener placed directly after the existing `$("insBody").addEventListener("click", ...)` block. No CSS changes, no change to `INS`, `loadIns`, `renderIns`, Costs & teams or `history`.
- Tests: a new file `tests/endpoint/breakdowns_test.ts`.

Environment: no Docker, no Supabase CLI, no Deno binary. `npx -y deno@2.1.4` works (baseline G1 checked green at 96d7340 by the planner). The endpoint tests and the SQL cannot run here. The machine is short on memory: at most one deno process at a time (see each slice for who may run G1).

## Done test for the cycle

Diff base for every gate: `origin/autopilot/cycle-1-conversation-ingest` (currently the same commit as HEAD, 96d7340). Run from the worktree root in Git Bash.

Runs here:
- G1 Type check, exit 0: `npx -y deno@2.1.4 check supabase/functions/claude-usage/index.ts tests/endpoint/helpers.ts tests/endpoint/claude_usage_test.ts tests/endpoint/breakdowns_test.ts` (before Wave 2 exists, drop the last file).
- G2 No destructive SQL added: `git diff origin/autopilot/cycle-1-conversation-ingest -- supabase/migrations/202612030001_schema.sql | grep -E '^\+' | grep -inE '\b(drop|delete|truncate)\b'` prints nothing.
- G3 Cron still last: `tail -n 16 supabase/migrations/202612030001_schema.sql | grep -c "cron.schedule"` prints 1.
- G4 Signature unchanged: `grep -c "create or replace function public.claude_usage_conversations_report(" supabase/migrations/202612030001_schema.sql` prints 1, and the next line still reads exactly `  p_since timestamptz, p_until timestamptz, p_tz text default 'UTC', p_personal boolean default false, p_opts jsonb default '{}'::jsonb`; the revoke and grant lines for `(timestamptz, timestamptz, text, boolean, jsonb)` are unchanged.
- G5 Page script parses: `node -e "const fs=require('fs');const s=fs.readFileSync('netlify-deploy/index.html','utf8');const m=s.match(/<script>([\s\S]*?)<\/script>/);fs.writeFileSync(process.argv[1],m[1])" "$TEMP/page-check.js" && node --check "$TEMP/page-check.js"` exits 0.
- G6 No em or en dashes added: `git diff origin/autopilot/cycle-1-conversation-ingest | grep -E '^\+' | LC_ALL=C.UTF-8 grep -nP '[\x{2013}\x{2014}]'` prints nothing. (The page already uses an en dash as an empty-cell mark in other tables; new code must not.)
- G7 "session" in added lines only means the Session limit: `git diff origin/autopilot/cycle-1-conversation-ingest | grep -E '^\+' | grep -in session` (reviewer reads it; expected empty).
- G8 Only owned files changed: `git diff origin/autopilot/cycle-1-conversation-ingest --stat` lists only `supabase/migrations/202612030001_schema.sql`, `supabase/functions/claude-usage/index.ts`, `netlify-deploy/index.html`, `tests/endpoint/breakdowns_test.ts`, `README.md`, `GLOSSARY.md`.
- G9 Page render harness (Slice 1.3 writes it in the scratchpad, never committed; reviewer reruns it): a Node script that loads the page's conversation helpers with stubs and renders the sample states listed in Slice 1.3, asserting the strings listed there. Exit 0.
- G10 Region check: `git diff origin/autopilot/cycle-1-conversation-ingest -U0 -- netlify-deploy/index.html | grep -E '^@@'` shows hunks only inside the Conversations region and the listener block after the existing Insights click handler (reviewer reads the line numbers).

Needs Docker (owner, before merge), exactly as README "Running the tests":
- D1 `supabase start`; D2 `supabase functions serve claude-usage --no-verify-jwt`; D3 `npx -y deno@2.1.4 test --allow-net --allow-env --allow-read tests/endpoint/`: every test in both files passes; D4 by hand: the page against the local stack as owner, admin and viewer.

Acceptance criteria of #6 mapped to slices and tests:

| # | Acceptance criterion | Built in | Proven by |
|---|---|---|---|
| 1 | Insights returns totals by Project, model and Machine for the range and time zone, aggregated in the database | 1.1 | B1, B2, B3 |
| 2 | Page shows each breakdown in the existing visual language, following range, Team and Account filters | 1.3 | G5, G9; D4 |
| 3 | Model mix for all Accounts in view and per Account, visibly distinct from Model share | 1.3 | G9 (title and sub text strings); D4 |
| 4 | Large-context list; sensible default; admin changes it for everyone | 1.1, 1.3 | B5, B6, G9 |
| 5 | Clicking a Project, model or Machine filters the top table; can be cleared | 1.1, 1.2, 1.3 | B7, G9 |
| 6 | Personal and unmatched rows owner-only in every breakdown | 1.1, 1.2 | B4, B6 |
| 7 | Endpoint tests for the three totals, range and time zone, privacy | 2.1 | B1 to B8 (D3) |

## Decisions (owner signs off every row)

| # | Question | Options (recommended first) | Who decides | Sign-off |
|---|---|---|---|---|
| D1 | Large-context mark: default and where the admin changes it | A) Default 150,000 tokens (75% of the standard 200K context window; the spec's sample peaked at 266K), stored as `prefs.conv_large_ctx` (tokens) in the existing shared prefs, changed by a small admin-only number field (in thousands of tokens) inside the large-context block of the section; empty field = default. B) Same, but the field sits in Costs & teams under Suggestions (collides with #10's edits there now). C) Fixed constant, no setting (fails the acceptance criterion). | Owner | Manager default (A), owner to confirm in PR |
| D2 | Model mix: families or exact models | A) Bars by family (Opus, Sonnet, Haiku, Fable, Other) with fixed colors; each segment's tooltip lists the exact models and their tokens; clicking a family filters by all exact models of that family. B) One bar segment per exact model (unreadable once several versions exist). C) Both a family bar and an exact-model table. | Owner | Manager default (A), owner to confirm in PR |
| D3 | Filtering the top table by a model: row level or Conversation level | A) Row level: only the matching rows count, so a Conversation filtered to Opus shows and is ranked by its Opus tokens only; the page says so. Same rule as the range (only rows inside it count). B) Conversation level: every Conversation that used the model, with its full totals. | Owner | Manager default (A), owner to confirm in PR |
| D4 | Bump the function `VERSION` (5) | A) No bump. The page detects an older database function by `conversations.v < 2` and an older edge function by the new action answering "unknown action", both shown inside the section. #10 owns the next bump; two parallel bumps would collide. B) Bump to 6. | Owner | Manager default (A), owner to confirm in PR |
| D5 | How the mark reaches the database | A) The database function reads `prefs.conv_large_ctx` from `claude_usage_config` itself (one source of truth, `history()` needs no change, nothing for #10 to collide with). Guarded: a missing or non-number value means 150,000; clamped 1,000 to 10,000,000. B) The function reads prefs and passes `p_opts.ctx` (the manager's first design; needs edits inside `history()`). | Planner recommends | Manager default (A), owner to confirm in PR |
| D6 | Emails in the large-context list | A) The database puts `e` on `big` rows only for the owner (`p_personal`), and the function also strips `e` from `big` for non-admins. An unmatched row (the only kind where the email is needed) is owner-only anyway. Safe even if the database is upgraded before the function. B) Same as `top` (strip in the function only): an old function with a new database would hand emails to viewers. | Planner recommends (safer on privacy) | Manager default (A), owner to confirm in PR |
| D7 | What the Model mix and the breakdown shares measure | A) Total tokens (fresh input + cache writes + cache reads + output), the same measure that ranks the top table (cycle 1 D2); tooltips also show output tokens. #7 may switch to Weighted tokens. B) Output tokens only. | Owner | Manager default (A), owner to confirm in PR |
| D8 | Rename the existing "Models" heading under More detail to "Model share" | A) No: leave it untouched this ticket (parallel edits; the Model mix sub text names it). B) Rename now. | Owner | Manager default (A), owner to confirm in PR |
| D9 | Can viewers use the click-to-narrow filter? | A) Yes, with the same privacy rules as Insights (spec story 19: viewers see the same Conversation figures). B) Admin and owner only. | Owner | Manager default (A), owner to confirm in PR |
| P1 | New action | Planner recommends: `conversations` `{ days, tz, project?, machine?, models? }` for owner, admin and viewer; Reporter key keeps getting 403 from the existing first branch. Filters combine with AND; the page sends one at a time. No filter returns the plain report (lets #9 reuse it). | Planner recommends | Manager default, owner to confirm in PR |
| P2 | Filter limits | Planner recommends: `project` and `machine` text 1 to 200 characters; `models` a list of 1 to 50 texts of 1 to 100 characters; anything else 400 with a plain message. Empty string or null means "not set". | Planner recommends | Manager default, owner to confirm in PR |
| P3 | Size caps | Planner recommends: `projects` and `machines` at most 100 entries per Account (by total tokens); `models` uncapped (few per Account); `big` at most the same per-Account limit as `top` (25). The page shows 15 rows in each breakdown table and 20 in the large-context list, each with "Showing X of N". | Planner recommends | Manager default, owner to confirm in PR |
| P4 | Range and time zone | Planner recommends: the range is the rolling window (now minus N days to now) like the rest of Insights; a row counts when its activity overlaps it (cycle 1 P7). Breakdown totals have no per-day output, so they do not depend on the time zone; the time zone is validated and echoed. | Planner recommends | Manager default, owner to confirm in PR |
| P5 | Conversations count in a breakdown | Planner recommends: `n` = distinct Conversations with at least one counted row in that (Account, Project / model / Machine). Summing across Accounts on the page can count a Conversation twice only if it switched Accounts; acceptable. | Planner recommends | Manager default, owner to confirm in PR |
| P6 | Filter lifetime on the page | Planner recommends: clicking the same item again or "Show all" clears it; clicking another item replaces it; a new range or any reload of Insights clears it; Team and Account filters still apply on top of it. | Planner recommends | Manager default, owner to confirm in PR |
| P7 | Machine identity | Planner recommends: breakdown and filter use the Machine name as reported (`k`); the page shows the display name (`mc`) when one is set, with the reported name in the tooltip when they differ. | Planner recommends | Manager default, owner to confirm in PR |
| P8 | Test writes a Machine display name | Planner recommends: breakdowns_test may set `display_name` for its own run-unique Machine with `dbQuery` (there is no rename action until #8). | Planner recommends | Manager default, owner to confirm in PR |
| P9 | Model family rule | Planner recommends: lower-cased exact model name containing `opus`, `sonnet`, `haiku`, `fable` (checked in that order), else Other. Colors: Opus `var(--viz-2)`, Sonnet `var(--viz-1)`, Haiku `var(--viz-3)`, Fable `var(--viz-5)`, Other `var(--viz-4)`. | Planner recommends | Manager default, owner to confirm in PR |
| S1 | Spec decisions carried over unchanged: aggregation in the database; email match at read time; personal and unmatched rows owner-only and absent from every total for other roles; viewers get no cost fields and no emails; Model mix is distinct from Model share; glossary words (Conversation, Project, Machine, Model mix; "session" only for the Session limit). | As listed | Owner | Signed in grilling 2026-12-17 |

## Waves

Shared interfaces used by more than one slice. Builders copy these exactly.

**I-9. SQL result of `claude_usage_conversations_report` becomes version 2.** Signature unchanged (cycle 1 I-4). Every v1 key keeps its meaning. New `p_opts` keys (all optional): `pr` text (Project as stored), `mc` text (Machine as reported), `models` JSON array of exact model names. When present they narrow the row set `rr` (row level), so they affect `counts`, `top`, `projects`, `models`, `machines`, `big`, `bigc`; they never affect `any`. New result keys:
```json
{
  "v": 2,
  "big_ctx": 150000,
  "projects": [ { "a": "uuid-or-null", "pr": "Project", "n": 3, "req": 40, "in": 1200, "cw": 50000, "cr": 3400000, "out": 41000, "tot": 3492200, "ctx": 180000 } ],
  "models":   [ { "a": "uuid-or-null", "m": "claude-opus-4-5-20251101", "n": 3, "req": 40, "in": 1200, "cw": 50000, "cr": 3400000, "out": 41000, "tot": 3492200 } ],
  "machines": [ { "a": "uuid-or-null", "k": "office-pc", "mc": "Office PC", "n": 3, "req": 40, "in": 1200, "cw": 50000, "cr": 3400000, "out": 41000, "tot": 3492200 } ],
  "big":  [ { "...": "same keys as a top row, except e, which is present only when p_personal" } ],
  "bigc": [ { "a": "uuid-or-null", "n": 4 } ]
}
```
- `projects` grouped by (matched Account, `project`); `models` by (Account, `model`); `machines` by (Account, `machine`), `mc` = `coalesce(nullif(display_name, ''), machine)` from `claude_usage_machines`. `n` = distinct `conversation_id`. `ctx` = max `max_context` (projects only). Ordered by `tot` desc then name; `projects` and `machines` at most 100 per Account.
- `big_ctx` = the mark used: `prefs.conv_large_ctx` from `claude_usage_config` row 1 when it is a JSON number (rounded), else 150000; clamped to 1000..10000000.
- `big` = Conversations (same grouping and fields as `top`) whose `ctx >= big_ctx`, at most `lim` (the `top` limit) per Account, ordered by `ctx` desc, `tot` desc, `c`. `bigc` = how many such Conversations per Account.
- Arrays are `[]` when empty, never null.

**I-10. HTTP `conversations` action.** Request `{ "action": "conversations", "days": 30, "tz": "Europe/Berlin", "project": "app", "machine": "office-pc", "models": ["claude-opus-4-5-20251101"] }` (filters optional). Roles: owner, admin, viewer (Reporter key: existing 403). Response 200: `{ "days": 30, "tz": "Europe/Berlin", "now": "iso", "version": 5, "conversations": <I-9 object> }`, with `e` deleted from every `top` and `big` row for viewers. Errors 400 `{ "error": "..." }`: bad filter (messages in Slice 1.2), or database part missing.

**I-11. Prefs key** `conv_large_ctx`: number of tokens (integer). Written by the page via the existing `set_prefs` (whole prefs object, as today). Missing means default.

**I-12. Page state.** `INS.conv` (set dynamically; the `INS` declaration is not edited) is `null` or `{ kind: "pr" | "mc" | "fam", value: string, label: string, models: string[] | null, forData: <the INS.data object at click time>, insSeq: <INS.seq at click time>, state: "loading" | "ok" | "err", data: <I-10 response> | null, err: string }`. A filter whose `forData !== INS.data` is treated as cleared.

---

### Wave 1: database, function, page (parallel: yes)

#### Slice 1.1: Database function v2
- Files owned: `supabase/migrations/202612030001_schema.sql` (only the comment block above and the body of `claude_usage_conversations_report`, currently lines 447 to 548).
- Build:
  1. Update the comment block above the function: add the p_opts filters (`pr`, `mc`, `models`: row level, they narrow every part except `any`), and the v2 keys `big_ctx`, `projects`, `models`, `machines`, `big`, `bigc` in the same one-line-per-key style; say that the large-context mark comes from `prefs.conv_large_ctx` (default 150000) and that `e` on `big` rows is for the owner only.
  2. Keep the `create or replace function ... (same parameter line) returns jsonb language sql stable set search_path = public` header exactly.
  3. New CTEs before `rr`:
     ```sql
     f as (
       select nullif(p_opts->>'pr', '') as pr,
              nullif(p_opts->>'mc', '') as mc,
              case when jsonb_typeof(p_opts->'models') = 'array'
                   then array(select jsonb_array_elements_text(p_opts->'models')) end as ms
     ),
     thr as (
       select least(greatest(coalesce(
                (select case when jsonb_typeof(prefs->'conv_large_ctx') = 'number'
                             then round((prefs->>'conv_large_ctx')::numeric) end
                   from public.claude_usage_config where id = 1),
                150000), 1000), 10000000)::bigint as n
     ),
     ```
  4. `rr`: add `cross join f` and these conditions after the existing ones (keep the existing range and visibility conditions and the index comment): `and (f.pr is null or c.project = f.pr) and (f.mc is null or c.machine = f.mc) and (f.ms is null or c.model = any(f.ms))`. `select c.*, ...` stays as is (no `f` columns leak into `rr`).
  5. New CTEs after `ranked`:
     - `prj`: `select aid as a, project as pr, count(distinct conversation_id) as n, sum(requests)::bigint as req, sum(input_tokens)::bigint as inp, sum(cache_write_tokens)::bigint as cw, sum(cache_read_tokens)::bigint as cr, sum(output_tokens)::bigint as outp, sum(tk)::bigint as tot, max(max_context) as ctx, row_number() over (partition by aid order by sum(tk) desc, project) as rn from rr group by aid, project`
     - `mdl`: same shape grouped by `aid, model` (`model as m`), no `ctx`, no `rn`.
     - `mch`: same shape as `prj` grouped by `aid, machine` (`machine as k`), no `ctx`; then a select joining `public.claude_usage_machines mm on mm.name = mch.k` for `mc`.
     - `bg`: `select cm.*, row_number() over (partition by a order by ctx desc, tot desc, c) as brn from cm where ctx >= (select n from thr)`.
  6. Output: `'v', 2`, all v1 keys unchanged, plus:
     - `'big_ctx', (select n from thr)`
     - `'projects'`: `coalesce(jsonb_agg(jsonb_build_object('a', a, 'pr', pr, 'n', n, 'req', req, 'in', inp, 'cw', cw, 'cr', cr, 'out', outp, 'tot', tot, 'ctx', ctx) order by tot desc, pr), '[]'::jsonb)` from `prj where rn <= 100`
     - `'models'`: same keys with `'m', m`, no `ctx`, `order by tot desc, m`, no cap
     - `'machines'`: keys `a, k, mc, n, req, in, cw, cr, out, tot`, `order by tot desc, k`, `rn <= 100`
     - `'bigc'`: `(select coalesce(jsonb_agg(jsonb_build_object('a', a, 'n', n)), '[]'::jsonb) from (select a, count(*) as n from bg group by a) q)`
     - `'big'`: `jsonb_agg(jsonb_build_object('c', c, 'a', a, 'an', an, 'p', p, 'pr', pr, 'mc', mc, 'ms', ms, 'start', st, 'end', en, 'mins', mins, 'req', req, 'in', inp, 'cw', cw, 'cr', cr, 'out', outp, 'tot', tot, 'ctx', ctx, 'tools', tools, 'terr', terr, 'sub', sub) || case when p_personal then jsonb_build_object('e', e) else '{}'::jsonb end order by ctx desc, tot desc, c)` from `bg where brn <= (select n from lim)`, coalesced to `'[]'::jsonb`.
  7. Leave the revoke and grant lines below the function unchanged.
- Interfaces: I-9 exactly. Slice 1.2 calls `db.rpc("claude_usage_conversations_report", { p_since, p_until, p_tz, p_personal, p_opts: { top: 25, pr?, mc?, models? } })`. `history()` keeps calling it with `{ top: 25 }` and gets v2 for free.
- Edge cases: no `drop`, `delete`, `truncate` (G2); do not touch `claude_usage_report`, the tables, `claude_usage_ingest` or the cron block (G3); a `prefs.conv_large_ctx` that is a string, object, null, negative, fractional or huge must never raise an error (the `jsonb_typeof` guard plus clamp); `p_opts.models` that is not an array is ignored (function validates anyway); an empty `models` array matches nothing (the function never sends one); unmatched rows (`aid` null) group together under `a` null in every breakdown; the `any` subquery stays unfiltered by `f`; column aliases `in` and `out` are reserved words, so keep the existing `inp` / `outp` names in CTEs and use `'in'` / `'out'` only as JSON keys; `jsonb_build_object` takes at most 100 arguments (the `big` object has 44).
- Skills to read: `query-efficiency`, `security-rls-permissions` (the visibility rule must stay before every aggregate), `database-write-safety` (re-runnable script; this slice runs no SQL).
- Done when: G2, G3, G4 pass; a reviewer reading the function finds every new aggregate reading only from `rr` (or `cm`, built from `rr`), `'v', 2`, and `e` on `big` rows only under `p_personal`. Do not run deno.

#### Slice 1.2: Edge function action
- Files owned: `supabase/functions/claude-usage/index.ts`
- Build:
  1. New function placed directly after `async function ingest(body: any) { ... }` and before `Deno.serve(`:
     ```ts
     // Insights' Conversation part on its own, optionally narrowed to one Project, Machine or set of models.
     // Filters are row level: only the matching rows count. Same privacy rules as history().
     async function conversations(body: any, role: Role) {
       const days = Math.min(400, Math.max(1, Math.floor(Number(body.days) || 30)));
       const tz = await validTz(body.tz);
       const opts: Record<string, unknown> = { top: 25 };
       const text = (v: unknown, name: string): string | null => {
         if (v == null || v === "") return null;
         if (typeof v !== "string" || v.length > 200) throw new Error(`${name} must be text of at most 200 characters.`);
         return v;
       };
       const pr = text(body.project, "project"); if (pr) opts.pr = pr;
       const mc = text(body.machine, "machine"); if (mc) opts.mc = mc;
       if (body.models != null) {
         const m = body.models;
         if (!Array.isArray(m) || m.length < 1 || m.length > 50 || !m.every((x) => typeof x === "string" && x.length >= 1 && x.length <= 100))
           throw new Error("models must list 1 to 50 model names of at most 100 characters.");
         opts.models = m;
       }
       const now = Date.now();
       const iso = (t: number) => new Date(t).toISOString();
       const { data, error } = await db.rpc("claude_usage_conversations_report", { p_since: iso(now - days * 86_400_000), p_until: iso(now), p_tz: tz, p_personal: role === "owner", p_opts: opts });
       if (error || !data) throw new Error("Conversation reports are not set up yet: run the database script again." + (error ? " (" + error.message + ")" : ""));
       // Emails are for admins and the owner only.
       if (!canEdit(role)) for (const k of ["top", "big"]) for (const x of (Array.isArray(data[k]) ? data[k] : [])) delete x.e;
       return { days, tz, now: iso(now), version: VERSION, conversations: data };
     }
     ```
  2. Viewer branch: add `if (body.action === "conversations") return json(await conversations(body, role));` directly after the viewer `history` line.
  3. Admin and owner switch: add `case "conversations": return json(await conversations(body, role));` directly after `case "history": ...`.
  4. Nothing else: `history()`, `setupState()`, `VERSION` (stays 5), the Reporter branch and every other action unchanged.
- Interfaces: I-9 (caller), I-10.
- Edge cases: thrown errors become 400 through the existing catch; the Reporter key never reaches this code (first branch returns 403); `days` and `tz` parsing must match `history()` exactly so the filtered table covers the same window; a filter value is only ever passed as a JSON parameter (no string building); `data` from an older database (v1) is returned as is (the page checks `v`).
- Skills to read: `security-rls-permissions`, `standard-api-design`, `debugging-discipline`.
- Done when: G1 passes (this slice is the ONLY Wave 1 slice that runs deno, once, after editing); a reviewer can trace I-10's role rules to the two added lines.

#### Slice 1.3: Page section
- Files owned: `netlify-deploy/index.html`, only: the region from `/* Conversations: "Where can usage be cut?" */` up to (not including) `function accountsHtml(c)`, and new listeners inserted directly after the existing `$("insBody").addEventListener("click", ...)` block (which ends with `});` before `/* tooltip for anything with data-tip */`). Nothing else in the file (no CSS, no `INS` declaration, no `renderIns`, no `loadIns`).
- Build:
  1. Constants and small helpers in the region (names all start with `conv` to avoid collisions with parallel work):
     - `const CONV_FAM = [{ k: "opus", label: "Opus", col: "var(--viz-2)" }, { k: "sonnet", label: "Sonnet", col: "var(--viz-1)" }, { k: "haiku", label: "Haiku", col: "var(--viz-3)" }, { k: "fable", label: "Fable", col: "var(--viz-5)" }, { k: "other", label: "Other", col: "var(--viz-4)" }];`
     - `function convFam(m)`: lower-case; first of `opus`, `sonnet`, `haiku`, `fable` contained in it, else `"other"`.
     - No new counter is needed: a stale reply is detected through I-12 (`forData`, `insSeq`, object identity of `INS.conv`).
     - `function convAgg(list, keyOf, labelOf)`: returns an array of `{ key, label, n, req, in, cw, cr, out, tot, ctx }` summing every numeric field over entries with the same key (`ctx` = max), sorted by `tot` desc then `key`.
     - `function convBtn(kind, value, label)`: `<button type="button" class="acct-link" data-conv-k="<esc kind>" data-conv-v="<esc value>" aria-pressed="<true when INS.conv matches>">` + esc(label) + `</button>`; when pressed add inline `style="text-decoration:underline"`.
     - `function convRowHtml(r, accs)`: move the current per-row markup of the top table out of `convHtml` unchanged (Project, Account, Machine, Models, Started, Length, Requests, Input, Cache writes, Cache reads, Output, Total, Largest context) so the large-context list reuses it. Plus `const CONV_HEAD` with the current `<thead>` markup.
  2. `convHtml(d)` keeps its early returns for `C === undefined`, `C === null` and `!C.any` exactly. Then:
     - Drop a stale filter: `if (INS.conv && INS.conv.forData !== d) INS.conv = null;` `const F = INS.conv;`
     - Top block, `<div class="ins-sec" data-sec="conv-top">` with the same h3 and sub line. When `F` is set, insert above the table: `<p class="note">Showing only <label>. <button type="button" class="acct-link" data-conv-clear>Show all</button></p>` where label is `Project <b>X</b>`, `Machine <b>Y</b>` or `<b>Opus</b> models`; for `fam` add " Figures count only those models' requests in each Conversation." (all values esc()). Source of rows: `F ? (F.data && F.data.conversations) : C`. `F.state === "loading"`: `<div class="dlg-busy">Loading…</div>` (copy the existing ellipsis character from `loadIns`, it is not a dash). `F.state === "err"`: `<div class="dlg-err">` + esc(F.err) + `</div>`. Otherwise the table as today from the source's `top` and `counts`, filtered by `keep`; empty text "No Conversation reports in this range" + (" for this selection" when `INS.filter` or `F`) + ".".
     - If `!(C.v >= 2)`: admins get one `.ins-sec` note "The database report is older than this page: run supabase/migrations/202612030001_schema.sql again (safe to re-run) to see usage by Project, Model mix, usage by Machine and large contexts."; viewers nothing. Return.
     - Otherwise append, in this order, each built with the existing `detSec(id, title, sub, inner)` (it returns "" for empty inner), each using `keep` on `a` first:
       a. `detSec("conv-pr", "Usage by Project", sub, table)`. Sub: "Reported tokens per Project (the folder a Conversation ran in) in this range. Click a Project to see only its Conversations above." Table columns: Project (`convBtn("pr", key, key)`), Share (`hbar(x.tot, maxTot, pct + "%")`, pct = round(tot / sum of all tot in view * 100)), Conversations (`n`), Requests, Output, Total (tooltip: "Input X\nCache writes X\nCache reads X\nOutput X" with exact `toLocaleString()` values), Largest context. Number cells use the same `num` style as the top table (`fmtTok`, exact value in `data-tip`). First 15 rows; below: "Showing 15 of N Projects." when N > 15.
       b. `detSec("conv-mix", "Model mix", sub, inner)`. Sub: "How reported tokens split across models, for the Accounts in view and per Account. This is not Model share under More detail, which is the provider's own Fable figure from the Weekly limit. Click a model family to see only its Conversations above." Inner: one `.mix` bar for everything in view (segments per family with `width:<pct>%;background:<col>` and `data-tip` = "<Family>: <pct>% of reported tokens (<fmtTok>)\n" + each exact model "<shortModel>: <fmtTok tot>, output <fmtTok out>"), then a `.legend` whose items are `<button type="button" data-conv-k="fam" data-conv-v="<k>" style="font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer">` with the `<i>` swatch, label and pct (families with zero tokens omitted); then a `.tbl-wrap` table (no thead, like "Where usage goes") with one row per Account in view: name (`acct-link` with `data-ins-acct` for matched Accounts, so the existing handler filters to it; "Not connected" for `a` null), a `.mix` bar for that Account (`style="width:55%"` cell), and the largest family "Opus 72%". Rows sorted by Account total desc.
       c. `detSec("conv-mc", "Usage by Machine", sub, table)`: like (a) with key `k`, label `mc` (tooltip with `k` when `mc !== k`), `convBtn("mc", k, mc)`, no Largest context column. Sub: "Reported tokens per Machine (the computer that sent the reports). Click a Machine to see only its Conversations above." "Showing 15 of N Machines."
       d. `detSec("conv-big", "Conversations with a large context", sub, inner)`. Sub: "Every request resends the whole context, so a long Conversation with a large context uses a lot on each turn. Listed when its largest context reached " + fmtTok(big_ctx) + " tokens or more in this range." For admins add a row `<div class="th-row"><label>Mark at <input class="field" type="number" min="1" max="10000" step="1" inputmode="numeric" data-conv-ctx value="<big_ctx/1000>" aria-label="Large context mark in thousands of tokens" autocomplete="off" data-1p-ignore data-lpignore="true"></label><span>thousand tokens, for everyone. Empty means 150.</span></div>`. Viewers add " The admin sets this mark." to the sub. Rows: filtered `big` sorted by `ctx` desc then `tot` desc, first 20, rendered with `CONV_HEAD` and `convRowHtml`; "Showing 20 of N Conversations." where N = sum of filtered `bigc[].n`. Empty: "No Conversation reached this mark in this range" + (" for this selection" when `INS.filter`) + ".". Always rendered when `C.v >= 2` (the admin needs the field even when the list is empty).
     - Every value from the server goes through `esc()`, including inside attributes and tooltips. Breakdowns always come from `C` (never from the filtered response).
  3. `async function convFilter(kind, value, label, models)`: if `INS.conv` matches kind and value, set `INS.conv = null`, `renderIns()`, return. Else `const F = { kind, value, label, models, forData: INS.data, insSeq: INS.seq, state: "loading", data: null, err: "" }; INS.conv = F; renderIns(); scroll the `[data-sec="conv-top"]` element into view (block "start")`. Then `call("conversations", { days: INS.data.days, tz: INS.data.tz, ...(kind === "pr" ? { project: value } : kind === "mc" ? { machine: value } : { models }) })`. On reply or error: return if `INS.conv !== F || INS.seq !== F.insSeq`. Success: if `!(r.conversations && r.conversations.v >= 2)` treat as error "The database report is older than this page: run supabase/migrations/202612030001_schema.sql again (safe to re-run)."; else `F.state = "ok"; F.data = r`. Error: `e.status === 401` then `lock("Wrong key")` and return; message "unknown action" becomes "The Supabase function is older than this page: redeploy supabase/functions/claude-usage to narrow the table."; a 403 for a viewer becomes "Narrowing the table needs a newer version of the dashboard's function."; else `e.message`. Set `F.state = "err"; F.err = ...`. Then `renderIns()`.
  4. Model family click: `models` = the distinct exact `m` of `C.models` whose `convFam(m)` equals the family (all Accounts; the Team and Account filter is applied on the page), ordered by their summed `tot` desc, first 50. Label = family label.
  5. Listeners (inserted after the existing Insights click listener):
     - `$("insBody").addEventListener("click", ...)`: `[data-conv-clear]` sets `INS.conv = null` and `renderIns()`; `[data-conv-k]` calls `convFilter` with kind, `dataset.convV`, the label (for `pr` the value, for `mc` the button's text, for `fam` the family label) and models (step 4). Ignore clicks when `!INS.data`.
     - `$("insBody").addEventListener("change", ...)` for `[data-conv-ctx]` (admin only): empty value deletes `state.prefs.conv_large_ctx`; else `v = Math.round(Number(value))`, if not 1 to 10000 then `toast("Enter a number from 1 to 10000 (thousands of tokens).")` and return; set `state.prefs.conv_large_ctx = v * 1000`; `await savePrefsNow(); loadIns();` (the reload shows the server's mark, so a failed save is visible).
- Interfaces: I-9, I-10, I-11, I-12; existing globals used read-only: `INS`, `state`, `esc`, `hbar`, `fmtTok`, `shortModel`, `fmtWhen`, `dur`, `sum`, `r1`, `insAccounts`, `inFilter`, `isAdmin`, `detSec`, `call`, `lock`, `toast`, `savePrefsNow`, `loadIns`, `renderIns`, `$`.
- Edge cases: no em or en dashes in new strings (never use an en dash as an empty cell, use "0"); viewers never see `e` and never see `a` null; an Account missing from `insAccounts` shows by `an`; `Number()` every numeric field before summing (bigint values arrive as JSON numbers); a filter reply after a range change or a newer click is ignored; Team or Account change while a filter is active keeps the filter and re-filters the rows; a Project name like `"><img src=x onerror=alert(1)>` renders as text in the cell, the button attribute and tooltips; shares when total is 0 show "0%"; the existing account-link handler still works for `data-ins-acct` inside the new blocks.
- G9 harness (scratchpad, not committed): read the page, extract the script, take the text from `/* Conversations: "Where can usage be cut?" */` to `function accountsHtml(c)` plus the source of `esc`, `r1`, `sum`, `hbar`, `fmtWhen`, `dur`, `insAccounts`, `inFilter`, `detSec`; define stubs `state = { role, prefs: {} }`, `INS = { data, seq: 1, filter: "" }`, `isAdmin`; evaluate with `new Function`; render: (1) admin with two Accounts in two Teams, three Projects, models of four families plus `<synthetic>`, two Machines one with a display name, three `big` rows: asserts the four titles, "Model mix", "not Model share", "Showing only" absent; (2) `INS.filter = "team:..."`: totals of the other Team absent; (3) `INS.conv` in states loading, ok (only filtered ids present), err ("redeploy"); (4) viewer: no `data-conv-ctx`, no `@`; (5) owner with an unmatched row: "Not connected"; (6) `C.v = 1`: the "older than this page" note for admin, nothing for viewer; (7) hostile names in `pr`, `k`, `mc`, `m`, `an`: output contains `&lt;img` and never `<img`; (8) `C` undefined, `null`, `{ any: false }` unchanged from today's strings.
- Skills to read: `build-with-the-user-in-mind`, `dataviz` (stacked bar and legend), `standard-error-handling-ux`, `standard-accessibility-wcag` (buttons, aria-pressed).
- Done when: G5, G6, G9, G10 pass. Do not run deno.

---

### Wave 2: tests and docs (parallel: yes)

#### Slice 2.1: Endpoint tests for breakdowns
- Files owned: `tests/endpoint/breakdowns_test.ts` (new).
- Build: one Deno test module (under ~450 lines) importing only `./helpers.ts` (`setup`, `post`, `makeRow`, `makeConversation`, `dbQuery`, types) and `jsr:@std/assert@1`. Top level `const env = await setup(); const R = env.run;` and `OPTS = { sanitizeOps: false, sanitizeResources: false }`. Copy `at(daysAgo, hour, min)` and `bigOut()` from `claude_usage_test.ts` (local copies; do not edit that file). Names unique per run: Projects `bp-${R}-1` and so on, Machines `bm-${R}-1`, models `claude-test-${R}-opus-a` and `claude-test-${R}-sonnet-b`. `history = (key, days = 30, tz = "UTC") => post("history", { days, tz }, key)`; `conv = (key, extra = {}) => post("conversations", { days: 30, tz: "UTC", ...extra }, key)`. Find entries with `json.conversations.projects.filter((x) => x.pr === P1)` etc. A lazily cached `seed()` posts the B1 data once (Reporter key `ingest`, assert 200) and is awaited by B1, B3, B7.
  - Seed (all for `env.shared`): c1 Project P1, Machine M1, rows at(1, 3) model MA {requests 3, input 10, cache_write 20, cache_read 30, output 40, max_context 60} and at(2, 3) model MB {5, 1, 2, 3, 4, max 6}; c2 P1, M2, at(1, 5) MA {7, 100, 200, 300, 400, max 600}; c3 P2, M1, at(3, 4) MB agent "sub" {11, 1000, 2000, 3000, 4000, max 6000}. Then `dbQuery("update claude_usage_machines set display_name = $1 where name = $2", ["Desk " + R, M2])` (P8).
  - B1 Totals (admin `history`): `conversations.v === 2`; entries with `a === env.shared.id`: P1 {n 2, req 15, in 111, cw 222, cr 333, out 444, tot 1110, ctx 600}; P2 {n 1, req 11, in 1000, cw 2000, cr 3000, out 4000, tot 10000, ctx 6000}; MA {n 2, req 10, in 110, cw 220, cr 330, out 440, tot 1100}; MB {n 2, req 16, in 1001, cw 2002, cr 3003, out 4004, tot 10010}; M1 {k M1, mc M1, n 2, req 19, in 1011, cw 2022, cr 3033, out 4044, tot 10110}; M2 {k M2, mc "Desk " + R, n 1, req 7, tot 1000}. Compute expected values from the posted rows with a small sum helper and also assert these literals. Owner sees the same entries.
  - B2 Range: c4 Project P3, Machine M3, model MC at(3, 6); c5 same names at(10, 6). `days: 7`: P3 n 1 with c4's sums, MC n 1, M3 n 1; `days: 30`: n 2 each with both sums.
  - B3 Time zone: admin `history` with `UTC`, `Asia/Tokyo`, `Pacific/Kiritimati`: the P1, P2, MA, MB, M1, M2 entries are deep-equal across the three; `conversations.tz` echoes each; `Not/AZone` gives `"UTC"`; the `conversations` action with `tz: "Not/AZone"` also returns `tz: "UTC"`.
  - B4 Privacy: Project PX, Machine MX, model MXm, `max_context = cache_read = bigOut()` (so they top the owner's unmatched group), one Conversation each for `env.personal.email`, `env.codex.email`, `env.unmatchedEmail`, `env.removed.email`. Owner `history`: PX entries {a personal.id, n 1} and {a null, n 3}; MXm and MX entries present; all four ids in `big`. Admin and viewer `history`: no PX, MXm or MX entry in `projects`, `models`, `machines`; none of the four ids in `top` or `big`; no `a === null` anywhere in `counts`, `projects`, `models`, `machines`, `big`, `bigc`; no `bigc` entry for `env.personal.id`. Admin and viewer `conversations` with `project: PX`: none of the four ids, no `counts` entry; owner: present.
  - B5 Mark: `orig = (await post("list", {}, env.keys.admin)).json.prefs ?? {}`; in `try`: post c_hi (Project P5, `cache_read 450000, max_context 450000`) and c_lo (P5, `cache_read 300000, max_context 300000`); `set_prefs { ...orig, conv_large_ctx: 400000 }`: admin `big_ctx === 400000`, `big` has c_hi and not c_lo, `bigc` entry for shared n >= 1; viewer `big_ctx === 400000`. `250000`: both, c_hi before c_lo. `"abc"`: 150000. `5`: 1000. `99999999999`: 10000000. Key removed: 150000. Viewer `set_prefs`: 403. `finally`: `set_prefs { prefs: orig }` and assert 200.
  - B6 Emails: viewer `history` and viewer `conversations`: `JSON.stringify(json.conversations)` has no `"e":`; admin `big` row for c_hi has no `e` key; owner `big` row for c_hi has `e === env.shared.email`.
  - B7 Filter action: admin `conv({ project: P1 })`: 200, `version` 5, `conversations.v` 2; `top` contains c1 and c2, not c3; `counts` entry for shared n === 2. `{ machine: M2 }`: c2 only, n 1. `{ models: [MA] }`: c1 and c2, not c3; c1's row has `ms` `[MA]`, `tot` 100, `out` 40 (row level). `{ models: [MA], project: P2 }`: none of c1 to c3, no `counts` entry for shared. Viewer `{ project: P1 }`: 200, c1 present. Unfiltered `conv({})`: P1 entry equals the `history` P1 entry.
  - B8 Bad requests and keys: `project` of 201 characters, `project: 5`, `machine` of 201 characters, `models: "x"`, `models: []`, 51 models, `models: [1]`, a 101-character model: 400 each. Reporter key: 403. `"wrong-key"`: 401. Shape: admin `history` `conversations` has `big_ctx` number and arrays `projects`, `models`, `machines`, `big`, `bigc`.
- Interfaces: helpers exports and I-9, I-10, I-11 over HTTP only. No import from the function. `dbQuery` only for the P8 display name.
- Edge cases: never delete rows; unique names per run so totals are exact while other runs' rows exist; B5 restores prefs even when an assertion fails; rows built with `at()` never cross UTC midnight; max_context never above input + cache tokens (ingest rejects it); made-up names only.
- Skills to read: `matt-pocock:tdd`, `standard-testing-strategy`.
- Done when: G1 passes with this file (this slice is the only Wave 2 slice that runs deno); every row of the acceptance table that names a B test has it; D3 recorded as run or "not yet run, needs Docker".

#### Slice 2.2: README and GLOSSARY (manager)
- Files owned: `README.md`, `GLOSSARY.md`.
- Build: README "Insights" bullet for "Where can usage be cut?": add usage by Project, Model mix (not the same as Model share), usage by Machine, the large-context list and its mark (default 150K tokens, admin sets it in the section), and click a Project, model family or Machine to narrow the table. GLOSSARY, Conversations section: add **Largest context**: the largest input plus cache tokens of one request in a **Conversation**; the "large context" list uses a mark the admin sets. `_Avoid_: context size, window`.
- Edge cases: no dashes; keep edits small (other branches edit these files too).
- Done when: G6 passes on these files.

---

### Wave 3: gate and review (parallel: no)

#### Slice 3.1: Gates and fixes
- Files owned: any file above that a gate points at.
- Build: run G1 to G10; fix only what fails. Reviewer checks the acceptance table, privacy in every new aggregate (they all read from `rr`), `e` handling, `esc()` on every new page value, region discipline (G10), and that `history`, `setupState`, `VERSION`, CSS and Costs & teams are untouched.
- Done when: all gates green, reviewer sign-off, PR lists D1 to D4 as run or "not yet run, needs Docker".

## Risks and things out of scope

Risks:
- **The SQL never runs here.** Window functions over grouped rows, the `prefs` guard and the `||` merge on `big` are only proven by D3. Mitigation: the reviewer reads every SQL line; owner runs D1 to D3 before merge.
- **Merge conflicts with parallel tickets.** `index.ts` (viewer branch and switch, two lines next to `history`), `index.html` (the Conversations region; #11 and #12 work above it) and README/GLOSSARY. Kept to additive edits in owned regions; #10 owns `history()` and `VERSION`, which this plan does not touch.
- **Prefs are one shared blob replaced whole.** Two admins saving prefs at once can overwrite each other's change (pre-existing behaviour, also true for the Suggestion thresholds). Acceptable.
- **#8 hide-names will replace Project and Machine names for viewers.** The filter sends the name as stored; #8 must keep a usable key (or turn the filter off for hidden names). Noted for #8's planner.
- **Deploy skew.** New database with old function: viewers still get no emails (D6 A). Old database with new function: page shows the "database report is older" note in the section. Old function with new page: the filter shows "redeploy". No breakage.
- **Row-level model filter** can surprise: a Conversation filtered to Opus shows only its Opus tokens; the banner says so.
- **Total tokens are dominated by cache reads**, so the Model mix may look different from output-heavy intuition; tooltips show output too, and #7 may switch to Weighted tokens.

Out of scope: listed under the mission. Also: any deploy, any SQL against the hosted database, CSV of breakdowns (#9), findings text (#9).

This is about 1 to 1.5 days of build work; the plan does not stretch it.
