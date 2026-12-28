-- Full schema for the account usage dashboard (Claude + Codex).
-- Safe to run more than once, and safe on an existing installation:
-- it creates what is missing and never overwrites existing keys or accounts.

create extension if not exists pgcrypto with schema extensions;

-- Single-row settings table (id is always 1).
create table if not exists public.claude_usage_config (
  id            integer primary key default 1 check (id = 1),
  seal_key      text    not null,                 -- base64 of 32 random bytes; encrypts stored tokens (AES-256-GCM)
  dashboard_key text    not null,                 -- admin key, sent as the x-dashboard-key header
  view_key      text    not null,                 -- view-only key, can be rotated from the dashboard
  owner_key     text,                             -- owner key: admin rights plus personal accounts, which nobody else sees
  public_view   boolean not null default false,   -- true = anyone without a key gets view-only access
  prefs         jsonb   not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);

alter table public.claude_usage_config add column if not exists view_key    text;
alter table public.claude_usage_config add column if not exists public_view boolean not null default false;
alter table public.claude_usage_config add column if not exists prefs       jsonb   not null default '{}'::jsonb;
alter table public.claude_usage_config add column if not exists owner_key   text;

-- First install only: generate the keys. Existing rows are left untouched.
insert into public.claude_usage_config (id, seal_key, dashboard_key, view_key)
values (
  1,
  encode(extensions.gen_random_bytes(32), 'base64'),
  encode(extensions.gen_random_bytes(24), 'hex'),
  encode(extensions.gen_random_bytes(18), 'hex')
)
on conflict (id) do nothing;

update public.claude_usage_config
   set view_key = encode(extensions.gen_random_bytes(18), 'hex')
 where view_key is null;
alter table public.claude_usage_config alter column view_key set not null;

-- Owner key, generated once. Get it with: select owner_key from claude_usage_config;
update public.claude_usage_config
   set owner_key = encode(extensions.gen_random_bytes(24), 'hex')
 where owner_key is null;

-- Reporter key, generated once. It can only send Conversation reports.
-- Get it with: select reporter_key from claude_usage_config;
alter table public.claude_usage_config add column if not exists reporter_key text;
update public.claude_usage_config
   set reporter_key = encode(extensions.gen_random_bytes(24), 'hex')
 where reporter_key is null;

-- One row per connected account. Tokens are stored encrypted with seal_key.
create table if not exists public.claude_usage_accounts (
  id              uuid primary key default gen_random_uuid(),
  provider        text    not null default 'claude',
  kind            text    not null,               -- 'oauth' or 'setup_token'
  name            text    not null default '',
  account_email   text    not null default '',
  token_tail      text    not null default '',    -- last 4 characters of what was pasted, for display
  sealed_access   text    not null,
  sealed_refresh  text,
  expires_at      bigint  not null default 0,     -- access token expiry in epoch milliseconds, 0 = unknown
  sort_order      integer not null default 0,
  last_usage      jsonb,
  last_profile    jsonb,
  last_error      text,
  last_fetched_at timestamptz,
  created_at      timestamptz not null default now()
);

alter table public.claude_usage_accounts add column if not exists provider        text    not null default 'claude';
alter table public.claude_usage_accounts add column if not exists sort_order      integer not null default 0;
alter table public.claude_usage_accounts add column if not exists last_usage      jsonb;
alter table public.claude_usage_accounts add column if not exists last_profile    jsonb;
alter table public.claude_usage_accounts add column if not exists last_error      text;
alter table public.claude_usage_accounts add column if not exists last_fetched_at timestamptz;
alter table public.claude_usage_accounts add column if not exists created_at      timestamptz not null default now();
alter table public.claude_usage_accounts add column if not exists needs_reauth     boolean not null default false; -- sign-in died; the card shows Reconnect
alter table public.claude_usage_accounts add column if not exists last_snapshot_at timestamptz;                   -- last row written to claude_usage_history
alter table public.claude_usage_accounts add column if not exists last_snapshot_sig text;                         -- what that row held, to skip unchanged rows
alter table public.claude_usage_accounts add column if not exists last_raw_at      timestamptz;                   -- last time the raw usage response was kept
alter table public.claude_usage_accounts add column if not exists team             text not null default '';      -- for grouping in Insights
alter table public.claude_usage_accounts add column if not exists monthly_cost     numeric;                       -- what the subscription costs per month, for cost figures
alter table public.claude_usage_accounts add column if not exists personal         boolean not null default false; -- only the owner key sees it, its history and its stats

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.claude_usage_accounts'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%provider%'
  ) then
    alter table public.claude_usage_accounts
      add constraint claude_usage_accounts_provider_check check (provider in ('claude', 'codex'));
  end if;
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.claude_usage_accounts'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%kind%'
  ) then
    alter table public.claude_usage_accounts
      add constraint claude_usage_accounts_kind_check check (kind in ('oauth', 'setup_token'));
  end if;
end $$;

create index if not exists claude_usage_accounts_order_idx
  on public.claude_usage_accounts (sort_order, created_at);

-- Lock both tables down. Only the edge function (service role, which bypasses
-- row level security) may read or write them. No policies are created on purpose.
alter table public.claude_usage_config   enable row level security;
alter table public.claude_usage_accounts enable row level security;
revoke all on public.claude_usage_config   from anon, authenticated;
revoke all on public.claude_usage_accounts from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Usage history. The edge function writes one row per account every 5 minutes
-- (pg_cron below, plus whenever the dashboard is open). Rows where nothing changed
-- are only written every 30 minutes; the raw usage response is kept once an hour.
-- No foreign key on purpose: removing an account keeps its history.
create table if not exists public.claude_usage_history (
  id            bigint generated always as identity primary key,
  account_id    uuid        not null,
  provider      text        not null default 'claude',
  account_name  text        not null default '',
  account_email text        not null default '',
  taken_at      timestamptz not null default now(),
  meters        jsonb       not null default '[]'::jsonb, -- [{key, label, kind, percent, resets_at}], kind = session | weekly | surface | extra | other
  usage         jsonb                                     -- raw usage response, for anything the flattening misses
);
alter table public.claude_usage_history add column if not exists plan text not null default '';
-- Copied from the account when the row is written (and updated when the account is switched), so a
-- personal account's history stays private even after the account is removed.
alter table public.claude_usage_history add column if not exists personal boolean not null default false;
update public.claude_usage_history h set personal = true
  from public.claude_usage_accounts a
 where a.id = h.account_id and a.personal and not h.personal;

