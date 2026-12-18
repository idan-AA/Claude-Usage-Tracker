# Cycle 1 plan: Blocked hours inside Working hours (ticket #10)
Approved: 2026-12-17 by owner (run-autopilot, non-interactive)

## Mission and goal of this cycle

Spec #1 says the **Blocked** figure misleads: it counts every hour an **Account** sat at 100%, nights and weekends included, so "134 blocked hours" looks like 134 lost hours and is not. Ticket #10 adds a second **Blocked** figure that counts only time inside **Working hours**, keeps the all-hours figure next to it, and judges the "needs more" **Suggestion** on the working-hours figure.

When this cycle is done:
- the report function `public.claude_usage_report` returns, next to every existing `blk` (blocked minutes, all hours), a `blkw` (blocked minutes inside Working hours) per Account in `totals` and per Account and local day in `daily`, plus a top-level `wh` echo of the Working hours it used. Same snapshots, same span rules, same time zone the page already passes.
- an admin sets the working days and the from and to times once, for everyone, under "Costs & teams". Default Monday to Friday, 09:00 to 18:00.
- Insights shows the working-hours figure in the headline tile (with "All hours: X" on the same tile), as a new column in the By account table next to Blocked, and in the per-day blocked chart (tooltip shows both).
- "Needs more" is judged on working-hours Blocked time per week; a Weekly limit hit still always counts.
- the accounts and daily CSV exports carry both figures.
- the glossary defines Working hours as built.
- new endpoint tests seed Limit snapshots over a working-day start and end, nights and a weekend, a non-UTC zone, an overnight window, custom and default hours, and the most recent daylight saving change, and check both figures.

