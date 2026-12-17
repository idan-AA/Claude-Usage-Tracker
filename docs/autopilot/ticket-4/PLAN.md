# Cycle 1 plan: the Reporter catches up and backfills (ticket #4)
Approved: 2026-12-17 by owner (run-autopilot, non-interactive). Every row not `Signed in grilling` is `Manager default, owner to confirm in PR`.

Manager change to the wave order (D19): Slice 3.2 (state tests) must not run while Slice 3.1 edits the script it tests, and Slice 2.2's done test needs Wave 2 committed. Run order is therefore: Wave 1 (1.1 + 1.2), Wave 2 (2.1 alone), Wave 2b (2.2 + 3.2, both read the script and edit only their own new file; a 3.2 failure becomes fix Slice 3.3 on the script before Wave 3), Wave 3 (3.1 alone), Wave 4 (4.1), Wave 5 (gate and review). Slice contents are unchanged.

Manager note on D1: the manager's starting default was "count once under the Conversation where the request first appeared (earliest entry time)". The planner measured that Claude Code marks every copied request (`requestSessionId` / `forkedFrom`), which gives the same answer (the original is the earliest) without cross-file state and without depending on the order files are seen in. D1 option A is taken.

**Ingest contract: NO change.** Everything below fits the #2 contract as it is (several Conversations per post, at most 200 Conversations, 500 rows per Conversation, 2,000 rows and 1,000,000 characters per batch). Nothing here touches `supabase/functions/claude-usage/index.ts`, SQL or `netlify-deploy/index.html`.

**Duplicate requests across files: solved without cross-file state.** Measured on this Machine (structure and counts only): every request copied into a resumed or forked Conversation's file carries a marker naming the file it came from. So the rule is local to each file, works the same in the hook, the sweep and a backfill, and is decided before the first send. Details in "Facts measured" and decision D1.

## Mission and goal of this cycle

Spec #1 wants Insights to show what uses the Limits so usage can be cut. Ticket #3 (PR #24, branch `autopilot/ticket-3-reporter`, tip `7cebfa5`) built the **Reporter**: two Claude Code hooks that send the current **Conversation**'s cumulative totals. Today a Conversation is reported only while its own hooks run. So a Conversation that ran while the endpoint was down, one from before install, or one in a window opened before install never shows up, and a resumed Conversation counts its copied requests twice.

