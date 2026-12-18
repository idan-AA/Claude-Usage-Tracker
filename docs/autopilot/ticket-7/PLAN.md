# Ticket #7 plan: Weighted tokens, estimated Points and coverage (spec #1)
Approved: 2026-12-17 by owner (run-autopilot, non-interactive)
Prices re-checked by the manager against the live pricing page on 2026-12-17: every price and derived weight above matches.

## Mission and goal of this cycle

Spec #1 wants Insights to show what uses the Limits so usage can be cut. Ticket #2 built the Conversation tables, ingest and the top Conversations table; ticket #6 (branch `autopilot/ticket-6-breakdowns`, PR #25, commit 6ba3861, which this branch starts from) added usage by Project, Model mix, usage by Machine, the large-context list and the click-to-narrow filter, all computed in `claude_usage_conversations_report` (result v2).

This ticket (#7) adds, inside the same "Where can usage be cut?" section:
- **Weighted tokens** for every Conversation (and every Project, model and Machine group): each token kind (fresh input, cache write, cache read, output) times a weight for its kind and model, from ONE table of weights derived from the public API price ratios, with a stated default for unknown models.
- **Estimated weekly Points** per Conversation: the Account's weekly Points measured while its Machines were reporting, times the Conversation's share of the Account's Weighted tokens in the range.
- **Coverage per Account**: how much of the Account's measured weekly Points (and Active time) had Conversation reports. Points from Active time without reports are NOT spread over the reported Conversations; the page says the picture is partial.
- The top table can be ranked by Weighted tokens (default) or total tokens, and shows estimated Points; both figures are labelled as estimates with a short reason everywhere they show.

Everything is computed in the database, inside `claude_usage_conversations_report` (same signature, result v3), plus one new read-only SQL function holding the weights. The edge function is NOT edited.

Out of scope (later tickets, do not build): Machines list and rename, Reporter key UI, hide-names (#8); findings, Suggestions text and CSV (#9); Working hours Blocked (#10); Capacity per provider (#11); forecast (#12); sub-agent split UI (#5). Model mix keeps measuring total tokens this ticket (D10).

Interfaces later tickets will use (documented here, built now): #9 CSV and findings read `wt`, `ep` on `top`, `big`, `projects`, `models`, `machines`, and the `cov` array (a finding like "Account X: partial picture, 7 of 11 weekly Points had no reports"); #8 hide-names does not touch any field added here.

Parallel work: #10 (PR #23) edits `claude_usage_report`, `history()`-adjacent page parts, `tests/endpoint/helpers.ts` (adds `seedSnapshots`) and Costs & teams; #11 (PR #15) and #12 (PR #22) edit page tiles and account cards. This plan:
- SQL: adds one new function `claude_usage_weights()` directly above the comment block of `claude_usage_conversations_report`, and edits only that comment block and that function body. `claude_usage_report` is NOT edited (its point and Active time rules are mirrored, read-only, see D5), the tables, `claude_usage_ingest` and the cron block are not touched.
- Function: `supabase/functions/claude-usage/index.ts` is NOT edited (`history()` and `conversations()` already pass the right window and get v3 for free; no new field needs stripping).
- Page: only the Conversations region (from `/* Conversations: "Where can usage be cut?" */` up to, not including, `function accountsHtml(c)`) plus one new click listener placed directly after #6's `$("insBody").addEventListener("change", ...)` block (the one for `[data-conv-ctx]`).
- Tests: a new file `tests/endpoint/weighted_test.ts` with its own local snapshot seeding (it does NOT import #10's `seedSnapshots` and does NOT edit `helpers.ts`).
- README and GLOSSARY: small additive edits.

Environment: no Docker, no Supabase CLI, no psql, no Deno binary; `npx -y deno@2.1.4` works (baseline G1 checked green at 6ba3861 by the planner on 2026-12-17). The SQL and the endpoint tests cannot run here. The machine is short on memory: at most one deno process at a time (see each slice for who may run G1).

## Weights (source, date, derivation)

Source: Anthropic's public pricing page https://platform.claude.com/docs/en/about-claude/pricing , read on 2026-12-17 (model IDs from https://platform.claude.com/docs/en/about-claude/models/overview , same date). Prices in USD per million tokens:

| Model | Input | 5m cache write | 1h cache write | Cache read | Output |
|---|---|---|---|---|---|
| Fable 5.2 (and Mythos 5.2) | 8 | 10 | 16 | 0.20 | 40 |
| Fable 5.1 (and Mythos 5.1) | 10 | 12.50 | 20 | 0.25 | 50 |
| Fable 5 (and Mythos 5) | 10 | 12.50 | 20 | 1 | 50 |
| Opus 5.5 | 4 | 5 | 8 | 0.20 | 20 |
| Opus 5, 4.8, 4.7, 4.6, 4.5 | 5 | 6.25 | 10 | 0.50 | 25 |
| Opus 4.1, Opus 4 | 15 | 18.75 | 30 | 1.50 | 75 |
| Sonnet 5.5 | 2 | 2.50 | 4 | 0.10 | 10 |
| Sonnet 5 | 2 | 2.50 | 4 | 0.20 | 10 |
| Sonnet 4.6, 4.5, 4 | 3 | 3.75 | 6 | 0.30 | 15 |
| Haiku 5.5 (prompts up to 100K tokens) | 0.10 | 0.125 | 0.20 | 0.01 | 0.50 |
| Haiku 5.5 (prompts over 100K tokens) | 0.50 | 0.625 | 1 | 0.05 | 2.50 |
| Haiku 4.5 | 1 | 1.25 | 2 | 0.10 | 5 |

Unit (D2): **1 Weighted token = 1 fresh input token on Claude Opus 5.5 ($4 per million)**. Weight = price / 4. Cache writes use the 5-minute price (D3). Haiku 5.5 uses the up-to-100K prices (D4).

The ONE table (rows are tried in `ord` order against the lower-cased model name; the first regular expression that matches wins; the last row matches everything and is the stated default):

| ord | pattern (Postgres regex on lower(model)) | label | input | cache write | cache read | output |
|---|---|---|---|---|---|---|
| 10 | `(fable\|mythos)-5-2` | Fable 5.2 | 2 | 2.5 | 0.05 | 10 |
| 20 | `(fable\|mythos)-5-1` | Fable 5.1 | 2.5 | 3.125 | 0.0625 | 12.5 |
| 30 | `(fable\|mythos)-5` | Fable 5 | 2.5 | 3.125 | 0.25 | 12.5 |
| 40 | `opus-5-5` | Opus 5.5 | 1 | 1.25 | 0.05 | 5 |
| 50 | `opus-(5\|4-[5-8])` | Opus 4.5 to 5 | 1.25 | 1.5625 | 0.125 | 6.25 |
| 60 | `opus-4` | Opus 4 and 4.1 | 3.75 | 4.6875 | 0.375 | 18.75 |
| 70 | `sonnet-5-5` | Sonnet 5.5 | 0.5 | 0.625 | 0.025 | 2.5 |
| 80 | `sonnet-5` | Sonnet 5 | 0.5 | 0.625 | 0.05 | 2.5 |
| 90 | `sonnet-4` | Sonnet 4 to 4.6 | 0.75 | 0.9375 | 0.075 | 3.75 |
| 100 | `haiku-5-5` | Haiku 5.5 | 0.025 | 0.03125 | 0.0025 | 0.125 |
| 110 | `haiku-4-5` | Haiku 4.5 | 0.25 | 0.3125 | 0.025 | 1.25 |
| 120 | `fable\|mythos` | Other Fable | 2 | 2.5 | 0.05 | 10 |
| 130 | `opus` | Other Opus | 1 | 1.25 | 0.05 | 5 |
| 140 | `sonnet` | Other Sonnet | 0.5 | 0.625 | 0.025 | 2.5 |
| 150 | `haiku` | Other Haiku | 0.25 | 0.3125 | 0.025 | 1.25 |
| 999 | `` (empty: matches every name) | Any other model (default) | 1 | 1.25 | 0.05 | 5 |

Checked by hand: `claude-opus-4-5-20251101` hits 50 (not 60); `claude-opus-4-20250514` and `claude-opus-4-1-20250805` hit 60; `claude-sonnet-4-5-20250929` hits 90; `claude-fable-5-2` hits 10; `claude-haiku-4-5-20251001` hits 110; `<synthetic>` hits 999. Family fallbacks (120 to 150) use the newest model of that family on the page (Haiku: 4.5, the dearer of the two current ones). Retired Claude 3 models fall to the family fallbacks; they are no longer used by Claude Code.

## Done test for the cycle

Diff base for every gate: `origin/autopilot/ticket-6-breakdowns` (currently 6ba3861, the same commit as this branch's start). Run from the worktree root in Git Bash.

Runs here:
- G1 Type check, exit 0: `npx -y deno@2.1.4 check supabase/functions/claude-usage/index.ts tests/endpoint/helpers.ts tests/endpoint/claude_usage_test.ts tests/endpoint/breakdowns_test.ts tests/endpoint/weighted_test.ts` (before Wave 2 exists, drop the last file).
- G2 No destructive SQL added: `git diff origin/autopilot/ticket-6-breakdowns -- supabase/migrations/202612030001_schema.sql | grep -E '^\+' | grep -inE '\b(drop|delete|truncate)\b'` prints nothing.
- G3 Cron still last: `tail -n 16 supabase/migrations/202612030001_schema.sql | grep -c "cron.schedule"` prints 1, and `grep -n "create or replace function public.claude_usage_weights()" supabase/migrations/202612030001_schema.sql` prints a line number smaller than `grep -n "select cron.schedule(" ...`'s.
- G4 Signature unchanged: `grep -c "create or replace function public.claude_usage_conversations_report(" supabase/migrations/202612030001_schema.sql` prints 1, the next line still reads exactly `  p_since timestamptz, p_until timestamptz, p_tz text default 'UTC', p_personal boolean default false, p_opts jsonb default '{}'::jsonb`; the revoke and grant lines for `(timestamptz, timestamptz, text, boolean, jsonb)` are unchanged; `grep -c "revoke all on function public.claude_usage_weights() from public, anon, authenticated;"` prints 1 and `grep -c "grant execute on function public.claude_usage_weights() to service_role;"` prints 1.
- G5 Page script parses: `node -e "const fs=require('fs');const s=fs.readFileSync('netlify-deploy/index.html','utf8');const m=s.match(/<script>([\s\S]*?)<\/script>/);fs.writeFileSync(process.argv[1],m[1])" "$TEMP/page-check.js" && node --check "$TEMP/page-check.js"` exits 0.
- G6 No em or en dashes added: `git diff origin/autopilot/ticket-6-breakdowns | grep -E '^\+' | LC_ALL=C.UTF-8 grep -nP '[\x{2013}\x{2014}]'` prints nothing.
- G7 "session" in added lines only means the Session limit: `git diff origin/autopilot/ticket-6-breakdowns | grep -E '^\+' | grep -in session` (reviewer reads it; expected empty).
- G8 Only owned files changed: `git diff origin/autopilot/ticket-6-breakdowns --stat` lists only `supabase/migrations/202612030001_schema.sql`, `netlify-deploy/index.html`, `tests/endpoint/weighted_test.ts`, `README.md`, `GLOSSARY.md` (plus `docs/autopilot/ticket-7/*`). In particular `supabase/functions/claude-usage/index.ts` and `tests/endpoint/helpers.ts` are unchanged.
- G9 Page render harness (Slice 1.2 writes it in the scratchpad, never committed; reviewer reruns it): exit 0 with the cases listed in Slice 1.2.
- G10 Region check: `git diff origin/autopilot/ticket-6-breakdowns -U0 -- netlify-deploy/index.html | grep -E '^@@'` shows hunks only inside the Conversations region and directly after the `[data-conv-ctx]` change listener; `git diff origin/autopilot/ticket-6-breakdowns -U0 -- supabase/migrations/202612030001_schema.sql | grep -E '^@@'` shows hunks only between the `claude_usage_ingest` grant line and the `claude_usage_conversations_report` revoke line (reviewer reads the line numbers).
- G11 Hand arithmetic mirror: the manager runs a throwaway Node script (scratchpad) that recomputes every expected number of Slice 2.1 from the seed table with the weights above and the coverage rule of D7, and gets exactly the literals listed there.

Needs Docker (owner, before merge), exactly as README "Running the tests":
- D1 `supabase start`; D2 `supabase functions serve claude-usage --no-verify-jwt`; D3 `npx -y deno@2.1.4 test --allow-net --allow-env --allow-read tests/endpoint/`: every test in all three files passes; D4 by hand: the page against the local stack as owner, admin and viewer.

Acceptance criteria of #7 mapped to slices and tests:

| # | Acceptance criterion | Built in | Proven by |
|---|---|---|---|
| 1 | Weighted tokens from one table of weights (per kind and model), unknown models fall back to a stated default | 1.1 | W1, W2 |
| 2 | Estimated weekly Points = Account's measured weekly Points in the range times the Conversation's share of the Account's reported Weighted tokens in the range | 1.1 | W3, W4, W7 |
| 3 | Both figures labelled as estimates wherever shown, with a short reason | 1.2 | G9 (strings); D4 |
| 4 | Top table sortable by Weighted tokens and shows estimated Points | 1.1, 1.2 | W8, G9; D4 |
| 5 | Coverage per Account shown; partial picture said; uncovered Points not spread | 1.1, 1.2 | W4, W5, G9 |
| 6 | Unmatched rows show Weighted tokens but no estimated Points | 1.1, 1.2 | W6, G9 |
| 7 | Endpoint tests with seeded Limit snapshots and reports, including a partly covered Account | 2.1 | W1 to W10 (D3) |

## Decisions (owner signs off every row)

| # | Question | Options (recommended first) | Who decides | Sign-off |
|---|---|---|---|---|
| D1 | Where the one table of weights lives | A) A read-only SQL function `public.claude_usage_weights()` in the database script that returns the table above from a `values` list. The report joins it, so the sums and shares are computed in SQL. It also returns the table to the page (`wts`) for the explanation tooltip, so there is no second copy. A correction means editing the `values` in the script and running it again (safe to re-run). B) A real table seeded with `on conflict do nothing`, corrected with an SQL `update`. Re-running the script would never bring a corrected default back, and the "one place" would then be the live database, not the repository. C) Constants in the edge function. That does not work because the aggregation and shares happen in SQL. | Owner | Manager default (A), owner to confirm in PR |
| D2 | Unit and price source | A) 1 Weighted token = 1 fresh input token on Claude Opus 5.5. Weights = public API prices from platform.claude.com/docs/en/about-claude/pricing, read on 2026-12-17 (table above). The URL and date go in the SQL comment and the README. B) The same, but the unit is Sonnet. | Owner | Manager default (A), owner to confirm in PR |
| D3 | Which cache-write price | A) The 5-minute price (1.25x input). It is the standard cache write, and the Reporter's `cache_write` does not say which kind it was. If Claude Code mostly writes the 1-hour cache, cache writes are under-weighted by a factor of 1.6. Cache writes are a small share of Weighted tokens, so the error is small. B) The 1-hour price (2x input). C) The average of the two. | Owner | Manager default (A), owner to confirm in PR |
| D4 | Haiku 5.5 price tier | A) The up-to-100K-prompt prices, because rows are summed per day and the prompt size of each request is lost. B) The over-100K prices. | Owner | Manager default (A), owner to confirm in PR |
| D5 | Where the measured Points come from and where the multiplication happens | A) Inside `claude_usage_conversations_report`. It reads the Limit snapshots itself for the same `p_since` and `p_until` that `history()` passes to `claude_usage_report`, and mirrors that report's rules for weekly Points and Active time exactly (rules copied, `claude_usage_report` not edited, so #10 does not collide). A test (W3, W4) asserts that this report's `cov.w` and `cov.act` equal `claude_usage_report`'s `totals.w` and `totals.act` for the same Accounts. B) The page multiplies `report.totals.w` by the share. It is simpler, but it cannot tell covered from uncovered Points, because that needs snapshot-level times. | Owner | Manager default (A), owner to confirm in PR |
| D6 | Share denominator when a filter (`pr`, `mc`, `models`) is on | A) The Account's WHOLE visible Weighted tokens in the range, with no row filters (visibility rules still apply). A filtered row's estimate is then the estimate of that part of the Conversation, and estimates never grow when a filter narrows the table. `cov` is never filtered. B) The share of the filtered subset, which would hand all of the Account's Points to whatever is in view. | Planner recommends | Manager default (A), owner to confirm in PR |
| D7 | What coverage means, and what is left out | A) The unit is one Limit snapshot interval with Active time. That is a snapshot of the Account where Session or Weekly Points rose. Its span is the minutes since the previous snapshot, capped at 10, exactly as `claude_usage_report` counts Active time. The interval runs from t minus span to t. It is covered when a visible Conversation row of that Account has `first_at <= t` and `last_at + 10 minutes >= t - span`. The 10 minutes allow for the provider reporting usage a little late. Covered weekly Points = the weekly Points of the covered intervals. Coverage % = covered Points / measured Points. Estimated Points = covered Points x share, so uncovered Points are never spread. Active time covered is shown next to it. B) Coverage by Active time minutes only, with estimated Points = all measured Points x share. That breaks the acceptance criterion. | Owner | Manager default (A), owner to confirm in PR |
| D8 | When the page says "Partial picture" | A) When covered Points are under 95% of measured Points (the exact % is always shown). B) Under 100%. One request near a boundary would flag every Account. | Planner recommends | Manager default (A), owner to confirm in PR |
| D9 | Ranking of the top table | A) The SQL returns, per Account, the union of its top 25 by total tokens and its top 25 by Weighted tokens, so at most 50 rows. The page sorts on the client by the chosen column. The default is Weighted tokens; clicking the "Total" or "Weighted tokens" column title switches. Each order is then correct across all Accounts in view, and the switch needs no new request, no new parameter and no `history()` change. B) A new `p_opts.sort` parameter and a new request per switch. C) A client sort of today's top 25 by total, which can miss the biggest Weighted Conversation. | Owner | Manager default (A), owner to confirm in PR |
| D10 | Breakdowns and Model mix | A) The Project and Machine tables gain "Weighted tokens" and "Est. Points" columns. Their rows and share bars follow Weighted tokens (the SQL cap of 100 per Account is ranked by Weighted tokens too). The Model mix keeps measuring total tokens this ticket (it is a token mix; #6 D7), and each family's tooltip adds its Weighted tokens. B) Also switch the Model mix to Weighted tokens. C) Top table only (meets the ticket, but the Project table would rank differently from the top table). | Owner | Manager default (A), owner to confirm in PR |
| D11 | Unmatched rows (no Account) | A) They get `wt`, `ep` null, no `cov` entry. The page shows "No Account" in the Est. Points cell with a tooltip. (Spec.) | Owner | Signed in grilling 2026-12-17 |
| D12 | Privacy of the new figures | A) Coverage lists only Claude Accounts this key may see. Non-owners never see a personal Account, an Account sharing an email with a personal one, or unmatched rows. Snapshots are filtered by `claude_usage_history.personal` as in `claude_usage_report`. Shares only use visible rows, so for non-owners everything behaves as if hidden rows did not exist. Viewers get `wt`, `ep` and `cov`, because Points and Weighted tokens are not costs (spec story 19). B) Hide `ep` and `cov` from viewers. | Owner (privacy) | Manager default (A), owner to confirm in PR |
| D13 | Function `VERSION` and setup check | A) No bump, and the edge function is not edited. The page detects an older database by `conversations.v < 3` and shows an admin-only note in the section. The existing banner needs no change, because no new table is needed. B) Bump to 6 (collides with #10 and others). | Planner recommends | Manager default (A), owner to confirm in PR |
| D14 | Default weights for an unknown model | A) The reference model's weights (Opus 5.5: 1, 1.25, 0.05, 5), stated in the table as "Any other model (default)" and in the README. B) The dearest model's weights (Fable 5.1). | Owner | Manager default (A), owner to confirm in PR |
| D15 | Number formats | A) `wt` is sent as a whole number (rounded). `ep`, `cov.w` and `cov.wc` have 2 decimals; `cov.act` and `cov.actc` are whole minutes (as `claude_usage_report`). The page shows Points with 1 decimal ("<0.1" for tiny non-zero values) and the exact value in the tooltip. | Planner recommends | Manager default (A), owner to confirm in PR |
| D16 | An Account with reports but no measured Points in the range | A) `ep` = 0 for its Conversations. Coverage says "No weekly Points measured in this range." (for example the Account is not tracked yet, or the range is before Dec 11). | Planner recommends | Manager default (A), owner to confirm in PR |
| S1 | Spec decisions carried over unchanged: aggregation in the database; email match at read time; personal and unmatched rows owner-only and absent from every total, share and coverage for other roles; viewers get no cost fields and no emails; Weighted tokens and estimated Points are estimates because the provider does not publish the conversion; glossary words (Conversation, Account, Points, Weighted tokens, Active time; "session" only for the Session limit). | As listed | Owner | Signed in grilling 2026-12-17 |