Base: branch `autopilot/ticket-10-working-hours-blocked`, based on `autopilot/cycle-1-conversation-ingest` (commit `96d7340`, PR #14, not merged), which set up the endpoint test seam. All diffs and gates below compare against `96d7340`.

Parallel work on other branches edits the same files: #6 (Conversation part of the report, "Where can usage be cut?", a large-context threshold in Costs & teams), #11 (headline Capacity tile and its "What the data says" line per provider; accounts CSV gains a provider column), #12 (Weekly limit forecast on account cards, the By account table, "What the data says"), #3 (new Reporter files). So every edit here is local and additive: new columns and figures next to the existing ones, no rewrites, no reordering, no reformatting or restyling of code this ticket does not change. SQL changes are clearly separate, commented CTEs. Tests go in a new file.

Environment: no Docker, no Supabase CLI, no Deno binary here. Deno only via `npx -y deno@2.1.4`. SQL and endpoint tests cannot run here. So this plan carries hand-worked expected numbers (section "Worked test cases"), which the planner already confirmed with a throwaway Node mirror of the calculation, and Slice 1.1 repeats that mirror against its own SQL before it is done.

No deploy, no SQL against any hosted database, no git writes by builders.

This is about one day of build work. The plan does not stretch it.

## Done test for the cycle

Runs here (Windows, Git Bash, from the worktree root). The manager runs these after the wave. `BASE=96d7340`.
- G1 Type check, exit 0, no errors:
  `npx -y deno@2.1.4 check supabase/functions/claude-usage/index.ts tests/endpoint/helpers.ts tests/endpoint/claude_usage_test.ts tests/endpoint/working_hours_test.ts`
- G2 No destructive SQL added: `git diff 96d7340 -- supabase/migrations/202612030001_schema.sql | grep -E '^\+' | grep -inE '\b(drop|delete|truncate)\b'` prints nothing.
- G3 The cron schedule is still the last statement of the schema: `tail -n 16 supabase/migrations/202612030001_schema.sql | grep -c "cron.schedule"` prints 1.
- G4 The report function signature is unchanged: `grep -c "revoke all on function public.claude_usage_report(timestamptz, timestamptz, text, boolean, boolean)" supabase/migrations/202612030001_schema.sql` prints 1, and `git diff 96d7340 -- supabase/migrations/202612030001_schema.sql | grep -E '^[-+]' | grep -c "create or replace function public.claude_usage_report("` prints 0 (the header line is not touched).
- G5 The page script still parses:
  `node -e "const fs=require('fs');const s=fs.readFileSync('netlify-deploy/index.html','utf8');const m=s.match(/<script>([\s\S]*?)<\/script>/);fs.writeFileSync(process.argv[1],m[1])" "$TEMP/page-check.js" && node --check "$TEMP/page-check.js"` exits 0.
- G6 No em or en dashes added: `git diff 96d7340 | grep -E '^\+' | LC_ALL=C.UTF-8 grep -nP '[\x{2013}\x{2014}]'` prints nothing.
- G7 Page render check (Slice 1.3's scratch harness, never committed): with a v4 report (with `wh` and `blkw`) and a v3 report (without), `computeIns`, `tilesHtml`, `accountsHtml`, `dailyHtml` and both CSV row builders produce output with no `undefined`, no `NaN`, and a hostile Account name `<img src=x onerror=alert(1)>` appears only escaped.
- G8 Only owned files changed: `git diff 96d7340 --stat` lists only `supabase/migrations/202612030001_schema.sql`, `tests/endpoint/helpers.ts`, `tests/endpoint/working_hours_test.ts`, `netlify-deploy/index.html`, `GLOSSARY.md`, `README.md` (plus the autopilot docs the manager writes).
- G9 The SQL mirror (Slice 1.1, scratchpad, never committed) prints exactly the numbers in "Worked test cases" for WH1 to WH7.
- G10 `supabase/functions/claude-usage/index.ts` is unchanged: `git diff 96d7340 --stat -- supabase/functions/` prints nothing.

Needs Docker (owner or a Docker machine, before merge), as README "Running the tests" says:
- D1 `supabase start`
- D2 second terminal: `supabase functions serve claude-usage --no-verify-jwt`
- D3 `npx -y deno@2.1.4 test --allow-net --allow-env --allow-read tests/endpoint/`: every test passes, the new WH1 to WH7 included.
- D4 by hand, optional: the page against the local stack as admin and viewer: set Working hours, close the dialog, Insights reloads with the new figure.

Acceptance criteria of #10 mapped to slices and tests:

| # | Acceptance criterion | Built in | Proven by |
|---|---|---|---|
| 1 | Report returns Blocked inside Working hours per Account, per day and in total, from the same snapshots, in the page's time zone | 1.1 | WH1 to WH7 (totals and daily), G9 |
| 2 | Working hours and days set under Costs & teams for everyone, default Mon to Fri 9:00 to 18:00 | 1.1 (defaults, reading prefs), 1.3 (UI) | WH1 and WH6 (`wh` echo = default), WH4/WH5/WH7 (custom via `set_prefs`), D4 |
| 3 | Insights shows the working-hours figure in the headline tile, By account table and per-day chart, all-hours still available | 1.3 | G7, D4 |
| 4 | "Needs more" judged on working-hours Blocked; Weekly limit hit still always counts | 1.3 | G7 (sample where blk is high and blkw low gives "ok"; `hw > 0` gives "more") |
| 5 | CSV exports include both figures | 1.3 | G7 (row builders) |
| 6 | Glossary defines Working hours | 1.3 | GLOSSARY diff |
| 7 | Endpoint tests seed snapshots over nights and a weekend, check both figures, including a stretch crossing the start and end of a working day | 1.2 | WH1, WH2, D3 |

## Decisions (owner signs off every row)

| # | Question | Options (recommended first) | Who decides | Sign-off |
|---|---|---|---|---|
| D1 | Where does the report function get the Working hours? | A) It reads them itself from `claude_usage_config.prefs` (id = 1), keys `work_days`, `work_from`, `work_to`. The function signature stays the same (no drop, no new 6-argument overload), the edge function needs no change, and the hours apply the same for every caller. B) The edge function reads prefs and passes a new `p_opts` parameter (new signature, a drop of the 5-argument function, an edge function deploy). | Planner recommends | Manager default (option A), owner to confirm in PR |
| D2 | Whose time zone are Working hours read in? | A) The time zone the page passes (each viewer's browser zone), as the spec's signed decision says ("in the time zone the page already passes"). Day buckets and hours then always agree. Two viewers in different zones see different working-hours numbers; the Insights footnote already says "Times are in <zone>", and the glossary says so. B) A fixed team time zone stored in prefs (`work_tz`), so everyone sees the same number; per-day buckets would still follow the viewer's zone, so a day's working minutes could land on a neighbouring day. Needs a zone picker in Costs & teams. Can be added later without changing stored data. | Owner | Manager default (option A), owner to confirm in PR |
| D3 | Hours whose end is not after their start (for example 22:00 to 06:00) | A) An overnight window: from that day's start time to the next day's end time, belonging to the weekday it starts on (a Friday 22:00 to Saturday 06:00 window counts when Friday is a working day). Equal start and end = 24 hours from the start time. The dialog says so in words under the inputs. B) Reject in the dialog: end must be after start. | Planner recommends | Manager default (option A), owner to confirm in PR |
| D4 | Pref keys and formats | A) `work_days`: JSON array of ISO weekday integers 1 (Monday) to 7 (Sunday); `work_from`, `work_to`: strings `"HH:MM"`, 00:00 to 23:59, zero-padded. Stored in the existing prefs blob with the existing `set_prefs` action. B) One nested object `work_hours: {days, from, to}`. | Planner recommends | Manager default (option A), owner to confirm in PR |
| D5 | Missing or invalid values | A) Validated in SQL without ever raising: invalid weekday elements are dropped, duplicates removed, sorted; no valid weekday left, or the key missing or not an array, gives Monday to Friday. A time that is missing or not `HH:MM` gives 09:00 (from) or 18:00 (to), each on its own. The dialog never lets an admin uncheck the last day. B) Any invalid value resets all three to the default. | Planner recommends | Manager default (option A), owner to confirm in PR |
| D6 | Which local day gets working minutes when a blocked span crosses midnight | A) The local day of the snapshot, exactly as the all-hours `blk` does today. So `blkw <= blk` on every day and in every total, and the daily chart's two figures always agree. An overnight window's minutes after midnight therefore show on the next calendar day (worked case WH4: Saturday shows 360 working minutes from Friday's window). B) The day the working window starts on (breaks `blkw <= blk` per day). | Planner recommends | Manager default (option A), owner to confirm in PR |
| D7 | Response shape | A) `'blkw'` (rounded minutes) right after `'blk'` in each `totals` and `daily` object; top-level `'wh': {"days": [1,2,3,4,5], "from": "09:00", "to": "18:00"}` (the effective values after validation); `'v'` bumped from 3 to 4. The page gates on the presence of `wh`, not on `v`, so a parallel ticket bumping `v` cannot confuse it. B) A separate `working` object. | Planner recommends | Manager default (option A), owner to confirm in PR |
| D8 | Edge function and page version | A) No change to `index.ts` and no `VERSION` bump: `history()` passes the report through untouched (viewers keep `blkw`, it is not a cost). When the database script is older (no `wh` in the report), the page falls back to today's all-hours figures everywhere and shows admins one extra line: "The database report is older than this page: run supabase/migrations/202612030001_schema.sql again to count blocked hours inside working hours." This line is a new, separate string next to the existing stale note, which is not edited. B) Bump `VERSION` and extend `setupState`. | Planner recommends | Manager default (option A), owner to confirm in PR |
| D9 | Where the page shows the working-hours figure | A) Headline tile: value = working-hours blocked hours, label "Hours blocked in working hours (all accounts)", subline "All hours: 134h" plus the trend of the working figure. By account: a NEW column "Blocked in working hours" right after the existing "Blocked" column (left as is). Per-day chart: bars use working hours, label "Hours blocked in working hours, all accounts", tooltip shows working, all hours and active. B) Replace the Blocked column's value and put all hours in its tooltip (edits the same cells #12 touches). | Planner recommends | Manager default (option A), owner to confirm in PR |
| D10 | "Needs more" rule | A) Blocked inside Working hours per week (`blkw / weeks tracked`) at or above the threshold, or any Weekly limit hit (unchanged). Reason text: "Blocked 3.5h a week in working hours on average." Threshold label in Costs & teams: "blocked hours a week in working hours or more (a weekly limit hit always counts)". With an older database it stays on all hours. B) Keep all hours and only show working hours. | Planner recommends (spec signed: working hours) | Manager default (option A), owner to confirm in PR |
| D11 | When the admin changes Working hours | A) Saved with the existing `savePrefsSoon`; when the Costs & teams dialog closes and the hours changed, the page saves at once and reloads Insights (the figure is computed in the database). B) Reload on every change. | Planner recommends | Manager default (option A), owner to confirm in PR |
| D12 | CSV column names | A) Accounts: `blocked_hours_working_hours` right after `blocked_hours`. Daily: `blocked_minutes_working_hours` right after `blocked_minutes`. Empty when the database is older. B) Other names. | Planner recommends | Manager default (option A), owner to confirm in PR |
| D13 | Tests change the shared prefs | A) Each WH test reads current prefs with the `list` action (admin key), sets only what it needs with `set_prefs` (all other keys kept), and restores the original object in `finally`. Tests in one file run one after another. README notes not to edit Costs & teams on the local stack during a run. B) Seed prefs with `dbQuery` (breaks the "only keys and seeding" rule for dbQuery). | Planner recommends | Manager default (option A), owner to confirm in PR |
| D14 | Merge gate without Docker | A) The PR opens with G1 to G10 green and D1 to D3 listed as "not yet run"; owner runs D1 to D3 before merging (same as cycle 1). B) PR waits for a Docker run. | Owner | Manager default (option A), owner to confirm in PR |
| S1 | Spec decisions carried over unchanged: second Blocked figure computed in the report function from the same snapshots, in the time zone the page passes; all-hours figure stays; defaults Monday to Friday 9:00 to 18:00, set under Costs & teams for everyone, in the prefs blob; "needs more" on working-hours Blocked, Weekly limit hit always counts; endpoint tests over HTTP only. | As listed | Owner | Signed in grilling 2026-12-17 |