create index if not exists claude_usage_history_account_idx on public.claude_usage_history (account_id, taken_at);
create index if not exists claude_usage_history_taken_idx   on public.claude_usage_history (taken_at);

alter table public.claude_usage_history enable row level security;
revoke all on public.claude_usage_history from anon, authenticated;

-- One row per limit per snapshot.
create or replace view public.claude_usage_history_meters with (security_invoker = true) as
select h.id as snapshot_id, h.account_id, h.provider, h.account_name, h.account_email, h.taken_at,
       m->>'key' as meter_key, m->>'label' as label, m->>'kind' as meter_kind,
       (m->>'percent')::numeric as percent,
       nullif(m->>'resets_at', '')::timestamptz as resets_at,
       (m->>'used_credits')::numeric as used_credits,
       (m->>'used_usd')::numeric as used_usd
  from public.claude_usage_history h
 cross join lateral jsonb_array_elements(h.meters) m;

-- One row per account per limit window (identified by when it resets), with the peak seen.
-- The peak of a finished window is how much of that window was actually used.
-- resets_at is rounded to 10 minutes because providers report it with small jitter.
create or replace view public.claude_usage_windows with (security_invoker = true) as
select account_id, provider,
       (array_agg(account_name order by taken_at desc))[1] as account_name,
       meter_key,
       (array_agg(label order by taken_at desc))[1] as label,
       (array_agg(meter_kind order by taken_at desc))[1] as meter_kind,
       to_timestamp(round(extract(epoch from resets_at) / 600) * 600) as window_end,
       max(percent) as peak_percent,
       count(*) as samples,
       min(taken_at) as first_seen,
       max(taken_at) as last_seen
  from public.claude_usage_history_meters
 where resets_at is not null and percent is not null
 group by account_id, provider, meter_key, to_timestamp(round(extract(epoch from resets_at) / 600) * 600);