## Waves

Shared interfaces used by more than one slice. Builders copy these exactly.

**I-13. SQL function `public.claude_usage_weights()`.**
```sql
create or replace function public.claude_usage_weights()
returns table (ord int, pat text, l text, w_in numeric, w_cw numeric, w_cr numeric, w_out numeric)
language sql immutable
set search_path = public
as $fn$
  select * from (values
    (10, '(fable|mythos)-5-2', 'Fable 5.2', 2::numeric, 2.5::numeric, 0.05::numeric, 10::numeric),
    ...every row of the weights table above, in ord order...
    (999, '', 'Any other model (default)', 1, 1.25, 0.05, 5)
  ) v(ord, pat, l, w_in, w_cw, w_cr, w_out)
$fn$;
revoke all on function public.claude_usage_weights() from public, anon, authenticated;
grant execute on function public.claude_usage_weights() to service_role;
```

**I-14. SQL result of `claude_usage_conversations_report` becomes version 3.** Signature unchanged. Every v2 key keeps its meaning, except:
- `v` is 3.
- `top`: rows are the union, per Account (null for unmatched), of the top `lim` by `tot` and the top `lim` by `wt` (D9). Sorted by `wt` desc, `tot` desc, `start`, `c`. Each row (and each `big` row) gains `wt` (whole number) and `ep` (2 decimals, or null when `a` is null).
- `projects`, `models`, `machines`: each entry gains `wt` and `ep` (same rules). `projects` and `machines` are capped at 100 per Account ranked by `wt` desc, `tot` desc, name. All three are ordered by `wt` desc, `tot` desc, name.
- New `cov`: `[ { "a": "uuid", "w": 11.00, "wc": 4.00, "act": 20, "actc": 5, "wt": 1000 } ]`. One entry per visible Claude Account with `w > 0` or `act > 0` or `wt > 0`. Never a null `a`. Never filtered by `pr`, `mc`, `models`. Ordered by `w` desc, `a`.
- New `wts`: `[ { "l": "Fable 5.2", "in": 2, "cw": 2.5, "cr": 0.05, "out": 10 }, ... ]` in `ord` order (the last one is the default).
- Arrays are `[]` when empty, never null.