This cycle (ticket #4 only) makes the Reporter close its own gaps:
1. **Sweep.** Every hook run also finds other main transcripts that changed since they were last reported (a small local state file of size and modification time per transcript, so unchanged files are never reread) and sends them in the same post as the current Conversation. A run with no changes sends nothing.
2. **Backfill.** A person runs `backfill --since <date>` once after install to send past Conversations, in batches inside the ingest limits, with progress on screen. The hooks finish anything it leaves.
3. **Counted once.** A request copied into a resumed Conversation's file is counted only in the Conversation where it was made.
4. **Accounts.** A Conversation that switched Accounts is charged per request from each switch on (already built in #3); requests with no recorded Account are charged to the signed-in Account only from install time on, older ones are left out. The README states what cannot be known.
5. **Opt-out.** `opt-out add <folder>` keeps every Conversation in that folder (and below it) off the server: not from the hook, the sweep, a backfill or a dry run, and not even its name.
6. **Fast and bounded.** A no-change hook run on 5,000 transcripts stays well under a second; a big backlog is worked off a bounded slice per run.

Out of this cycle (do not build): sub-agent transcript files under `<conversation>/subagents/` (#5; seams named below); any change to the page, the edge function or SQL; an `uninstall` command; a way to delete reports already sent.

Environment: Node v26.13.1 here, no Docker, no Deno binary (`npx -y deno@2.1.4` works). Baseline: `node --test tests/reporter/` gives 50 pass in about 6.4 s. The Reporter script must keep running on Node 18 (G11). The tests' contract check (`stripTypeScriptTypes` from `node:module`) needs Node 22.13 or later.

### Facts measured on this Machine (structure and counts only, no content)

- `~/.claude/projects`: 30 folders, 409 main transcripts (`<folder>/<id>.jsonl`), 1.78 GB in all; median file 0.8 MB, 90th percentile 13 MB, largest 69 MB. Inside a Conversation's folder (`<folder>/<id>/`): `subagents` (124), `tool-results` (102), `workflows` (2), and a few loose `.json`/`.md` files. A few project folders also hold non-transcript files. Listing and statting all 409 files: about 180 ms.
- 31,326 distinct request ids; 714 of them sit in more than one main file (1,318 extra copies), in 27 file pairs, 25 receiving files. In all 25 files every copied request is at the start of the file. Copies keep the original `timestamp` (1,318 of 1,318); the entry `uuid` is kept in 555 and new in 763.
- **The marker.** Every copied request (1,318 of 1,318) has, on every one of its assistant entries, `requestSessionId` set to the id of the file it came from, which differs from the entry's own `sessionId`; 836 of them also carry `forkedFrom: { sessionId, messageUuid }` with the same file id. No request that is not a copy carries either marker (0 false positives), `requestSessionId` never equals the entry's own `sessionId`, and for each duplicated id exactly one occurrence has no marker: the original. The entry `sessionId` always equals the file's own id (0 exceptions).
- Other link entries exist (`derived-from` with `sessionId, sessions, type, v`; `continued-in` with `continuedInSessionId, sessionId, timestamp, type`; `logicalParentUuid` on compaction `system` entries); they are not needed by the rule.
- Accounts: 408 of 409 files have `session-owner` entries (`accountUuid`, `organizationUuid`, `sessionId`, sometimes `via`); 18,472 such entries (repeated, not one per file). 0 files switch Account partway and 0 hold two Accounts. 1,604 of 76,399 request entries come before the first `session-owner` line of their file (#3 already gives them the file's first one). No per-entry account field exists on assistant entries.
- Synthetic tree in the scratchpad: listing and statting 5,040 files took 88 to 279 ms; a state file with 5,040 entries is 312,106 bytes, parsed in 4 ms and written in 9 ms.

## Done test for the cycle

The manager runs these from the worktree root (`C:/Users/Idan Malka/Desktop/Netlify/.claude/worktrees/ticket-4`) in Git Bash after each wave. One heavy process at a time.

- G1 All Reporter tests pass: `node --test tests/reporter/` exits 0 in under 60 s (expected about 20 s). The 50 ticket-3 tests stay, with only the I1, I2 and I9 assertions extended as Slice 3.1 says.
- G2 The script parses: `node --check reporter/claude-usage-reporter.mjs` exits 0.
- G3 No regression in the function: `npx -y deno@2.1.4 check supabase/functions/claude-usage/index.ts tests/endpoint/helpers.ts tests/endpoint/claude_usage_test.ts` exits 0.
- G4 `git diff --check 7cebfa5` prints nothing.
- G5 No em or en dashes added: `git diff 7cebfa5 | grep -E '^\+' | LC_ALL=C.UTF-8 grep -nP '[\x{2013}\x{2014}]'` prints nothing.
- G6 Only planned files changed: `git diff 7cebfa5 --stat` lists only `reporter/claude-usage-reporter.mjs`, `tests/reporter/helpers.mjs`, `tests/reporter/install.test.mjs`, `tests/reporter/copies.test.mjs`, `tests/reporter/accounts.test.mjs`, `tests/reporter/sweep.test.mjs`, `tests/reporter/state.test.mjs`, `tests/reporter/backfill.test.mjs`, `tests/reporter/optout.test.mjs`, `tests/reporter/perf-sweep.mjs`, `tests/reporter/samples/copy-original.jsonl`, `tests/reporter/samples/copy-resumed.jsonl`, `README.md`, and files under `docs/autopilot/ticket-4/`.
- G7 Samples small and made up: every file in `tests/reporter/samples/` under 20,000 bytes (the existing size test); `grep -rhoE '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]+' tests/reporter | sort -u` shows only `@example.test` addresses; `grep -rlE 'costUSD' tests/reporter/samples` lists only `privacy.jsonl`. No generated tree is committed (G6).
- G8 README edits stay inside the section: `git diff -U0 7cebfa5 -- README.md | grep '^@@'` shows only hunks whose line numbers fall between the `## Setting up the Reporter on a Machine` heading and the `## Deploying` heading; the reviewer checks it.
- G9 "Session" is not used for a Conversation: `git diff 7cebfa5 | grep -E '^\+' | grep -in session` shows only Claude Code identifiers (`session_id`, `sessionId`, `requestSessionId`, `session-owner`, `SessionEnd`, `--session-id`, `continuedInSessionId`) or the Session limit. Reviewer reads it.
- G10 Speed: `node tests/reporter/perf-sweep.mjs` exits 0 (targets in Slice 2.2: no-change hook run on 5,000 transcripts median under 800 ms; 10 changed files under 1,500 ms; a lost state file under 8,000 ms with one post of at most 50 Conversations). Record the printed table in STATE.md. Run once after Wave 4.
- G11 Node 18 only in the script: `grep -nE 'globSync|\.toSorted\(|\.toReversed\(|\.toSpliced\(|Object\.groupBy|Map\.groupBy|withResolvers|import\.meta\.(dirname|filename)|AbortSignal\.any|\.union\(|\.intersection\(|\.difference\(|recursive: *true *\}\) *\)|readdirSync\([^)]*recursive|fs\.promises\.glob' reporter/claude-usage-reporter.mjs` prints nothing.
- G12 Manager's own check on a TEMP COPY (manual, optional, never with sending): copy two or three folders of `~/.claude/projects` into a new scratchpad folder `<tmp>/claude/projects/`, copy `~/.claude.json` to `<tmp>/claude/.claude.json`, then `CLAUDE_CONFIG_DIR=<tmp>/claude node reporter/claude-usage-reporter.mjs backfill --since 2026-12-01 --dry-run > <tmp>/out.jsonl`. Check: exit 0; each line parses; no request id appears in two Conversations (count by summing `requests` against a structure-only count); `grep -c` of the scratchpad path in the output is 0. Delete the copy afterwards with a Node `fs.rmSync` one-liner. Nothing from it goes into the repo, a test or a report.

Acceptance criteria of #4 mapped to slices and tests:

| # | Acceptance criterion | Built in | Proven by |
|---|---|---|---|
| 1 | Each run sweeps for transcripts changed since the last run and reports them, with a small local state file so unchanged files are not reread | 2.1 | sweep.test S1, S3, S5, S9; state.test T1, T7, T9 |
| 2 | A second run with no changes sends nothing; a run after new activity sends updated cumulative totals | 2.1 | sweep.test S2, S3; backfill.test B3, B4 |
| 3 | First setup can backfill past Conversations back to a chosen date, in batches inside the ingest limits | 3.1 | backfill.test B1, B2, B2b, B5, B6, B9 |
| 4 | A Conversation that switched Accounts partway is attributed to the right Account from that point on, as far as local records allow; the limit is documented | 1.1 (and #3) | accounts.test A1 to A6; report.test R3a to R3e (existing); README (Slice 1.2) |
| 5 | A per-folder opt-out skips every Conversation in that folder, and nothing about it is sent | 4.1 | optout.test O1 to O11 |
| 6 | The sweep stays fast enough to run after every turn with thousands of transcripts | 2.1, 2.2 | G10; sweep.test S6 (bounded per run); state.test T4, T6 (lock) |
| 7 | Reporter tests cover the criteria above | all | G1 |
| spec | Each request counted once (across resumed and forked Conversations too) | 1.1 | copies.test D1 to D6; backfill.test B10 |

Owner's manual check before merge (not automatable here): re-run install on this Machine with the real endpoint and Reporter key (it copies the new script and sets the install time), run `backfill --since <date> --dry-run` on the real folder and read a few lines, then run the backfill for real and look at Insights; finish a turn and confirm `info sent` in `~/.claude/usage-reporter/reporter.log`; run the same hook again (for example end the Conversation) and confirm nothing new is sent. Real transcripts are read only on the owner's Machine and never copied into the repo.

## Decisions (owner signs off every row)

| # | Question | Options (recommended first) | Who decides | Sign-off |
|---|---|---|---|---|
| S1 | Spec decisions that apply here, unchanged: each run also sweeps for other transcripts changed since the last run, so open or missed Conversations catch up; a small state file (per transcript: size and time last reported) avoids rereading unchanged files; first setup backfills back to a chosen date, in batches; a per-folder opt-out (a marker file or a config list) skips Conversations in that folder entirely; the Account is the signed-in email read at report time, the transcript's own record preferred; count once per request id, falling back to message id; reports cumulative and idempotent; never block or fail a hook (short timeout, errors logged, exit 0); test seam = the script as a process against sample files and a throwaway local server, including "an opted-out folder sends nothing" and "a second run with no changes sends nothing; a run after new activity sends updated totals"; samples hand-made, no real transcript committed. | As listed | Owner | Signed in grilling 2026-12-17 |
| S2 | Ticket #3 decisions this cycle builds on (M1 to M12, O1 option A, P1 to P13 of `docs/autopilot/ticket-3/PLAN.md`), unchanged except where a row below says otherwise. | As listed | Owner | Manager default, owner to confirm in PR (as for #3) |
| D1 | A request copied into a resumed or forked Conversation's file (2.3% of request ids on this Machine) | A) **Marker rule.** A request is a copy, and is left out of that file's report, when any of its assistant entries has a non-empty string `requestSessionId` different from that entry's `sessionId`, or a `forkedFrom.sessionId` (non-empty string) different from that entry's `sessionId`. It is counted only in the file where it was made (the one copy without a marker). No cross-file state, same answer in the hook, the sweep and a backfill, whatever order files are seen in, decided before the first send. Remaining limit (README): copies written by a Claude Code version that does not mark them would be counted in both Conversations (none on this Machine); if the original file was deleted before it was ever reported, those requests are not reported at all. B) A plus a cross-file index of request ids in the state file (about 40 bytes per request, several MB for hundreds of thousands of requests, order-dependent, and a stored row can never shrink, so a later-found duplicate stays counted). C) Count copies in both Conversations (overcount). | Owner | Manager default, owner to confirm in PR |
| D2 | Where the backfill runs | A) A separate command a person runs once, `node claude-usage-reporter.mjs backfill --since <YYYY-MM-DD> [--dry-run]`, in the foreground with progress on screen, its own larger batches and a 20 s network timeout. It lowers the state's starting date, so the hooks' sweep finishes anything it leaves. Install prints the command. B) An install flag (mixes a long job into install; a failed backfill would look like a failed install). C) Inside the hook (cannot finish a large history within the hook's time). | Owner | Manager default, owner to confirm in PR |
| D3 | Opt-out mechanism | A) **A list on the Machine**: `<claude dir>/usage-reporter/opt-out.json` `{ "folders": ["<absolute path>", ...] }`, managed with `opt-out add <folder>`, `opt-out remove <folder>`, `opt-out list`. Works for folders that were moved or deleted (past transcripts still name them, so a backfill must still skip them), puts nothing into the project folder or its repository, and can be set before install. B) A marker file in the folder (travels with the repository to other Machines, but a moved or deleted folder loses its marker, so a backfill would send its past Conversations; also adds a file to client repositories). C) Both. | Owner | Manager default, owner to confirm in PR |
| D4 | What an opt-out matches | Planner recommends: a Conversation is skipped when ANY of these is the opted-out folder or inside it: every distinct `cwd` recorded in its transcript, the hook's `cwd`, and for each of those the git repository folder and (for a linked worktree) the main repository folder found by the Project rule. Paths compared after `path.resolve` with trailing separators removed; case-insensitive on Windows, exact elsewhere; a subfolder matches, a sibling whose name only starts the same (`secret-project-2` for `secret-project`) does not. Symbolic links are not resolved (README says to opt out the path Claude Code runs in). Any-cwd matching can skip a Conversation that only visited the folder: the privacy-safe direction. | Planner recommends | Manager default, owner to confirm in PR |
| D5 | When `opt-out.json` exists but cannot be read or parsed | Planner recommends: fail closed. The hook sends nothing at all (not even other Conversations) and logs `warn skipped: opt-out.json is not readable; nothing sent until it is fixed or deleted`; backfill, dry run and `opt-out add/remove` refuse with a message and exit 1. Alternative: ignore the list (would send the very folders a person asked to hide). | Planner recommends | Manager default, owner to confirm in PR |
| D6 | Requests in a transcript that records no Account at all (no `session-owner` line; 1 of 409 files here, typical of older Claude Code versions) | A) Charge them to the signed-in Account only when the request is at or after the install time (`installedAt`, written into config.json by install and kept on later installs); older ones are left out and counted in the existing "Account's email is not known" log note. Live use keeps the spec's "signed-in email read at report time"; a backfill never charges a years-old Conversation, possibly run on a Personal account, to whoever is signed in today. A config without `installedAt` (installed by the #3 build) keeps #3 behaviour until install is run again. B) Signed-in Account for all of them (as #3: a backfill can charge another Account's old work, and show its Project under the wrong Account). C) Always leave them out (breaks the signed spec rule for live use). | Owner | Manager default, owner to confirm in PR |
| D7 | Which never-seen transcripts the sweep picks up | Planner recommends: a transcript with no state entry is swept only if its modification time is at or after the starting date: the earlier of the install time (`installedAt` in config, else the state file's `createdAt`) and the last backfill date. Older transcripts need `backfill`. A transcript that has a state entry is swept whenever its size or modification time differs. | Planner recommends | Manager default, owner to confirm in PR |
| D8 | Transcripts being written right now by another window | Planner recommends: the sweep leaves a changed transcript alone while its modification time is within the last 2 minutes (that window's own Stop hook reports it within seconds); it is picked up by a later run once quiet. This keeps several busy windows from rereading each other's large files after every turn. The current Conversation is never deferred. |  Planner recommends | Manager default, owner to confirm in PR |
| D9 | Bounded work per hook run (15 s watchdog, 30 s hook timeout) | Planner recommends: one post per hook run (5 s timeout), holding the current Conversation plus swept ones; at most 50 Conversations, 1,000 rows and 500,000 characters per hook batch; no new transcript read starts after 4 s from process start; at most 32 MiB read by the sweep per run (the first file is always allowed, so a huge file still progresses). Whatever is left is counted in one log line and done by later runs. Backfill: 200 Conversations, 2,000 rows, 900,000 characters per batch, 20 s timeout, no time or byte cap. | Planner recommends | Manager default, owner to confirm in PR |
| D10 | Reading only appended bytes, or a directory-time shortcut | Planner recommends: neither. A file is reread whole when it changed. Appended-bytes reading would need every request's running figures, tool ids and Account context in the state (megabytes) to keep the count-once rule and cumulative totals right; with D8 and each window reporting its own file, rereads of other files are rare. Directory modification times change on create, delete and rename but not on appends, so they cannot detect the main case; statting 5,000 files costs about 0.1 to 0.3 s. | Planner recommends | Manager default, owner to confirm in PR |
| D11 | Two runs at once (Stop and SessionEnd overlap; several windows) | Planner recommends: an exclusive-create lock file `state.lock` (holds pid and a random token; stale after 90 s by modification time; backfill refreshes it after every file and batch). A hook run that cannot get it still reports its own Conversation (skipping it if the state already shows it unchanged), does not sweep, writes no state, and logs `info sweep skipped: another Reporter run is busy`. Backfill waits up to 5 s, then stops with `Another Reporter run is busy. Try again in a minute.` | Planner recommends | Manager default, owner to confirm in PR |
| D12 | State file robustness | Planner recommends: written to `state.json.tmp-<pid>` then renamed over `state.json` (3 tries 50 ms apart; Windows can refuse a rename while another process reads the file); a failure logs `warn state not saved: <error name and code>` and the next run redoes the work. A state file that does not parse, or has another `v`, is replaced by a new empty one (logged once); resending the same totals is harmless, so this never double counts on the server. Saved only when something changed. | Planner recommends | Manager default, owner to confirm in PR |
| D13 | A post answered with HTTP 400 that names one Conversation (`conversations[<i>]...`) | Planner recommends: that transcript is marked rejected at its current size and time (not retried until it changes) and logged as `error <id>: rejected by the endpoint: <message, first 200 chars>`; the other Conversations of the batch are not marked and go in the next run. Any other failure marks nothing. Without this one bad Conversation would block the sweep forever. | Planner recommends | Manager default, owner to confirm in PR |
| D14 | Transcripts with nothing to send (no requests, no known Account email, opted out) | Planner recommends: marked in the state at their size and time so they are not reread every run. Consequence (README): if Claude Code is later signed in to a missing Account, those Conversations are sent only when their transcript changes again. | Planner recommends | Manager default, owner to confirm in PR |
| D15 | What a backfill sends for a Conversation that started before the chosen date | Planner recommends: the whole Conversation, all its days, when its transcript changed on or after the date (no cut at the date: a cut row would later be replaced by the full one anyway). | Planner recommends | Manager default, owner to confirm in PR |
| D16 | One row per (day, model, agent kind) can carry only one email (server key has no email) | Planner recommends: no contract change; requests on two Accounts in the same UTC day, model and agent kind are all charged to the Account of that row's latest request (as #3). README states it. Zero such files on this Machine. | Planner recommends | Manager default, owner to confirm in PR |
| D17 | Same Conversation id in two project folders (one id per batch is a server rule) | Planner recommends: only the first (most recently modified) goes into a batch; the other is left for a later run. Never seen on this Machine; noted as a risk. | Planner recommends | Manager default, owner to confirm in PR |
| D18 | Log lines for a post with several Conversations | Planner recommends: one Conversation keeps the #3 lines exactly (`info sent <id>: <n> rows (...)`, `error posting <id>: ...`); two or more give `info sent <k> Conversations: <n> rows (inserted a, updated b, unchanged c)` and `error posting <k> Conversations: ...`. Backfill writes nothing to the log; it prints to the person. | Planner recommends | Manager default, owner to confirm in PR |
| D19 | Wave layout | Planner recommends: four short sequential build waves on the one script (copies and Accounts, sweep core, backfill and install, opt-out), with README, perf script and state tests built alongside on their own files. The script is one file, so no two builders can share it. | Planner recommends | Manager default, owner to confirm in PR |

## Waves

Shared interfaces. Builders copy these exactly. I-1 to I-7 of the ticket-3 plan still hold, with two corrections already in the code: the config log line is `warn skipped: no usable config (run install)` (no path), and requests whose Account has no known email are left out with the note `<n> requests skipped (their Account's email is not known on this Machine)`.

**I-8. New paths** (resolved at run time like I-1): `projectsDir()` = `path.join(claudeDir(), "projects")`; `statePath()` = `path.join(reporterDir(), "state.json")`; `lockPath()` = `path.join(reporterDir(), "state.lock")`; `optOutPath()` = `path.join(reporterDir(), "opt-out.json")`.

**I-9. Config** gains one optional key written by install: `"installedAt": "<ISO time of the first install>"`. Key order written by install: `endpoint`, `key`, `machine` (if any), `installedAt`. `installedAtMs(config)` = `Date.parse(config.installedAt)` when it is a string that parses, else `null`.

**I-10. State file** `state.json` (exact shape, nothing else):
```json
{ "v": 1, "createdAt": 1765929600000, "backfillSince": null,
  "files": { "<project folder name under projects>": { "<transcript id>": "<size>:<mtimeMs>", "<id2>": "<size>:<mtimeMs>:o", "<id3>": "<size>:<mtimeMs>:r" } } }
```
- `createdAt`: ms when this state was created. `backfillSince`: ms (UTC midnight of the last backfill date, the earliest one wins) or `null`.
- Entry value = `conversationSignature(entry)` (I-11), plus `:o` when the Conversation was skipped as opted out, `:r` when the endpoint rejected it. An entry means "this version of the transcript is done": sent with HTTP 200, had nothing to send, opted out, or rejected.
- Up to date = the stored value with any `:o`/`:r` suffix removed equals the current signature.
- Valid file = parses, plain object, `v === 1`, `createdAt` a finite number, `files` a plain object; inside, entries whose folder value is not a plain object or whose value is not a string are dropped silently. Anything else: a new state `{ v: 1, createdAt: Date.now(), backfillSince: null, files: {} }` and `warn state was unreadable or from another version; starting a new one` (only when the file existed).
- Size: about 62 bytes per transcript; measured 312,106 bytes for 5,040 entries (parse 4 ms, write 9 ms).
- Only folders and transcripts found by the latest full listing are kept (pruned every sweep), except folders whose listing failed this run.
- Starting date `baselineMs(state, config)` = the smaller of (`installedAtMs(config)` if not null, else `state.createdAt`) and `state.backfillSince` (if a number).

**I-11. Seams for #5** (names fixed; #5 extends these and nothing else):
- `discoverTranscripts(dir)` returns `{ ok: boolean, failedFolders: Set<string>, entries: Array<{ path, folder, id, key, size, mtimeMs }> }`. It lists `dir` (`fs.readdirSync(dir, { withFileTypes: true })`), then each sub-directory `folder`, and keeps only regular files named `<id>.jsonl` where `<id>` matches `ID_RE` (`^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`); `key` = `folder + "/" + id`; `size` and `mtimeMs` from `fs.statSync` (a stat failure skips that file). Nothing deeper is listed (Conversation folders with `subagents/`, `tool-results/`, `workflows/`, memory files and any other file are ignored). `ok` is false only when `dir` exists but cannot be listed (`ENOENT` gives `ok: true` and no entries); a folder that cannot be listed goes into `failedFolders`.
- `conversationFiles(entry)` returns `[{ path: entry.path, agent: "main" }]`. #5 appends that Conversation's sub-agent files.
- `conversationSignature(entry)` returns `` `${entry.size}:${Math.trunc(entry.mtimeMs)}` ``. #5 folds the sub-agent files into it.
- `prepareConversation({ id, files, hookCwd, ctx })` reads every file of one Conversation and builds it; returns `{ id, conversation /* I-5 object or null */, notes /* as buildConversation */, copied /* number of copied requests left out */, optedOut /* boolean */ }`. Throws only when the FIRST file cannot be read; a later file that cannot be read is skipped.
- `makeContext(config)` returns `{ config, accounts: loadAccountSettings(), fallbackFromMs: installedAtMs(config), now: Date.now(), projectCache: new Map(), optOut: { ok: true, folders: [] } }` (`optOut` is filled by Wave 4; until then always that value). Built once per run and shared by the current Conversation, the sweep and a backfill.

**I-12. readTranscript additions** (Wave 1): the result gains `cwds` (a `Set` of every distinct non-empty string `cwd` on any entry) and `copied` (number of copied requests left out by the D1 rule). Copied requests are removed from `requests` before returning; their tool ids are not counted anywhere.

**I-13. resolveEmails(requests, accountSettings, fallbackFromMs = null)**: unchanged for requests with a recorded Account. For a request with `accountUuid === null`, the signed-in email stands in only when `fallbackFromMs === null || r.at >= fallbackFromMs`; otherwise `email = null`.

**I-14. CLI** (`util.parseArgs`, `strict: true`, `allowPositionals: true`; options gain `since: { type: "string" }`):
- no positional, no flags: hook run. `--dry-run [--transcript <path>] [--session-id <id>] [--cwd <dir>]`: single dry run (unchanged).
- `install --endpoint <url> --key <key> [--machine <name>] [--node <path>] [--no-check]` (unchanged flags).
- `backfill --since <YYYY-MM-DD> [--dry-run]` (Wave 3). No other flag allowed with it.
- `opt-out add <folder>`, `opt-out remove <folder>`, `opt-out list` (Wave 4). No flags allowed with them.
- `--help`: usage to stdout, exit 0. Anything else (unknown flag or positional, `--since` without `backfill`, install flags with another command, wrong number of positionals): usage to stderr, exit 2.

**I-15. Log lines added** (tests match these substrings; I-7 lines unchanged):
- `info sent <k> Conversations: <n> rows (inserted <a>, updated <b>, unchanged <c>)` and `error posting <k> Conversations: <same tail as I-7>` (D18).
- `error <id>: rejected by the endpoint: <message, first 200 chars>` (D13).
- `info sweep: <n> changed transcripts left for the next run`.
- `info sweep skipped: another Reporter run is busy`.
- `warn sweep skipped: projects folder not readable (<error code>)`.
- `warn state was unreadable or from another version; starting a new one`.
- `warn state not saved: <error name and code>`.
- `warn skipped: opt-out.json is not readable; nothing sent until it is fixed or deleted` (Wave 4).
Never a path, a folder name, a Project name of an opted-out Conversation, or transcript text. An opted-out Conversation produces no log line at all, not even its id.

**I-16. Constants** (top of the script, these names): `ACTIVE_MS = 120000`, `HOOK_READ_BUDGET_MS = 4000`, `HOOK_READ_MAX_BYTES = 33554432`, `HOOK_BATCH = { conversations: 50, rows: 1000, chars: 500000 }`, `BACKFILL_BATCH = { conversations: 200, rows: 2000, chars: 900000 }`, `LOCK_STALE_MS = 90000`, `BACKFILL_LOCK_WAIT_MS = 5000`, `BACKFILL_POST_TIMEOUT_MS = 20000`, and `const STARTED = Date.now();` as the first statement after the imports.

---

### Wave 1: copies counted once, Accounts without a record, and the README  (parallel: yes)

#### Slice 1.1: Copy rule, Account cutoff, shared preparation seam
- Files owned: `reporter/claude-usage-reporter.mjs`, `tests/reporter/helpers.mjs`, `tests/reporter/copies.test.mjs` (new), `tests/reporter/accounts.test.mjs` (new), `tests/reporter/samples/copy-original.jsonl` (new), `tests/reporter/samples/copy-resumed.jsonl` (new).
- Build (test first, per `matt-pocock:tdd`):
  1. `readTranscript` (I-12): on each assistant entry that passes the existing checks, compute `copied = (typeof e.requestSessionId === "string" && e.requestSessionId !== "" && e.requestSessionId !== e.sessionId) || (isObj(e.forkedFrom) && typeof e.forkedFrom.sessionId === "string" && e.forkedFrom.sessionId !== "" && e.forkedFrom.sessionId !== e.sessionId)`. The request record gets `copied = true` if any of its entries is copied. After the walk (before the `owners[0]` fill), drop copied requests and count them into `copied`. Also collect `cwds` (every distinct non-empty string `cwd`, any entry type). Add a comment above the rule: what the marker is, that it was confirmed by structure on real transcripts, and the D1 limit. Nothing else in the parsing changes.
  2. `resolveEmails` gains `fallbackFromMs` (I-13).
  3. Add `installedAtMs(config)` (I-9), `makeContext(config)` and `prepareConversation` (I-11). `prepareConversation`: for each file, `readTranscript(file.path, file.agent)`; merge `requests` (concat), `erroredToolUseIds` (union), `cwds` (union), `copied` (sum); `firstCwd` and `version` from the first file that has them; `resolveEmails(requests, ctx.accounts, ctx.fallbackFromMs)`; project = `projectName(firstCwd || hookCwd)` through `ctx.projectCache` (key: the cwd string), or `"unknown"` when there is no cwd; `machineName(ctx.config)`; `buildConversation({ ..., now: ctx.now })`. `optedOut` is always `false` in this slice.
  4. `prepare({ transcriptPath, sessionId, hookCwd, config })` becomes a thin wrapper: `id = conversationId(sessionId, transcriptPath)`; `null` gives `{ id: null }`; else `prepareConversation({ id, files: [{ path: transcriptPath, agent: "main" }], hookCwd, ctx: makeContext(config) })`. Hook run and dry run keep their behaviour.
  5. Dry run: when `copied > 0`, print `<n> requests were copied from an earlier Conversation and are counted there.` to stderr (never in the hook or the log).
  6. Helpers: `runHook` gains option `installedAt` (string); when given, the config written is `{ endpoint, key, machine?, installedAt }`. Nothing else in helpers changes in this slice.
- Samples (hand-made, made-up text, `"cwd":"{{CWD}}"` on user and assistant entries, `"version":"2.1.3"`, `"gitBranch":"main"`, `"isSidechain":false`, model `claude-opus-5-5`, usage `{input_tokens, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens}`):
  - `copy-original.jsonl`, every entry `"sessionId":"conv-orig"`: `session-owner` acc-1; a user text entry; request `req_o1`/`msg_o1` at `2026-03-10T09:00:00.000Z`, usage input 2 output 20, two entries (a text block, then a tool_use `toolu_o1`); a user tool_result for `toolu_o1` with `is_error:true`; `req_o2`/`msg_o2` at `09:05:00.000Z` input 3 output 30; `req_o3`/`msg_o3` at `09:10:00.000Z` input 4 output 40. Expected Conversation: one row `2026-03-10`, requests 3, input 9, output 90, max_context 4, tool_calls 1, tool_errors 1, first_at `2026-03-10T09:00:00.000Z`, last_at `2026-03-10T09:10:00.000Z`.
  - `copy-resumed.jsonl`, every entry `"sessionId":"conv-copy"`: `session-owner` acc-1; copy of `req_o1` (same `requestId`, `message.id`, `timestamp`, usage and two entries as in the original) where both entries carry `"requestSessionId":"conv-orig"` and `"forkedFrom":{"sessionId":"conv-orig","messageUuid":"u-orig-1"}`; the copied user tool_result for `toolu_o1` with `is_error:true`; copy of `req_o2` whose entry carries only `"requestSessionId":"conv-orig"`; then a user text entry; own request `req_c4`/`msg_c4` at `2026-03-12T14:00:00.000Z` input 5 output 50; own `req_c5`/`msg_c5` at `14:05:00.000Z` input 6 output 60 with tool_use `toolu_c5`; a user tool_result for `toolu_c5` without `is_error`. Write `"requestSessionId":"conv-orig",` always with a following comma (never the last key of a line), so D4 can remove it by plain text replacement. Expected: one row `2026-03-12`, requests 2, input 11, output 110, max_context 6, tool_calls 1, tool_errors 0, first_at `2026-03-12T14:00:00.000Z`, last_at `2026-03-12T14:05:00.000Z`.
- Tests (every posted body through `assertPost`; default account file `claude.json`, so the email is `first@example.test`):
  - `copies.test.mjs`:
    - D1 hook run on `copy-resumed.jsonl` alone (the original never seen): one post, the one expected row above.
    - D2 hook run on `copy-original.jsonl`: the expected original row. Sum of `requests` over D1 and D2 bodies is 5, not 7.
    - D3 dry run (`--dry-run --transcript <copy-resumed>`): stdout body equals D1's; stderr contains `2 requests were copied from an earlier Conversation`.
    - D4 the test removes every `"requestSessionId":"conv-orig",` from the resumed copy: `req_o1` still left out (its `forkedFrom`), `req_o2` now counted: rows `2026-03-10` (requests 1, input 3, output 30) and `2026-03-12` (as above).
    - D5 the test replaces every `conv-orig` in the resumed copy with `conv-copy` (markers naming its own file): all four requests counted, rows `2026-03-10` (requests 2, tool_calls 1, tool_errors 1) and `2026-03-12`.
    - D6 no `requestSessionId`, no `forkedFrom` and no `sessionId` field anywhere (the test strips all three from `counting.jsonl`): body equals R1's (no false copies).
  - `accounts.test.mjs` (the test removes every `session-owner` line from `counting.jsonl` unless stated):
    - A1 `installedAt: "2026-03-14T10:01:00.000Z"`: one row with requests 2, input 25, cache_write 200, cache_read 2300, output 100, max_context 1405, tool_calls 2, tool_errors 0, first_at `2026-03-14T10:01:00.000Z`, last_at `2026-03-14T10:02:00.000Z`, email `signed-in@example.test`; the log contains `1 requests skipped (their Account's email is not known`.
    - A2 `installedAt: "2026-03-01T00:00:00.000Z"`: the R3c body (all 3 requests, `signed-in@example.test`).
    - A3 `installedAt: "soon"` (does not parse): the R3c body.
    - A4 `installedAt: "2026-03-14T11:00:00.000Z"` (after every request): nothing posted; log contains `no Account email found`.
    - A5 `accounts.jsonl` (records its Accounts) with `installedAt: "2026-04-01T00:00:00.000Z"`: the R3a body (the cutoff never touches recorded Accounts).
    - A6 dry run with a config file holding A1's `installedAt` (endpoint pointing at a started server): stdout equals A1's body; the server got 0 requests.
- Interfaces: I-9, I-11 (`makeContext`, `prepareConversation`, `installedAtMs`), I-12, I-13. Wave 2 calls `prepareConversation` and `makeContext` exactly as defined.
- Edge cases: `requestSessionId` of `""` or a non-string is not a marker; a copied request sharing a message id with an own request (the existing mixed-id rule still applies; a request is copied if any entry is); copies at the end of a file (rule does not depend on position); a file made only of copies (nothing posted, nothing logged); every existing test stays green unchanged.
- Skills to read: `matt-pocock:tdd`, `debugging-discipline` (run G1 and G2 after every large edit).
- Done when: `node --test tests/reporter/` exits 0 with D1 to D6 and A1 to A6 added and the 50 existing tests passing; G2, G5, G7, G11 pass.

#### Slice 1.2: README, the Reporter section
- Files owned: `README.md` (only lines between `## Setting up the Reporter on a Machine` and `## Deploying`).
- Build: plain style like the rest of the section, glossary words (Conversation, Reporter, Machine, Project, Account), never "session" for a Conversation, no em or en dashes. Changes, in this order:
  1. Replace the sentence "Reporting older Conversations, leaving a folder out, and reading sub-agent transcript files are not yet built." with: each run also catches up on other Conversations on this Machine whose transcript changed since they were last reported (for example one left open for days or one that ran while the dashboard was unreachable); past Conversations are sent once with `backfill`; a folder can be left out; sub-agent transcript files are not read yet.
  2. Under **Install**, after "Running install again is safe...": "After updating the script (a new copy of this repository), run install again: the hooks run the copy in `~/.claude/usage-reporter/`. Install also records when the Reporter was first installed on this Machine; it keeps that time on later installs."
  3. New paragraph **Leaving a folder out.**, placed right after the install list and the paragraph of item 2, opening with the sentence "Do this before install and before a backfill: reports already sent stay in Insights." Commands:
     ```
     node reporter/claude-usage-reporter.mjs opt-out add "C:/work/client-project"
     node reporter/claude-usage-reporter.mjs opt-out list
     node reporter/claude-usage-reporter.mjs opt-out remove "C:/work/client-project"
     ```
     Say: every Conversation that ran in that folder or any folder below it is never reported: not after a turn, not when catching up, not in a backfill, and not in a dry run; nothing about it is sent, not even its name. It also covers a git worktree of that repository and a Conversation that only moved into the folder partway. The list is kept on this Machine in `~/.claude/usage-reporter/opt-out.json` (it can name folders that no longer exist). Folder names are compared without regard to capital letters on Windows. Use the folder path Claude Code runs in (a symbolic link is not followed). If that file is damaged, the Reporter sends nothing at all until it is fixed or deleted. Removing a folder from the list lets its Conversations be sent again at the next run.
  4. New paragraph **Reporting past Conversations.** After install, once:
     ```
     node ~/.claude/usage-reporter/claude-usage-reporter.mjs backfill --since 2026-11-01
     ```
     Say: sends every Conversation whose transcript changed on or after that date (each one whole, all its days), in batches the dashboard accepts, and shows progress. Add `--dry-run` to print each batch (one line of JSON per batch) and send nothing. If it stops (no network, Ctrl+C), run it again: it continues where it stopped, and the hooks also finish what is left over time. Dates before 2025-01-01 are not accepted.
  5. New paragraph **Catching up.** Each run (after every turn) also looks for other transcripts that changed and sends them in the same report, a limited number per run so Claude Code is never held up; a large backlog (for example after a long time offline) is worked off over the next turns. A transcript that has not changed is never read again: the Reporter keeps a small file `~/.claude/usage-reporter/state.json` with each transcript's size and time (a few hundred KB for thousands of transcripts). Deleting that file is safe: the next runs resend the same totals, which changes nothing. A transcript being written by another open window is left for a couple of minutes; that window reports it itself. Transcripts last changed before the Reporter was installed are sent only by `backfill`.
  6. New paragraph **Resumed Conversations.** When Claude Code resumes or forks a Conversation, it copies the earlier requests into the new transcript and marks them as copies. The Reporter counts each request once, in the Conversation where it was made. Copies from a Claude Code version that does not mark them would be counted in both. If the earlier transcript was deleted before it was ever reported, those requests are not reported.
  7. New paragraph **Which Account is charged.** Each request is charged to the Account the transcript records at that point, so a Conversation that switched Accounts partway is split from the switch on. Limits of what can be known, as a list: the email comes from Claude Code's local account list at the time of sending, so a request on an Account this Machine no longer knows is left out (and counted in the log), never charged to another Account; a transcript that records no Account at all (older Claude Code versions) is charged to the Account signed in now only for requests made after the Reporter was installed, and older ones are left out; if two Accounts were used on the same UTC day, model and agent kind of one Conversation, that day's figures for that model all go to the Account used last; a Conversation whose Account email was not known is sent only when its transcript changes again.
  8. **When something goes wrong.**: add one sentence: two runs at the same time never clash: one catches up, the other only reports its own Conversation.
  9. **What is sent.** unchanged. **What is never sent.** add: "Nothing about a Conversation in a folder that is left out."
  10. **Removing it.** add: the `usage-reporter` folder also holds `state.json` and `opt-out.json`.
  11. **Testing the Reporter.** add: the tests need Node 22.13 or later (they check every report against the function's own validation, using Node's built-in TypeScript type stripping); the Reporter itself runs on Node 18 or later. And: `node tests/reporter/perf-sweep.mjs` builds 5,000 made-up transcripts in a temp folder and times the catch-up (about a minute).
- Interfaces: every command, path, file name and number must match I-8, I-9, I-10, I-14, D3 to D9, D14 to D16 exactly.
- Edge cases: placeholders only, never a real path, key or email (`C:/work/client-project` is a made-up example); no line outside the section changes (G8); keep "Removing it" steps accurate.
- Skills to read: `matt-pocock:domain-modeling` (glossary words), `build-with-the-user-in-mind` (the reader sets up a Machine in a few minutes and needs to know what to run once).
- Done when: G5, G8, G9 pass; a reviewer finds items 1 to 11 present and consistent with this plan.

---

### Wave 2: the sweep  (parallel: yes)

#### Slice 2.1: State, lock, discovery and the sweep in the hook run
- Files owned: `reporter/claude-usage-reporter.mjs`, `tests/reporter/helpers.mjs`, `tests/reporter/sweep.test.mjs` (new).
- Build:
  1. Constants (I-16) and paths (I-8). `discoverTranscripts`, `conversationFiles`, `conversationSignature` (I-11).
  2. `loadState()` and `saveState(state)` per I-10 and D12. `saveState`: `fs.mkdirSync(reporterDir(), { recursive: true })`; write `JSON.stringify(state)` to `state.json.tmp-<pid>`; `fs.renameSync` to `state.json`, up to 3 tries, sleeping 50 ms between with `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)`; on final failure unlink the temp file (try) and log `warn state not saved: <errorLabel(err)>`. Never throws.
  3. Lock (D11): `acquireLock()` returns `{ token }` or `null`: `fs.openSync(lockPath(), "wx")`, write `<pid> <token>` (`token` = 16 random hex characters from `crypto.randomBytes`), close. On `EEXIST`: if `Date.now() - fs.statSync(lockPath()).mtimeMs > LOCK_STALE_MS`, unlink it (try) and try once more; else `null`. Any other error gives `null`. `releaseLock(lock)`: if the file's text equals `<pid> <token>`, unlink it; never throws. `touchLock(lock)`: `fs.utimesSync(lockPath(), now, now)` in try. Keep the held lock in a module variable so the watchdog and the crash handlers release it before `process.exit(0)`.
  4. Hook run, replacing the part after the config check (stdin and config handling stay as in #3):
     1. `ctx = makeContext(config)`; `lock = acquireLock()`; `state = loadState()` (read even without the lock; it is never saved without it). If `!lock`, log `info sweep skipped: another Reporter run is busy`.
     2. Current Conversation: `curKey` = the `key` of the transcript when `path.relative(projectsDir(), transcript_path)` splits into exactly two parts `folder` and `<id>.jsonl` with `id` matching `ID_RE` (else `null`). Stat it first (a stat failure: log `warn skipped: transcript not readable` as in #3 and continue with the sweep). If `curKey` and the stored state value is up to date with the pre-read signature, skip it (nothing to send). Otherwise `prepare(...)` as in Wave 1 (same id rule: `session_id` first) using `ctx`; a read failure logs `skipped: transcript not readable`; notes logged per I-7 for it.
     3. Sweep, only with the lock: `d = discoverTranscripts(projectsDir())`; if `!d.ok` log `warn sweep skipped: projects folder not readable (<code>)` and skip steps 3 and 4. Candidates: entries whose key is not `curKey`, not up to date in the state, and (when they have no state entry) with `mtimeMs >= baselineMs(state, config)`; minus those with `mtimeMs > Date.now() - ACTIVE_MS` (D8, not counted as left over). Sort by `mtimeMs` descending, then `key` ascending.
     4. Read candidates in order. Before each: if `Date.now() - STARTED > HOOK_READ_BUDGET_MS`, or `bytesRead > 0 && bytesRead + size > HOOK_READ_MAX_BYTES`, or the batch already holds `HOOK_BATCH.conversations`, count it as left over and go on. Then `prepareConversation({ id: entry.id, files: conversationFiles(entry), hookCwd: "", ctx })` in try (a read failure: left over, no log). `bytesRead += size`. A `null` conversation is done at once: set its state value (signature, plus `:o` when `optedOut`) and log its notes per I-7 (none when opted out). Otherwise add it to the batch unless that would pass `HOOK_BATCH.rows` or `HOOK_BATCH.chars` (`JSON.stringify(conversation).length + 1` each, plus 40 for the envelope) or repeat an id already in the batch (D17): then left over. Notes of batched Conversations are logged per I-7.
     5. Batch = the current Conversation (if any) first, then swept ones. Empty batch: no post. Else one `postBatch(config.endpoint, config.key, { action: "ingest", conversations }, 5000)`.
     6. Result (only items that have a state key are ever marked): 200 sets every item's state value to its signature and logs per D18. 400 whose JSON `error` starts with `conversations[<i>]` marks item `i` as `<signature>:r`, logs `error <id>: rejected by the endpoint: <oneLine(error, 200)>`, marks nothing else. Anything else marks nothing and logs per I-7/D18.
     7. If left over > 0, log `info sweep: <n> changed transcripts left for the next run`.
     8. With the lock: prune the state to the keys found by `discoverTranscripts` (folders in `failedFolders` keep their entries; nothing is pruned when `!d.ok`); save when anything changed or the state was new; release the lock. Without the lock: save nothing. Then `process.exit(0)` as before.
  5. Dry run, install and every #3 log line behave as before. Update the header comment and `USAGE` only to say that a hook run also catches up on other changed transcripts.
  6. Helpers (add, change nothing existing; `startServer` keeps its old modes):
     ```js
     export async function startServer(mode?: "ok" | 500 | 401 | 403 | "hang" | ((body, index) => { status: number, json: object }));
       // function mode: called per request with the parsed body and its 0-based index; answers with that status and JSON.
     export function makeTranscript({ sessionId, cwd, owner = "acc-1", requests, version = "2.1.3" }): string;
       // requests: Array<{ id: string, at: string /* ISO */, model?: string = "claude-opus-5-5", input?: number = 1, output?: number = 10, copiedFrom?: string }>
       // a session-owner line (when owner), then per request one user text line and one assistant line (requestId id, message.id "msg_" + id,
       // sessionId, cwd, timestamp at, usage { input, 0, 0, output }, content [{ type: "text", text: "made-up reply" }]); copiedFrom adds "requestSessionId".
     export function putTranscript(e, { folder = "C--work-sample-project", id, text, ageMs = 600000 }): string;
       // writes <e.claudeDir>/projects/<folder>/<id>.jsonl, sets atime and mtime to Date.now() - ageMs, returns the path.
     export function setAge(file, ageMs): void;          // utimesSync to Date.now() - ageMs
     export function readState(e): object | null;        // parsed state.json, or null when missing
     export async function sweepEnv(t, o?: { mode?, installedAt?: string /* default: 1 day ago */, accountFile?: string }):
       Promise<{ server, e }>;                            // startServer + makeEnv with config { endpoint, key: TEST_KEY, installedAt }; cleanup in t.after
     export function runHookFor(e, { transcript, sessionId, cwd }): Promise<{ code, stdout, stderr, ms }>;
       // runReporter([], { env: e.env, stdin: hookInput({ session_id: sessionId ?? <file name without .jsonl>, transcript_path: transcript, cwd: cwd ?? "/work/sample-project" }) })
     export function postedIds(server): string[][];      // per request, the Conversation ids in its body, in order
     ```
- Tests `sweep.test.mjs` (use the new helpers; transcripts made with `makeTranscript`, cwd under `e.root`; every post through `assertPost`; dates in March 2026):
  - S1 three transcripts A, B, C in two folders (ages 10, 9, 8 minutes); hook for A: exactly one post, ids `[A, C, B]` (current first, then newest first); each Conversation deep-equals the body that `--dry-run --transcript <file>` prints for that file (with `--session-id` = file id).
  - S2 the same hook again with nothing changed: no post; the log has no second `info sent` line.
  - S3 a request appended to B (age set to 3 minutes), hook for A: one post with only B, whose row has one more request than in S1 (cumulative).
  - S4 a request appended to C with its age left at 0: no post; after `setAge(C, 180000)` the next run posts C.
  - S5 a transcript older than `installedAt` (age 2 days, `installedAt` 1 day ago): never posted, no state entry; the same file at age 10 minutes is posted.
  - S6 60 transcripts in the projects folder (one request each, ages 10 minutes and up) and a current transcript outside it (so it has no state entry and is sent every run, as in #3): run 1 posts one batch of 51 (the current plus the 50 newest); the log has `info sweep: 10 changed transcripts left for the next run`; run 2 posts the current plus the other 10; run 3 posts only the current.
  - S7 server function answering 400 `{"error":"conversations[1].rows[0].day: must be from 2025-01-01 to ..."}` to the first request and 200 after: run 1 logs `rejected by the endpoint`; state marks the second Conversation `:r`; run 2 posts the other Conversations (not the rejected one); run 3 posts nothing.
  - S8 server `500`, then a new server with `"ok"` (rewrite config endpoint): run 1 marks nothing; run 2 posts all of them.
  - S9 the projects folder also holds `<folder>/<id>/subagents/agent-a1.jsonl` (with usage entries), `<folder>/<id>/tool-results/x.txt`, `<folder>/memory/note.md`, a file `projects/readme.txt`, and `<folder>/bad name.jsonl`: none of them is read or posted; only the main transcript's requests count.
  - S10 current transcript outside the projects folder (the #3 setup): it is posted every run and gets no state entry.
  - S11 the same id in two folders (both changed): the first run posts one of them; the second run posts the other.
  - S12 one Conversation with 500 rows (generated: one request per day from 2025-01-01) plus 3 small ones: the post holds at most 1,000 rows; nothing exceeds `HOOK_BATCH`.
- Interfaces: I-8, I-10, I-11, I-15, I-16, D7 to D9, D11 to D14, D17, D18; `prepareConversation` and `makeContext` from Wave 1 unchanged. Wave 3 reuses `discoverTranscripts`, `loadState`, `saveState`, `acquireLock`, `releaseLock`, `touchLock`, `baselineMs`, the batch limits logic and the result marking; build the last two as functions `addToBatch(batch, item, limits) -> boolean` (item `{ key, signature, conversation, chars }`) and `markResult(state, batch, res) -> { ok, rejectedId }` so Wave 3 calls them.
- Edge cases: a transcript deleted between listing and reading (left over, then pruned next run); size equal but time changed (reread); time equal but size changed (reread); `projects` missing (no sweep, no warning); the current transcript also changed under the projects folder (only sent once, as the current); an empty transcript (marked done, nothing sent); a hook with an unreadable transcript still sweeps; never `spawnSync`; every test cleans its temp root.
- Skills to read: `matt-pocock:tdd`, `debugging-discipline`, `query-efficiency` (only its "measure before and after" rule).
- Done when: G1 with S1 to S12 added and every earlier test green; G2, G5, G11 pass.

#### Slice 2.2: Speed script
- Files owned: `tests/reporter/perf-sweep.mjs` (new; not a `*.test.mjs`, so `node --test` never runs it).
- Build: `node tests/reporter/perf-sweep.mjs [--files <n, default 5000>] [--keep]`. Imports only `node:` built-ins and `SCRIPT` from `./helpers.mjs`. Steps:
  1. `root = fs.mkdtempSync(path.join(os.tmpdir(), "reporter-perf-"))`; guard that it is inside `os.tmpdir()`. `claudeDir = root/claude-dir`, `home = root/home`; env as `makeEnv` (CLAUDE_CONFIG_DIR, HOME, USERPROFILE). `.claude.json` = `{ "oauthAccount": { "accountUuid": "acc-1", "emailAddress": "perf@example.test" }, "knownAccounts": { "acc-1": { "emailAddress": "perf@example.test" } } }`.
  2. A local server on 127.0.0.1 port 0 answering 200 like the helpers' `"ok"` mode, counting requests and Conversations.
  3. Files: `n / 100` folders `C--perf-project-<k>` with 100 transcripts each, ids `00000000-0000-4000-8000-<12-digit number>`; each with a `session-owner` line and 10 requests made up as `makeTranscript` does (2 assistant entries per request, cwd `/perf/project-<k>`, days in March 2026); mtime 1 hour ago. Config `{ endpoint, key: "perf-key", installedAt: <2 days ago> }`.
  4. Measure (wall time of the child process, `process.hrtime`):
     - F1 fill the state. If `node <SCRIPT> --help` prints `backfill`: run `backfill --since <3 days ago as YYYY-MM-DD>` and report time, batches and Conversations posted (must equal n; info only, no target). Otherwise (Wave 2, before backfill exists): set the config's `installedAt` to 2 days ago and run the hook for transcript 0 until a run posts nothing (at most 120 runs); report the number of runs and the slowest run (must be under 8,000 ms).
     - F2 no-change hook run for transcript 0, 5 times: median under 800 ms; server got 0 new requests.
     - F3 one request appended to 10 transcripts, their mtime set to 5 minutes ago: one hook run under 1,500 ms, exactly one post holding those 10.
     - F4 `state.json` deleted: one hook run under 8,000 ms, one post with at most 50 Conversations, log contains `left for the next run`.
  5. Print a table `step | ms | target | result`; exit 1 if F2, F3 or F4 misses its target; remove `root` with `fs.rmSync(root, { recursive: true, force: true })` unless `--keep`.
- Interfaces: I-8, I-10, I-14 (`backfill`), I-15, I-16 as planned.
- Edge cases: never touches the real `~/.claude`; made-up content only; generation must not hold all files in memory.
- Skills to read: `latency-and-efficiency`.
- Done when: `node --check tests/reporter/perf-sweep.mjs` passes; after Wave 2 is committed, `node tests/reporter/perf-sweep.mjs --files 1000` runs F1 (hook fill) to F4 and prints the table; the full 5,000 run is G10 after Wave 4.

---

### Wave 3: backfill, install time, state tests  (parallel: yes)

#### Slice 3.1: The backfill command and the install time
- Files owned: `reporter/claude-usage-reporter.mjs`, `tests/reporter/backfill.test.mjs` (new), `tests/reporter/install.test.mjs`. Reads but does not edit `helpers.mjs`.
- Build:
  1. CLI per I-14 for `backfill`. Validation of `--since`: matches `^\d{4}-\d{2}-\d{2}$`, is a real calendar date, is `>= "2025-01-01"` and `<=` today (UTC); else stderr `--since must be a date from 2025-01-01 to today, like 2026-11-01.` and exit 1. `sinceMs` = `Date.parse(<since> + "T00:00:00Z")`.
  2. `runBackfill({ since, dryRun })`, no watchdog; crash handlers print `Unexpected error: <name>` to stderr, release the lock, exit 1.
     - Real run: config must be usable, else `No usable config at <configPath()>. Run install first.` exit 1. Acquire the lock, retrying every 250 ms for up to `BACKFILL_LOCK_WAIT_MS`; else `Another Reporter run is busy. Try again in a minute.` exit 1. Load state; `state.backfillSince = min(existing or Infinity, sinceMs)`.
     - Dry run: config optional (uses its `machine` and `installedAt` if present); no lock; state read only; nothing written anywhere (no state, no log, no lock).
     - `ctx = makeContext(config)`. `discoverTranscripts(projectsDir())`; if `!ok`, `The projects folder cannot be read (<code>).` exit 1. Candidates: not up to date in the state AND `mtimeMs >= sinceMs` (an entry already in the state with a different signature is a candidate whatever its time). Active ones (`mtimeMs > Date.now() - ACTIVE_MS`) are left for the hooks and counted. Sort by `mtimeMs` descending, then `key`.
     - Print (real: stdout; dry run: stderr) `Found <c> transcripts to report (changed on or after <since>); <u> already reported; <a> in use right now (the hooks report those).`
     - Loop: `prepareConversation` per candidate (read failure: counted as `unreadable`); `null` conversations are counted (`nothing to send` or `opted out`) and, in a real run, marked done at once; others go through `addToBatch(..., BACKFILL_BATCH)`; when an item does not fit, send the batch and start a new one with it. After each file, `touchLock`.
     - Sending a batch (real): `postBatch(..., BACKFILL_POST_TIMEOUT_MS)`; `markResult`; `saveState` after every batch (so Ctrl+C keeps progress); print `Batch <k>: <c> Conversations, <r> rows sent (inserted <a>, updated <b>, unchanged <u>).` A 400 naming one Conversation: print `Batch <k>: the dashboard refused one Conversation (<message, first 200 chars>); the others will be sent by the next run.` and continue. Any other failure: print `Batch <k> failed: <HTTP status and first 200 chars | error>. Nothing more was sent; run backfill again to continue.` save, release, exit 1.
     - Sending a batch (dry run): print `JSON.stringify(body)` and a newline to stdout; progress to stderr.
     - End: prune and save state (real), release the lock, print `Done. <s> Conversations sent in <k> batches; <n> had nothing to send; <o> skipped (folders left out); <a> in use right now; <x> could not be read.` exit 0.
     - Per-Conversation notes are not printed one by one and never logged; their count goes into one line `<m> Conversations had requests left out (dates out of range or Account not known); run --dry-run --transcript on one to see why.` when `m > 0`.
  3. Install: config gets `installedAt` (I-9): the existing config's value when it parses as a date, else `new Date().toISOString()`. After the existing final lines print `Report past Conversations once: <command> backfill --since <YYYY-MM-DD>` and `Leave a folder out: <command> opt-out add <folder>`.
  4. `USAGE` and the header comment gain the backfill line.
- Tests:
  - `install.test.mjs` changes, no others: I1 config check becomes: `installedAt` parses and lies between the test's start and end time, and the config without `installedAt` deep-equals `{ endpoint, key }`. I2 adds: `installedAt` is the same after the second install. I9 adds: `installedAt` unchanged across the three installs. New I12: stdout of install contains `backfill --since` and `opt-out add`.
  - `backfill.test.mjs` (env from `sweepEnv` with `installedAt` = now, so the sweep alone would not pick these up; transcripts from `makeTranscript`/`putTranscript`):
    - B1 7 transcripts, 3 aged 40 days, 4 aged 10 days; `backfill --since <20 days ago>`: exit 0; posted ids are exactly the 4; every post passes `assertPost`; stdout contains `Done. 4 Conversations sent in 1 batches`; the state holds those 4.
    - B2 450 transcripts of one request each: 3 posts of 200, 200 and 50 Conversations; each body under 900,000 characters.
    - B2b 5 transcripts of 500 rows each (one request per day from 2025-01-01): posts of 4 and 1 Conversations (row limit 2,000).
    - B3 B1 again: no post; stdout contains `Done. 0 Conversations sent`.
    - B4 after B1, a hook run for one of the 4 with nothing changed: no post.
    - B5 `--dry-run`: no post; stdout lines each parse and pass `assertValidBatch`; their ids equal B1's; no `state.json`, no `state.lock`, no `reporter.log` created.
    - B6 `--since` values `2024-12-31`, `2026-13-01`, tomorrow's date, `yesterday`: exit 1, no post, stderr mentions `--since`; `--since` without `backfill` and `backfill --since <d> --key x`: exit 2.
    - B7 no config, not a dry run: exit 1, stderr mentions `Run install first`.
    - B8 a fresh `state.lock` already there: exit 1 within 8 s, stderr mentions `busy`; lock file unchanged.
    - B9 server `500`: exit 1, stderr or stdout mentions `run backfill again`; no state entries for those ids; again with an `"ok"` server: all 4 sent.
    - B10 `copy-original.jsonl` and `copy-resumed.jsonl` (cwd filled, placed with `putTranscript`, ids `conv-orig` and `conv-copy`): requests summed over the posts are 5.
- Interfaces: I-9, I-10, I-14, D2, D9, D13, D15; Wave 2's `discoverTranscripts`, `addToBatch`, `markResult`, `loadState`, `saveState`, lock functions unchanged.
- Edge cases: a backfill date later than the install time still lowers nothing (min rule); Ctrl+C between batches keeps the saved state; a transcript that becomes active during the run is still sent (it was a candidate); stdout must flush before exit (use `process.exitCode`, as install does).
- Skills to read: `matt-pocock:tdd`, `debugging-discipline`.
- Done when: G1 with B1 to B10 and I12 added and every earlier test green; G2, G5, G11 pass.

#### Slice 3.2: State and lock tests
- Files owned: `tests/reporter/state.test.mjs` (new). Reads `helpers.mjs` and the script, edits neither.
- Build: tests of Wave 2 behaviour only (Wave 2 must be committed first). If a test fails because the script is wrong, keep the test exactly as this plan states it and report the failure; the manager hands the fix to a fresh builder (Slice 3.3, script only) before Wave 4.
  - T1 after a sweep of 3 transcripts: `readState` deep-equals `{ v: 1, createdAt: <number>, backfillSince: null, files: { <folder>: { <id>: "<size>:<mtime>" } } }` with the real sizes and `Math.trunc` of the real mtimes; 200 transcripts give a state file under 200 × 100 bytes.
  - T2 `state.json` = `{not json`: the run posts the same Conversations as a run with no state; afterwards a valid v1 state; the log contains `starting a new one`.
  - T3 `state.json` = `{"v":99,"createdAt":1,"files":{}}`: same as T2.
  - T4 a fresh `state.lock` (written by the test, content `1 abc`): the hook posts only its own Conversation (other changed transcripts not posted); `state.json` is not created; the lock file's content and mtime are unchanged; the log contains `sweep skipped: another Reporter run is busy`.
  - T5 a `state.lock` with mtime 5 minutes ago: the sweep runs and the lock file is gone afterwards.
  - T6 two hook runs started together (`Promise.all`) over 20 changed transcripts: both exit 0; every transcript id was posted at least once across the two servers' requests; `state.json` is valid with 20 entries; no `state.lock` and no `state.json.tmp-*` of either run left.
  - T7 a transcript deleted after it was reported: its entry is gone after the next run.
  - T8 a stray `state.json.tmp-999` left by the test: the run succeeds; the stray file is left alone; `state.json` is valid.
  - T9 a run with nothing changed does not rewrite `state.json` (its mtime, set back 1 minute by the test, is unchanged).
  - T10 the current Conversation under the projects folder: after a successful post its entry equals its signature; with the server answering 500 instead, no entry is added.
  - T11 the log after T1 to T10 contains no temp root path and no folder name (privacy of the log).
- Interfaces: I-10, I-15, D11, D12.
- Edge cases: timing tolerance (no test asserts on less than 1 s); clean temp roots.
- Skills to read: `matt-pocock:tdd`.
- Done when: `node --test tests/reporter/state.test.mjs` passes against the Wave 2 script, or each failure is reported with the exact assertion.

---

### Wave 4: opt-out  (parallel: no)

#### Slice 4.1: Per-folder opt-out everywhere
- Files owned: `reporter/claude-usage-reporter.mjs`, `tests/reporter/optout.test.mjs` (new). Reads but does not edit `helpers.mjs`.
- Build:
  1. `loadOptOut()` returns `{ ok: true, folders: string[] }` (missing file: empty list) or `{ ok: false }` (exists but unreadable, not JSON, not an object with an array `folders` of strings). `makeContext` sets `optOut = loadOptOut()`.
  2. `normFolder(p)` = `path.resolve(p)` without trailing separators (a drive or filesystem root keeps its one separator), lower-cased when `process.platform === "win32"`. `inFolder(dir, folder)` = `d === f || d.startsWith(f.endsWith(path.sep) ? f : f + path.sep)` on normalized values.
  3. `projectInfo(cwd)` returns `{ name, roots }`: the Project rule of #3 unchanged for `name`; `roots` = the folder whose `.git` was found (or `path.resolve(cwd)` when none), plus, for a linked worktree, the main repository folder (`path.dirname(common)` when `path.basename(common) === ".git"`, else `common`). `projectName(cwd)` stays as `projectInfo(cwd).name`. Cached in `ctx.projectCache`.
  4. `prepareConversation`, after reading and before anything else: candidates = every `cwd` in the merged `cwds` plus `hookCwd` (if a non-empty string), and for each its `projectInfo(...).roots`; if any `inFolder(candidate, folder)` for any opted-out folder, return `{ id, conversation: null, notes: [], copied: 0, optedOut: true }`.
  5. Hook run: if `!ctx.optOut.ok`, log `warn skipped: opt-out.json is not readable; nothing sent until it is fixed or deleted`, release the lock, exit 0 before reading anything. An opted-out current Conversation: no post, no log line, and with a key its state value gets `:o`. Sweep: as Wave 2 (`:o`, no log).
  6. Dry run: `!ok` gives stderr `opt-out.json is not readable; fix or delete it.` exit 1. Opted out: stdout `{ "action": "ingest", "conversations": [] }` (2-space JSON as usual) and stderr `This Conversation ran in a folder that is left out; nothing would be sent.` exit 0. Neither output names the folder, Project or id.
  7. Backfill: `!ok` refuses like the dry run (exit 1); opted-out Conversations counted in `skipped (folders left out)`.
  8. Commands (I-14), all output to the person: `add <folder>`: refuse on `!ok` (`opt-out.json is not valid; fix or delete it.` exit 1); `f = normFolder` for comparison, but store `path.resolve(folder)` without trailing separator in its original case; if an existing entry already covers it, print `Already left out: <stored>` exit 0; else append, write `opt-out.json` (`JSON.stringify({ folders }, null, 2)` via temp file and rename, mode 0o600 like config), print `Left out: <stored>. Conversations in this folder and below are never reported from now on. Reports already sent stay in Insights.`, plus `(This folder does not exist on this Machine; it is left out anyway.)` when it does not exist. `remove <folder>`: drop the entries whose `normFolder` equals the given one's; none: `Not in the list: <given>` exit 1; then, under the lock (waiting up to `BACKFILL_LOCK_WAIT_MS`, else stop with the busy message and change nothing), drop every state value ending in `:o`, save, print `Removed: <stored>. Its Conversations are sent at the next run if they changed after <install time or backfill date>.` `list`: one folder per line, or `No folders are left out.` These commands work without a config (they can run before install) and never write the log.
  9. `USAGE` and the header comment gain the opt-out lines.
- Tests `optout.test.mjs` (opted-out folder `<root>/clients/ZZSECRET-client` with marker name so leaks are easy to grep; transcripts from `makeTranscript`; servers record raw bodies):
  - O1 `opt-out add <folder>`: exit 0; `opt-out.json` holds it; `opt-out list` prints it; adding a subfolder prints `Already left out`; adding a missing folder works with the note.
  - O2 hook for a transcript whose cwd is `<folder>/src`: no post; the log has no line from this run; `state.json` value ends `:o`.
  - O3 sweep with three transcripts, one in the folder: one post with the other two; the raw body and the log contain neither `ZZSECRET` nor the opted-out transcript's id.
  - O4 `backfill --since <d>` over the same: posts the other two; stdout says `1 skipped (folders left out)`; no `ZZSECRET` in stdout, stderr or bodies.
  - O5 `--dry-run --transcript <opted-out file>`: stdout parses to the empty body; stdout and stderr contain no `ZZSECRET` and no id.
  - O6 a sibling `<root>/clients/ZZSECRET-client-2` is still reported; on win32 only (else `t.skip`), opting out the folder in upper case still skips a cwd in lower case.
  - O7 the opted-out folder is a repository (`.git` directory) and the transcript's cwd is a linked worktree of it elsewhere (R4b layout): skipped.
  - O8 a transcript whose first cwd is a normal folder and a later entry's cwd is inside the opted-out folder: skipped.
  - O9 `opt-out.json` = `not json`: a hook run posts nothing (other changed transcripts included) and logs `opt-out.json is not readable`; `opt-out add` exits 1; `backfill` and `--dry-run` exit 1.
  - O10 `opt-out remove <folder>`: the next hook run posts the formerly opted-out transcript; `remove` of a folder not in the list exits 1.
  - O11 `opt-out` with a wrong form (`opt-out`, `opt-out add`, `opt-out list x`, `opt-out add <f> --dry-run`): exit 2.
- Interfaces: I-8, I-11 (`optedOut`), I-14, I-15, D3 to D5, D14.
- Edge cases: trailing separators and `/` versus `\` in the given folder; a root folder opted out (everything skipped); relative folder given (resolved against the current directory, the stored form is absolute); `cwds` holding relative or odd strings (resolved, compared, never logged).
- Skills to read: `matt-pocock:tdd`, `debugging-discipline`, `standard-data-privacy-compliance` (only the "data minimisation" part).
- Done when: G1 with O1 to O11 added and every earlier test green; G2, G5, G11 pass.

---

### Wave 5: gate and review  (parallel: no)

#### Slice 5.1: Gate run and corrections
- Files owned: any file from Waves 1 to 4 that a gate or the reviewer points at (one builder at a time).
- Build: the manager runs G1 to G11 (G10 records the table in STATE.md), optionally G12, then the reviewer checks: the acceptance table row by row; the copy rule against D1 and the measured facts; that a stored row can never be sent smaller by mistake (no path drops requests from a file that was already reported, except D6's install-time rule which is fixed per Machine); that nothing in an opted-out folder reaches a body, the log, dry-run output or backfill output; the lock and the temp-and-rename save; the hook's worst-case time (4 s reading plus one 5 s post plus one large parse stays under the 15 s watchdog); the seams of I-11 exist with those names; README against the code.
- Interfaces: none new.
- Edge cases: if G3 fails, the cause is outside this ticket: stop and report, do not change the function.
- Skills to read: `verification-before-completion`, `requesting-code-review`.
- Done when: G1 to G11 green, G10 recorded, reviewer sign-off; the PR body lists the owner's manual check as "not yet run" and asks the owner to confirm D1, D2, D3 and D6.

## Risks and things out of scope

Risks:
- **The copy marker is Claude Code's own field.** If a future Claude Code version stops writing `requestSessionId` and `forkedFrom` on copied requests, copies are counted twice again, silently. The dry run's "copied from an earlier Conversation" line makes it visible; a later ticket can add the cross-file index (D1 option B) if it ever happens.
- **Reports cannot be taken back.** A stored row is never removed and only replaced by a report with a later or equal `last_at`. Opting a folder out after it was reported, or a rule change in a later version that would report fewer requests, leaves the old figures in Insights. Hence: opt out before install and backfill (README), and the copy and Account rules are decided per file before the first send.
- **Large transcripts.** The current Conversation is still read whole every turn (#3 behaviour; the largest here is 69 MB, about a second). The sweep avoids rereading other busy files (D8) but a long-quiet huge file that changes is read whole once.
- **Windows file locking.** Renaming over `state.json` can fail while another process reads it; three retries then a logged skip; the next run redoes the work (harmless resend).
- **Clock changes.** Modification times from a wrong clock, or a file restored with an old time, can hide a change from the sweep until the file changes again; `backfill` with an early date sends it.
- **Conversations with no known Account email are marked done** (D14) and sent only when their transcript changes again.
- **Same id in two folders** (D17): both would write the same server rows; never seen here.
- **Installs from the #3 build** have no `installedAt`: until install is re-run, the sweep starts from the state's creation and D6 is not applied. Re-running install is needed anyway to copy the new script (README says so).
- **Test time.** About 60 more child-process runs and a few hundred small generated files: expected total about 20 s; B8 waits 5 s for the lock by design.
- **Stacked PRs.** This branch sits on PR #24 (#3), which sits on PR #14 (#2). Merge in order #14, #24, then this one.
- **Ticket #5 follows on this branch**: it must extend only the I-11 seams (`conversationFiles`, `conversationSignature`, and `discoverTranscripts` if needed), or the state signatures of every Conversation change and the whole history is reread once (harmless but slow, bounded per run).

Out of scope (later tickets, do not build): sub-agent transcript files (#5); Machines screen, Reporter key show and replace (#8); deleting reports from the server; an `uninstall` command; any change to the page, the edge function or SQL; any deploy; running a real backfill with sending on (the owner does that).

Size: about two days of build work. Wave 1 half a day (1.1) with the README in parallel; Wave 2 most of a day (2.1) with the perf script in parallel; Wave 3 half a day (3.1) with the state tests in parallel; Wave 4 a few hours; then the gate and review.