revoke all on public.claude_usage_history_meters from anon, authenticated;
revoke all on public.claude_usage_windows        from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Insights report for one time range, as JSON. Used by the History view.
-- Personal accounts' history is left out unless p_personal is true (only for the owner key).
-- Usage is measured in "points": percentage points of a limit used. 100 weekly
-- points = one account's whole weekly limit. A point is counted when a limit's %
-- goes up between two checks (or from 0 after the limit resets).
-- Product rows (kind surface) only count when they hold weekly points (of_limit); older rows held a share and are skipped.
--   totals    per account: weekly/session points, extra-usage credits, usage credits in dollars (u), active and blocked minutes, limits hit
--   daily     the same per local day
--   blkw      (in totals and daily) blocked minutes inside Working hours: the part of each blocked
--             snapshot's span inside a working window, on the snapshot's local day like blk (ticket #10)
--   wh        the Working hours used: prefs work_days, work_from, work_to, or Mon to Fri 09:00 to 18:00
--   heat      weekly/session points by weekday (1 = Monday) and local hour
--   surfaces  points per product (Claude Code, chat, ...), per capped model (kind model, e.g. Fable); other = model and app limits
--   events    each stretch of time an account sat at a limit
--   windows   each limit window that ended in the range, with its peak and when it hit 100%
--             (kind model: the most weekly points a capped model used in that weekly window)
drop function if exists public.claude_usage_report(timestamptz, timestamptz, text, boolean);
create or replace function public.claude_usage_report(
  p_since timestamptz, p_until timestamptz, p_tz text default 'UTC', p_summary boolean default false, p_personal boolean default false
) returns jsonb
language sql stable
set search_path = public
as $fn$
with
m as (
  select h.account_id as a, h.taken_at as t, x->>'key' as k, x->>'label' as l, x->>'kind' as kind,
         (x->>'percent')::numeric as p, nullif(x->>'resets_at', '')::timestamptz as r,
         (x->>'used_credits')::numeric as c, (x->>'used_usd')::numeric as u, (x->>'minutes')::int as mins
    from public.claude_usage_history h
   cross join lateral jsonb_array_elements(h.meters) x
   where h.taken_at >= p_since - interval '2 days' and h.taken_at < p_until
     and (p_personal or not h.personal)
     and (x->>'kind' is distinct from 'surface' or (x->>'of_limit')::boolean is true)
),
d as (
  select m.*, lag(t) over w as pt, lag(p) over w as pp, lag(r) over w as pr, lag(c) over w as pc, lag(u) over w as pu
    from m window w as (partition by a, k order by t)
),
dd as (
  select a, t, k, l, kind, p,
         case when pt is null or p is null then null
              when (r is null and pr is null) or abs(extract(epoch from (r - pr))) < 600 then greatest(p - coalesce(pp, 0), 0)
              else p end as dp,
         case when pc is null or c is null then null when c >= pc then c - pc else c end as dc,
         case when pu is null or u is null then null when u >= pu then u - pu else u end as du
    from d
   where t >= p_since
),
s as (
  select a, t,
         max(p) filter (where kind in ('session', 'weekly')) as top,
         (array_agg(l order by p desc) filter (where kind in ('session', 'weekly')))[1] as top_l,
         coalesce(sum(dp) filter (where kind in ('session', 'weekly')), 0) > 0 as active
    from dd group by a, t
),
s2 as (
  select s.*,
         least(coalesce(extract(epoch from (lead(t) over w - t)) / 60, 5), 35) as span_next,
         least(coalesce(extract(epoch from (t - lag(t) over w)) / 60, 5), 10) as span_prev,
         coalesce(top, 0) >= 100 as blocked
    from s window w as (partition by a order by t)
),
s3 as (
  select s2.*, sum(case when blocked then 0 else 1 end) over (partition by a order by t) as grp from s2
),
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
pts as (
  select a, (t at time zone p_tz)::date as day,
         sum(dp) filter (where kind = 'weekly') as w, sum(dp) filter (where kind = 'session') as sp,
         sum(dc) filter (where kind = 'extra') as x, sum(du) filter (where kind = 'spend') as u
    from dd group by a, day
),
mns as (
  select a, (t at time zone p_tz)::date as day,
         coalesce(sum(span_prev) filter (where active), 0) as act, coalesce(sum(span_next) filter (where blocked), 0) as blk
    from s3 group by a, day
),
daily as (
  select coalesce(pts.a, mns.a) as a, coalesce(pts.day, mns.day) as day,
         coalesce(w, 0) as w, coalesce(sp, 0) as s, coalesce(x, 0) as x, coalesce(u, 0) as u, coalesce(act, 0) as act, coalesce(blk, 0) as blk,
         coalesce(wkw.blkw, 0) as blkw
    from pts full join mns on pts.a = mns.a and pts.day = mns.day
    -- every wkw row has a matching mns row (both come from blocked snapshots in s3)
    left join wkw on wkw.a = mns.a and wkw.day = mns.day
),
win as (
  select a, k, (array_agg(l order by t desc))[1] as l, (array_agg(kind order by t desc))[1] as kind,
         to_timestamp(round(extract(epoch from r) / 600) * 600) as e, max(mins) as mins,
         max(p) as peak, min(t) as f, max(t) as la, count(*) as n, min(t) filter (where p >= 100) as hit
    from m
   where r is not null and kind in ('session', 'weekly', 'other', 'model')
   group by a, k, to_timestamp(round(extract(epoch from r) / 600) * 600)
),
win_in as (
  select * from win where e >= p_since and e < p_until + interval '8 days'
),
tot as (
  select a, sum(w) as w, sum(s) as s, sum(x) as x, sum(u) as u, sum(act) as act, sum(blk) as blk, sum(blkw) as blkw from daily group by a
),
-- A limit counts as hit in the range when it reached 100% inside the range, also in a window that has not reset yet.
hits as (
  select a, count(*) filter (where kind = 'session') as hs, count(*) filter (where kind = 'weekly') as hw
    from win where hit >= p_since and hit < p_until group by a
),
names as (
  select distinct on (account_id) account_id as a, account_name as n, provider as pr, plan, taken_at as last
    from public.claude_usage_history
   where taken_at >= p_since - interval '2 days' and taken_at < p_until
     and (p_personal or not personal)
   order by account_id, taken_at desc
)
select jsonb_build_object(
  'v', 4,
  'since', p_since, 'until', p_until, 'tz', p_tz,
  'wh', (select jsonb_build_object('days', to_jsonb(days), 'from', wf, 'to', wt) from wh),
  'first_at', (select min(taken_at) from public.claude_usage_history where p_personal or not personal),
  'snapshots', (select count(distinct (a, t)) from dd),
  'names', (select coalesce(jsonb_agg(jsonb_build_object('a', a, 'n', n, 'pr', pr, 'plan', plan, 'last', last)), '[]') from names),
  'totals', (select coalesce(jsonb_agg(jsonb_build_object(
               'a', tot.a, 'w', round(tot.w, 2), 's', round(tot.s, 2), 'x', round(tot.x, 2), 'u', round(tot.u, 2), 'act', round(tot.act), 'blk', round(tot.blk), 'blkw', round(tot.blkw),
               'hs', coalesce(hits.hs, 0), 'hw', coalesce(hits.hw, 0))), '[]')
               from tot left join hits on hits.a = tot.a),
  'daily', case when p_summary then null else (select coalesce(jsonb_agg(jsonb_build_object(
               'a', a, 'd', day, 'w', round(w, 2), 's', round(s, 2), 'x', round(x, 2), 'u', round(u, 2), 'act', round(act), 'blk', round(blk), 'blkw', round(blkw)) order by day), '[]') from daily) end,
  'heat', case when p_summary then null else (select coalesce(jsonb_agg(jsonb_build_object('a', a, 'dow', dow, 'h', h, 'w', round(w, 2), 's', round(sp, 2))), '[]') from (
               select a, extract(isodow from t at time zone p_tz)::int as dow, extract(hour from t at time zone p_tz)::int as h,
                      coalesce(sum(dp) filter (where kind = 'weekly'), 0) as w, coalesce(sum(dp) filter (where kind = 'session'), 0) as sp
                 from dd group by 1, 2, 3) q where w > 0 or sp > 0) end,
  'surfaces', case when p_summary then null else (select coalesce(jsonb_agg(jsonb_build_object('a', a, 'k', k, 'l', l, 'kind', kind, 'p', round(p, 2))), '[]') from (
               select a, k, kind, (array_agg(l order by t desc))[1] as l, sum(dp) as p
                 from dd where kind in ('surface', 'model', 'other') group by a, k, kind) q where p > 0) end,
  'events', case when p_summary then null else (select coalesce(jsonb_agg(jsonb_build_object('a', a, 'start', st, 'end', en, 'min', round(mn), 'l', l) order by st desc), '[]') from (
               select a, min(t) as st, max(t + span_next::float8 * interval '1 minute') as en, sum(span_next) as mn, (array_agg(top_l order by t))[1] as l
                 from s3 where blocked group by a, grp) q) end,
  'windows', case when p_summary then null else (select coalesce(jsonb_agg(jsonb_build_object(
               'a', a, 'k', k, 'l', l, 'kind', kind, 'e', e, 'mins', mins, 'peak', round(peak, 2), 'f', f, 'la', la, 'n', n, 'hit', hit) order by e), '[]') from win_in) end
);
$fn$;

revoke all on function public.claude_usage_report(timestamptz, timestamptz, text, boolean, boolean) from public, anon, authenticated;
grant execute on function public.claude_usage_report(timestamptz, timestamptz, text, boolean, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- Conversation reports. A Reporter on each Machine sends token totals per
-- (Conversation, UTC day, model, agent kind). Each report holds the running total so far,
-- so a later report replaces the stored row, the same report again changes nothing, and
-- an older report is ignored. Only counts are stored, never prompts or replies.
-- No foreign key on purpose: removing an Account keeps its reports. They are matched to
-- Accounts by email when Insights is read (see claude_usage_conversations_report).
create table if not exists public.claude_usage_conversations (
  conversation_id   text        not null,               -- Claude Code's session id for the Conversation
  day               date        not null,               -- UTC day
  model             text        not null,
  agent             text        not null check (agent in ('main', 'sub')),
  account_email     text        not null,               -- as reported; matched case-insensitively at read time
  project           text        not null default '',    -- folder name only
  machine           text        not null default '',    -- Machine name as reported
  client_version    text        not null default '',    -- Claude Code version
  requests          integer     not null default 0,
  input_tokens      bigint      not null default 0,
  cache_write_tokens bigint     not null default 0,     -- every cache write, 5-minute and 1-hour
  cache_write_1h_tokens bigint  not null default 0,     -- the part of cache_write_tokens written to the 1-hour cache; 0 when not reported
  cache_read_tokens bigint      not null default 0,
  output_tokens     bigint      not null default 0,
  max_context       bigint      not null default 0,     -- largest input + cache tokens in one request
  tool_calls        integer     not null default 0,
  tool_errors       integer     not null default 0,
  first_at          timestamptz not null,               -- activity inside this row
  last_at           timestamptz not null,
  received_at       timestamptz not null default now(), -- first stored
  updated_at        timestamptz not null default now(), -- last changed
  primary key (conversation_id, day, model, agent)
);

alter table public.claude_usage_conversations add column if not exists cache_write_1h_tokens bigint not null default 0;

create index if not exists claude_usage_conversations_day_idx on public.claude_usage_conversations (day);
create index if not exists claude_usage_conversations_email_idx on public.claude_usage_conversations (lower(account_email));

-- One row per Machine that has sent reports. display_name is set by people, never by a report.
create table if not exists public.claude_usage_machines (
  name             text        primary key,             -- as reported
  display_name     text        not null default '',
  first_seen_at    timestamptz not null default now(),
  last_reported_at timestamptz not null default now(),
  last_version     text        not null default ''
);

-- Locked like the other tables: only the edge function (service role) may use them.
alter table public.claude_usage_conversations enable row level security;
alter table public.claude_usage_machines enable row level security;
revoke all on public.claude_usage_conversations from anon, authenticated;
revoke all on public.claude_usage_machines from anon, authenticated;

-- Stores a batch of Conversation reports (already checked by the edge function).
-- p_rows is a JSON array whose keys are the column names of claude_usage_conversations.
-- The edge function rejects two rows with the same key before calling, because one
-- statement may not change the same row twice.
-- A stored row is replaced only when the report is the same age or newer and something differs.
-- Returns {"inserted", "updated", "unchanged"}; an empty or null array writes nothing.
create or replace function public.claude_usage_ingest(p_rows jsonb) returns jsonb
language plpgsql volatile
set search_path = public
as $fn$
declare
  n_rows int;
  n_ins  int := 0;
  n_upd  int := 0;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return jsonb_build_object('inserted', 0, 'updated', 0, 'unchanged', 0);
  end if;
  n_rows := jsonb_array_length(p_rows);
  if n_rows = 0 then
    return jsonb_build_object('inserted', 0, 'updated', 0, 'unchanged', 0);
  end if;

  with r as (
    select * from jsonb_populate_recordset(null::public.claude_usage_conversations, p_rows)
  ),
  up as (
    insert into public.claude_usage_conversations as c (
      conversation_id, day, model, agent, account_email, project, machine, client_version,
      requests, input_tokens, cache_write_tokens, cache_write_1h_tokens, cache_read_tokens, output_tokens, max_context,
      tool_calls, tool_errors, first_at, last_at
    )
    select conversation_id, day, model, agent, account_email, project, machine, client_version,
           requests, input_tokens, cache_write_tokens,
           coalesce(cache_write_1h_tokens, 0), -- absent when the edge function is older than this script
           cache_read_tokens, output_tokens, max_context,
           tool_calls, tool_errors, first_at, last_at
      from r
    on conflict (conversation_id, day, model, agent) do update set
      account_email      = excluded.account_email,
      project            = excluded.project,
      machine            = excluded.machine,
      client_version     = excluded.client_version,
      requests           = excluded.requests,
      input_tokens       = excluded.input_tokens,
      cache_write_tokens = excluded.cache_write_tokens,
      cache_write_1h_tokens = excluded.cache_write_1h_tokens,
      cache_read_tokens  = excluded.cache_read_tokens,
      output_tokens      = excluded.output_tokens,
      max_context        = excluded.max_context,
      tool_calls         = excluded.tool_calls,
      tool_errors        = excluded.tool_errors,
      first_at           = excluded.first_at,
      last_at            = excluded.last_at,
      updated_at         = now()
    where excluded.last_at >= c.last_at
      and (c.account_email, c.project, c.machine, c.client_version, c.requests, c.input_tokens,
           c.cache_write_tokens, c.cache_write_1h_tokens, c.cache_read_tokens, c.output_tokens, c.max_context,
           c.tool_calls, c.tool_errors, c.first_at, c.last_at)
          is distinct from
          (excluded.account_email, excluded.project, excluded.machine, excluded.client_version,
           excluded.requests, excluded.input_tokens, excluded.cache_write_tokens, excluded.cache_write_1h_tokens,
           excluded.cache_read_tokens, excluded.output_tokens, excluded.max_context,
           excluded.tool_calls, excluded.tool_errors, excluded.first_at, excluded.last_at)
    returning (xmax = 0) as ins
  )
  select count(*) filter (where ins), count(*) filter (where not ins)
    into n_ins, n_upd
    from up;

  -- Machines: name, last report time and Claude Code version. Never touches display_name or first_seen_at.
  -- last_reported_at moves on every batch, even one that changes no Conversation row: it says the Machine is still reporting.
  insert into public.claude_usage_machines as m (name, last_reported_at, last_version)
  select distinct on (machine) machine, now(), client_version
    from jsonb_populate_recordset(null::public.claude_usage_conversations, p_rows)
   where machine <> ''
   order by machine, last_at desc
  on conflict (name) do update set
    last_reported_at = now(),
    last_version     = excluded.last_version;

  return jsonb_build_object('inserted', n_ins, 'updated', n_upd, 'unchanged', n_rows - n_ins - n_upd);
end;
$fn$;

revoke all on function public.claude_usage_ingest(jsonb) from public, anon, authenticated;
grant execute on function public.claude_usage_ingest(jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Weights for Weighted tokens: one row per model pattern, tried in ord order against the
-- lower-cased model name; the first match wins and the last row (empty pattern) is the
-- default for any other model. Unit: 1 = one fresh input token on Claude Opus 5.5.
-- Each weight is the public API price divided by Opus 5.5's input price ($4 per million),
-- from https://platform.claude.com/docs/en/about-claude/pricing as read on 2026-12-28.
-- w_cw is the 5-minute cache write price. A 1-hour cache write costs twice the input price on
-- every model, so claude_usage_conversations_report uses w_in * 2 for it. Haiku 5.5 uses its
-- prices for prompts up to 100K tokens. The version 5 rows do not match a later 5.x model
-- (5-7, 5-10): a model not listed yet uses its family's "Other" row. An estimate: the provider does not publish how tokens count against
-- the Limits. To correct a weight, edit this list and run the script again.
create or replace function public.claude_usage_weights()
returns table (ord int, pat text, l text, w_in numeric, w_cw numeric, w_cr numeric, w_out numeric)
language sql immutable
set search_path = public
as $fn$
  select * from (values
    (10, '(fable|mythos)-5-2', 'Fable 5.2', 2::numeric, 2.5::numeric, 0.05::numeric, 10::numeric),
    (20, '(fable|mythos)-5-1', 'Fable 5.1', 2.5, 3.125, 0.0625, 12.5),
    (30, '(fable|mythos)-5(?!-\d{1,2}(\D|$))', 'Fable 5', 2.5, 3.125, 0.25, 12.5),
    (40, 'opus-5-[56]', 'Opus 5.5 and 5.6', 1, 1.25, 0.05, 5),
    (50, 'opus-(5(?!-\d{1,2}(\D|$))|4-[5-8])', 'Opus 4.5 to 5', 1.25, 1.5625, 0.125, 6.25),
    (60, 'opus-4', 'Opus 4 and 4.1', 3.75, 4.6875, 0.375, 18.75),
    (70, 'sonnet-5-[56]', 'Sonnet 5.5 and 5.6', 0.5, 0.625, 0.025, 2.5),
    (80, 'sonnet-5(?!-\d{1,2}(\D|$))', 'Sonnet 5', 0.5, 0.625, 0.05, 2.5),
    (90, 'sonnet-4', 'Sonnet 4 to 4.6', 0.75, 0.9375, 0.075, 3.75),
    (100, 'haiku-5-5', 'Haiku 5.5', 0.025, 0.03125, 0.0025, 0.125),
    (110, 'haiku-4-5', 'Haiku 4.5', 0.25, 0.3125, 0.025, 1.25),
    (120, 'fable|mythos', 'Other Fable', 2, 2.5, 0.05, 10),
    (130, 'opus', 'Other Opus', 1, 1.25, 0.05, 5),
    (140, 'sonnet', 'Other Sonnet', 0.5, 0.625, 0.025, 2.5),
    (150, 'haiku', 'Other Haiku', 0.25, 0.3125, 0.025, 1.25),
    (999, '', 'Any other model (default)', 1, 1.25, 0.05, 5)
  ) v(ord, pat, l, w_in, w_cw, w_cr, w_out)
$fn$;

revoke all on function public.claude_usage_weights() from public, anon, authenticated;
grant execute on function public.claude_usage_weights() to service_role;

-- Top Conversations for one time range, as JSON. Used by Insights.
-- A row counts when its activity overlaps the range. Reports are matched to Claude Accounts
-- by email, case-insensitively (a Codex Account never matches). When two Accounts share an
-- email the earliest created wins and the row is personal if any of them is personal.
-- Reports that match no current Claude Account (including the email of a removed Account)
-- and reports of Personal accounts are left out before anything is counted, unless p_personal
-- is true (only for the owner key).
-- p_opts.top = Conversations returned per Account (1 to 100, default 25); unmatched ones
-- are grouped under one null Account and limited the same way.
--   any     at least one report is visible to this caller, in any range
--   counts  number of Conversations in the range per Account (a null for unmatched)
--   top     per Conversation: c id, a/an Account id and name, e email, p personal, pr Project,
--           mc Machine, ms models (most tokens first), start/end/mins, req, in/cw/cr/out token kinds,
--           tot their sum, ctx largest context, tools/terr tool calls and errors, sub has sub-agent rows,
--           stot/swt/sreq the sub-agent rows' total tokens, Weighted tokens and requests
--           k the Machine name as reported (mc is the display name when one is set)
-- p_opts.pr (Project as stored), p_opts.mc (Machine as reported) and p_opts.models (array of exact
-- model names) are row level filters: they narrow counts, top, projects, models, agents, machines, big and
-- bigc, and never any. Missing or empty means no filter; models that is not an array is ignored.
--   v         result version, 4
--   wt        Weighted tokens (see claude_usage_weights), on top, big, projects, models and machines.
--   ep        estimated weekly Points = the Account's covered weekly Points times wt over the Account's
--             Weighted tokens in the range (no row filters); null for unmatched rows.
--   top       per Account, the union of the top N by tot and the top N by wt.
--   cov       per visible Claude Account: w weekly Points measured in the range, wc the part during Active
--             time with Conversation reports, act/actc Active time minutes and the covered part, wt Weighted
--             tokens. Weekly Points and Active time follow claude_usage_report exactly. A snapshot interval
--             is covered when a visible report row of the Account has first_at <= t and last_at + 10 minutes
--             >= t minus the interval's span. Never filtered by pr, mc or models.
--   wts       the weights used.
--   big_ctx   the large-context mark: prefs.conv_large_ctx from claude_usage_config when it is a
--             number (default 150000), clamped to 1000..10000000
--   projects  per Account (null for unmatched) and Project: n Conversations, req, in/cw/cr/out, tot, ctx
--             largest context; most tokens first, at most 100 per Account
--   models    per Account and model: n Conversations, req, in/cw/cr/out, tot; most tokens first
--   agents    per Account (null for unmatched) and agent kind ag ('main' or 'sub'): n Conversations, req,
--             in/cw/cr/out, tot, wt, ep; follows pr, mc and models like models
--   machines  per Account and Machine: k as reported, mc display name, n, req, in/cw/cr/out, tot;
--             most tokens first, at most 100 per Account
--   big       Conversations whose ctx reaches big_ctx, same fields as top (e only when p_personal,
--             owner key), largest context first, limited like top per Account
--   bigc      number of such Conversations per Account
create or replace function public.claude_usage_conversations_report(
  p_since timestamptz, p_until timestamptz, p_tz text default 'UTC', p_personal boolean default false, p_opts jsonb default '{}'::jsonb
) returns jsonb
language sql stable
set search_path = public
as $fn$
with
acc_now as (
  select lower(account_email) as em, id, name, personal, created_at as at
    from public.claude_usage_accounts
   where provider = 'claude' and account_email <> ''
),
pick as (
  select distinct on (em) em, id, name from acc_now order by em, at, id
),
priv as (
  select em, bool_or(personal) as pers from acc_now group by em
),
lim as (
  select least(greatest(coalesce((p_opts->>'top')::int, 25), 1), 100) as n
),
f as (
  -- Row level filters from p_opts.
  select nullif(p_opts->>'pr', '') as pr,
         nullif(p_opts->>'mc', '') as mc,
         case when jsonb_typeof(p_opts->'models') = 'array'
              then array(select jsonb_array_elements_text(p_opts->'models')) end as ms
),
thr as (
  -- Large-context mark: only a JSON number counts, anything else falls back to 150000.
  select least(greatest(coalesce(
           (select case when jsonb_typeof(prefs->'conv_large_ctx') = 'number'
                        then round((prefs->>'conv_large_ctx')::numeric) end
              from public.claude_usage_config where id = 1),
           150000), 1000), 10000000)::bigint as n
),
wtab as (
  select ord, pat, l, w_in, w_cw, w_cr, w_out from public.claude_usage_weights()
),
rv as (
  -- Every visible row in the range, no row filters: shares and coverage read this (through rw).
  -- The range filter sits on the base table so claude_usage_conversations_day_idx is used.
  select c.*, pick.id as aid, pick.name as aname, coalesce(priv.pers, false) as pers,
         c.input_tokens + c.cache_write_tokens + c.cache_read_tokens + c.output_tokens as tk
    from public.claude_usage_conversations c
    left join pick on pick.em = lower(c.account_email)
    left join priv on priv.em = lower(c.account_email)
   where c.day >= (p_since at time zone 'UTC')::date - 1 and c.day <= (p_until at time zone 'UTC')::date
     and c.last_at >= p_since and c.first_at < p_until
     and (p_personal or (pick.id is not null and not coalesce(priv.pers, false)))
),
wm as (
  -- The weights of the first matching row (by ord) for each model name.
  select x.model, w.w_in, w.w_cw, w.w_cr, w.w_out
    from (select distinct model from rv) x
   cross join lateral (select t.w_in, t.w_cw, t.w_cr, t.w_out
                         from wtab t where lower(x.model) ~ t.pat order by t.ord limit 1) w
),
rw as (
  select rv.*,
         rv.input_tokens * wm.w_in + (rv.cache_write_tokens - rv.cache_write_1h_tokens) * wm.w_cw
           + rv.cache_write_1h_tokens * wm.w_in * 2 -- 1-hour cache writes: twice the input price
           + rv.cache_read_tokens * wm.w_cr + rv.output_tokens * wm.w_out as wtk
    from rv join wm on wm.model = rv.model
),
rr as (
  -- Rows after the row level filters from p_opts: every Conversation figure reads this.
  select rw.* from rw cross join f
   where (f.pr is null or rw.project = f.pr)
     and (f.mc is null or rw.machine = f.mc)
     and (f.ms is null or rw.model = any(f.ms))
),
acw as (
  select aid as a, sum(wtk) as wt from rw where aid is not null group by aid
),
cacc as (
  -- Claude Accounts whose coverage this key may see.
  select a.id as a
    from public.claude_usage_accounts a
    left join priv on priv.em = lower(a.account_email)
   where a.provider = 'claude' and (p_personal or (not a.personal and not coalesce(priv.pers, false)))
),
hm as (
  -- Copy of claude_usage_report's m, d and dd (weekly Points and Active time), only the columns needed.
  select h.account_id as a, h.taken_at as t, x->>'key' as k, x->>'kind' as kind,
         (x->>'percent')::numeric as p, nullif(x->>'resets_at', '')::timestamptz as r
    from public.claude_usage_history h
   cross join lateral jsonb_array_elements(h.meters) x
   where h.taken_at >= p_since - interval '2 days' and h.taken_at < p_until
     and (p_personal or not h.personal)
     and (x->>'kind' is distinct from 'surface' or (x->>'of_limit')::boolean is true)
     and h.account_id in (select a from cacc)
),
hd as (
  select hm.*, lag(t) over w as pt, lag(p) over w as pp, lag(r) over w as pr
    from hm window w as (partition by a, k order by t)
),
hdd as (
  select a, t, kind,
         case when pt is null or p is null then null
              when (r is null and pr is null) or abs(extract(epoch from (r - pr))) < 600 then greatest(p - coalesce(pp, 0), 0)
              else p end as dp
    from hd
   where t >= p_since
),
hs as (
  select a, t,
         coalesce(sum(dp) filter (where kind = 'weekly'), 0) as w,
         coalesce(sum(dp) filter (where kind in ('session', 'weekly')), 0) > 0 as active
    from hdd group by a, t
),
hsp as (
  -- span: minutes since the previous snapshot of the Account (any snapshot), capped at 10, numeric like span_prev.
  select hs.*,
         least(coalesce(extract(epoch from (t - lag(t) over (partition by a order by t))) / 60, 5), 10) as span
    from hs
),
ev as (
  -- Snapshot intervals with Active time (typ 1) and report rows (typ 0, reach = last activity plus 10 minutes).
  select a, t as at, 1 as typ, w, span, null::timestamptz as re from hsp where active
  union all
  select aid, first_at, 0, null::numeric, null::numeric, last_at + interval '10 minutes'
    from rw where aid is not null
),
sw as (
  -- One sort: reach = the latest end of any report row that started at or before this point.
  select ev.*, max(re) over (partition by a order by at, typ rows between unbounded preceding and current row) as reach
    from ev
),
cv as (
  select a, sum(span) as act,
         coalesce(sum(w) filter (where reach >= at - span::float8 * interval '1 minute'), 0) as wc,
         coalesce(sum(span) filter (where reach >= at - span::float8 * interval '1 minute'), 0) as actc
    from sw where typ = 1 group by a
),
hw as (
  select a, sum(w) as w from hs group by a
),
cov as (
  select c.a, coalesce(hw.w, 0) as w, coalesce(cv.wc, 0) as wc, coalesce(cv.act, 0) as act,
         coalesce(cv.actc, 0) as actc, coalesce(acw.wt, 0) as wt
    from cacc c
    left join hw on hw.a = c.a
    left join cv on cv.a = c.a
    left join acw on acw.a = c.a
   where coalesce(hw.w, 0) > 0 or coalesce(cv.act, 0) > 0 or coalesce(acw.wt, 0) > 0
),
est as (
  select a, wt as awt, wc from cov where wt > 0
),
mt as (
  select conversation_id, aid, model, sum(tk) as mtot from rr group by conversation_id, aid, model
),
mm as (
  -- One grouped pass for every Conversation's model list (most tokens first).
  select conversation_id, coalesce(aid, '00000000-0000-0000-0000-000000000000'::uuid) as ak,
         jsonb_agg(model order by mtot desc, model) as ms
    from mt group by conversation_id, aid
),
conv as (
  select conversation_id as c, aid as a,
         (array_agg(aname order by last_at desc))[1] as an,
         (array_agg(account_email order by last_at desc))[1] as e,
         bool_or(pers) as p,
         (array_agg(project order by last_at desc))[1] as pr,
         (array_agg(machine order by last_at desc))[1] as mach,
         min(first_at) as st, max(last_at) as en,
         sum(requests)::bigint as req, sum(input_tokens)::bigint as inp,
         sum(cache_write_tokens)::bigint as cw, sum(cache_read_tokens)::bigint as cr,
         sum(output_tokens)::bigint as outp, sum(tk)::bigint as tot, sum(wtk) as wt,
         max(max_context) as ctx, sum(tool_calls)::bigint as tools, sum(tool_errors)::bigint as terr,
         bool_or(agent = 'sub') as sub,
         coalesce(sum(tk) filter (where agent = 'sub'), 0)::bigint as stot,
         coalesce(sum(wtk) filter (where agent = 'sub'), 0) as swt,
         coalesce(sum(requests) filter (where agent = 'sub'), 0)::bigint as sreq
    from rr group by conversation_id, aid
),
cm as (
  select conv.*,
         coalesce(nullif(m.display_name, ''), conv.mach) as mc,
         round(extract(epoch from conv.en - conv.st) / 60)::int as mins,
         coalesce(mm.ms, '[]'::jsonb) as ms
    from conv
    left join public.claude_usage_machines m on m.name = conv.mach
    left join mm on mm.conversation_id = conv.c
                and mm.ak = coalesce(conv.a, '00000000-0000-0000-0000-000000000000'::uuid)
),
cme as (
  -- ep: the Account's covered weekly Points times this share of its Weighted tokens (est reads unfiltered rows).
  select cm.*, case when est.awt > 0 then round(est.wc * cm.wt / est.awt, 2) when cm.a is not null then 0 end as ep
    from cm left join est on est.a = cm.a
),
ranked as (
  select cme.*, row_number() over (partition by a order by tot desc, st, c) as rn,
         row_number() over (partition by a order by wt desc, tot desc, st, c) as rnw
    from cme
),
prj as (
  select aid as a, project as pr, count(distinct conversation_id) as n,
         sum(requests)::bigint as req, sum(input_tokens)::bigint as inp,
         sum(cache_write_tokens)::bigint as cw, sum(cache_read_tokens)::bigint as cr,
         sum(output_tokens)::bigint as outp, sum(tk)::bigint as tot, sum(wtk) as wt, max(max_context) as ctx,
         row_number() over (partition by aid order by sum(wtk) desc, sum(tk) desc, project) as rn
    from rr group by aid, project
),
prj2 as (
  select prj.*, case when est.awt > 0 then round(est.wc * prj.wt / est.awt, 2) when prj.a is not null then 0 end as ep
    from prj left join est on est.a = prj.a
),
mdl as (
  select aid as a, model as m, count(distinct conversation_id) as n,
         sum(requests)::bigint as req, sum(input_tokens)::bigint as inp,
         sum(cache_write_tokens)::bigint as cw, sum(cache_read_tokens)::bigint as cr,
         sum(output_tokens)::bigint as outp, sum(tk)::bigint as tot, sum(wtk) as wt
    from rr group by aid, model
),
mdl2 as (
  select mdl.*, case when est.awt > 0 then round(est.wc * mdl.wt / est.awt, 2) when mdl.a is not null then 0 end as ep
    from mdl left join est on est.a = mdl.a
),
agt as (
  select aid as a, agent as ag, count(distinct conversation_id) as n,
         sum(requests)::bigint as req, sum(input_tokens)::bigint as inp,
         sum(cache_write_tokens)::bigint as cw, sum(cache_read_tokens)::bigint as cr,
         sum(output_tokens)::bigint as outp, sum(tk)::bigint as tot, sum(wtk) as wt
    from rr group by aid, agent
),
agt2 as (
  select agt.*, case when est.awt > 0 then round(est.wc * agt.wt / est.awt, 2) when agt.a is not null then 0 end as ep
    from agt left join est on est.a = agt.a
),
mch as (
  select g.*, coalesce(nullif(mm2.display_name, ''), g.k) as mc
    from (select aid as a, machine as k, count(distinct conversation_id) as n,
                 sum(requests)::bigint as req, sum(input_tokens)::bigint as inp,
                 sum(cache_write_tokens)::bigint as cw, sum(cache_read_tokens)::bigint as cr,
                 sum(output_tokens)::bigint as outp, sum(tk)::bigint as tot, sum(wtk) as wt,
                 row_number() over (partition by aid order by sum(wtk) desc, sum(tk) desc, machine) as rn
            from rr group by aid, machine) g
    left join public.claude_usage_machines mm2 on mm2.name = g.k
),
mch2 as (
  select mch.*, case when est.awt > 0 then round(est.wc * mch.wt / est.awt, 2) when mch.a is not null then 0 end as ep
    from mch left join est on est.a = mch.a
),
bg as (
  select cme.*, row_number() over (partition by a order by ctx desc, tot desc, c) as brn
    from cme where ctx >= (select n from thr)
)
select jsonb_build_object(
  'v', 4,
  'since', p_since, 'until', p_until, 'tz', p_tz,
  -- any: stops at the first visible row of the whole table, no range filter.
  'any', exists (select 1
                   from public.claude_usage_conversations c
                   left join pick on pick.em = lower(c.account_email)
                   left join priv on priv.em = lower(c.account_email)
                  where p_personal or (pick.id is not null and not coalesce(priv.pers, false))),
  'counts', (select coalesce(jsonb_agg(jsonb_build_object('a', a, 'n', n)), '[]'::jsonb)
               from (select a, count(*) as n from conv group by a) q),
  'top', (select coalesce(jsonb_agg(jsonb_build_object(
            'c', c, 'a', a, 'an', an, 'e', e, 'p', p, 'pr', pr, 'mc', mc, 'k', mach, 'ms', ms,
            'start', st, 'end', en, 'mins', mins, 'req', req,
            'in', inp, 'cw', cw, 'cr', cr, 'out', outp, 'tot', tot, 'wt', round(wt), 'ep', ep,
            'ctx', ctx, 'tools', tools, 'terr', terr, 'sub', sub,
            'stot', stot, 'swt', round(swt), 'sreq', sreq) order by wt desc, tot desc, st, c), '[]'::jsonb)
            from ranked where rn <= (select n from lim) or rnw <= (select n from lim)),
  'big_ctx', (select n from thr),
  'projects', (select coalesce(jsonb_agg(jsonb_build_object(
            'a', a, 'pr', pr, 'n', n, 'req', req, 'in', inp, 'cw', cw, 'cr', cr, 'out', outp,
            'tot', tot, 'wt', round(wt), 'ep', ep, 'ctx', ctx) order by wt desc, tot desc, pr), '[]'::jsonb)
            from prj2 where rn <= 100),
  'models', (select coalesce(jsonb_agg(jsonb_build_object(
            'a', a, 'm', m, 'n', n, 'req', req, 'in', inp, 'cw', cw, 'cr', cr, 'out', outp,
            'tot', tot, 'wt', round(wt), 'ep', ep) order by wt desc, tot desc, m), '[]'::jsonb)
            from mdl2),
  'agents', (select coalesce(jsonb_agg(jsonb_build_object(
            'a', a, 'ag', ag, 'n', n, 'req', req, 'in', inp, 'cw', cw, 'cr', cr, 'out', outp,
            'tot', tot, 'wt', round(wt), 'ep', ep) order by wt desc, tot desc, ag, a), '[]'::jsonb)
            from agt2),
  'machines', (select coalesce(jsonb_agg(jsonb_build_object(
            'a', a, 'k', k, 'mc', mc, 'n', n, 'req', req, 'in', inp, 'cw', cw, 'cr', cr, 'out', outp,
            'tot', tot, 'wt', round(wt), 'ep', ep) order by wt desc, tot desc, k), '[]'::jsonb)
            from mch2 where rn <= 100),
  'bigc', (select coalesce(jsonb_agg(jsonb_build_object('a', a, 'n', n)), '[]'::jsonb)
             from (select a, count(*) as n from bg group by a) q),
  'big', (select coalesce(jsonb_agg(jsonb_build_object(
            'c', c, 'a', a, 'an', an, 'p', p, 'pr', pr, 'mc', mc, 'k', mach, 'ms', ms,
            'start', st, 'end', en, 'mins', mins, 'req', req,
            'in', inp, 'cw', cw, 'cr', cr, 'out', outp, 'tot', tot, 'wt', round(wt), 'ep', ep,
            'ctx', ctx, 'tools', tools, 'terr', terr, 'sub', sub,
            'stot', stot, 'swt', round(swt), 'sreq', sreq)
            || case when p_personal then jsonb_build_object('e', e) else '{}'::jsonb end
            order by ctx desc, tot desc, c), '[]'::jsonb)
            from bg where brn <= (select n from lim)),
  'cov', (select coalesce(jsonb_agg(jsonb_build_object(
            'a', a, 'w', round(w, 2), 'wc', round(wc, 2), 'act', round(act), 'actc', round(actc), 'wt', round(wt))
            order by w desc, a), '[]'::jsonb)
            from cov),
  'wts', (select coalesce(jsonb_agg(jsonb_build_object(
            'l', l, 'in', w_in, 'cw', w_cw, 'cw1h', w_in * 2, 'cr', w_cr, 'out', w_out) order by ord), '[]'::jsonb)
            from wtab)
);
$fn$;

revoke all on function public.claude_usage_conversations_report(timestamptz, timestamptz, text, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.claude_usage_conversations_report(timestamptz, timestamptz, text, boolean, jsonb) to service_role;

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

-- ---------------------------------------------------------------------------
-- Every 5 minutes, ask the edge function to check every account. This records
-- history even when nobody has the dashboard open, and keeps sign-ins fresh
-- (a refresh token that is used regularly is far less likely to expire).
-- The admin key is read from claude_usage_config at run time, so it is not
-- copied into the cron job. Change the URL if the function lives elsewhere.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'claude-usage-snapshot',
  '*/5 * * * *',
  $cron$
  select net.http_post(
    url := 'https://jxrqisrrjsddmpikzdml.supabase.co/functions/v1/claude-usage',
    headers := jsonb_build_object(
      'content-type', 'application/json',
      'x-dashboard-key', (select dashboard_key from public.claude_usage_config where id = 1)
    ),
    body := '{"action":"snapshot"}'::jsonb,
    timeout_milliseconds := 120000
  );
  $cron$
);