Definitions (D5, D6, D7):
- Row weighted tokens `wtk` = `input_tokens*w_in + cache_write_tokens*w_cw + cache_read_tokens*w_cr + output_tokens*w_out`, with the weights of the first `claude_usage_weights()` row (by `ord`) whose `pat` matches `lower(model)`.
- Account weighted total `awt` = the sum of `wtk` over the Account's visible rows in the range, WITHOUT row filters.
- `ep` of a Conversation or group = `round(cov.wc * wt / awt, 2)` when `a` is not null and `awt > 0`, else null.

**I-15. Page state.** `INS.convSort` (set dynamically, the `INS` declaration is not edited) is `undefined`, `"wt"` or `"tot"`. Undefined means `"wt"`. It is kept across reloads and range changes. Sort buttons carry `data-conv-sort="wt"` or `data-conv-sort="tot"`.

---

### Wave 1: database and page (parallel: yes)

#### Slice 1.1: Weights function and report v3
- Files owned: `supabase/migrations/202612030001_schema.sql`, only: a new block inserted directly after the line `grant execute on function public.claude_usage_ingest(jsonb) to service_role;` (and its blank line), plus the comment block above `claude_usage_conversations_report` and that function's body (currently lines 447 to 633). Nothing else.
- Build:
  1. New block: a comment, then the function I-13 with every row of the weights table, then the revoke and grant lines. Comment text (one-line-per-fact style, no dashes):
     ```
     -- ---------------------------------------------------------------------------
     -- Weights for Weighted tokens: one row per model pattern, tried in ord order against the
     -- lower-cased model name; the first match wins and the last row (empty pattern) is the
     -- default for any other model. Unit: 1 = one fresh input token on Claude Opus 5.5.
     -- Each weight is the public API price divided by Opus 5.5's input price ($4 per million),
     -- from https://platform.claude.com/docs/en/about-claude/pricing as read on 2026-12-17.
     -- Cache writes use the 5-minute cache write price; Haiku 5.5 uses its prices for prompts
     -- up to 100K tokens. An estimate: the provider does not publish how tokens count against
     -- the Limits. To correct a weight, edit this list and run the script again.
     ```
     Number literals: cast the first row's numbers to `numeric` (as in I-13) so the column types are numeric. `pat` values are written as SQL string literals exactly as in the table, for example `'(fable|mythos)-5-2'` and `'opus-(5|4-[5-8])'`, and `''` for 999.
  2. Comment block above the report: change `v  result version, 2` to `3`, and add one line per new key or field in the existing style:
     - `wt`: Weighted tokens (see claude_usage_weights), on top, big, projects, models and machines.
     - `ep`: estimated weekly Points = the Account's covered weekly Points times wt over the Account's Weighted tokens in the range (no row filters); null for unmatched rows.
     - `top`: per Account, the union of the top N by tot and the top N by wt.
     - `cov`: per visible Claude Account, `w` weekly Points measured in the range, `wc` the part during Active time with Conversation reports, `act`/`actc` Active time minutes and the covered part, `wt` Weighted tokens. Weekly Points and Active time follow claude_usage_report exactly. A snapshot interval is covered when a visible report row of the Account has first_at <= t and last_at + 10 minutes >= t minus the interval's span. Never filtered by pr, mc or models.
     - `wts`: the weights used.
  3. Keep the function header lines exactly (G4).
  4. CTE changes, in this order, keeping every CTE not named here unchanged:
     - After `thr`, add `wtab as (select ord, pat, l, w_in, w_cw, w_cr, w_out from public.claude_usage_weights())`.
     - Rename today's `rr` to `rv`. Remove from it the `cross join f` and the three filter conditions (`f.pr`, `f.mc`, `f.ms`). Keep the range and visibility conditions and the index comment.
     - `wm`: `select x.model, w.w_in, w.w_cw, w.w_cr, w.w_out from (select distinct model from rv) x cross join lateral (select t.w_in, t.w_cw, t.w_cr, t.w_out from wtab t where lower(x.model) ~ t.pat order by t.ord limit 1) w`.
     - `rw`: `select rv.*, rv.input_tokens * wm.w_in + rv.cache_write_tokens * wm.w_cw + rv.cache_read_tokens * wm.w_cr + rv.output_tokens * wm.w_out as wtk from rv join wm on wm.model = rv.model`.
     - New `rr` (same name and columns as before, plus `wtk`): `select rw.* from rw cross join f where (f.pr is null or rw.project = f.pr) and (f.mc is null or rw.machine = f.mc) and (f.ms is null or rw.model = any(f.ms))`.
     - `acw`: `select aid as a, sum(wtk) as wt from rw where aid is not null group by aid`.
     - `cacc` (Accounts whose coverage this key may see): `select a.id as a from public.claude_usage_accounts a left join priv on priv.em = lower(a.account_email) where a.provider = 'claude' and (p_personal or (not a.personal and not coalesce(priv.pers, false)))`.
     - `hm`, `hd`, `hdd`: copies of `claude_usage_report`'s `m`, `d`, `dd`, keeping only the columns needed (`a`, `t`, `k`, `kind`, `p`, `r` and the lags of `t`, `p`, `r`). Same `where` as `m` (`taken_at >= p_since - interval '2 days' and taken_at < p_until`, `(p_personal or not h.personal)`, the surface `of_limit` rule) plus `and h.account_id in (select a from cacc)`. The `dp` expression and `where t >= p_since` in `hdd` are copied exactly from `dd`.
     - `hs`: `select a, t, coalesce(sum(dp) filter (where kind = 'weekly'), 0) as w, coalesce(sum(dp) filter (where kind in ('session', 'weekly')), 0) > 0 as active from hdd group by a, t`.
     - `hsp`: `select hs.*, least(coalesce(extract(epoch from (t - lag(t) over (partition by a order by t))) / 60, 5), 10)::float8 as span from hs` (the lag runs over ALL `hs` rows, active or not, exactly like `span_prev` in `claude_usage_report`).
     - `ev`: `select a, t as at, 1 as typ, w, span, null::timestamptz as re from hsp where active union all select aid, first_at, 0, null::numeric, null::float8, last_at + interval '10 minutes' from rw where aid is not null`.
     - `sw`: `select ev.*, max(re) over (partition by a order by at, typ rows between unbounded preceding and current row) as reach from ev`. Rows (`typ` 0) sort before a snapshot at the same instant, so a row starting exactly at `t` counts.
     - `cv`: `select a, sum(span) as act, coalesce(sum(w) filter (where reach >= at - span * interval '1 minute'), 0) as wc, coalesce(sum(span) filter (where reach >= at - span * interval '1 minute'), 0) as actc from sw where typ = 1 group by a`.
     - `hw`: `select a, sum(w) as w from hs group by a`.
     - `cov`: `select c.a, coalesce(hw.w, 0) as w, coalesce(cv.wc, 0) as wc, coalesce(cv.act, 0) as act, coalesce(cv.actc, 0) as actc, coalesce(acw.wt, 0) as wt from cacc c left join hw on hw.a = c.a left join cv on cv.a = c.a left join acw on acw.a = c.a where coalesce(hw.w, 0) > 0 or coalesce(cv.act, 0) > 0 or coalesce(acw.wt, 0) > 0`.
     - `est`: `select a, wt as awt, wc from cov where wt > 0`.
     - `conv`: add `sum(wtk) as wt`.
     - `cme` (new, after `cm`): `select cm.*, case when est.awt > 0 then round(est.wc * cm.wt / est.awt, 2) end as ep from cm left join est on est.a = cm.a`.
     - `ranked`: built from `cme` and adds `row_number() over (partition by a order by wt desc, tot desc, st, c) as rnw` next to `rn`.
     - `bg`: built from `cme` instead of `cm`.
     - `prj`, `mdl`, `mch`: add `sum(wtk) as wt`. In `prj` and `mch`, change the `row_number()` order to `sum(wtk) desc, sum(tk) desc, project` (and `machine`). Wrap each with the same `ep` join as `cme` (for example `prj2 as (select prj.*, case when est.awt > 0 then round(est.wc * prj.wt / est.awt, 2) end as ep from prj left join est on est.a = prj.a)`). In the output, read from the wrapped CTEs.
  5. Output object:
     - `'v', 3`.
     - `top`: add `'wt', round(wt), 'ep', ep`. Filter `where rn <= (select n from lim) or rnw <= (select n from lim)`. Aggregate `order by wt desc, tot desc, st, c`.
     - `big`: add `'wt', round(wt), 'ep', ep` (keep the `e` merge only under `p_personal`).
     - `projects`, `models`, `machines`: add `'wt', round(wt), 'ep', ep`. Order by `wt desc, tot desc, <name>`.
     - `'cov', (select coalesce(jsonb_agg(jsonb_build_object('a', a, 'w', round(w, 2), 'wc', round(wc, 2), 'act', round(act), 'actc', round(actc), 'wt', round(wt)) order by w desc, a), '[]'::jsonb) from cov)`.
     - `'wts', (select coalesce(jsonb_agg(jsonb_build_object('l', l, 'in', w_in, 'cw', w_cw, 'cr', w_cr, 'out', w_out) order by ord), '[]'::jsonb) from wtab)`.
     - `counts`, `any`, `big_ctx`, `bigc`, `since`, `until`, `tz` unchanged (`counts` and `bigc` still read the filtered `conv` and `bg`).
  6. Leave the revoke and grant lines of the report unchanged.
