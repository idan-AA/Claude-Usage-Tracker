# Account usage dashboard

A single page (Netlify, `netlify-deploy/index.html`) backed by one Supabase edge function (`supabase/functions/claude-usage`). It shows subscription usage limits for Claude accounts and Codex (ChatGPT) accounts.

## Codex accounts

Codex sign-in runs entirely inside the Supabase function. There is no separate worker to host.

1. In the dashboard, click **Add account**, choose **Codex**, then **Sign in with ChatGPT**.
2. Open the OpenAI link, enter the code shown in the dialog, and approve.
3. Return to the dashboard and click **Save**.

The function uses the Codex CLI's device-code sign-in (`auth.openai.com`) and reads limits from `chatgpt.com/backend-api/wham/usage`, the same endpoint the Codex CLI uses. Tokens are stored encrypted in `claude_usage_accounts`, like the Claude ones. This is not an official OpenAI API for hosted services, so it can change without notice.

If OpenAI refuses the code, turn on device code sign-in under ChatGPT Settings > Security for that account.

## When a sign-in expires

If a refresh token dies (for example `invalid_grant: Refresh token expired`), the card shows **Sign-in expired** with a **Reconnect** button. Clicking it opens the provider's sign-in right away. For Claude you approve and paste the code once. For Codex you enter the code shown, and the dialog finishes by itself. The fresh sign-in goes onto the same account, so its name, position and history are kept. If you sign in as a different account by mistake, it refuses rather than mixing two accounts' history.

Two things make this rarer: the scheduled check (below) uses each sign-in every 10 minutes, so tokens are refreshed regularly instead of sitting unused, and a refresh that loses a race with a parallel request reuses the token the other request just saved instead of failing.

## Usage history

Every 10 minutes a `pg_cron` job asks the function to check every account and writes a snapshot to `claude_usage_history` (also while the dashboard is open, at most one row per account per ~10 minutes). The **History** button shows, for a chosen range:

- the average share of the weekly limit each account used (finished weeks), and how many accounts' worth of weekly capacity the company used in an average week
- per account: average and highest week, this week so far, 5-hour sessions, how often limits were hit
- per week: accounts active and capacity used

**Download CSV** gives one row per account per limit window with the peak % seen in it. For your own SQL, use the views `claude_usage_windows` (one row per window, `peak_percent`) and `claude_usage_history_meters` (one row per limit per snapshot). Removing an account keeps its history.

## Deploying

1. Run `supabase/migrations/202612030001_schema.sql` in the Supabase SQL editor. It is the full schema: it creates the tables and history views, schedules the 10-minute check (pg_cron + pg_net; the function URL is in the last statement), generates the keys on a first install, and locks the tables to the edge function. It is safe to run again and on an existing installation (existing keys and accounts are kept; existing accounts default to `claude`). On a first install, get your admin key with `select dashboard_key from claude_usage_config;`.
2. Deploy the function: `supabase functions deploy claude-usage --no-verify-jwt`, or paste `supabase/functions/claude-usage/index.ts` into the function editor in the Supabase dashboard.
3. Deploy the `netlify-deploy` folder to Netlify: either drag the folder onto Netlify, or connect this repo (`netlify.toml` already sets it as the publish folder). The folder holds `index.html` and `_headers` (security headers).

`worker/server.mjs` is the earlier worker-based prototype. Nothing uses it any more and it can be deleted.
