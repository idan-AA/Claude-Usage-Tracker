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
         coalesce(w, 0) as w, coalesce(sp, 0) as s, coalesce(x, 0) as x, coalesce(u, 0) as u, coalesce(act, 0) as act, coalesce(blk, 0) as blk
    from pts full join mns on pts.a = mns.a and pts.day = mns.day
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
  select a, sum(w) as w, sum(s) as s, sum(x) as x, sum(u) as u, sum(act) as act, sum(blk) as blk from daily group by a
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
  'v', 3,
  'since', p_since, 'until', p_until, 'tz', p_tz,
  'first_at', (select min(taken_at) from public.claude_usage_history where p_personal or not personal),
  'snapshots', (select count(distinct (a, t)) from dd),
  'names', (select coalesce(jsonb_agg(jsonb_build_object('a', a, 'n', n, 'pr', pr, 'plan', plan, 'last', last)), '[]') from names),
  'totals', (select coalesce(jsonb_agg(jsonb_build_object(
               'a', tot.a, 'w', round(tot.w, 2), 's', round(tot.s, 2), 'x', round(tot.x, 2), 'u', round(tot.u, 2), 'act', round(tot.act), 'blk', round(tot.blk),
               'hs', coalesce(hits.hs, 0), 'hw', coalesce(hits.hw, 0))), '[]')
               from tot left join hits on hits.a = tot.a),
  'daily', case when p_summary then null else (select coalesce(jsonb_agg(jsonb_build_object(
               'a', a, 'd', day, 'w', round(w, 2), 's', round(s, 2), 'x', round(x, 2), 'u', round(u, 2), 'act', round(act), 'blk', round(blk)) order by day), '[]') from daily) end,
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
  cache_write_tokens bigint     not null default 0,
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
      requests, input_tokens, cache_write_tokens, cache_read_tokens, output_tokens, max_context,
      tool_calls, tool_errors, first_at, last_at
    )
    select conversation_id, day, model, agent, account_email, project, machine, client_version,
           requests, input_tokens, cache_write_tokens, cache_read_tokens, output_tokens, max_context,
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
           c.cache_write_tokens, c.cache_read_tokens, c.output_tokens, c.max_context,
           c.tool_calls, c.tool_errors, c.first_at, c.last_at)
          is distinct from
          (excluded.account_email, excluded.project, excluded.machine, excluded.client_version,
           excluded.requests, excluded.input_tokens, excluded.cache_write_tokens,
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
--           tot their sum, ctx largest context, tools/terr tool calls and errors, sub has sub-agent rows
-- p_opts.pr (Project as stored), p_opts.mc (Machine as reported) and p_opts.models (array of exact
-- model names) are row level filters: they narrow counts, top, projects, models, machines, big and
-- bigc, and never any. Missing or empty means no filter; models that is not an array is ignored.
--   v         result version, 2
--   big_ctx   the large-context mark: prefs.conv_large_ctx from claude_usage_config when it is a
--             number (default 150000), clamped to 1000..10000000
--   projects  per Account (null for unmatched) and Project: n Conversations, req, in/cw/cr/out, tot, ctx
--             largest context; most tokens first, at most 100 per Account
--   models    per Account and model: n Conversations, req, in/cw/cr/out, tot; most tokens first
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
rr as (
  -- The range filter sits on the base table so claude_usage_conversations_day_idx is used.
  select c.*, pick.id as aid, pick.name as aname, coalesce(priv.pers, false) as pers,
         c.input_tokens + c.cache_write_tokens + c.cache_read_tokens + c.output_tokens as tk
    from public.claude_usage_conversations c
    left join pick on pick.em = lower(c.account_email)
    left join priv on priv.em = lower(c.account_email)
   cross join f
   where c.day >= (p_since at time zone 'UTC')::date - 1 and c.day <= (p_until at time zone 'UTC')::date
     and c.last_at >= p_since and c.first_at < p_until
     and (p_personal or (pick.id is not null and not coalesce(priv.pers, false)))
     and (f.pr is null or c.project = f.pr)
     and (f.mc is null or c.machine = f.mc)
     and (f.ms is null or c.model = any(f.ms))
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
         sum(output_tokens)::bigint as outp, sum(tk)::bigint as tot,
         max(max_context) as ctx, sum(tool_calls)::bigint as tools, sum(tool_errors)::bigint as terr,
         bool_or(agent = 'sub') as sub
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
ranked as (
  select cm.*, row_number() over (partition by a order by tot desc, st, c) as rn from cm
),
prj as (
  select aid as a, project as pr, count(distinct conversation_id) as n,
         sum(requests)::bigint as req, sum(input_tokens)::bigint as inp,
         sum(cache_write_tokens)::bigint as cw, sum(cache_read_tokens)::bigint as cr,
         sum(output_tokens)::bigint as outp, sum(tk)::bigint as tot, max(max_context) as ctx,
         row_number() over (partition by aid order by sum(tk) desc, project) as rn
    from rr group by aid, project
),
mdl as (
  select aid as a, model as m, count(distinct conversation_id) as n,
         sum(requests)::bigint as req, sum(input_tokens)::bigint as inp,
         sum(cache_write_tokens)::bigint as cw, sum(cache_read_tokens)::bigint as cr,
         sum(output_tokens)::bigint as outp, sum(tk)::bigint as tot
    from rr group by aid, model
),
mch as (
  select g.*, coalesce(nullif(mm2.display_name, ''), g.k) as mc
    from (select aid as a, machine as k, count(distinct conversation_id) as n,
                 sum(requests)::bigint as req, sum(input_tokens)::bigint as inp,
                 sum(cache_write_tokens)::bigint as cw, sum(cache_read_tokens)::bigint as cr,
                 sum(output_tokens)::bigint as outp, sum(tk)::bigint as tot,
                 row_number() over (partition by aid order by sum(tk) desc, machine) as rn
            from rr group by aid, machine) g
    left join public.claude_usage_machines mm2 on mm2.name = g.k
),
bg as (
  select cm.*, row_number() over (partition by a order by ctx desc, tot desc, c) as brn
    from cm where ctx >= (select n from thr)
)
select jsonb_build_object(
  'v', 2,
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
            'c', c, 'a', a, 'an', an, 'e', e, 'p', p, 'pr', pr, 'mc', mc, 'ms', ms,
            'start', st, 'end', en, 'mins', mins, 'req', req,
            'in', inp, 'cw', cw, 'cr', cr, 'out', outp, 'tot', tot,
            'ctx', ctx, 'tools', tools, 'terr', terr, 'sub', sub) order by tot desc, st, c), '[]'::jsonb)
            from ranked where rn <= (select n from lim)),
  'big_ctx', (select n from thr),
  'projects', (select coalesce(jsonb_agg(jsonb_build_object(
            'a', a, 'pr', pr, 'n', n, 'req', req, 'in', inp, 'cw', cw, 'cr', cr, 'out', outp,
            'tot', tot, 'ctx', ctx) order by tot desc, pr), '[]'::jsonb)
            from prj where rn <= 100),
  'models', (select coalesce(jsonb_agg(jsonb_build_object(
            'a', a, 'm', m, 'n', n, 'req', req, 'in', inp, 'cw', cw, 'cr', cr, 'out', outp,
            'tot', tot) order by tot desc, m), '[]'::jsonb)
            from mdl),
  'machines', (select coalesce(jsonb_agg(jsonb_build_object(
            'a', a, 'k', k, 'mc', mc, 'n', n, 'req', req, 'in', inp, 'cw', cw, 'cr', cr, 'out', outp,
            'tot', tot) order by tot desc, k), '[]'::jsonb)
            from mch where rn <= 100),
  'bigc', (select coalesce(jsonb_agg(jsonb_build_object('a', a, 'n', n)), '[]'::jsonb)
             from (select a, count(*) as n from bg group by a) q),
  'big', (select coalesce(jsonb_agg(jsonb_build_object(
            'c', c, 'a', a, 'an', an, 'p', p, 'pr', pr, 'mc', mc, 'ms', ms,
            'start', st, 'end', en, 'mins', mins, 'req', req,
            'in', inp, 'cw', cw, 'cr', cr, 'out', outp, 'tot', tot,
            'ctx', ctx, 'tools', tools, 'terr', terr, 'sub', sub)
            || case when p_personal then jsonb_build_object('e', e) else '{}'::jsonb end
            order by ctx desc, tot desc, c), '[]'::jsonb)
            from bg where brn <= (select n from lim))
);
$fn$;

revoke all on function public.claude_usage_conversations_report(timestamptz, timestamptz, text, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.claude_usage_conversations_report(timestamptz, timestamptz, text, boolean, jsonb) to service_role;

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