- Interfaces: I-13, I-14. `history()` and `conversations()` call the report exactly as today and get v3.
- Edge cases: no `drop`, `delete`, `truncate` (G2). The function returns a table type, so never change its column list (a later change would need a drop). Re-running `create or replace` with the same columns is safe. `p_opts.models` filters only `rr` (never `rw`, `acw`, `cov`). An unmatched row (`aid` null) never enters `ev`, `acw`, `cov` or `est`. Its `ep` is null by the left join. A Codex Account is never in `cacc`, and a removed Account (history only) is never in `cacc`. An Account with snapshots but no reports gets a `cov` entry with `wt` 0 and no `est` entry. An Account with reports but no snapshots gets `w` 0 and `ep` 0. Division only happens under `est.awt > 0`. A meter with `percent` null gives `dp` null (ignored by `sum`). Reserved words `in`/`out` stay JSON keys only (CTE columns are `inp`/`outp`/`w_in`/`w_out`). `jsonb_build_object` stays under 100 arguments (top: 46). Keep `select c.*` in `rv`, because `rw.*` and `rr.*` carry every column the later CTEs use.
- Skills to read: `query-efficiency` (one sort for coverage, no per-row subquery over the history table), `security-rls-permissions` (visibility before every aggregate; new function revoked from public roles), `database-write-safety` (re-runnable script; this slice runs no SQL).
- Done when: G2, G3, G4 pass. A reviewer reading the function finds every Conversation figure reading from `rr` or `cme` (filtered) and every share, `cov` and `est` reading from `rw` (unfiltered), `'v', 3`, and `e` on `big` only under `p_personal`. Do not run deno.

