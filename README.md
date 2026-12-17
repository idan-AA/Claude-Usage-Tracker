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

Every 5 minutes a `pg_cron` job asks the function to check every account and writes a snapshot to `claude_usage_history`: every limit's % (precise, not rounded), when it resets, weekly points per product (Claude Code / chat / Cowork), Fable's weekly points, model and app limits, extra-usage credits and usage credits in dollars. Rows where nothing changed are written every 30 minutes instead, and the raw usage response is kept once an hour, to save space.

The **Insights** button turns this into, for any range and for all accounts, one team or one account:

- **What the data says:** accounts that need more room or are underused, a rebalance tip (only when one account was blocked while another on the same provider ended that same week under the underused threshold), unused spend, Fable's share and Fable limit hits, the busiest hours, where usage goes
- **Five figures**, each compared with the previous period: % of weekly capacity used, hours blocked, weekly limits hit, Fable's share of weekly usage, and cost for the period (admins only; includes usage credits)
- **By account:** share of usage, average and current week, blocked hours, weekly limits hit, Fable share, trend and a suggestion. 5-hour columns appear only when an account in view has a 5-hour limit.
- **More detail**, below the table: more figures, usage and blocked hours per day, a weekday by hour map, models (Fable vs all other models, and the Fable limit), where usage goes by product, other model and app limits, a week-by-week table, and every stretch an account was blocked

Claude reports Fable on its own because Fable has its own weekly limit (a share of the overall one). It does not report Sonnet, Haiku or Opus one by one, so those are shown together as "Other models". A full Fable limit does not count as blocked, because other models keep working. Blocked means the 5-hour or weekly limit is at 100%.

Under **Costs & teams** an admin sets each subscription's monthly price, teams, and when the suggestions say **Underused** (default: under 30% of the weekly limit on average) and **Needs more** (default: blocked 2 hours or more a week; a weekly limit hit always counts). The thresholds apply for everyone.

**Export CSV** downloads the account summary (including the columns not shown in the table: peak week, active hours, cost per week used), daily usage, usage by weekday and hour, every limit window, or every blocked stretch. Usage is measured in points: percentage points of a limit, so 100 weekly points is one account's whole weekly limit. For your own SQL, call `claude_usage_report(since, until, time_zone)` or use the views `claude_usage_windows` and `claude_usage_history_meters`. Removing an account keeps its history; its capacity counts only for the time it was tracked. View-only links can open Insights but never see costs or dollar figures. Terms are defined in `GLOSSARY.md`.

### Fixing history recorded before function version 4

Before version 4 the product rows held each product's *share* of usage instead of its weekly points, and Fable's share was not recorded. `supabase/migrations/202612160001_backfill_product_points.sql` rebuilds both from the hourly raw responses. Run its step 1 to see how many rows will change, then step 2, then step 3 (which should report 0). Older product figures that have no raw response are left out of Insights rather than shown wrong.

## Deploying

1. Run `supabase/migrations/202612030001_schema.sql` in the Supabase SQL editor (then, once, the backfill above). It is the full schema: it creates the tables and history views, schedules the 5-minute check (pg_cron + pg_net; the function URL is in the last statement), generates the keys on a first install, and locks the tables to the edge function. It is safe to run again and on an existing installation (existing keys and accounts are kept; existing accounts default to `claude`). On a first install, get your admin key with `select dashboard_key from claude_usage_config;`.
2. Deploy the function: `supabase functions deploy claude-usage --no-verify-jwt`, or paste `supabase/functions/claude-usage/index.ts` into the function editor in the Supabase dashboard.
3. Deploy the `netlify-deploy` folder to Netlify: either drag the folder onto Netlify, or connect this repo (`netlify.toml` already sets it as the publish folder). The folder holds `index.html`, `insights-measures.js` (the **Insights** figures, loaded by the page) and `_headers` (security headers). Deploy all three together.

`worker/server.mjs` is the earlier worker-based prototype. Nothing uses it any more and it can be deleted.

## Testing the Insights figures

The figures behind **Insights** live in `netlify-deploy/insights-measures.js`. The page loads that file; the **Team** and **Account** filters still run in the browser.

Run the tests with `node --test tests/insights/` (Node 18 or newer, nothing to install).

- The sample in `tests/insights/sample.json` is hand-made, with made-up names ("Account A", team "Design") and fake ids. It is never real data.
- `tests/insights/model-limit-keys.test.js` checks that a model is matched to its own **Model limit** by key, not by label, with its own small hand-made data, so `sample.json` and `expected.json` stay as they are.
- `tests/insights/expected.json` holds the figures for each sample scenario. It was captured from the page on `main` before the figures moved: `git show main:netlify-deploy/index.html > <tmp file>`, then `node tests/insights/capture.js --page <tmp file>`.
- `node tests/insights/capture.js` (no flag) writes the same file from `insights-measures.js` instead. Add `--out <file>` to write somewhere else and compare.
- Re-capture `expected.json` only in a ticket that intentionally changes a figure, and explain the changed figures in that ticket's PR. Never re-capture to make a failing move or refactor pass: a failing test means the figures changed.
- If the move is redone on a changed page, capture from that page first with `--page`, then move the code and run the tests. Four places may need to follow the page's changes: the list of result fields in `measures.test.js`; any new page setting the figures read (for example from `state.prefs`), which becomes another argument of `computeIns`; the page settings `capture.js --page` sets for each scenario; and the line-by-line move check in `docs/autopilot/ticket-19/PLAN.md` (Slice 2.1), whose table of changed lines grows with them.
- The tests run in the New York time zone on purpose: the figures use local days, so the expected output is only valid in one fixed zone. Each test file and `capture.js` set it at the top.
