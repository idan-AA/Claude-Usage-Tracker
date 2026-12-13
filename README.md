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

Every card has a **Reconnect** button in its footer (admins only). When a sign-in has died (for example `invalid_grant: Refresh token expired`), the card also shows "Sign-in expired" with a Reconnect button at the top. Reconnect opens the provider's sign-in right away. For Claude you approve and paste the code once. For Codex you enter the code shown, and the dialog finishes by itself. The fresh sign-in goes onto the same account, so its name, position and history are kept. If you sign in as a different account by mistake, it refuses rather than mixing two accounts' history.

If the page is newer than the deployed function or database script, a banner at the top says which one to redeploy, and Reconnect stays hidden until then (an older function would add a duplicate account instead of reconnecting).

The scheduled check (below) uses each sign-in every 5 minutes, so tokens are refreshed regularly instead of sitting unused, and a refresh that loses a race with a parallel request reuses the token the other request just saved.

## Personal accounts (owner key)

Besides the admin key and view-only links there is an **owner key**. It can do everything the admin key can, and it is the only key that sees **personal** accounts. Get it once with `select owner_key from claude_usage_config;` and sign in with it in the same "Dashboard key" box. The header then shows an "Owner" badge.

- When signed in with the owner key, **Add account** has a "Personal account" checkbox, and every card has a **Make personal** / **Make shared** button.
- A personal account, its usage history and its part of Insights and CSV exports are hidden from the admin key, view-only links and public view. For them it is as if it does not exist: they cannot see, rename, reconnect, reorder or remove it.
- When you view with the owner key, personal accounts appear and count in Insights totals like any other account.
- The 5-minute check keeps tracking personal accounts. Their history rows are marked personal, so they stay private even after the account is removed. Making an account shared again shares its past history too.

Keep the owner key to yourself. Anyone who has it sees your personal accounts.

## Insights (usage history)

Every 5 minutes a `pg_cron` job asks the function to check every account and writes a snapshot to `claude_usage_history`: every limit's %, when it resets, the Claude Code / chat / Cowork split, model limits, and extra-usage credits. Rows where nothing changed are written every 30 minutes instead, and the raw usage response is kept once an hour, to save space.

The **Insights** button turns this into, for any range and for all accounts, one team or one account:

- plain-language findings: accounts that need more room or are underused, what to rebalance, busiest hours, unused spend
- capacity used, hours blocked by limits, limits hit, active hours, each compared with the previous period
- with monthly prices entered under **Costs & teams**: cost for the period, cost per weekly limit used, and spend on unused capacity
- usage and blocked hours per day, and a weekday by hour map of when the team works
- per account: share of usage, average and peak week, blocked hours, limits hit, sessions, how far into a session the 5-hour limit is hit, cost, trend and a suggestion
- where usage goes by product, model and app limits, a week-by-week table, and every stretch an account was blocked

**Export CSV** downloads the account summary, daily usage, usage by weekday and hour, every limit window, or every blocked stretch. Usage is measured in points: percentage points of a limit, so 100 weekly points is one account's whole weekly limit. For your own SQL, call `claude_usage_report(since, until, time_zone)` or use the views `claude_usage_windows` and `claude_usage_history_meters`. Removing an account keeps its history. View-only links can open Insights but never see costs.

## Deploying

1. Run `supabase/migrations/202612030001_schema.sql` in the Supabase SQL editor. It is the full schema: it creates the tables and history views, schedules the 5-minute check (pg_cron + pg_net; the function URL is in the last statement), generates the keys on a first install, and locks the tables to the edge function. It is safe to run again and on an existing installation (existing keys and accounts are kept; existing accounts default to `claude`). On a first install, get your admin key with `select dashboard_key from claude_usage_config;`.
2. Deploy the function: `supabase functions deploy claude-usage --no-verify-jwt`, or paste `supabase/functions/claude-usage/index.ts` into the function editor in the Supabase dashboard.
3. Deploy the `netlify-deploy` folder to Netlify: either drag the folder onto Netlify, or connect this repo (`netlify.toml` already sets it as the publish folder). The folder holds `index.html` and `_headers` (security headers).

`worker/server.mjs` is the earlier worker-based prototype. Nothing uses it any more and it can be deleted.