#### Slice 1.2: Page: Weighted tokens, estimated Points, sorting and coverage
- Files owned: `netlify-deploy/index.html`, only: the region from `/* Conversations: "Where can usage be cut?" */` up to, not including, `function accountsHtml(c)`, plus one new click listener inserted directly after the existing `$("insBody").addEventListener("change", async (ev) => { ... [data-conv-ctx] ... });` block and before `/* tooltip for anything with data-tip */`. Nothing else: no CSS, no `INS` declaration, no `renderIns`, `loadIns`, Costs & teams or CSV.
- Build:
  1. Helpers in the region (names start with `conv`):
     - `const CONV_EST = "An estimate: the provider does not publish how it converts tokens to Limit percent.";`
     - `function convW(C)`: `!!C && C.v >= 3`.
     - `function convPts(n)`: `n == null` gives `""`. `0` gives `"0"`. Values above 0 and under 0.05 give `"<0.1"`. Otherwise `String(r1(Number(n)))`.
     - `function convCov(C)`: returns a `Map` from Account id to its `cov` entry (`C.cov || []`).
     - `function convWtsTip(C)`: `"Weighted tokens: each token kind and model weighed by the ratios of the public API prices; 1 = one fresh input token on Opus 5.5. " + CONV_EST + "\n"` + one line per `C.wts` entry: `l + ": input " + in + ", cache write " + cw + ", cache read " + cr + ", output " + out`.
     - `const CONV_EP_TIP = "Estimated weekly Points: the Account's weekly Points measured while its Machines were reporting, times this item's share of the Account's Weighted tokens in the range. Points from Active time without reports are left out. " + CONV_EST;`
     - `function convEpCell(r, cov)`: when `!r.a` return `'<td class="r" data-tip="Not connected to an Account, so there are no Points to share.">No Account</td>'`. Otherwise, with `c = cov.get(r.a)`, return a `td.r` showing `convPts(r.ep)`. Its `data-tip` reads: `"Estimate: " + Number(r.ep || 0).toFixed(2) + " weekly Points."` + (when `c && c.wt > 0`: `" " + Math.round(r.wt / c.wt * 100) + "% of the Account's Weighted tokens, times " + r1(c.wc) + " covered weekly Points"` + (when `c.wc < c.w`: `" (of " + r1(c.w) + " measured; the rest had no reports)"`) + `"."`) + `"\n" + CONV_EST`. Every value goes through `esc()`.
     - `convAgg(list, keyOf, labelOf, by)`: also sums `wt`. For `ep`, it starts at `null` and adds `Number(r.ep)` only when `r.ep != null`. It sorts by `by` (`"wt"` or `"tot"`; default `"tot"`, so the Model mix is unchanged), then `tot`, then `key`.
  2. Head and row:
     - Replace `CONV_HEAD` with `function convHead(C, sortable)`. With `!convW(C)` it returns today's head exactly. Otherwise it returns today's head with "Total" and two new columns at the end: `Weighted tokens` (`th.r`, `data-tip` = `convWtsTip(C)`) and `Est. Points` (`th.r`, `data-tip` = `CONV_EP_TIP`). When `sortable`, the "Total" and "Weighted tokens" titles are `<button type="button" class="acct-link" data-conv-sort="tot|wt">`. Their `th` gets `aria-sort="descending"` for the active key (I-15) and `aria-sort="none"` for the other, and the active button is underlined (inline style, like `convBtn`). The large-context list uses `sortable` false.
     - `convRowHtml(r, accs, C, cov)`: today's cells, then, when `convW(C)`: `convNum(r.wt)` and `convEpCell(r, cov)`.
  3. `convHtml(d)`:
     - The early returns for `C === undefined`, `C === null` and `!C.any`, the stale-filter drop and the filter note stay exactly as they are.
     - `const W = convW(C)` (for the filtered table use `convW(src)`; both come from the same database). `const sk = W ? (INS.convSort === "tot" ? "tot" : "wt") : "tot"`.
     - Top rows: `rows` filtered by `keep` as today, then sorted by `Number(y[sk]) - Number(x[sk])`, then `start` ascending, then `c`, then the first 20. The table uses `convHead(src, true)` and `convRowHtml(r, accs, src, convCov(src))`.
     - Sub text of the top block when `W`: "Conversations reported by each Machine's Reporter, ranked by Weighted tokens (click Total to rank by total tokens). Weighted tokens and Est. Points are estimates: the provider does not publish how it converts tokens to Limit percent. Figures cover the part of each Conversation inside this range." When `!W`, keep today's sub text.
     - Partial note (when `W`, placed inside the top block after the filter note): count the `C.cov` entries in view (`keep(x.a)`) with `w > 0` and `wc < 0.95 * w`. When the count is above 0, add `<p class="note">Partial picture for N Account(s): some of their Active time had no Conversation reports, so those Points are left out of the estimates. See Coverage of the reports below.</p>` ("Account" when N is 1, else "Accounts").
     - When `C.v` is 2 (`>= 2` and `< 3`): admins get, right after the top block, `<div class="ins-sec"><p class="note" style="margin:0">The database report is older than this page: run supabase/migrations/202612030001_schema.sql again (safe to re-run) to see Weighted tokens, estimated Points and coverage.</p></div>`. Viewers get nothing. The breakdowns then render exactly as today. The existing `v < 2` branch is unchanged.
     - Coverage block (when `W`), right after the top block and before "Usage by Project": `detSec("conv-cov", "Coverage of the reports", sub, table)`. Sub: "How much of each Account's measured weekly Points in this range happened while one of its Machines was reporting (Conversation reports during its Active time). Points from Active time without reports are left out of the estimated Points, so a Machine that is not reporting shows here as a gap, not as low usage." Rows: `(C.cov || []).filter((x) => keep(x.a))`, sorted by `w` desc. Columns:
       - Account: `acct-link` button with `data-ins-acct`, name from `accs` or "Unnamed".
       - Weekly Points: `r1(w)`.
       - Covered: `hbar(wc, w, pct + "%")` with `pct = w > 0 ? Math.round(wc / w * 100) : 0`.
       - Active time covered: `hrs(actc) + " of " + hrs(act)`.
       - Weighted tokens: `convNum(wt)`.
       - Picture: the first that applies of `w <= 0`: "No weekly Points measured in this range."; `wt <= 0`: "No reports: its usage is a gap, not low usage."; `wc >= 0.95 * w`: "Covered"; else "Partial picture: " + r1(w - wc) + " weekly Points had no reports and are not spread over its Conversations."
       - An empty list makes `detSec` return "".
     - Usage by Project and Usage by Machine (when `W`): build the lists with `convAgg(..., "wt")`. `convBreakTable(list, kind, withCtx, noun, C, cov)`: when `convW(C)`, the share bar and its % use `wt` instead of `tot`, and two cells are added after Total: `convNum(x.wt)` and the Est. Points cell. For that cell, `x.key` is the group key, the Account is not on the aggregated entry, and `ep` was summed across the Accounts in view, so show `convPts(x.ep)` with `data-tip` = `CONV_EP_TIP`, or "No Account" when `x.ep == null`. Headers "Weighted tokens" and "Est. Points" carry the same tips as the top table. Change the two sub texts to start "Reported tokens and Weighted tokens per ..." when `W`.
     - Model mix: unchanged, except that the family tooltip adds `"\nWeighted tokens " + fmtTok(sum of wt)` when `W` (D10).
     - Large-context list: `convHead(C, false)` and `convRowHtml(r, accs, C, convCov(C))`. Order unchanged.
     - Every server value goes through `esc()`, including in attributes and tooltips. `Number()` every numeric field.
  4. Listener (after the `[data-conv-ctx]` change listener):
     ```js
     $("insBody").addEventListener("click", (ev) => {
       const b = ev.target.closest("[data-conv-sort]");
       if (!b || !INS.data) return;
       INS.convSort = b.dataset.convSort === "tot" ? "tot" : "wt";
       renderIns();
       const again = document.querySelector('[data-conv-sort="' + INS.convSort + '"]');
       if (again && again.focus) again.focus();
     });
     ```
