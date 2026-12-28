# Account usage dashboard

A single page (Netlify, `netlify-deploy/index.html`) backed by one Supabase edge function (`supabase/functions/claude-usage`). It shows subscription usage limits for Claude accounts and Codex (ChatGPT) accounts.

## Codex accounts

Codex sign-in runs entirely inside the Supabase function. There is no separate worker to host.

1. In the dashboard, click **Add account**, choose **Codex**, then **Sign in with ChatGPT**.
2. Open the OpenAI link, enter the code shown in the dialog, and approve.
3. Return to the dashboard and click **Save**.

The function uses the Codex CLI's device-code sign-in (`auth.openai.com`) and reads limits from `chatgpt.com/backend-api/wham/usage`, the same endpoint the Codex CLI uses. Tokens are stored encrypted in `claude_usage_accounts`, like the Claude ones. This is not an official OpenAI API for hosted services, so it can change without notice.

On a Codex card, the main bucket's window of 10 hours or less is the Session limit and its 7-day window is the Weekly limit. Only those two can make the account Blocked (the "Limit reached" banner on the card and the time it is available again in its chip). Additional Codex limits are shown on the card and never block it.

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

- **What the data says:** accounts that need more room or are underused, a rebalance tip (only when one account was blocked while another on the same provider ended that same week under the underused threshold), unused spend, Fable's share and Fable limit hits, the busiest hours, where usage goes; when Conversation reports exist, findings about them (the top Project's share, the share on the most expensive models Fable and Opus, the sub-agents' share, and how many Conversations passed the large-context mark), each shown only at or above a minimum (25% with at least 2 Projects, 50%, 25%, 3 Conversations, from at least 5 Conversations), estimated from Weighted tokens, left out for Accounts whose reports cover only part of their usage (and replaced by one line saying so when those Accounts hold most of the reported usage), and linking to the Conversations behind it; and a Needs more account with reports also names its largest Projects (also in the hover of its Suggestion)
- **Five figures**, each compared with the previous period: % of weekly capacity used (one figure per provider when Claude and Codex accounts are both in view, because their limits are not comparable; the By account share of usage is also within each account's provider), hours blocked in working hours (with the all-hours figure on the same tile), weekly limits hit, Fable's share of weekly usage, and cost for the period (admins only; includes usage credits)
- **By account:** share of usage, average and current week, blocked hours (all hours and in working hours), weekly limits hit, Fable share, trend and a suggestion. 5-hour columns appear only when an account in view has a 5-hour limit.
- **Where can usage be cut?:** the Conversations that used the most tokens in the range, from Conversation reports (see below). Shown to viewers too, without emails, and with neutral labels instead of Project and Machine names when an admin hides them (see Conversation reports). When no Conversation report exists for the range, the section says so plainly and points to the setup steps instead of showing zeros. Below it: usage by Project, the Model mix (how reported tokens split across Opus, Sonnet, Haiku, Fable and other models, for everything in view and per account; not the same as the Fable share under More detail), how usage splits between the main agent and the sub-agents it started (for everything in view and per Account; not changed by clicking a Project, model or Machine), usage by Machine, and the Conversations whose largest context reached a mark (150K tokens unless an admin changes it in that block, for everyone). Click a Project, model family or Machine to narrow the Conversations table to it; "Show all" clears it. The Conversations table ranks by Weighted tokens (click Total to rank by total tokens) and shows Est. Points and each Conversation's share done by sub-agents; "Coverage of the reports" shows, per Account, how much of its weekly points had Conversation reports. Both figures are estimates, because the provider does not publish how tokens count against the limits.
- **More detail**, below the table: more figures, usage and blocked hours in working hours per day, a weekday by hour map, models (Fable vs all other models, and the Fable limit), where usage goes by product, other model and app limits, a week-by-week table, and every stretch an account was blocked

Claude reports Fable on its own because Fable has its own weekly limit (a share of the overall one). It does not report Sonnet, Haiku or Opus one by one, so those are shown together as "Other models". A full Fable limit does not count as blocked, because other models keep working. Blocked means the 5-hour or weekly limit is at 100%.

**Weekly limit forecast.** Each account card, and the By account table in Insights, shows when the account is expected to reach 100% of its weekly limit. The page takes the weekly points the account used over the last 7 days in your time zone (today up to now), divides them by the time it was tracked and not blocked (the same as points per active hour times active hours a day), and projects that pace from the current weekly % to the next reset; if 100% is not reached first, it says "not before the reset", and "What the data says" lists the accounts that will hit it. No forecast is shown while an account is blocked, when its last check failed or is over an hour old, or when the last 7 days have under 2 active hours, under 5 points or under a day of tracking.

Under **Costs & teams** an admin sets each subscription's monthly price, teams, and when the suggestions say **Underused** (default: under 30% of the weekly limit on average) and **Needs more** (default: blocked 2 hours or more a week in working hours; a weekly limit hit always counts). The thresholds apply for everyone. It also sets the **Working hours** (default Monday to Friday, 9:00 to 18:00): blocked time inside them is shown next to the all-hours figure, and Needs more is judged on it (a weekly limit hit always counts). Each viewer sees them in their own time zone.

**Export CSV** downloads the account summary (including the columns not shown in the table: peak week, active hours, cost per week used, capacity points, and both blocked figures, all hours and in working hours), daily usage (blocked minutes in all hours and in working hours), usage by weekday and hour, every limit window, or every blocked stretch. With Conversation reports it also downloads the top Conversations (the ones the report returns: up to 25 per account by total tokens and 25 by Weighted tokens, plus the large-context list; it follows a click on a Project, model family or Machine once the narrowed table has loaded), usage by Project and the Model mix, per account. View-only links get the same files without emails, and with neutral labels when names are hidden. Text that a spreadsheet would read as a formula (starting with =, +, -, @, a tab or a carriage return) is written with a leading apostrophe. Usage is measured in points: percentage points of a limit, so 100 weekly points is one account's whole weekly limit. For your own SQL, call `claude_usage_report(since, until, time_zone)` or use the views `claude_usage_windows` and `claude_usage_history_meters`. Removing an account keeps its history; its capacity counts only for the time it was tracked. View-only links can open Insights but never see costs or dollar figures. The account list keeps the same promise: view-only links get no usage credits in dollars and no Extra usage credit amounts, and no role gets the provider's raw usage response. Terms are defined in `GLOSSARY.md`.

### Fixing history recorded before function version 4

Before version 4 the product rows held each product's *share* of usage instead of its weekly points, and Fable's share was not recorded. `supabase/migrations/202612160001_backfill_product_points.sql` rebuilds both from the hourly raw responses. Run its step 1 to see how many rows will change, then step 2, then step 3 (which should report 0). Older product figures that have no raw response are left out of Insights rather than shown wrong.

## Conversation reports

A Conversation report is a summary of one Claude Code Conversation. It holds one row per Conversation, UTC day, model and agent kind (main or sub-agent). Each row has token counts by kind (fresh input, cache writes, cache reads, output), the number of requests, the largest context, tool calls and tool errors, and when the activity started and ended. It never holds prompt text, replies, tool input or output, file names or file contents.

Insights shows the biggest Conversations under "Where can usage be cut?". Rows with agent kind sub come from the transcripts of the sub-agents a Conversation started; they are reported under that Conversation.

**Weighted tokens and estimated Points.** Weighted tokens weigh each token kind and model by the ratios of the public API prices, from https://platform.claude.com/docs/en/about-claude/pricing as read on 2026-12-28. 1 Weighted token = one fresh input token on Claude Opus 5.5. A cache write to the 5-minute cache uses that price, and one to the 1-hour cache costs twice the input price; cache writes a Reporter sent without saying which kind count as 5-minute. Haiku 5.5 uses its prices for prompts up to 100K tokens; an unknown model of a known family (Fable, Opus, Sonnet, Haiku) uses that family's fallback row, and any other model uses the Opus 5.5 weights. The weights live in one place, the function `claude_usage_weights` in the database script: to correct a weight, edit it there and run the script again. A Conversation's estimated weekly Points = its Account's weekly Points measured during Active time that had Conversation reports, times the Conversation's share of the Account's Weighted tokens in the range (the share is of all the Account's reports, even when the table is narrowed). Points from Active time without reports are not spread over the reported Conversations: Insights shows them as a gap under "Coverage of the reports" and says the picture is partial. Reports with no matching Account get Weighted tokens but no estimated Points. Known limit: a report row covers one UTC day per model with only its first and last activity, so a Conversation active in the morning and the evening counts as reporting in between.

**Reporter key.** A Reporter key can only send Conversation reports. The database script generates it once. Admins and the owner see, copy and replace it under Insights, Costs & teams, Machines (or get it with `select reporter_key from claude_usage_config;`). Replacing it stops the old key at once; every Machine then needs the setup command run again. A Reporter key must be 32 to 200 letters, digits or . _ ~ - (generated keys are 48 hex characters); the function does not look up any other key.

**Machines in Costs & teams.** Admins and the owner see the Reporter key (hidden until Show key), a setup command ready to copy with the function URL and the key filled in, and the list of Machines. The setup command clones this public repository and runs the Reporter install (see "Setting up the Reporter on a Machine"); install copies the script into `~/.claude/usage-reporter/`, so the clone can be deleted afterwards. The list shows each Machine with its last report, Claude Code version and Conversations in the last 30 days, and marks a Machine "Not reporting for N days" after 3 days without a report. A display name typed there is used everywhere Insights shows that Machine; an empty field goes back to the name the Reporter sent. A Machine whose reports are all for Personal accounts or emails with no Account is listed only with the owner key. For a Machine with both, admins see its last report, version and count from the shared reports only.

**Hiding names from view-only links.** A switch under Costs & teams, for everyone, hides Project and Machine names from view-only links (the view key and the public view). The function then sends viewers neutral labels such as "Project 7QKD2M" in every part of the Conversation report, so the real names never reach their browser. Labels are made on the server with a secret key: the same name always gets the same label (across tables, reloads and ranges), and a viewer cannot test a guessed name. Clicking a label still narrows the table; a viewer sending a real name gets the same answer as an unknown label. Admins and the owner always see the real names. Only the switch action changes it; saving other settings never turns it off.

**Sending a report by hand.** Replace the URL with your function URL and `$REPORTER_KEY` with your Reporter key. The data below is made up.

```
curl -X POST "https://<project>.supabase.co/functions/v1/claude-usage" \
  -H "x-dashboard-key: $REPORTER_KEY" \
  -H "content-type: application/json" \
  -d '{
    "action": "ingest",
    "conversations": [{
      "id": "0b9c2f6e-3c1d-4a3e-9f1a-2d7c5e8b1a40",
      "email": "dev@example.com",
      "project": "claude-usage-tracker",
      "machine": "office-pc",
      "version": "2.1.3",
      "rows": [{
        "day": "2026-12-17",
        "model": "claude-opus-4-5-20251101",
        "agent": "main",
        "requests": 40,
        "input": 1200,
        "cache_write": 50000,
        "cache_write_1h": 30000,
        "cache_read": 3400000,
        "output": 41000,
        "max_context": 180000,
        "tool_calls": 60,
        "tool_errors": 1,
        "first_at": "2026-12-17T09:00:00Z",
        "last_at": "2026-12-17T10:35:00Z"
      }]
    }]
  }'
```

A good answer is `{"ok":true,"conversations":1,"rows":1,"inserted":1,"updated":0,"unchanged":0}`. A row may also carry its own `email`, for a Conversation that switched Accounts partway. `cache_write_1h` is optional: the part of `cache_write` that went to the 1-hour cache.

**Limits.** A batch holds 0 to 200 Conversations, with at most 2,000 rows in all. A Conversation has 1 to 500 rows. The request body can be up to 1,000,000 characters (more gets a 413 answer). A Project is a folder name, never a path. An empty batch is accepted and stores nothing, so you can use it to check a key.

**Bad batches.** The function checks the whole batch first. If anything is wrong, it answers 400 with the place and the problem, and stores nothing. A field the function does not know is also wrong. Only the Reporter key can send reports. The owner, admin and view keys get 403, and a Reporter key can do nothing else.

**Sending twice.** Reports are cumulative. Sending the same report again changes nothing. A later report (same or later last activity time) replaces the earlier one. An older report is ignored.

**Matching Accounts.** Reports are matched to Claude Accounts by email, ignoring capital letters, when Insights is read. A report for a Personal account is shown only with the owner key. So is a report for an email that matches no current Claude Account, including the email of a removed Account. Those reports are left out of all totals for the other keys.

## Setting up the Reporter on a Machine

The Reporter is one Node script that runs as two Claude Code hooks: after each turn (Stop) and when a Conversation ends (SessionEnd). Each time, it sends the report of the current Conversation. Each run also catches up on other Conversations on this Machine whose transcript changed since they were last reported (for example one left open for days, or one that ran while the dashboard was unreachable). Past Conversations are sent once with `backfill`. A folder can be left out. Each Conversation's sub-agent transcripts are read too and reported under it as sub-agent work.

**What to run, once.** Leave out any folder you do not want reported (optional), then install, then backfill. Each step is below.

**You need.** Node 18 or later on the PATH that Claude Code uses (check with `node --version`), Claude Code signed in, your function URL, and your Reporter key (`select reporter_key from claude_usage_config;`).

**Install.** From a copy of this repository:

```
node reporter/claude-usage-reporter.mjs install \
  --endpoint "https://<project>.supabase.co/functions/v1/claude-usage" \
  --key "$REPORTER_KEY" \
  --machine "office-pc"
```

- `--endpoint` is your function URL. `--key` is your Reporter key.
- `--machine` is optional. Without it the Machine is named after the computer's hostname. Running install again keeps the name you set earlier.
- `--node <path>` is optional. Use it when Claude Code cannot find `node`. The hook then runs that Node instead.
- `--no-check` skips the key check.

Install does this:

1. Checks the key by sending an empty report. A wrong key stops it and changes nothing.
2. Copies the script to `~/.claude/usage-reporter/`.
3. Writes `config.json` there. It holds the key, and only you can read it where the system allows.
4. Adds a Stop hook and a SessionEnd hook to `~/.claude/settings.json`. Your other settings and hooks are not touched.
5. Saves `settings.json.before-usage-reporter` the first time, as a backup.

Running install again is safe. It updates the endpoint and key, and never adds the hooks twice. If `CLAUDE_CONFIG_DIR` is set, that folder is used instead of `~/.claude`.

After updating the script (a new copy of this repository), run install again: the hooks run the copy in `~/.claude/usage-reporter/`. Install also records when the Reporter was first installed on this Machine; it keeps that time on later installs.

**Upgrading from an earlier Reporter.** Run install again to copy the new script. If the earlier Reporter was already installed, install records the time of this install as the install time (the earlier one was not kept). A Reporter that reports 1-hour cache writes sends what it reported before once more, over the next turns, so earlier Weighted tokens are corrected too; a Conversation whose transcript Claude Code has since deleted keeps its old figure. Deploy the database script and the function (version 8) first: an older function refuses these reports, and the Reporter then keeps trying until it is updated. Requests copied into resumed Conversations that the earlier Reporter already sent stay counted twice in Insights, because reports already sent cannot be taken back.

**Leaving a folder out.** Do this before install and before a backfill: reports already sent stay in Insights.

```
node reporter/claude-usage-reporter.mjs opt-out add "C:/work/client-project"
node reporter/claude-usage-reporter.mjs opt-out list
node reporter/claude-usage-reporter.mjs opt-out remove "C:/work/client-project"
```

Every Conversation that ran in that folder or any folder below it is never reported: not after a turn, not when catching up, not in a backfill, and not in a dry run. Nothing about it is sent, not even its name. It also covers a git worktree of that repository and a Conversation that only moved into the folder partway. The list is kept on this Machine in `~/.claude/usage-reporter/opt-out.json` (it can name folders that no longer exist). Folder names are compared without regard to capital letters on Windows. Use the folder path Claude Code runs in (a symbolic link is not followed). If that file is damaged, the Reporter sends nothing at all until it is fixed or deleted. A Conversation whose transcript records no folder at all is treated as left out while any folder is on the list. `opt-out add` needs a folder. Removing a folder lets its Conversations be sent again: those changed since the Reporter was installed (or since the backfill date) at the next run, older ones by running `backfill` again.

**Reporting past Conversations.** After install, once:

```
node ~/.claude/usage-reporter/claude-usage-reporter.mjs backfill --since 2026-11-01
```

This sends every Conversation whose transcript changed on or after that date (each one whole, all its days), in batches the dashboard accepts, and shows progress. Add `--dry-run` to print each batch (one line of JSON per batch) and send nothing. If it stops (no network, Ctrl+C), run it again: it continues where it stopped, and the hooks also finish what is left over time. `backfill` also tries again the Conversations that were refused or whose Account was not known before. Dates before 2025-01-01 are not accepted.

**Catching up.** Each run (after every turn) also looks for other transcripts that changed and sends them in the same report, a limited number per run so Claude Code is never held up. A large backlog (for example after a long time offline) is worked off over the next turns. A transcript that has not changed is never read again, and a transcript over 256 MB is not read at all (the log counts how many were skipped). A Conversation is also not read when it has more than 2,000 sub-agent transcripts or more than 1 GB of transcripts in all. After the first install of this version, Conversations with sub-agent transcripts are read once more and sent again with their sub-agent work (this changes nothing else). The Reporter keeps a small file `~/.claude/usage-reporter/state.json` with each transcript's size and time (a few hundred KB for thousands of transcripts). Deleting that file is safe: the next runs resend the same totals, which changes nothing. A transcript being written by another open window is left for a couple of minutes; that window reports it itself. Transcripts last changed before the Reporter was installed are sent only by `backfill`. To see exactly what the next run's catch-up would send, without sending anything or writing anything:

```
node ~/.claude/usage-reporter/claude-usage-reporter.mjs --dry-run --sweep
```

**Resumed Conversations.** When Claude Code resumes or forks a Conversation, it copies the earlier requests into the new transcript and marks them as copies. The Reporter counts each request once, in the Conversation where it was made. Copies from a Claude Code version that does not mark them would be counted in both. If the earlier transcript was deleted before it was ever reported, those requests are not reported.

**Sub-agents.** Claude Code keeps each sub-agent's work in its own transcript next to the Conversation's (`<Conversation id>/subagents/agent-<agent id>.jsonl`, also one or two folders below it). The Reporter reads those files and nothing else in that folder (not the `.meta.json` files beside them). Each request is counted once, even when it appears in two files. A sub-agent transcript copied from an earlier Conversation when one is resumed is counted only in that earlier Conversation; if that earlier Conversation's files were deleted before it was reported, those requests are not reported. Sub-agent work is charged to the Account the Conversation used at that time (the Account of its latest main-agent request before it; sub-agent transcripts record no Account, so a sub-agent request made just after a switch and before the next main-agent request is charged to the earlier Account). A Conversation is left out when any of its sub-agents ran in a folder that is left out. The layout has changed between Claude Code versions, so a layout the Reporter does not know is skipped rather than guessed (the main transcript is still reported).

**Which Account is charged.** Each request is charged to the Account the transcript records at that point, so a Conversation that switched Accounts partway is split from the switch on. What cannot be known:

- The email comes from Claude Code's local account list at the time of sending. A request on an Account this Machine no longer knows is left out (and counted in the log), never charged to another Account.
- A transcript that records no Account at all (older Claude Code versions) is charged to the Account signed in now only for requests made after the Reporter was installed. Older ones are left out. `backfill` prints how many Conversations had such requests left out.
- If two Accounts were used on the same UTC day, model and agent kind of one Conversation, that day's figures for that model all go to the Account used last.
- A Conversation whose Account email was not known is sent once Claude Code knows that Account (the next run after the account settings change), or by `backfill`.

**Check it.** Finish a turn in Claude Code, then open Insights. To see exactly what would be sent, without sending anything:

```
node ~/.claude/usage-reporter/claude-usage-reporter.mjs --dry-run --transcript <path to a .jsonl file under ~/.claude/projects/>
```

**When something goes wrong.** The Reporter never stops or slows Claude Code. Most runs take well under a second. A Conversation with very many sub-agents takes longer, because its whole transcript and every sub-agent transcript are read after each turn: about 1.5 seconds for the largest measured (about 400 MB). The current Conversation is sent first, in its own report, with a 5 second limit. A Conversation over 32 MB found while catching up is read only as the first read of a run, early in it; otherwise it waits for a later run or for `backfill`. While catching up a large backlog a run can take up to about 14 seconds, and it always stops by 15 seconds. It always ends as a success as far as Claude Code can tell. While the dashboard does not accept reports (offline, or the key was replaced), a run does not catch up and only retries the current Conversation. Problems, and each successful send, are written to `~/.claude/usage-reporter/reporter.log`. The log is kept under about 256 KB, and the earlier part moves to `reporter.log.old`. Two runs at the same time never clash: one catches up, the other only reports its own Conversation.

**What is sent.**

- The Conversation id.
- The Account email.
- The Project, as a folder name only: the git repository's folder name, or for a git worktree the main repository's folder name, or else the folder's own name. Never a path.
- The Machine name.
- The Claude Code version.
- For each UTC day, model and agent kind: the number of requests, fresh input, cache-write (and how many of those went to the 1-hour cache), cache-read and output tokens, the largest context in one request, the number of tool calls and how many returned an error, and the first and last request time.

**What is never sent.** Prompt text, replies, thinking, tool input, tool output, file names, file contents, folder paths, the git branch, and costs. Nothing from the `.meta.json` files beside sub-agent transcripts. Nothing about a Conversation in a folder that is left out. Each report is cumulative, so sending it again changes nothing.

**Removing it.** Delete the Stop and SessionEnd entries whose command mentions `claude-usage-reporter.mjs` from `~/.claude/settings.json`. If nothing else in that file has changed since, you can restore `settings.json.before-usage-reporter` instead. Then delete the `~/.claude/usage-reporter` folder. It also holds `state.json` and `opt-out.json`.

**Testing the Reporter.** No Docker needed. Run `node --test tests/reporter/`. The tests use small made-up transcripts and a local test server, and never read your own `~/.claude`. The tests need Node 22.13 or later (they check every report against the function's own validation, using Node's built-in TypeScript type stripping); the Reporter itself runs on Node 18 or later. `node tests/reporter/perf-sweep.mjs` builds 5,000 made-up transcripts in a temp folder and times the catch-up (about 10 seconds).

## Deploying

Deploy in this order: the database script, then the function, then the page, then the Reporter on each Machine (run install again). The banner at the top of the page says which one is missing. The function is now version 8 (6 added Machines, the Reporter key in the page and hiding names; 7 sends each Account's Limits and no raw usage response; 8 accepts 1-hour cache writes): redeploy it and run the database script again. From version 7 the function and the page must be deployed together: an older page draws nothing from the new function, and the new page draws no Limits from an older function.

Why the function goes before the page: a new page against an older function shows a banner asking you to redeploy the function, and no limits on the cards. An older page that still reads the provider's raw usage response, against the new function, shows "No usage data yet" on every card until the page is deployed too.

1. Run `supabase/migrations/202612030001_schema.sql` in the Supabase SQL editor (then, once, the backfill above). It is the full schema: it creates the tables and history views, creates the Conversation tables and the Reporter key, schedules the 5-minute check (pg_cron + pg_net; the function URL is in the last statement), generates the keys on a first install, and locks the tables to the edge function. It is safe to run again and on an existing installation (existing keys and accounts are kept; existing accounts default to `claude`). On a first install, get your admin key with `select dashboard_key from claude_usage_config;`.
2. Deploy the function: `supabase functions deploy claude-usage --no-verify-jwt`, or paste `supabase/functions/claude-usage/index.ts` into the function editor in the Supabase dashboard.
3. Deploy the `netlify-deploy` folder to Netlify: either drag the folder onto Netlify, or connect this repo (`netlify.toml` already sets it as the publish folder). The folder holds `index.html`, `insights-measures.js` (the **Insights** figures, loaded by the page) and `_headers` (security headers). Deploy all three together.

## Running the tests

The tests need Docker, the Supabase CLI (use a current version) and Node (for `npx deno`). They only ever talk to 127.0.0.1 or localhost, and they refuse to run otherwise. Nothing here touches the hosted project.

Without Docker, run the DB-free tests of the function's Limits: `npx -y deno@2.1.4 test --allow-env --allow-read tests/unit/`. They use hand-made provider responses in `tests/fixtures/` and never touch a database or the network.

Steps 1 to 4, 6 and 7 need Docker.

1. Run `supabase start`. `supabase/config.toml` turns off automatic migrations and seeding, so the local database starts empty and no scheduled job is created. Right after it starts, run `select jobname from cron.job;` against the local database (port 54322). If `claude-usage-snapshot` is listed, stop: an old CLI applied the migrations and that job would call the hosted function. An error saying `cron.job` does not exist is the good outcome: nothing has run yet.
2. In a second terminal, run `supabase functions serve claude-usage --no-verify-jwt`.
3. Run `npx -y deno@2.1.4 test --allow-net --allow-env --allow-read tests/endpoint/`. The tests apply the database script twice (with the scheduled job's URL replaced by a dead local address, and the job removed), read the local keys, add test Accounts and post test reports. They refuse to run unless the database and function URLs are local. The defaults are `TEST_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres` and `TEST_FUNCTION_URL=http://127.0.0.1:54321/functions/v1/claude-usage`. `working_hours_test.ts` changes the shared Working hours while it runs and puts them back afterwards; do not change Costs & teams on the local stack during a run.
4. Each run adds new test rows with fresh ids. To start clean, run `supabase db reset`.
5. Without Docker you can still type-check: `npx -y deno@2.1.4 check supabase/functions/claude-usage/index.ts tests/endpoint/*.ts tests/unit/*.ts tests/fixtures/*.ts`.
6. To check the page by hand, temporarily set `const API` in `netlify-deploy/index.html` to `http://127.0.0.1:54321/functions/v1/claude-usage`, open the file in a browser, and sign in with the local owner, admin and view keys. Never commit that change.
7. Run `supabase stop` when you are done.

## Testing the Insights figures

The figures behind **Insights** live in `netlify-deploy/insights-measures.js`. The page loads that file; the **Team** and **Account** filters still run in the browser.

Run the tests with `node --test tests/insights/` (Node 18 or newer, nothing to install).

- The sample in `tests/insights/sample.json` is hand-made, with made-up names ("Account A", team "Design") and fake ids. It is never real data.
- `tests/insights/model-limit-keys.test.js` checks that a model is matched to its own **Model limit** by key, not by label, with its own small hand-made data, so `sample.json` and `expected.json` stay as they are.
- `tests/insights/capacity-suggestion.test.js`, `model-figures.test.js`, `costs-trends.test.js` and `filters-empty.test.js` call each named definition in `insights-measures.js` (**Capacity**, **Suggestion**, **Model share**, the **Model limit** statistics, cost, unused spend, trends, the rebalance finding) alone and through `computeIns`, and check that the **Team** and **Account** filters narrow every figure, each with its own small hand-made data.
- `tests/insights/expected.json` holds the figures for each sample scenario. It was captured from the page on `main` before the figures moved (`git show main:netlify-deploy/index.html > <tmp file>`, then `node tests/insights/capture.js --page <tmp file>`), and captured again the same way after `main` gained Working hours and Capacity per provider, before the move was redone on that code. The `working-hours` scenario gives each row blocked minutes inside Working hours as a fixed share of its blocked minutes, because the sample itself has none.
- `node tests/insights/capture.js` (no flag) writes the same file from `insights-measures.js` instead. Add `--out <file>` to write somewhere else and compare.
- Re-capture `expected.json` only in a ticket that intentionally changes a figure, and explain the changed figures in that ticket's PR. Never re-capture to make a failing move or refactor pass: a failing test means the figures changed.
- If the move is redone on a changed page, capture from that page first with `--page`, then move the code and run the tests. Four places may need to follow the page's changes: the list of result fields in `measures.test.js`; any new page setting the figures read (for example from `state.prefs`), which becomes another argument of `computeIns`; the page settings `capture.js --page` sets for each scenario; and the line-by-line move check in `docs/autopilot/ticket-19/PLAN.md` (Slice 2.1), whose table of changed lines grows with them.
- The tests run in the New York time zone on purpose: the figures use local days, so the expected output is only valid in one fixed zone. Each test file and `capture.js` set it at the top.