## Waves

Shared interfaces. Builders copy these exactly.

**I-1. Prefs keys** (in `claude_usage_config.prefs`, written by the page with the existing `set_prefs` action, which replaces the whole blob with what the page sends; the page always sends all of `state.prefs`):
- `work_days`: JSON array of integers 1 to 7 (ISO weekday, 1 = Monday, 7 = Sunday), for example `[1,2,3,4,5]`.
- `work_from`: string `"HH:MM"`, regex `^([01][0-9]|2[0-3]):[0-5][0-9]$`, for example `"09:00"`.
- `work_to`: string, same format, for example `"18:00"`.
- Effective values (SQL and page use the same rules): weekdays = valid elements (JSON numbers whose text is exactly one digit 1 to 7), deduplicated, ascending; none valid or key missing or not an array gives `[1,2,3,4,5]`. `work_from` not matching the regex gives `"09:00"`; `work_to` not matching gives `"18:00"`.
- Window rule: for each local date `d` whose ISO weekday is in the effective weekdays, the window is from `d + work_from` to `d + work_to`, or to `(d + 1 day) + work_to` when `work_to <= work_from` (equal = 24 hours). Both ends are local wall-clock times in `p_tz`, turned into instants with `timestamp at time zone p_tz`.

**I-2. Report JSON additions** (`public.claude_usage_report`, same 5-argument signature):
```json
{
  "v": 4,
  "since": "...", "until": "...", "tz": "Europe/Berlin",
  "wh": { "days": [1, 2, 3, 4, 5], "from": "09:00", "to": "18:00" },
  "totals": [ { "a": "uuid", "w": 0, "s": 0, "x": 0, "u": 0, "act": 0, "blk": 240, "blkw": 120, "hs": 0, "hw": 0 } ],
  "daily":  [ { "a": "uuid", "d": "2026-12-09", "w": 0, "s": 0, "x": 0, "u": 0, "act": 0, "blk": 240, "blkw": 120 } ]
}
```
Everything else in the report is unchanged. `blkw` is rounded minutes, `0` when none, never null, and never more than `blk` for the same Account and day (before rounding). The `previous` summary report (`p_summary = true`) has `wh` and `totals[].blkw` too. `daily` stays null in summary mode as today.

**I-3. History HTTP response**: unchanged code. `report.wh`, `report.totals[].blkw`, `report.daily[].blkw`, `previous.totals[].blkw` reach every role (admin, owner, viewer); `u` is still removed for viewers.

**I-4. Test helper export** (appended at the end of `tests/endpoint/helpers.ts`):
```ts
export type SnapIn = { at: Date; percent: number };
/** Inserts Limit snapshots for one Account (one Weekly meter each) in one statement. percent >= 100 = Blocked. */
export async function seedSnapshots(accountId: string, snaps: SnapIn[], opts: { name: string; email: string; resetsAt: Date }): Promise<void>
```

---

### Wave 1: everything (parallel: yes, three slices, disjoint files)