- Interfaces: I-14, I-15. Existing globals are used read-only: `INS`, `state`, `esc`, `hbar`, `hrs`, `fmtTok`, `shortModel`, `fmtWhen`, `dur`, `sum`, `r1`, `insAccounts`, `inFilter`, `isAdmin`, `detSec`, `call`, `lock`, `toast`, `renderIns`, `$`.
- Edge cases:
  - No em or en dashes in new strings or as empty cells; use "0" or "No Account".
  - Viewers see the same new figures (D12).
  - `cov` never has a null `a`; still guard it.
  - A row whose Account is missing from `cov` shows its `ep` (0) with the plain tip.
  - Sorting must not mutate `src.top` in place: sort a filtered copy.
  - The sort survives a Team or Account filter change and a filter click.
  - A hostile Account name, Project or model renders as text.
  - `wts` missing or empty: the tooltip shows only the first sentence.
  - `C.v` 2 data (an older database) renders exactly as today, plus the admin note.
- G9 harness (scratchpad, not committed): read the page, extract the script, take the text from `/* Conversations: "Where can usage be cut?" */` to `function accountsHtml(c)` plus the source of `esc`, `r1`, `sum`, `hbar`, `hrs`, `fmtWhen`, `dur`, `insAccounts`, `inFilter`, `detSec`. Define stubs `state = { role, prefs: {} }`, `INS = { data, seq: 1, filter: "" }` and `isAdmin`, evaluate with `new Function`, and render these states:
  - (1) Admin, v3, two Accounts A (cov w 5, wc 5, wt 4500) and B (cov w 11, wc 4, wt 1000), plus Account D (cov w 2, wc 0, wt 0). Top rows from W3 and W4 (with `wt` and `ep`) and one unmatched row (`a` null, wt 1000, ep null) for the owner. Assert:
    - the strings "Weighted tokens", "Est. Points", "estimate", "does not publish", "Coverage of the reports", "Partial picture for 2 Accounts" (B and D), "No reports: its usage is a gap", "Covered" and "No Account" all appear;
    - the first data row is the largest `wt`.
  - (2) Set `INS.convSort = "tot"`: the first data row is the largest `tot`; the `aria-sort="descending"` attribute sits on the Total column.
  - (3) `INS.filter` set to A only: B's and D's coverage rows are absent; no "Partial picture for" note.
  - (4) Viewer: same figures; no `data-conv-ctx`; no "@".
  - (5) v2 data (no `wt`, `ep`, `cov`): no "Weighted tokens" and no "Coverage of the reports"; the admin sees "to see Weighted tokens, estimated Points and coverage"; the viewer does not.
  - (6) Hostile `an`, `pr`, `m` and `wts[].l`: the output contains `&lt;img` and never `<img`.
  - (7) `C` undefined, `null`, `{ any: false }`: the same strings as today.
  - (8) Filter state ok with v3 data for `pr`: the filtered rows show their `ep`; sorting applies.
- Skills to read: `build-with-the-user-in-mind`, `dataviz` (the coverage bar), `standard-error-handling-ux`, `standard-accessibility-wcag` (sort buttons, `aria-sort`).
- Done when: G5, G6, G9 and G10 (page part) pass. Do not run deno.

---

### Wave 2: tests and docs (parallel: yes)

