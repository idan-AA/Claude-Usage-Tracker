alter table public.claude_usage_accounts
  add column if not exists provider text not null default 'claude'
  check (provider in ('claude', 'codex'));
