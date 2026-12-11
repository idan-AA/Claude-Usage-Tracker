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
  public_view   boolean not null default false,   -- true = anyone without a key gets view-only access
  prefs         jsonb   not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);

alter table public.claude_usage_config add column if not exists view_key    text;
alter table public.claude_usage_config add column if not exists public_view boolean not null default false;
alter table public.claude_usage_config add column if not exists prefs       jsonb   not null default '{}'::jsonb;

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
-- Usage history. The edge function writes one row per account about every
-- 10 minutes (pg_cron below, plus whenever the dashboard is open).
-- No foreign key on purpose: removing an account keeps its history.
create table if not exists public.claude_usage_history (
  id            bigint generated always as identity primary key,
  account_id    uuid        not null,
  provider      text        not null default 'claude',
  account_name  text        not null default '',
  account_email text        not null default '',
  taken_at      timestamptz not null default now(),
  meters        jsonb       not null default '[]'::jsonb, -- [{key, label, kind, percent, resets_at}], kind = session | weekly | extra | other
  usage         jsonb                                     -- raw usage response, for anything the flattening misses
);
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
       (m->>'used_credits')::numeric as used_credits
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
-- Every 10 minutes, ask the edge function to check every account. This records
-- history even when nobody has the dashboard open, and keeps sign-ins fresh
-- (a refresh token that is used regularly is far less likely to expire).
-- The admin key is read from claude_usage_config at run time, so it is not
-- copied into the cron job. Change the URL if the function lives elsewhere.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

select cron.schedule(
  'claude-usage-snapshot',
  '*/10 * * * *',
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