#### Slice 2.1: Endpoint tests for Weighted tokens, estimates and coverage
- Files owned: `tests/endpoint/weighted_test.ts` (new).
- Build: one Deno test module (under ~450 lines). It imports only `./helpers.ts` (`setup`, `post`, `makeConversation`, `makeRow`, `dbQuery`, `utcDay`, types) and `jsr:@std/assert@1`. Top level: `const env = await setup(); const R = env.run;` and `OPTS = { sanitizeOps: false, sanitizeResources: false }`. Copy `at(daysAgo, hour, min)` from `breakdowns_test.ts`. The header comment says that `dbQuery` is used to add this file's own Accounts and Limit snapshots, never to read results.
  - Local helpers (do NOT edit `helpers.ts`; #10 adds a different helper there):
    - `addAccount(label, personal)` inserts like `helpers.ts` does: `insert into claude_usage_accounts (provider, kind, name, account_email, sealed_access, team, personal, last_fetched_at) values ('claude', 'setup_token', $1, $2, 'test', 'Team W', $3, '2999-01-01') returning id`, with email `${label}-${R}@example.test` and name `${label} ${R}`.
    - `seedSnaps(acc, personal, snaps: [Date, number][])` does one insert into `claude_usage_history (account_id, provider, account_name, account_email, taken_at, meters, personal)` per snapshot, or one statement with `jsonb_to_recordset`. The meters are `[{ "key": "seven_day", "label": "Weekly / all models", "kind": "weekly", "percent": p, "resets_at": RESET }]`, where `RESET = at(-5, 0).toISOString()` is the same for every snapshot.
    - `row(model, first, last, k)` is `makeRow(first, { model, first_at: first.toISOString(), last_at: last.toISOString(), requests: 1, input, cache_write, cache_read, output, max_context: input + cache_write + cache_read, tool_calls: 0, tool_errors: 0 })`. Every token kind is ALWAYS set explicitly (`makeRow` defaults are not zero), and `first_at`/`last_at` are set explicitly (`makeRow` adds 30 minutes by default).
  - Seed, lazily cached in one `seed()` promise and awaited by every test. It adds the Accounts `wa` (A), `wb` (B), `wd` (D), `wp` (P, personal), `we` (E). The unmatched email is `wu-${R}@example.test`. Projects are `PA1 = wpr-${R}-1`, `PA2 = wpr-${R}-2`, `PB = wpr-${R}-b`, `PU = wpr-${R}-u`, `PP = wpr-${R}-p`, `PE = wpr-${R}-e`. Machine `MW = wmc-${R}` for every Conversation. Ingest uses the Reporter key and asserts 200.

    | Conversation id | Account | Project | model | first | last | in | cw | cr | out | Weighted tokens (hand) |
    |---|---|---|---|---|---|---|---|---|---|---|
    | `w-${R}-a1` | A | PA1 | `claude-opus-5-5` (w 1, 1.25, 0.05, 5) | at(2,10,1) | at(2,10,8) | 1000 | 0 | 0 | 100 | 1000x1 + 100x5 = 1500 |
    | `w-${R}-a2` | A | PA2 | `claude-sonnet-4-6` (w 0.75, 0.9375, 0.075, 3.75) | at(2,10,6) | at(2,10,9) | 400 | 800 | 10000 | 320 | 300 + 750 + 750 + 1200 = 3000 |
    | `w-${R}-b1` | B | PB | `claude-fable-5-2` (w 2, 2.5, 0.05, 10) | at(2,14,1) | at(2,14,4) | 100 | 0 | 2000 | 50 | 200 + 0 + 100 + 500 = 800 |
    | `w-${R}-b2` | B | PB | `zz-${R}-mystery` (default w 1, 1.25, 0.05, 5) | at(2,14,2) | at(2,14,3) | 200 | 0 | 0 | 0 | 200 |
    | `w-${R}-u1` | unmatched | PU | `claude-opus-5-5` | at(2,10,2) | at(2,10,3) | 1000 | 0 | 0 | 0 | 1000 |
    | `w-${R}-p1` | P | PP | `claude-opus-5-5` | at(2,12,1) | at(2,12,3) | 500 | 0 | 0 | 0 | 500 |
    | `w-${R}-f1` to `-f25` | E | PE | `claude-opus-5-5` | at(3,8,i) for i = 0..24 | same | 0 | 0 | 1000000 | 0 | tot 1,000,000; wt 1,000,000 x 0.05 = 50,000 each |
    | `w-${R}-e1` | E | PE | `claude-opus-5-5` | at(3,9,0) | at(3,9,0) | 0 | 0 | 0 | 20000 | tot 20,000; wt 20,000 x 5 = 100,000 |

    (`zz-${R}-mystery` cannot match a family pattern: R is 8 hex characters.)

    Snapshots (weekly percent):
    - A: at(2,10,0) 10, at(2,10,5) 12, at(2,10,10) 15, at(2,10,15) 15.
    - B: at(2,14,0) 20, at(2,14,5) 24, at(2,14,10) 24, at(2,16,0) 30, at(2,16,5) 31.
    - P (rows with `personal` true): at(2,12,0) 5, at(2,12,5) 9.
    - D: at(2,18,0) 1, at(2,18,5) 3.
    - E: none.

  - Hand arithmetic (rules of D5 and D7; the first snapshot of each Account has no earlier one, so its points are null and it is not Active time; span = minutes since the previous snapshot, capped at 10):
    - A: points 10:05 +2 (span 5, active), 10:10 +3 (span 5, active), 10:15 +0 (not active). w = 5, act = 10.
      - 10:05 covered: a1 starts 10:01 <= 10:05, and its end 10:08 + 10 = 10:18 >= 10:00.
      - 10:10 covered: reach 10:19 (a2) >= 10:05.
      - wc = 5, actc = 10, wt = 1500 + 3000 = 4500.
      - ep a1 = 5 x 1500 / 4500 = 1.666... gives 1.67; ep a2 = 5 x 3000 / 4500 = 3.333... gives 3.33; sum 5.00.
    - B: points 14:05 +4 (span 5, active), 14:10 +0, 16:00 +6 (span min(110, 10) = 10, active), 16:05 +1 (span 5, active). w = 11, act = 20.
      - 14:05 covered: reach 14:14 >= 14:00.
      - 16:00 not covered: reach 14:14 < 15:50.
      - 16:05 not covered: 14:14 < 16:00.
      - wc = 4, actc = 5, wt = 800 + 200 = 1000.
      - ep b1 = 4 x 800 / 1000 = 3.20; ep b2 = 4 x 200 / 1000 = 0.80; sum 4.00. The 7 uncovered Points are not spread.
    - P: 12:05 +4 (span 5) covered by p1 (12:01; 12:13 >= 12:00). w 4, wc 4, act 5, actc 5, wt 500; ep p1 = 4.00.
    - D: 18:05 +2 (span 5), no reports. w 2, wc 0, act 5, actc 0, wt 0.
    - E: no snapshots. w 0, act 0, wt 25 x 50,000 + 100,000 = 1,350,000; ep 0 for every E Conversation.
    - Groups (unfiltered history, Account A unless said):
      - projects PA1 {wt 1500, ep 1.67}, PA2 {wt 3000, ep 3.33}; B's PB {wt 1000, ep 4};
      - machines MW for A {wt 4500, ep 5}, for B {wt 1000, ep 4};
      - models `claude-opus-5-5` for A {wt 1500, ep 1.67}; `zz-${R}-mystery` for B {wt 200, ep 0.8}.
  - Tests (find entries by id; `cov(json, id)` returns the one `cov` entry with `a === id` or undefined; `top(json, c)` the one `top` row; numbers compared with `assertEquals` after `Number()`):
    - W1 Shape and weights (admin `history` days 7):
      - `conversations.v === 3`; `cov` and `wts` are arrays;
      - `wts[0]` deep-equals `{ l: "Fable 5.2", in: 2, cw: 2.5, cr: 0.05, out: 10 }`; the last `wts` entry deep-equals `{ l: "Any other model (default)", in: 1, cw: 1.25, cr: 0.05, out: 5 }`; `wts.length === 16`;
      - every `top` row has a number `wt`.
    - W2 Weighted tokens per model (admin): `wt` a1 1500, a2 3000, b1 800, b2 200 (default weights); `tot` a1 1100, a2 11520, b1 2150, b2 200.
    - W3 Fully covered Account (admin `history` days 7):
      - `cov(A)` = {w 5, wc 5, act 10, actc 10, wt 4500}; ep a1 1.67, a2 3.33;
      - `report.totals` entry for A has `w` 5 and `act` 10, the same as `cov(A).w` and `cov(A).act` (one window, D5).
    - W4 Partly covered Account:
      - `cov(B)` = {w 11, wc 4, act 20, actc 5, wt 1000}; ep b1 3.2, b2 0.8;
      - ep b1 + ep b2 = 4, not 11; `report.totals` for B has w 11 and act 20.
    - W5 No reports: `cov(D)` = {w 2, wc 0, act 5, actc 0, wt 0}; no `top` row has `a === D`. `cov(E)` = {w 0, wc 0, act 0, actc 0, wt 1350000}.
    - W6 Unmatched and personal:
      - owner `history`: u1 has `a` null, wt 1000, ep null; `cov(P)` = {w 4, wc 4, act 5, actc 5, wt 500}; p1 ep 4; no `cov` entry has `a === null`.
      - admin and viewer `history`: no u1, no p1, no `cov(P)`, no `cov` entry with a null `a`; `cov(A)` and `cov(B)` deep-equal the owner's.
    - W7 Filters do not change the share:
      - admin `conversations` `{ days: 7, project: PA1 }`: a1 has wt 1500 and ep 1.67; a2 absent; `cov(A)` deep-equals the unfiltered one.
      - `{ days: 7, models: ["claude-sonnet-4-6"] }`: a2 ep 3.33.
      - unfiltered `history` group entries exactly as in the hand arithmetic (projects PA1, PA2, PB; machines MW for A and B; models opus for A and mystery for B).
    - W8 Ranking union:
      - admin `history` days 7: the `top` rows with `a === E` number 26 and include e1 and all 25 fillers;
      - the first of them in array order is e1 (wt 100000 beats 50000); e1's `tot` 20000 is the lowest of the 26;
      - every E row has ep 0.
    - W9 Range: admin `history` days 1: no `cov` entry for A, B or D; no a1, b1.
    - W10 Viewers: viewer `history` days 7: a1 has `wt` and `ep`; `cov(A)` is present; `JSON.stringify(conversations)` has no `"e":`.
- Interfaces: helpers exports and I-14 over HTTP only. No import from the function.
- Edge cases:
  - Never delete rows. Every name and Account is unique per run, so other tests' rows and earlier runs do not change these numbers.
  - Rows never cross UTC midnight (`at` is midnight-based); `max_context` is never above input + cache tokens.
  - Snapshots for P use `personal: true` (like the function does for personal Accounts).
  - days 7 and days 1 windows: `at(2, ...)` is always more than 24 hours ago.
  - Made-up names only.
- Skills to read: `matt-pocock:tdd`, `standard-testing-strategy`.
- Done when: G1 passes with this file (this slice is the only Wave 2 slice that runs deno, once); every literal above appears in an assertion; D3 recorded as run or "not yet run, needs Docker".

#### Slice 2.2: README and GLOSSARY (manager)
- Files owned: `README.md`, `GLOSSARY.md`.
- Build:
  - README, in the Insights bullet for "Where can usage be cut?", add:
    - the table ranks by Weighted tokens (click Total for total tokens) and shows Est. Points;
    - the Coverage block;
    - both figures are estimates because the provider does not publish the conversion.
  - README, Conversation reports section, add a short "Weighted tokens and estimated Points" paragraph:
    - the unit (1 = one fresh input token on Opus 5.5);
    - the price page URL and the date 2026-12-17;
    - the 5-minute cache write price; Haiku 5.5 up to 100K;
    - the default for unknown models;
    - "to correct a weight, edit `claude_usage_weights` in the database script and run it again";
    - how estimated Points and coverage are worked out, in two sentences;
    - the known limit: a report row covers one UTC day per model, so a Conversation active in the morning and the evening counts as reporting in between.
  - GLOSSARY, Conversations section:
    - add **Estimated Points**: a **Conversation**'s share of its **Account**'s weekly **Points**, worked out from **Weighted tokens**. An estimate. _Avoid_: cost, real points.
    - add **Coverage**: how much of an **Account**'s weekly **Points** in a range happened during **Active time** with **Conversation** reports. _Avoid_: completeness.
    - extend **Weighted tokens** with "1 = one fresh input token on Opus 5.5, weighed by public API price ratios".
- Edge cases: no dashes; small edits (other branches edit these files).
- Done when: G6 passes on these files.

---

### Wave 3: gate and review (parallel: no)

#### Slice 3.1: Gates and fixes
- Files owned: any file above that a gate points at.
- Build: run G1 to G11 and fix only what fails. The reviewer checks:
  - the acceptance table;
  - that every share and `cov` reads unfiltered `rw` while every Conversation figure reads filtered `rr`;
  - that the copied point and Active time rules match `claude_usage_report` line by line;
  - privacy in `cacc` and the history scan;
  - `esc()` on every new page value;
  - region discipline (G10);
  - that `index.ts`, `helpers.ts`, `claude_usage_report`, CSS and Costs & teams are untouched.
- Done when: all gates are green, the reviewer signs off, and the PR lists D1 to D4 as run or "not yet run, needs Docker".

## Risks and things out of scope

Risks:
- **The SQL never runs here.** The coverage sweep (a window `max` over a `union all` of rows and snapshots), the `lateral ... limit 1` weight lookup, the type of `span` (float8) against numeric, and the copied point rules are only proven by D3. Mitigations: the reviewer reads every SQL line against `claude_usage_report`; W3 and W4 assert equality with `report.totals`; G11 mirrors the arithmetic; the owner runs D1 to D3 before merge.
- **Insights gets slower.** The Conversation report now also scans the Limit snapshots of every visible Claude Account for the range plus 2 days. That is the same scan `claude_usage_report` already does, so the cost is roughly doubled. Both use the `(account_id, taken_at)` and `(taken_at)` indexes. If a 90-day range feels slow, measure before optimizing (`query-efficiency`).
- **Coverage is generous for long days.** A report row is per Conversation, UTC day, model and agent kind, with only the first and last activity. So a Conversation active at 09:00 and 17:00 "covers" the hours between. Stated in the README; a finer rule needs per-hour rows from the Reporter (not planned).
- **Weights are a proxy.** Subscription Limits are not billed at API prices; Claude 4.7 and later models use a tokenizer that makes about 30% more tokens; the cache-write kind (5-minute vs 1-hour) is unknown. Everything is labelled an estimate, and the weights are one list to correct (D1).
- **Merge conflicts with parallel tickets.** The schema file: #10 edits `claude_usage_report` (lines 178 to 311), this plan edits only after line 445. The page: #10, #11 and #12 work outside the Conversations region. README and GLOSSARY: small additive edits. `helpers.ts` and `index.ts` are untouched here.
- **#6 is not merged yet.** This branch stacks on PR #25 (itself on #14). Any review fix to #25 in `claude_usage_conversations_report` or the Conversations region will need a rebase here; the manager should merge #25 first.
- **Deploy skew.**
  - A new database with the old page: the extra fields are ignored.
  - An old database with the new page: the admin sees the "older than this page" note and v2 figures render as today.
  - The function needs no redeploy.
- **Before Dec 11 there are no snapshots.** Ranges reaching earlier show reports with `ep` 0 and coverage "No weekly Points measured"; that is correct.

Out of scope: listed under the mission. Also: any deploy, any SQL against the hosted database, CSV and findings text (#9), Machines screen and hide-names (#8).

This is about 1.5 days of build work (SQL about 120 changed lines, page about 180, tests about 400). The plan does not stretch it.