#### Slice 1.1: Report function computes blocked minutes inside Working hours
- Files owned: `supabase/migrations/202612030001_schema.sql` (only the `claude_usage_report` block, lines about 178 to 311). Scratch, never committed: `<scratchpad>/wh-mirror.js`.
- Build:
  1. In the comment block above the function, add these lines after the `daily` line (keep the existing lines):
     ```
     --   blkw      (in totals and daily) blocked minutes inside Working hours: the part of each blocked
     --             snapshot's span inside a working window, on the snapshot's local day like blk (ticket #10)
     --   wh        the Working hours used: prefs work_days, work_from, work_to, or Mon to Fri 09:00 to 18:00
     ```
  2. Do NOT touch the `drop function if exists ...(timestamptz, timestamptz, text, boolean)` line, the `create or replace function public.claude_usage_report(` header, `language`, or the grants.
  3. Add two new CTEs right after the `s3` CTE (before `pts`), each with its comment, exactly this logic (formatting may follow the file's style):
     ```sql
     -- Working hours (ticket #10), from the shared preferences. work_days: ISO weekdays (1 = Monday);
     -- work_from, work_to: "HH:MM". Invalid weekdays are dropped; nothing valid gives Monday to Friday.
     -- A missing or invalid time gives 09:00 (from) or 18:00 (to). Never raises.
     wh as (
       select coalesce((select array_agg(distinct (e #>> '{}')::int order by (e #>> '{}')::int)
                          from jsonb_array_elements(case when jsonb_typeof(c.p->'work_days') = 'array'
                                                         then c.p->'work_days' else '[]'::jsonb end) e
                         where jsonb_typeof(e) = 'number' and (e #>> '{}') ~ '^[1-7]$'),
                       array[1, 2, 3, 4, 5]) as days,
              case when c.p->>'work_from' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then c.p->>'work_from' else '09:00' end as wf,
              case when c.p->>'work_to'   ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then c.p->>'work_to'   else '18:00' end as wt
         from (select coalesce((select prefs from public.claude_usage_config where id = 1), '{}'::jsonb) as p) c
     ),
     -- Blocked minutes inside Working hours (ticket #10). A blocked snapshot covers [t, t + span_next), as for blk.
     -- A working window belongs to the local date d it starts on, when d is a working day: from d + wf to
     -- d + wt, or to the next day's wt when wt is not after wf (equal = 24 hours). Local times become instants
     -- with "at time zone p_tz", so daylight saving changes are handled by Postgres.
     -- Minutes go to the local day of t, like blk, so blkw is never more than blk on any day.
     wkw as (
       select b.a, (b.t at time zone p_tz)::date as day,
              sum(greatest(0, extract(epoch from
                    least(b.t + b.span_next::float8 * interval '1 minute',
                          ((g.d + case when wh.wt::time <= wh.wf::time then 1 else 0 end) + wh.wt::time) at time zone p_tz)
                  - greatest(b.t, (g.d + wh.wf::time) at time zone p_tz)) / 60)) as blkw
         from s3 b
        cross join wh
        cross join lateral (
          select (b.t at time zone p_tz)::date + i as d
            from generate_series(-1, ((b.t + b.span_next::float8 * interval '1 minute') at time zone p_tz)::date
                                     - (b.t at time zone p_tz)::date) as i
        ) g
        where b.blocked
          and extract(isodow from g.d)::int = any (wh.days)
        group by b.a, (b.t at time zone p_tz)::date
     ),
     ```
     Notes: `g.d` is a `date`; `date + integer` is a date; `date + time` is a `timestamp` (no zone); `timestamp at time zone p_tz` is the instant. Candidate dates run from the day before t's local day (an overnight window from the day before can still be open) to the local day of the span's end. Windows of one weekday rule never overlap each other, so nothing is counted twice.
  4. `daily` CTE: add the column `coalesce(wkw.blkw, 0) as blkw` after `coalesce(blk, 0) as blk`, and after the existing `from pts full join mns on ...` add the line `left join wkw on wkw.a = mns.a and wkw.day = mns.day` with a comment `-- every wkw row has a matching mns row (both come from blocked snapshots in s3)`.
  5. `tot` CTE: add `sum(blkw) as blkw` after `sum(blk) as blk`.
  6. Output: `'v', 3` becomes `'v', 4`. After `'tz', p_tz,` add `'wh', (select jsonb_build_object('days', to_jsonb(days), 'from', wf, 'to', wt) from wh),`. In `totals` add `'blkw', round(tot.blkw)` right after `'blk', round(tot.blk)`. In `daily` add `'blkw', round(blkw)` right after `'blk', round(blk)`.
  7. Throwaway mirror, scratchpad only: write `wh-mirror.js` (Node, no packages) that mirrors your SQL exactly: snapshots sorted per Account, `span_next = min(next - t in minutes, 35)` or 5 for the last, blocked when percent >= 100, `blk` per local day of t, and `blkw` with the I-1 window rule, local to instant conversion done with `Intl.DateTimeFormat(...).formatToParts` (offset lookup, two refinement passes), local day with `Intl.DateTimeFormat("en-CA", { timeZone })`. Feed it the concrete dates in "Worked test cases" (the "example dates" column) and confirm every number. Paste its output in your report.
- Interfaces: produces I-2 for Slices 1.2 and 1.3. Reads I-1.
- Edge cases: prefs row missing or prefs `{}` gives the default; `work_days` a string, object, or `[0, 8, 2.5, "3"]` gives the default days; `[5, 1, 1, 9]` gives `[1, 5]`; `work_from` `"9:00"`, `"24:00"`, `9` give `"09:00"`; a time that does not exist locally on a spring-forward day (for example 02:30 in New York) is shifted by Postgres and must not raise; no blocked snapshots gives no `wkw` rows and `blkw` 0; the last snapshot in range (span 5) is handled like any other; the `setupState` probe call (`p_since = p_until = now`) must still succeed.
- Skills to read: `timezone-handling`, `database-write-safety` (this slice never runs SQL anywhere), `query-efficiency` (one extra lateral of 2 to 3 rows per blocked snapshot only; no per-row subqueries on the config table beyond the single `wh` CTE).
- Done when: G2, G3, G4, G6 (for this file), G9 pass; a reviewer reading the diff sees only the comment lines, the two new CTEs, the `daily`, `tot` and output additions, and `v` 4; the mirror output matches every WH number.

#### Slice 1.2: Endpoint tests for Working hours
- Files owned: `tests/endpoint/helpers.ts` (append only, at the end), `tests/endpoint/working_hours_test.ts` (new).
- Build:
  1. Append I-4 `seedSnapshots` to `helpers.ts` after everything else. One `dbQuery` statement:
     ```sql
     insert into claude_usage_history (account_id, provider, account_name, account_email, taken_at, meters, personal)
     select $1::uuid, 'claude', $2, $3, x.at,
            jsonb_build_array(jsonb_build_object('key', 'seven_day', 'label', 'Weekly', 'kind', 'weekly',
                                                 'percent', x.percent, 'resets_at', $4::text)),
            false
       from jsonb_to_recordset($5::jsonb) as x(at timestamptz, percent numeric)
     ```
     with params `[accountId, opts.name, opts.email, opts.resetsAt.toISOString(), JSON.stringify(snaps.map((s) => ({ at: s.at.toISOString(), percent: s.percent })))]`. Empty `snaps` returns without a query. Doc comment says it is for seeding only. Do not change anything else in helpers.ts.
  2. New `working_hours_test.ts`, header comment like `claude_usage_test.ts` (HTTP seam only; dbQuery only through `seedSnapshots`). `const env = await setup();` and `const OPTS = { sanitizeOps: false, sanitizeResources: false };`. Local helpers in this file:
     - `offsetMin(tz, t: Date): number` with `Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year, month, day, hour, minute, second: "2-digit"/"numeric" }).formatToParts`.
     - `local(tz, y, m, d, hh, mm): Date`: guess = `Date.UTC(y, m - 1, d, hh, mm)`, `t = guess - offsetMin(tz, guess)`, then once more `t = guess - offsetMin(tz, t)`. Month and day may overflow (`d + 1`), Date.UTC normalises.
     - `localDay(tz, t: Date): string` with `Intl.DateTimeFormat("en-CA", { timeZone: tz })` (gives `YYYY-MM-DD`).
     - `pickDate(tz, isoDow, minDaysAgo): { y, m, d }`: start from the local date of now in `tz` minus `minDaysAgo`, step back to the given ISO weekday, and accept it only if `offsetMin` at local 12:00 is the same on each of the days from 3 before to 4 after; otherwise step back 7 days (at most 8 tries, then throw).
     - `stretch(from: Date, to: Date): SnapIn[]`: blocked snapshots (`percent: 100`) every 30 minutes from `from` while `< to`, then one unblocked snapshot (`percent: 40`) at `to`.
     - `newAccount(label)`: `{ id: crypto.randomUUID(), name: "WH " + label + " " + env.run, email: "wh-" + label.toLowerCase() + "-" + env.run + "@example.test" }`; `resetsAt` = last snapshot + 7 days.
     - `withWorkHours(work: Record<string, unknown> | null, fn)`: `list` with the admin key, take `json.prefs` (object, default `{}`), build a copy without `work_days`, `work_from`, `work_to`, merge `work` if not null, `set_prefs` (assert 200), run `fn`, and in `finally` `set_prefs` the original object (assert 200).
     - `report(days, tz, key = env.keys.admin)`: `post("history", { days, tz }, key)`, assert 200, return `json.report`.
     - `figures(report, id)`: `{ blk, blkw }` from `totals` for `a === id` (missing = `{ blk: 0, blkw: 0 }`), and `byDay`: object `d -> { blk, blkw }` from `daily` rows for `a === id` with `blk > 0 || blkw > 0`.
  3. Tests WH1 to WH7 exactly as in "Worked test cases". Each uses a fresh Account id, seeds with `seedSnapshots`, calls `history` with the listed `days` and `tz`, and asserts with `assertEquals` on totals and on the whole `byDay` object (so no stray day), plus the listed extra assertions. Every test wraps its `history` calls and assertions in `withWorkHours(...)` (seeding may happen before). WH1, WH2, WH3 use `withWorkHours(null, ...)`, which removes the three keys so the default applies.
  4. `report.v` is asserted with `>= 4`, not `=== 4` (other tickets may bump it).
- Interfaces: consumes I-2 and I-3 at the HTTP seam, I-1 to set prefs, I-4 from helpers.ts. Reuses `setup`, `post` from helpers.ts.
- Edge cases: snapshots must be in the past and inside the range (`taken_at >= now - days`); `history` caps `days` at 400 (WH7 asserts its `days <= 400`); WH7 computes the date of the most recent daylight saving change dynamically; never use a local time that does not exist or exists twice, except the window ends in WH7 which are 00:00 and 06:00; each run leaves its rows (fresh ids, nothing deleted), so assertions only look at this test's Account id; prefs always restored in `finally`.
- Skills to read: `timezone-handling`, `matt-pocock:tdd`, `database-write-safety` (local-only guard: `seedSnapshots` goes through `dbQuery`, which calls `assertLocal`).
- Done when: G1 passes with the new file; G6 for both files; a reviewer confirms every expected number matches "Worked test cases" and that each test restores prefs in `finally`.

#### Slice 1.3: Page, glossary and README
- Files owned: `netlify-deploy/index.html`, `GLOSSARY.md`, `README.md`. Scratch, never committed: `<scratchpad>/page-harness.js`.
- Build, page (every edit local; add lines next to the existing ones; do not reorder or reformat anything else):
  1. Costs & teams dialog HTML: right after the `thMore` `th-row` div (and before `<div class="share-status" id="costStatus"`), add:
     - `<h3 class="th-head">Working hours</h3>`
     - `<p class="note">Blocked hours are also counted only inside these hours, so time at 100% at night or on days off does not count as time lost. Applies for everyone; each person sees them in their own time zone.</p>`
     - a `<div role="group" aria-label="Working days" style="display:flex;gap:12px;flex-wrap:wrap;margin-top:8px;font-size:14px">` with seven `<label><input type="checkbox" data-wh-day="N"> Mon</label>` for N = 1 Mon, 2 Tue, 3 Wed, 4 Thu, 5 Fri, 6 Sat, 7 Sun.
     - `<div class="th-row"><label for="whFrom">From</label><input class="field" id="whFrom" type="time" step="60" style="width:110px" autocomplete="off" data-1p-ignore data-lpignore="true"><span>to</span><input class="field" id="whTo" type="time" step="60" style="width:110px" aria-label="Working hours end" autocomplete="off" data-1p-ignore data-lpignore="true"></div>`
     - `<p class="note" id="whNote" role="status"></p>`
     - Change the `thMore` trailing span text to: `blocked hours a week in working hours or more (a weekly limit hit always counts)`.
  2. Script, next to `TH_DEFAULT` / `thresholds()` (add after `thresholds()`, do not edit it):
     - `const WH_DEFAULT = { days: [1, 2, 3, 4, 5], from: "09:00", to: "18:00" };`
     - `function workHours(p)`: returns the effective `{ days, from, to }` from a prefs object using exactly the I-1 rules (days: `Array.isArray`, keep `Number.isInteger(x) && x >= 1 && x <= 7`, dedupe, sort; empty gives default; times must match `/^([01]\d|2[0-3]):[0-5]\d$/`).
     - `function whLabel(wh)`: days: all 7 gives "every day"; a run of 3 or more consecutive days gives `DOW[first-1] + " to " + DOW[last-1]` (for example "Mon to Fri"); otherwise `DOW` names joined by ", ". Times: `to > from` gives "09:00 to 18:00"; `to < from` gives "22:00 to 06:00 the next day"; equal gives "24 hours from 08:00". Result: days + ", " + times, for example "Mon to Fri, 09:00 to 18:00".
     - `let whDirty = false;`
  3. `computeIns`: add `const hasW = !!(R.wh && typeof R.wh === "object");` near the top. In the row map, after the existing `blkPerWeek` line add `const blkwPerWeek = hasW ? (t.blkw || 0) / Math.max(1, tracked / 7) : blkPerWeek;` and change only the "more" condition and reason to use `blkwPerWeek`, with reason `"Blocked " + hrs(blkwPerWeek) + " a week" + (hasW ? " in working hours" : "") + " on average" + (hw part unchanged) + "."`. After the `BLK` line add `const BLKW = hasW ? sum(totals, (t) => t.blkw || 0) : BLK;`. In `P_` add `BLKW: hasW ? sum(ptot, (t) => t.blkw || 0) : sum(ptot, (t) => t.blk)` (only inside the existing object, as one more key). In `byDay` init add `blkw: 0`; in the daily loop add `b.blkw += hasW ? (x.blkw || 0) : x.blk;`. Add `BLKW, hasW, wh: hasW ? R.wh : null` to the returned object.
  4. `tilesHtml`: change only the blocked tile line. With `c.hasW`: `insTile(hrs(c.BLKW), "Hours blocked in working hours (all accounts)", "All hours: " + hrs(c.BLK) + (P ? " · " + trend(c.BLKW, P.BLKW) : ""))`. Without: the existing tile unchanged.
  5. `accountsHtml`: with `c.hasW`, a new header `<th class="r" title="Working hours: <whLabel>">Blocked in working hours</th>` right after the existing Blocked header, and a new cell `'<td class="r">' + esc(hrs(r.t.blkw || 0)) + "</td>"` right after the existing Blocked cell; `cols` gets `+ (c.hasW ? 1 : 0)`. In the sub line, with `c.hasW`, the needs-more text reads "needs more = blocked Xh or more a week in working hours (" + esc(whLabel(c.wh)) + "), or a weekly limit hit". Without `hasW` everything is as today.
  6. `dailyHtml`: `maxB` and the blocked bars use key `"blkw"` (which equals `blk` when `!hasW`, from step 3). Chart label: with `hasW` "Hours blocked in working hours, all accounts · " + max; tooltip with `hasW`: `day + ": " + hrs(v.blkw) + " blocked in working hours, " + hrs(v.blk) + " in all hours, " + hrs(v.act) + " active"`. Section sub line gets, with `hasW`, " Working hours: " + esc(whLabel(c.wh)) + "." appended. Without `hasW` label and tooltip as today.
  7. `renderIns`: right after the existing `const stale = ...` statement add `const whStale = isAdmin() && !c.hasW ? '<div class="ins-sec"><p class="note" style="margin:0">The database report is older than this page: run supabase/migrations/202612030001_schema.sql again to count blocked hours inside working hours.</p></div>' : "";` and insert `whStale` right after `stale` in the `innerHTML` concatenation. Do not edit the `stale` statement.
  8. CSV: accounts: add `"blocked_hours_working_hours"` right after `"blocked_hours"` in the column list and `blocked_hours_working_hours: c.hasW ? r1((r.t.blkw || 0) / 60) : ""` right after `blocked_hours` in the row. Daily: add `"blocked_minutes_working_hours"` after `"blocked_minutes"` and `blocked_minutes_working_hours: c.hasW ? (x.blkw || 0) : ""`.
  9. Dialog wiring (new code after the existing `$("costDlg").addEventListener("close", ...)` line; do not edit the existing `insCosts` onclick):
     - `function fillWorkHours()`: `const wh = workHours(state.prefs || {});` check each `[data-wh-day]` box whose value is in `wh.days`; set `whFrom`/`whTo` values; `$("whNote").textContent = whNoteText(wh)`.
     - `whNoteText(wh)`: `to < from`: "Runs past midnight: counts as the day it starts on (" + example + ")." where example is "Mon 22:00 to Tue 06:00" built from the first working day; `to === from`: "24 hours from " + from + " on each working day."; otherwise "".
     - `$("insCosts").addEventListener("click", fillWorkHours);`
     - `function saveWorkHours(ev)`: days = checked boxes' numbers, ascending. If none, re-check `ev.target` if it is a day box, set `whNote` to "Keep at least one working day." and return. Read `whFrom.value.slice(0, 5)` and `whTo.value.slice(0, 5)`; if either fails the time regex (for example empty while typing) return without saving. Set `state.prefs.work_days`, `work_from`, `work_to`; `whDirty = true`; `$("costStatus").textContent = "Saved"`; `whNote` from `whNoteText`; `savePrefsSoon(600)`.
     - Listen: `change` on each `[data-wh-day]` box, `change` on `whFrom` and `whTo` (not `input`, so half-typed times are not saved).
     - `$("costDlg").addEventListener("close", async () => { if (!whDirty) return; whDirty = false; await savePrefsNow(); if (INS.open) loadIns(); });`
  10. Page harness, scratchpad only (G7): load the extracted page script into Node `vm` with a stub DOM (a universal `Proxy` stub for `document`, elements, `window`, `navigator`; `localStorage` with `getItem` returning null; `location` with `hash: ""`; no-op timers; `fetch` returning a never-settling promise) and an appended line exposing `computeIns, tilesHtml, accountsHtml, dailyHtml, INS, state` on `globalThis`. If top-level code needs more stubs, add stubs; never edit the page for the harness. Build a fake `history` response with two Accounts (one named `<img src=x onerror=alert(1)>`), a v4 report (with `wh` and `blkw`, one Account with `blk` 3900 and `blkw` 120 over 14 days and `hw` 0, which must come out "ok", one with `hw` 1, which must come out "more") and the same data as a v3 report (no `wh`, no `blkw`). Set `state.role = "admin"`, `INS.data = d`. Render all four functions and the CSV row objects (copy the two row-mapping expressions or call the export handler with `csvDownload` replaced). Check: no `undefined`, no `NaN`, the hostile name only escaped, the v4 output contains "in working hours" and "All hours:", the v3 output contains neither and contains the whStale text only through `renderIns` (check `renderIns` separately if practical, else check the string building by reading).
- Build, glossary: replace the **Working hours** definition (keep the `_Avoid_` line) with: "The weekdays and hours of the day the admin sets for everyone (default Monday to Friday, 9:00 to 18:00). **Blocked** time inside them is the second **Blocked** figure, next to the all-hours one. They are read in the time zone of the person viewing **Insights**. Hours that end at or before they start run past midnight and belong to the weekday they start on."
- Build, README:
  - "Insights" bullets: Five figures: "hours blocked" becomes "hours blocked in working hours (with the all-hours figure on the same tile)". By account: "blocked hours" becomes "blocked hours (all hours and in working hours)". More detail: "usage and blocked hours per day" becomes "usage and blocked hours in working hours per day".
  - The Costs & teams paragraph: add one sentence: "It also sets the **Working hours** (default Monday to Friday, 9:00 to 18:00): blocked time inside them is shown next to the all-hours figure, and Needs more is judged on it (a weekly limit hit always counts). Each viewer sees them in their own time zone." and change "blocked 2 hours" wording there to "blocked 2 hours in working hours" if that is the sentence's meaning.
  - CSV paragraph: mention both blocked columns.
  - "Running the tests" step 3: add "`working_hours_test.ts` changes the shared Working hours while it runs and puts them back afterwards; do not change Costs & teams on the local stack during a run."
- Interfaces: consumes I-2 (`report.wh`, `totals[].blkw`, `daily[].blkw`, `previous.totals[].blkw`) and writes I-1 keys.
- Edge cases: `wh` present but an Account row without `blkw` (treat as 0); `previous` null or not tracked (no trend, tile still shows "All hours"); viewer (Costs & teams hidden, labels from `report.wh`); all seven days checked ("every day"); the admin unchecks the last day (blocked); time cleared (not saved); dialog closed without changes (no reload); prefs saved by another admin meanwhile (the existing whole-blob behaviour, unchanged); filter on a Team or Account (all new sums use the already filtered `totals` and `daily`).
- Skills to read: `build-with-the-user-in-mind`, `timezone-handling` (the "browser zone, clearly labelled" exception), `standard-accessibility-wcag` (labels on checkboxes and time inputs), `debugging-discipline` (syntax check after the edit).
- Done when: G5, G6, G7 pass; `git diff 96d7340 -- netlify-deploy/index.html` shows only the listed additions and the few listed one-line changes (thMore label, the blocked tile line, the more condition and reason, the dailyHtml label and tooltip lines, the CSV column lists and rows, the By account sub line); GLOSSARY and README edits present.

## Worked test cases

All expected numbers follow the SQL rules exactly: a snapshot is blocked when its Weekly meter is at 100; each blocked snapshot counts `span_next` = minutes to the next snapshot of the same Account, at most 35 (5 for the last one); all minutes go to the local day of the snapshot. Every stretch below has blocked snapshots every 30 minutes from its start, while before its end, and one unblocked snapshot (40%) at its end, so every span is exactly 30. "Example dates" are what the planner's Node mirror used (all confirmed); the tests pick dates with `pickDate` so they keep working. Default hours = Mon to Fri 09:00 to 18:00.

| Test | Prefs (via `withWorkHours`) | tz, `days` | Seeded stretches (local times) | Example dates | Expected totals (blk / blkw) | Expected per local day (blk / blkw) | Extra assertions |
|---|---|---|---|---|---|---|---|
| WH1 crosses start and end of a working day | none (`null`: keys removed, default) | Europe/Berlin, 45 | Wednesday W (`pickDate(tz, 3, 7)`): 08:00 to 10:00, and 17:00 to 19:00 | W = 2026-12-09 | 240 / 120 | W: 240 / 120 | `report.wh` deep equals `{days:[1,2,3,4,5], from:"09:00", to:"18:00"}`; `report.v >= 4`; the viewer key's report gives the same totals for this Account (blkw is not hidden from viewers) |
| WH2 nights and a full weekend | none (default) | Europe/Berlin, 45 | Friday F (`pickDate(tz, 5, 10)`) 17:00 to Monday F+3 10:00 (130 blocked snapshots) | F = 2026-12-04 | 3900 / 120 | F: 420 / 60; F+1: 1440 / 0; F+2: 1440 / 0; F+3: 600 / 60 | none |
| WH3 non-UTC zone where a UTC calculation fails | none (default) | America/New_York, 45 | Tuesday T (`pickDate(tz, 2, 7)`): 17:30 to 20:00 (in winter that is 22:30Z to 01:00Z the next UTC day) | T = 2026-12-08 | 150 / 30 | T: 150 / 30 (and no row for T+1) | A UTC-based calculation would give blkw 0 and split the day; asserting `byDay` deep equals the single-day object proves local days and local windows |
| WH4 overnight window, belongs to the day it starts | `{work_days:[1,2,3,4,5], work_from:"22:00", work_to:"06:00"}` | Europe/Berlin, 45 | Friday F (`pickDate(tz, 5, 10)`): F 21:00 to F+1 07:00; and F+2 (Sunday) 21:00 to F+3 (Monday) 07:00 | F = 2026-12-04 | 1200 / 480 | F: 180 / 120; F+1: 420 / 360; F+2: 180 / 0; F+3: 420 / 0 | `report.wh` deep equals `{days:[1,2,3,4,5], from:"22:00", to:"06:00"}`. Saturday shows 360 because Friday's window runs into it (D6); Sunday night counts 0 because Sunday is not a working day; Monday 00:00 to 06:00 counts 0 because Monday's window starts at 22:00 |
| WH5 equal start and end = 24 hours, one working day | `{work_days:[3], work_from:"08:00", work_to:"08:00"}` | Europe/Berlin, 45 | Wednesday W (`pickDate(tz, 3, 7)`) 07:00 to Thursday W+1 09:00 | W = 2026-12-09 | 1560 / 1440 | W: 1020 / 960; W+1: 540 / 480 | `report.wh` deep equals `{days:[3], from:"08:00", to:"08:00"}` |
| WH6 invalid prefs fall back, partly valid days kept | first `{work_days:"weekdays", work_from:"9am", work_to:"25:00"}`, then `{work_days:[5,1,1,9,"3",2.5], work_from:"9:00", work_to:"17:00"}` | Europe/Berlin, 45 | Wednesday W (`pickDate(tz, 3, 7)`): 08:00 to 10:00 (seeded once, before both prefs) | W = 2026-12-09 | first: 120 / 60; second: 120 / 0 | first: W 120 / 60; second: W 120 / 0 | first `report.wh` = `{days:[1,2,3,4,5], from:"09:00", to:"18:00"}`; second `report.wh` = `{days:[1,5], from:"09:00", to:"17:00"}` (Wednesday is not a working day, so 0) |
| WH7 the most recent daylight saving change | `{work_days:[1,2,3,4,5,6,7], work_from:"00:00", work_to:"06:00"}` | America/New_York, `days = ceil((now - start) / 86400000) + 2` (assert `<= 400`) | Find D: the latest local date at least 2 days back where `offsetMin` at `local(D, 00:00)` differs from `offsetMin` at `local(D+1, 00:00)` (search back up to 380 days; US changes fall on Sundays at 02:00). Stretch: D-1 23:00 to D 07:00 | Fall back D = 2026-11-01 (03:00Z to 12:00Z). Spring forward D = 2027-03-14 (04:00Z to 11:00Z) | Fall: 540 / 420. Spring: 420 / 300. In general: blk = (end - start) minutes; blkw = minutes from `local(D, 00:00)` to `local(D, 06:00)` | Fall: D-1: 60 / 0; D: 480 / 420. Spring: D-1: 60 / 0; D: 360 / 300. In general: D-1: 60 / 0; D: (blk - 60) / blkw | The test computes the expected numbers from `local()`, and also asserts the expected blkw is 300 or 420 (never 360), so a calculation that ignores the change would fail |

Every test also asserts the all-hours `blk` figures above, which are exactly what the report returned before this ticket (the `blk` rule is unchanged).

Prefs per test: WH1, WH2, WH3 call `withWorkHours(null, ...)`; the others pass the object shown. WH6 calls `report` twice inside two `withWorkHours` blocks on the same seeded Account.

## Risks and things out of scope

Risks:
- **None of the new SQL runs here.** The two CTEs and the joins are proven only by the Docker run (D3) and by the mirror (G9). A syntax error shows only there or in production. Mitigation: the plan gives the exact SQL; the reviewer reads every SQL line; D14 makes the owner run D1 to D3 before merge. Specific spots to check by eye: `array_agg(distinct ... order by ...)` uses the same expression in both places; `date + integer` then `+ time`; `extract(isodow from <date>)`; the `left join wkw` placed after the full join.
- **Merge conflicts with parallel tickets**, all small and mechanical: `tilesHtml` (the blocked tile line sits right under the Capacity tile line #11 changes); the accounts CSV column list and row (#11 adds `provider` on the same lines); the By account header, cells, `cols` and sub line (#12 adds a forecast column); the Costs & teams dialog (#6 adds a large-context threshold near the Suggestions rows); `computeIns` return object (others add keys). The plan keeps each change to the listed lines so the manager can resolve them by keeping both sides.
- **The report's `v`** may also be bumped by another ticket; the page gates on `report.wh`, and tests assert `v >= 4`.
- **Prefs are one shared blob replaced whole by `set_prefs`.** Two admins editing Costs & teams at once can overwrite each other (existing behaviour, not changed). Tests restore prefs in `finally`; a killed test run could leave local prefs changed (local stack only).
- **Different viewers, different numbers** (D2 A): a viewer in another time zone sees other working-hours figures. Labelled in the glossary and by the existing "Times are in <zone>" footnote. If the owner picks D2 B, that is a follow-up (zone picker plus a `work_tz` key read by the same CTE).
- **Cost of the new CTE**: one lateral of 2 to 3 rows per blocked snapshot. Blocked stretches are written every 30 minutes, so a 400-day range over 10 Accounts is well under a million small rows. Acceptable; no index change.
- **Old database with new page**: falls back to all-hours everywhere and tells admins to run the script (D8). New database with old page: the old page ignores `blkw` and `wh`. No breakage either way.

Out of scope: a fixed team time zone (D2 B); per-Account or per-Team working hours; public holidays; changing the events list or the rebalance tip (both stay on all hours); any edge function change; any deploy; SQL against the hosted database; the Session-limit data gap noted in the spec.
