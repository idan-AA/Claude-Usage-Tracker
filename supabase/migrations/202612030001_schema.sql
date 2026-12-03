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
