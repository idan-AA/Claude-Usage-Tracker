# Cycle 1 plan: the Reporter sends the current Conversation (ticket #3)
Approved: 2026-12-17 by owner (run-autopilot, non-interactive). Every row not `Signed in grilling` is `Manager default, owner to confirm in PR`; O1 takes option A.

Manager check of the resume risk (structure only, counts): of 31,184 distinct `requestId`s in 409 main transcripts on this Machine, 714 (2.3%) appear in more than one main transcript file. So resumed or forked Conversations do copy earlier requests into a new file. Not fixed in #3 (needs cross-file state); owner decision for #4.

## Mission and goal of this cycle

Spec #1 wants Insights to show what uses the Limits so usage can be cut. Ticket #2 (PR #14, branch `autopilot/cycle-1-conversation-ingest`, base commit `96d7340`) built the receiving end: the `ingest` action, the Reporter key, the tables and the "Where can usage be cut?" table. This cycle builds ticket #3 only: the **Reporter**, a single Node script on each **Machine** that runs as two Claude Code hooks (Stop after each turn, SessionEnd when a Conversation ends), reads the current **Conversation**'s main transcript, and posts its cumulative totals split by UTC day, model and **Agent kind**. After this cycle, finishing a turn in Claude Code makes that Conversation appear in Insights with no manual step.

It also sets up the second test seam of the spec: the script run as a child process against small hand-made sample transcripts, pointed at a throwaway local HTTP server on 127.0.0.1, asserting on the body it posts (or on dry-run output).

The `ingest` contract from #2 needs NO change. I read `validateIngest` (supabase/functions/claude-usage/index.ts lines 584 to 677) and confirmed every limit in the brief, plus three details the Reporter must respect: `email` is 3 to 254 characters; timestamps must match `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$` (JavaScript `toISOString()` output does); a wrong key answers 401 `Wrong dashboard key.`, an owner or admin key answers 403 for `ingest`, a bad batch answers 400 `{ "error": "<path>: <problem>" }`, and an empty batch `{ "action": "ingest", "conversations": [] }` answers 200 with all counts 0 and stores nothing. Because one bad row fails the whole batch, the Reporter must only ever build rows that pass; the tests prove that by running the real `validateIngest` against every posted body (decision P1).

Out of this cycle (do not build): state file and catch-up sweep, first-setup backfill, per-folder opt-out (#4); sub-agent transcript files (#5); anything on the page, in the function or in SQL.

Environment: Node v26.13.1 here, no Docker, no Deno binary. The Reporter needs only Node 18 or later (global `fetch`, `AbortSignal.timeout`, `util.parseArgs`). Tests use `node --test`, zero dependencies, no `package.json`. Checked here: `node --test tests/reporter/` runs only `*.test.mjs` files in that folder and ignores other files in `samples/`.

## Done test for the cycle

The manager runs these from the worktree root (`C:/Users/Idan Malka/Desktop/Netlify/.claude/worktrees/ticket-3`) in Git Bash after each wave:

- G1 All Reporter tests pass: `node --test tests/reporter/` exits 0 (whole run under 60 s).
- G2 The script parses: `node --check reporter/claude-usage-reporter.mjs` exits 0.
- G3 No em or en dashes added: `git diff 96d7340 | grep -E '^\+' | LC_ALL=C.UTF-8 grep -nP '[\x{2013}\x{2014}]'` prints nothing.
- G4 Only planned files changed: `git diff 96d7340 --stat` lists only `reporter/claude-usage-reporter.mjs`, `tests/reporter/helpers.mjs`, `tests/reporter/report.test.mjs`, `tests/reporter/resilience.test.mjs`, `tests/reporter/privacy.test.mjs`, `tests/reporter/install.test.mjs`, files under `tests/reporter/samples/`, `README.md`, and files under `docs/autopilot/ticket-3/`.
- G5 No regression in the function: `npx -y deno@2.1.4 check supabase/functions/claude-usage/index.ts tests/endpoint/helpers.ts tests/endpoint/claude_usage_test.ts` exits 0.
- G6 "Session" is not used for a Conversation: `git diff 96d7340 | grep -E '^\+' | grep -in session` shows only Claude Code identifiers (`session_id`, `sessionId`, `session-owner`, `SessionEnd`, `--session-id`) or the Session limit. Reviewer reads the output.
- G7 Samples are small and made up: `wc -c tests/reporter/samples/*` shows every file under 20,000 bytes; `grep -rhoE '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]+' tests/reporter | sort -u` shows only addresses ending in `@example.test`; `grep -rlE 'costUSD' tests/reporter/samples` lists only `privacy.jsonl` (the planted value the privacy test proves is never sent).
- G8 README section present: `grep -c '^## Setting up the Reporter on a Machine$' README.md` prints 1, and `git diff 96d7340 -- README.md | grep -E '^-[^-]'` prints nothing (no existing line removed or changed).
- G9 Speed sanity (manual, once, after Wave 1): generate a 60,000-line synthetic transcript in the scratchpad with `node -e` (assistant entries with usage, 3 entries per request) and time `node reporter/claude-usage-reporter.mjs --dry-run --transcript <file> --session-id perf-1 > /dev/null`; target under 2 s. Record the number in STATE.md. Not a blocker unless over 5 s.

Acceptance criteria of #3 mapped to slices and tests:

| # | Acceptance criterion | Built in | Proven by |
|---|---|---|---|
| 1 | One install command adds the two hooks and stores endpoint and Reporter key in a config file, without disturbing existing hooks | 2.1 | install.test I1, I2, I3, I4, I5, I6, I7, I8, I9, I10 |
| 2 | Each hook run reads the current Conversation's transcript and posts cumulative totals split by UTC day and model | 1.1 | report.test R1, R2; install.test I7 (the installed copy, run as the hook) |
| 3 | Each model request counted once when repeated across entries | 1.1 | report.test R1 (exact figures that would be wrong without the rule) |
| 4 | Account from the signed-in email in local account settings, or from the transcript if it records the account | 1.1 | report.test R3a, R3b, R3c; resilience.test E5 |
| 5 | Project is a folder name (git root folder name in a repository), never a path; Machine is the hostname unless overridden | 1.1 | report.test R4a to R4e, R5a, R5b |
| 6 | No prompt, reply, tool input, tool output, file name or file content in the payload (marker sample) | 1.1 | privacy.test P1, P2 |
| 7 | Dry-run prints the exact payload and sends nothing | 1.1 | report.test R6a, R6b |
| 8 | Unreachable, slow or failing endpoint never blocks or fails the hook: short timeout, errors logged, exit 0 | 1.1 | resilience.test E1, E2, E3, E9 |
| 9 | Truncated or partly written last line tolerated | 1.1 | resilience.test E4 |
| 10 | Sample transcripts are small hand-made files; no real transcript committed | 1.1 | G7; reviewer reads every sample |
| 11 | README has setup steps and states what is and is not sent | 1.2 | G8; reviewer reads the section |

## Decisions (owner signs off every row)

| # | Question | Options (recommended first) | Who decides | Sign-off |
|---|---|---|---|---|
| S1 | Spec decisions carried over unchanged: one self-contained script, no dependencies, run by Node, installed as two hooks (Stop and SessionEnd) by one install command that stores endpoint and Reporter key in a small config file in the user's Claude folder; transcripts are the source of truth; Account from the signed-in email in local account settings, the transcript's own record preferred; count usage once per request id, falling back to message id; send per (UTC day, model, agent kind) only requests, four token kinds, largest context, tool calls and errors, first and last activity, plus per Conversation the id, Project folder name (git root folder name in a repository, never a path), Machine (hostname unless overridden), email and Claude Code version; nothing else; reports cumulative and idempotent; dry-run flag; never block or fail a hook (short timeout, errors logged locally, exit 0); test seam = script as a process against sample files and a throwaway local server; samples hand-made, no real transcript committed. | As listed | Owner | Signed in grilling 2026-12-17 |
| M1 | Files | One file `reporter/claude-usage-reporter.mjs` (Node ESM, no dependencies) holding the hook run, dry-run and `install`. Tests in `tests/reporter/*.test.mjs` with `tests/reporter/helpers.mjs`, samples in `tests/reporter/samples/`. Run with `node --test tests/reporter/`. | Owner | Manager default, owner to confirm in PR |
| M2 | Install command | `node reporter/claude-usage-reporter.mjs install --endpoint <url> --key <Reporter key> [--machine <name>] [--no-check]`: copies the script to `<claude dir>/usage-reporter/claude-usage-reporter.mjs`, writes `<claude dir>/usage-reporter/config.json` `{ endpoint, key, machine? }` with owner-only permissions where the OS allows, adds one Stop and one SessionEnd hook to `<claude dir>/settings.json`. Idempotent, keeps every other key and hook, backs settings.json up once, refuses on invalid JSON, checks the key first with an empty batch (401 or 403 aborts, unreachable only warns), endpoint must be http or https. | Owner | Manager default, owner to confirm in PR |
| M3 | Hook run | Reads hook JSON from stdin, the transcript at `transcript_path`, builds one Conversation, posts it. Conversation id = hook `session_id`, else the transcript file name. 5 s network timeout. Never writes to stdout. Always exits 0. Errors to `<claude dir>/usage-reporter/reporter.log`, size-capped and rotated to `.old`, never transcript content. | Owner | Manager default, owner to confirm in PR |
| M4 | Dry run | `--dry-run` prints the JSON body and sends nothing; works with hook stdin or `--transcript <path> [--session-id <id>] [--cwd <dir>]`; needs no config file. | Owner | Manager default, owner to confirm in PR |
| M5 | Project | First `cwd` in the transcript (else hook `cwd`), walk up to the nearest `.git`; a `.git` file (linked worktree) resolves to the main repository's folder name; outside a repo the folder's own name; name only; empty name becomes `root`; max 200 characters. | Owner | Manager default, owner to confirm in PR |
| M6 | Machine | Config `machine` if set, else `os.hostname()`, max 200 characters. | Owner | Manager default, owner to confirm in PR |
| M7 | Account per request | Latest `session-owner` before the request, else the first one in the file; its `accountUuid` looked up in `.claude.json` `knownAccounts`; else `oauthAccount.emailAddress`. Conversation email = account of the last request; a row carries its own `email` only when its last request ran on a different Account. No email at all: send nothing, log it. | Owner | Manager default, owner to confirm in PR |
| M8 | Rows | Per (UTC day of the request's first entry, model, agent kind): distinct requests, tokens once per request, largest context, distinct tool calls, errored tool results of that row's tool calls, first and last request time. Skip `<synthetic>` and entries without usage. Skip requests dated before 2025-01-01 or after tomorrow (logged). At most 500 rows, most recent kept (logged). Version = latest seen, cleaned to the allowed characters, max 40. | Owner | Manager default, owner to confirm in PR |
| M9 | Bad lines | Any line that does not parse (a half-written last line included) is skipped silently. | Owner | Manager default, owner to confirm in PR |
| M10 | Not in this ticket | No state file, no sweep (#4), no opt-out (#4), no sub-agent files (#5). Seams left: `readTranscript(file, agent)` holds all parsing and the count-once rule; `buildConversation(...)` holds the payload rows. Resending the same totals is harmless (the server counts them unchanged). | Owner | Manager default, owner to confirm in PR |
| M11 | Privacy | Payload built from an explicit allow-list of fields; a marker test covers prompt, reply, thinking, tool input, tool output, a file name and a cwd path, and the full cwd path must not appear. | Owner | Manager default, owner to confirm in PR |
| M12 | README | One new section `## Setting up the Reporter on a Machine`; no other README section changes. No change to `netlify-deploy/index.html`, `supabase/functions/claude-usage/index.ts` or any SQL. | Owner | Manager default, owner to confirm in PR |
| O1 | Machines where Claude Code cannot find `node` (Claude Code's native installer does not bring Node; a GUI-launched editor may have a shorter PATH than the terminal) | A) The hook command is `node "<script>"` as decided, README states Node 18 or later must be on the PATH Claude Code sees, and install gets an optional `--node <path>` flag that puts that interpreter in the command instead (`"<node path>" "<script>"`). B) Always write the absolute path of the Node that ran install (survives a short PATH, breaks when Node is upgraded or moved). C) `node` only, no flag. | Owner | Planner recommends A (open: owner to confirm in PR) |
| P1 | How the tests prove a posted body passes the #2 contract | Planner recommends: the test helper extracts the real `validateIngest` from `supabase/functions/claude-usage/index.ts` (the text from `const MAX_BODY = 1_000_000;` up to `// Stores a validated batch`), strips the types with Node's built-in `stripTypeScriptTypes` from `node:module`, and runs it on every posted body. Checked here on Node 26: it works and rejects bad input with the real messages (it prints one ExperimentalWarning to the test's stderr, harmless). If either marker is missing the helper throws "validateIngest markers not found in index.ts", so drift fails loudly. Alternative: hand-copy the rules into the helper (drifts silently). | Planner recommends | Manager default, owner to confirm in PR |
| P2 | `assistant` entries marked `isSidechain: true` inside the main transcript (older Claude Code versions kept sub-agent work in the main file) | Planner recommends: count them with agent kind `sub` (the server already accepts it; correct attribution at no cost; #5 then only adds the separate sub-agent files). Alternative: skip them (undercounts old Conversations) or count them as `main` (mislabels). This differs slightly from the manager's "main only": the main file is still the only file read. | Planner recommends | Manager default, owner to confirm in PR |
| P3 | Usage figures when the entries of one request disagree | Planner recommends: per token kind, the largest value seen across that request's entries (identical entries give the same answer; a first entry written before the reply finished cannot undercount). | Planner recommends | Manager default, owner to confirm in PR |
| P4 | A request's time | Planner recommends: the earliest `timestamp` among its entries. It sets the row's day, and `first_at`/`last_at` are the min/max of request times in the row (never of later entries, which could fall after midnight and break the server's "last_at on day" rule). | Planner recommends | Manager default, owner to confirm in PR |
| P5 | Requests timed in the future (clock skew) | Planner recommends: skip requests more than 5 minutes after now (the server rejects `last_at` over now + 10 min, which would lose the whole report); counted in the same log line as out-of-range days. | Planner recommends | Manager default, owner to confirm in PR |
| P6 | Invalid model names or ids | Planner recommends: skip a request whose model is not 1 to 100 printable ASCII characters without spaces; if neither `session_id` nor the file name is a valid Conversation id, send nothing and log it. | Planner recommends | Manager default, owner to confirm in PR |
| P7 | Log successes too? | Planner recommends: yes, one short line per post (`sent <id>: <n> rows (inserted a, updated b, unchanged c)`), so the owner can see it working; the 256 KB cap with one `.old` file bounds it. | Planner recommends | Manager default, owner to confirm in PR |
| P8 | Dry-run output format | Planner recommends: the same object, printed as 2-space indented JSON (readable for a person checking what is sent); the test proves it deep-equals the body a real run posts. | Planner recommends | Manager default, owner to confirm in PR |
| P9 | Re-running install without `--machine` | Planner recommends: keep the `machine` already in config.json (re-running to change the key must not lose the Machine name). | Planner recommends | Manager default, owner to confirm in PR |
| P10 | Hook timeout in settings.json | Planner recommends: `"timeout": 30` (seconds) on both entries, so Claude Code itself caps a pathological run; the script's own watchdog exits after 15 s. | Planner recommends | Manager default, owner to confirm in PR |
| P11 | `.claude.json` location | Planner recommends: when `CLAUDE_CONFIG_DIR` is set, try `<CLAUDE_CONFIG_DIR>/.claude.json` then `<home>/.claude.json`; otherwise only `<home>/.claude.json`. `knownAccounts` read as a map uuid to object; if it is an array, match the element whose `accountUuid` equals the uuid. | Planner recommends | Manager default, owner to confirm in PR |
| P12 | Reading speed | Planner recommends: read the whole file once, walk it line by line by index (no giant `split` array), parse every non-empty line, strip a trailing `\r` (samples may be checked out with CRLF). No substring prefilter (fragile). G9 measures; #4's state file avoids rereading unchanged files later. | Planner recommends | Manager default, owner to confirm in PR |
| P13 | Wave layout | Planner recommends: the README slice runs in Wave 1, in parallel with the script, since this plan fixes every flag, path and log line it describes (manager suggested Wave 2; moving it saves a wave and changes nothing else). | Planner recommends | Manager default, owner to confirm in PR |

## Waves

Shared interfaces. Builders copy these exactly.

**I-1. Paths** (all resolved at run time, never cached across runs, never hard-coded to a real home):
- `claudeDir()` = `process.env.CLAUDE_CONFIG_DIR` if non-empty, else `path.join(os.homedir(), ".claude")`. (`os.homedir()` follows `USERPROFILE` on Windows and `HOME` elsewhere; tests set both.)
- `reporterDir()` = `path.join(claudeDir(), "usage-reporter")`.
- Config `path.join(reporterDir(), "config.json")`; log `reporter.log`, rotated log `reporter.log.old`, installed copy `claude-usage-reporter.mjs`, all in `reporterDir()`.
- Account settings candidates per P11.
- Settings `path.join(claudeDir(), "settings.json")`; one-time backup `settings.json.before-usage-reporter` next to it.

**I-2. Config file** `config.json`: `{ "endpoint": "https://...", "key": "<Reporter key>", "machine": "optional name" }`. A hook run with a missing or unreadable config, or an endpoint that is not http(s), or an empty key, logs `skipped: no usable config at <path> (run install)` and exits 0.

**I-3. CLI** (parsed with `util.parseArgs`, `strict: true`, `allowPositionals: true`):
- no arguments: hook run.
- `--dry-run [--transcript <path>] [--session-id <id>] [--cwd <dir>]`
- `install --endpoint <url> --key <key> [--machine <name>] [--node <path>] [--no-check]`
- `--help`: usage text to stdout, exit 0.
- Anything else (unknown flag, unknown positional, install flags without `install`): usage to stderr, exit 2. This can only happen when a person runs it by hand; the installed hook has no arguments.

**I-4. Hook input** (stdin JSON from Claude Code): `{ session_id, transcript_path, cwd, hook_event_name, ... }`; other keys ignored. Stdin is read to its end with a 3 s cap; if `process.stdin.isTTY` it is treated as empty.

**I-5. Posted body** (exact key order; nothing else ever added):
```json
{ "action": "ingest",
  "conversations": [ {
    "id": "<session_id>", "email": "...", "project": "<folder name>", "machine": "<name>", "version": "2.1.3",
    "rows": [ { "day": "2026-03-14", "model": "claude-opus-5-5", "agent": "main",
      "requests": 3, "input": 35, "cache_write": 300, "cache_read": 3300, "output": 150,
      "max_context": 1405, "tool_calls": 3, "tool_errors": 1,
      "first_at": "2026-03-14T10:00:00.000Z", "last_at": "2026-03-14T10:02:00.000Z",
      "email": "only when this row's last request ran on another Account" } ] } ] }
```
Rows sorted by `day`, then `model`, then `agent`. Headers: `content-type: application/json`, `x-dashboard-key: <key>`. Method POST to `config.endpoint`. One Conversation per post.

**I-6. Internal seams in the script** (names fixed so #4 and #5 can reuse them; the script exports nothing and tests never import it):
- `readTranscript(filePath, agent)` returns `{ requests, erroredToolUseIds, owners, firstCwd, version, badLines }` where `requests` is an array of `{ at /* ms */, model, agent, input, cache_write, cache_read, output, toolUseIds /* Set */, accountUuid /* string or null */ }`, `erroredToolUseIds` a Set, `owners` the ordered list of `accountUuid`s from `session-owner` entries, `firstCwd` the first non-empty `cwd` string, `version` the last non-empty `version` string. All parsing and the count-once rule live here and nowhere else.
- `resolveEmails(requests, accountSettings)` sets `email` on each request (M7, P11).
- `projectName(cwd)` (M5), `machineName(config)` (M6).
- `buildConversation({ id, project, machine, version, requests, erroredToolUseIds, now })` returns `{ conversation, notes }` where `conversation` is the I-5 Conversation object or `null` when nothing can be sent, and `notes` lists log-worthy facts (skipped counts, cap applied, no email).
- `buildBody(conversation)` returns `{ action: "ingest", conversations: [conversation] }`.
- `postBatch(endpoint, key, body, timeoutMs)` never throws; returns `{ ok: boolean, status: number /* 0 when no answer */, text: string /* response body, first 300 chars */, error: string /* "" or "timed out after 5 s" or the error code such as ECONNREFUSED */ }`.
- `log(level, message)` appends `<ISO time> <level> <message>\n` to the log; never throws.

**I-7. Log lines** (tests match these substrings):
- `info sent <id>: <n> rows (inserted <a>, updated <b>, unchanged <c>)`
- `error posting <id>: HTTP <status> <response text, first 200 chars>`
- `error posting <id>: timed out after 5 s`
- `error posting <id>: <code or name>` (for example `ECONNREFUSED`)
- `warn skipped <id>: no Account email found (is Claude Code signed in?)`
- `warn skipped: no usable config at <path> (run install)`
- `warn skipped: transcript not readable at <path>`
- `warn skipped: hook input is not JSON`
- `warn skipped: no valid Conversation id`
- `warn <id>: <n> requests skipped (dated before 2025-01-01, after tomorrow, or in the future)`
- `warn <id>: <n> rows, only the 500 most recent sent`
- `error unexpected: <error name> <message, first 200 chars>`
Nothing from a transcript line is ever logged except the Conversation id. JSON parse error messages are never logged (V8 includes a snippet of the text in them). The key is never logged.

---

### Wave 1: the hook run, dry-run and the README  (parallel: yes)

#### Slice 1.1: Reporter hook run, dry-run, samples and their tests
- Files owned: `reporter/claude-usage-reporter.mjs` (new), `tests/reporter/helpers.mjs`, `tests/reporter/report.test.mjs`, `tests/reporter/resilience.test.mjs`, `tests/reporter/privacy.test.mjs` (all new), `tests/reporter/samples/counting.jsonl`, `midnight-models.jsonl`, `accounts.jsonl`, `privacy.jsonl`, `truncated.jsonl`, `dates.jsonl`, `sidechain.jsonl`, `claude.json`, `claude-oauth-only.json` (all new).
- Build: test first (red, green) per `matt-pocock:tdd`. The script:
  1. Header comment: what the Reporter is (glossary words), what it sends and never sends, the three ways to run it (I-3), that it needs Node 18 or later and has no dependencies.
  2. Imports only `node:` built-ins (`fs`, `path`, `os`, `util`, `url`). Uses global `fetch`.
  3. Top: a watchdog `setTimeout(() => { log("error", "unexpected: gave up after 15 s"); process.exit(0); }, 15000).unref()` in hook mode only; `process.on("uncaughtException")` and `unhandledRejection` log `unexpected` and exit 0 in hook mode (exit 1 in dry-run and install).
  4. Hook run: read I-4; `JSON.parse` failure logs `skipped: hook input is not JSON`. Load config (I-2); missing config logs and exits 0 BEFORE reading the transcript. `readTranscript(transcript_path, "main")`; unreadable file logs `skipped: transcript not readable`. Id = `session_id` if it matches `^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`, else the transcript base name without `.jsonl` if it matches, else log and stop. Project from `firstCwd` else hook `cwd`, else `"unknown"`. `buildConversation`; `null` means nothing to send (log only when `notes` say why, for example no email; a transcript with no requests yet is silent). `postBatch(..., 5000)`; log per I-7. `process.exit(0)` explicitly at the end (so no lingering socket keeps the process alive). Never write to stdout or stderr in hook mode.
  5. `readTranscript` rules:
     - Read with `fs.readFileSync(file, "utf8")`; walk lines by `indexOf("\n")`; strip a trailing `\r`; skip empty lines; `JSON.parse` in try/catch, a failure only increments `badLines`; a parsed value that is not a plain object is skipped.
     - `firstCwd`: first entry (any type) with a non-empty string `cwd`. `version`: last entry with a non-empty string `version`.
     - `session-owner` entries with a string `accountUuid`: push to `owners`, and it becomes the current Account for later requests.
     - `assistant` entries: skip unless `message` is an object with an object `usage` and a string `model`; skip `model === "<synthetic>"`. Group key = string `requestId`, else string `message.id` prefixed `m:`, else `line:<line number>`. First sight of a key creates the request with `at` = parsed `timestamp` (skip the entry if `timestamp` does not parse), the model, the agent (`entry.isSidechain === true ? "sub" : agent`, per P2) and the current Account (`null` if no `session-owner` seen yet). Every sight: `at` = min of `at` and this entry's time; each token kind = max of current and this entry's value (P3), reading `input_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`, `output_tokens`, each taken only if `Number.isSafeInteger(x) && x >= 0`, else 0; every `message.content` array block with `type === "tool_use"` and a string `id` adds that id to `toolUseIds`. Other usage keys and all other content are never read into the result.
     - `user` entries: every `message.content` array block with `type === "tool_result"`, `is_error === true` and a string `tool_use_id` adds that id to `erroredToolUseIds`.
     - All other entry types (`cost-state` included) are ignored without reading their fields.
     - After the walk: requests with `accountUuid === null` get `owners[0]` if any.
  6. `resolveEmails`: load the first parseable account settings file (P11); `known(uuid)` = `knownAccounts[uuid].emailAddress` (or the array form); `oauth` = `oauthAccount.emailAddress`. Each request's `email` = `known(accountUuid)` if valid, else `oauth` if valid, else `null`. Valid = string, 3 to 254 characters, matches `^[^\s@]+@[^\s@]+$`. A missing or unparseable file means all `null` (no throw).
  7. `buildConversation` rules (all from M8, P4, P5, P6):
     - `now` passed in (`Date.now()`); `tomorrow` = UTC date of `now + 86400000`. Drop requests whose day (`new Date(at).toISOString().slice(0,10)`) is before `2025-01-01` or after `tomorrow`, or whose `at > now + 300000`; count them into one note. Drop requests whose model fails `^[\x21-\x7e]{1,100}$` (same note).
     - Group the rest by `day|model|agent`. Tool ids: map each tool_use id to the row of the first request that issued it (so an id is counted once). Row figures: `requests` = number of requests; token sums; `max_context` = max over requests of `input + cache_write + cache_read`; `tool_calls` = tool ids mapped to the row; `tool_errors` = those of them in `erroredToolUseIds`; `first_at`/`last_at` = ISO strings of min/max `at`.
     - Emails: Conversation `email` = email of the latest request (by `at`) that has one; none at all gives `conversation: null` with note `no email`. A row gets `email` only when its latest request with an email has an email different from the Conversation's (exact string compare after `toLowerCase()`; send the original string).
     - More than 500 rows: keep the 500 with the latest `last_at`, note it. Zero rows: `conversation: null`, no note.
     - `project`: from `projectName`; `machine`: from `machineName`; `version`: `version` with every character outside `[A-Za-z0-9._+-]` removed, then the first 40 characters; missing gives `""`.
     - The Conversation object is built only by listing the I-5 keys explicitly (allow-list); never spread or copy a transcript object.
  8. `projectName(cwd)`: `dir = path.resolve(cwd)`; loop: `st = fs.statSync(path.join(dir, ".git"), { throwIfNoEntry: false })` inside try/catch; a directory means the repo root is `dir`; a file means read it, take the text after `gitdir:` trimmed, resolve it against `dir`, then if `<gitdir>/commondir` exists resolve its trimmed content against the gitdir to get the common dir, and the name is `path.basename(path.dirname(common))` when `path.basename(common) === ".git"`, else `path.basename(common)` without a trailing `.git` (bare repository); no `commondir` (a submodule) or any read error gives `path.basename(dir)`. Stop at the filesystem root (`path.dirname(dir) === dir`); no `.git` found means `path.basename(path.resolve(cwd))`. Clean the name: remove control characters, `/` and `\`; empty becomes `"root"`; first 200 characters.
  9. `machineName(config)`: `config.machine` if a non-empty string, else `os.hostname()`; remove control characters; empty becomes `"unknown"`; first 200 characters.
  10. Dry run: needs no config (uses `machine` from it if one exists). With `--transcript`, stdin is not read; `session_id` = `--session-id` value (else the file name rule), `cwd` = `--cwd` (used only when the transcript has no `cwd`). Without `--transcript`, read hook input from stdin; if stdin is a TTY print `Give --transcript <path>, or pipe hook input into --dry-run.` to stderr and exit 1. Prints `JSON.stringify(buildBody(conversation), null, 2)` and a newline to stdout; when `conversation` is `null` prints the body with `"conversations": []` and the reason on stderr. Notes go to stderr, never to the log. Exit 0; an unreadable transcript prints the reason to stderr and exits 1. Never sends anything.
  11. `install` positional in this slice: print `install is not built yet` to stderr and exit 1 (Slice 2.1 replaces it).
  12. `log`: `fs.mkdirSync(reporterDir(), { recursive: true })`; if `reporter.log` is over 262,144 bytes, `fs.renameSync` it to `reporter.log.old` (replacing any old one); `fs.appendFileSync`. All in try/catch.
  13. `postBatch`: `fetch(endpoint, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) })`, read `await res.text()` under the same signal; `ok` = `res.status === 200`. A `TimeoutError` or `AbortError` gives `error: "timed out after 5 s"` (use `timeoutMs / 1000`); any other error gives `err.cause?.code || err.code || err.name`. If the body string is over 1,000,000 characters, do not send; return `{ ok: false, status: 0, text: "", error: "body too large" }`.
- Test helper `tests/reporter/helpers.mjs` exports:
  ```js
  export const SCRIPT;                 // absolute path of reporter/claude-usage-reporter.mjs
  export const SAMPLES;                // absolute path of tests/reporter/samples
  export function makeEnv(opts?: { accountFile?: string | null, config?: object | null, settings?: object | string | null }):
    { root, home, claudeDir, env, logPath, cleanup() };
    // root = fs.mkdtempSync(path.join(os.tmpdir(), "reporter-test-")); home = root/home; claudeDir = root/claude-dir;
    // accountFile: sample file name copied to claudeDir/.claude.json (default "claude.json"; null = none);
    // config written to claudeDir/usage-reporter/config.json when given; settings written to claudeDir/settings.json
    // (object = JSON, string = raw text); env = { ...process.env, CLAUDE_CONFIG_DIR: claudeDir, HOME: home, USERPROFILE: home }.
    // Throws unless claudeDir is inside os.tmpdir().
  export function useSample(name, dir, vars?: { CWD?: string }): string;
    // copies samples/<name> into dir, replacing every "{{CWD}}" including its quotes with JSON.stringify(vars.CWD); returns the new path.
  export async function startServer(mode?: "ok" | 500 | 401 | 403 | "hang"):
    { url, requests: Array<{ method, headers, body /* parsed JSON */ }>, close() };
    // http.createServer on 127.0.0.1 port 0; "ok" answers 200 {"ok":true,"conversations":1,"rows":n,"inserted":n,"updated":0,"unchanged":0};
    // "hang" never answers; close() calls closeAllConnections() then close().
  export async function closedPortUrl(): string;  // starts a server, notes its port, closes it, returns http://127.0.0.1:<port>/
  export function runReporter(args: string[], { env, stdin?: string | null, timeoutMs?: number = 20000 }):
    Promise<{ code, stdout, stderr, ms }>;
    // child_process.spawn(process.execPath, [SCRIPT, ...args]); MUST be async (spawnSync would block the test server).
  export function hookInput({ session_id, transcript_path, cwd, hook_event_name = "Stop" }): string; // JSON text
  export function assertValidBatch(body): void;    // runs the real validateIngest per P1; throws with its message
  export function readLog(env): string;            // "" when missing
  ```
- Samples (hand-made, made-up text, `@example.test` emails, all timestamps in March 2026, `"cwd":"{{CWD}}"` on every user and assistant entry, `"version":"2.1.3"`, `"sessionId":"sample-<name>"`, `"isSidechain":false` unless stated, `"gitBranch":"main"`). Exact contents:
  - `counting.jsonl` (one row expected): `session-owner` acc-1; a user text entry; request R1 `requestId:"req_A1"`, `message.id:"msg_A1"`, three entries at `2026-03-14T10:00:00.000Z`, `:01.000Z`, `:02.000Z` holding one block each (thinking, text, tool_use `toolu_A1`), usage `{input_tokens:10, cache_creation_input_tokens:100, cache_read_input_tokens:1000, output_tokens:50}` on all three plus extra usage keys (`service_tier`, `server_tool_use`); user tool_result for `toolu_A1` with `is_error:true`; R2 `req_A2`/`msg_A2`, two entries at `10:01:00.000Z` with tool_use `toolu_A2a` and `toolu_A2b`, usage `{20, 0, 1100, 30}`; two user tool_results for them without `is_error`; R3 with no `requestId`, `message.id:"msg_A3"`, two text entries at `10:02:00.000Z`, usage `{5, 200, 1200, 70}`; an assistant `<synthetic>` entry at `10:03` with usage `{0,0,0,0}` and a text block; an assistant entry at `10:04` whose `message` has no `usage`; one each of `system`, `attachment`, `mode`, `ai-title`, `file-history-snapshot`, `queue-operation`, and a `cost-state` entry with no other fields (`costUSD` appears only in privacy.jsonl, per G7). Expected row: day `2026-03-14`, model `claude-opus-5-5`, agent `main`, requests 3, input 35, cache_write 300, cache_read 3300, output 150, max_context 1405, tool_calls 3, tool_errors 1, first_at `2026-03-14T10:00:00.000Z`, last_at `2026-03-14T10:02:00.000Z`. (Without the count-once rule output would be 350.)
  - `midnight-models.jsonl`: requests (one entry each unless stated, usage `{1,0,0,10}`): `2026-03-14T23:50:00.000Z` opus; `23:58:00.000Z` sonnet (`claude-sonnet-5-5`) with tool_use `toolu_M1`; user tool_result for `toolu_M1` with `is_error:true` at `2026-03-15T00:01:00.000Z`; a request `req_span` with two entries at `2026-03-14T23:59:59.900Z` and `2026-03-15T00:00:00.100Z`, model sonnet; `2026-03-15T00:05:00.000Z` sonnet; `00:10:00.000Z` opus. Expected 4 rows: (03-14, opus, 1 request), (03-14, sonnet, 2 requests, tool_calls 1, tool_errors 1, last_at `2026-03-14T23:59:59.900Z`), (03-15, opus, 1), (03-15, sonnet, 1).
  - `accounts.jsonl`: request at `2026-03-14T09:00:00.000Z` (before any owner); `session-owner` acc-1; request `2026-03-14T09:30:00.000Z`; `session-owner` acc-2; request `2026-03-15T09:00:00.000Z`. All opus.
  - `claude.json`: `{ "oauthAccount": { "accountUuid": "acc-2", "emailAddress": "signed-in@example.test" }, "knownAccounts": { "acc-1": { "emailAddress": "first@example.test" }, "acc-2": { "emailAddress": "second@example.test" } }, "projects": { "x": { "note": "ignored" } } }`.
  - `claude-oauth-only.json`: `{ "oauthAccount": { "emailAddress": "signed-in@example.test" } }`.
  - `privacy.jsonl`: marker `ZZMARKER7731` in: user prompt text; assistant text; thinking; a tool_use `input` (`{"command":"cat ZZMARKER7731.txt","file_path":"/work/ZZMARKER7731.txt"}`); a tool_result content; an `attachment` entry; an `ai-title`; `gitBranch`; a `cost-state` with `"costUSD": 98.7654`; plus `cwd` `"{{CWD}}"` where the test sets the cwd to `<root>/ZZMARKER7731-parent/secret-project`. Two requests with usage.
  - `truncated.jsonl`: two good requests (usage `{1,0,0,5}` each), a middle line of garbage `{"type":"assistant", oops`, and a last line cut in the middle of an assistant entry with no trailing newline.
  - `dates.jsonl`: requests at `2026-03-14T10:00:00.000Z`, `2024-12-31T10:00:00.000Z`, `2099-01-01T10:00:00.000Z`.
  - `sidechain.jsonl`: one main request and one request with `"isSidechain": true`, same day and model.
- Tests (each posted body also goes through `assertValidBatch`, and each server request is checked for method POST, `content-type: application/json` and `x-dashboard-key` equal to the config key). Default env: config `{ endpoint: <server url>, key: "test-reporter-key" }`, account file `claude.json`. A hook run = `runReporter([], { env, stdin: hookInput({ session_id: "conv-1", transcript_path, cwd: <cwd> }) })`.
  - `report.test.mjs`:
    - R1 counting.jsonl: exactly one request to the server; exit 0; stdout and stderr empty; body deep-equals the I-5 shape with the expected row above, `id` `conv-1`, `version` `2.1.3`, `email` `first@example.test` (acc-1 via knownAccounts).
    - R2 midnight-models.jsonl: the 4 expected rows, sorted.
    - R3a accounts.jsonl with claude.json: Conversation `email` `second@example.test`; row 2026-03-14 has `email` `first@example.test`; row 2026-03-15 has no `email` key. R3b same transcript with `claude-oauth-only.json`: `email` `signed-in@example.test`, no row `email`. R3c counting.jsonl with every `session-owner` removed by the test (written to temp) and claude.json: `signed-in@example.test` (oauth fallback). (No email at all is E5.)
    - R4 Project, each with a cwd built in the temp root: R4a `repos/plain-repo/.git/` directory, cwd `repos/plain-repo/src/deep` (not created on disk): `plain-repo`. R4b worktree: `repos/main-repo/.git/worktrees/wt1/commondir` = `../..\n`, `repos/wt-checkout/.git` file = `gitdir: <abs main-repo/.git/worktrees/wt1>\n`, cwd `repos/wt-checkout/sub`: `main-repo`. R4c no repo, cwd `loose/folder-x`: `folder-x`. R4d cwd `path.parse(os.tmpdir()).root`: `root`. R4e hook `cwd` = a different folder `elsewhere/other-name` while the transcript's first cwd is `loose/folder-x`: `folder-x`. In all, `project` contains no `/`, `\` or the temp root path.
    - R5a no `machine` in config: `machine` = `os.hostname()` (cleaned as in step 9). R5b config `machine: "studio-pc"`: `studio-pc`.
    - R6a dry run: `runReporter(["--dry-run", "--transcript", p, "--session-id", "conv-1"], { env /* no config file */ })`: exit 0, stdout parses to an object deep-equal to the body R1 posted, the server got 0 requests (start one and point a config at it in a second env to prove a dry run with config also sends nothing). R6b dry run with hook stdin instead of `--transcript`: same body.
    - R7 hook input without `session_id`, transcript copied as `abc-123.jsonl`: `id` `abc-123`.
    - R8a dates.jsonl: one row (2026-03-14); the log contains `2 requests skipped`. R8b 501 rows: the test generates (in temp, not committed) a transcript with one request per day from 2025-01-01 for 501 days: 500 rows posted, `2025-01-01` absent, log contains `only the 500 most recent sent`.
    - R9 version: counting.jsonl with the test rewriting `"version":"2.1.3"` to `"version":"2.1.3 (beta)"` on the last entry: `version` `2.1.3beta`.
    - R10 sidechain.jsonl: two rows, agent `main` and `sub`, one request each.
  - `resilience.test.mjs` (each asserts exit code 0, empty stdout, `ms` under 8000):
    - E1 config endpoint = `closedPortUrl()`: log contains `error posting conv-1:` and `ECONNREFUSED`.
    - E2 server `"hang"`: `ms` under 8000, log contains `timed out after 5 s`.
    - E3 server `500`: log contains `HTTP 500`.
    - E4 truncated.jsonl: one row with requests 2, output 10; posted normally.
    - E5 counting.jsonl with no account file at all: server got 0 requests; log contains `no Account email found`.
    - E6 no config file: server got 0 requests; log contains `no usable config`.
    - E7 `transcript_path` pointing at a missing file: log contains `transcript not readable`.
    - E8 stdin `not json`: log contains `hook input is not JSON`.
    - E9 log rotation: pre-write a 300,000-byte `reporter.log`; after a run with server `500`, `reporter.log.old` is 300,000 bytes and `reporter.log` is under 1,000 bytes.
    - E10 success logging: server `"ok"`: log contains `info sent conv-1: 1 rows`.
  - `privacy.test.mjs`:
    - P1 privacy.jsonl with cwd `<root>/ZZMARKER7731-parent/secret-project`: the raw posted body text contains none of `ZZMARKER7731`, `98.7654`, `costUSD`, `secret-project`'s parent path, the temp root path, `test-reporter-key`; `project` is `secret-project`; the set of keys at each level equals exactly the I-5 key lists (row `email` optional). The log contains none of the marker, the key, or `98.7654`.
    - P2 the same transcript through `--dry-run`: stdout and stderr contain no marker and no temp root path.
- Interfaces: I-1 to I-7 exactly. Slice 2.1 reuses `claudeDir`, `reporterDir`, `postBatch`, `log` and the helper exports unchanged.
- Edge cases: CRLF lines; a line that is valid JSON but an array or a number; `message.content` given as a string (no tool ids); duplicate tool_use ids across entries; tool_result for an unknown id (ignored); `requestId` missing on some entries of a group that has `message.id` (each entry groups by its own key: with `requestId` if present, else `m:<message.id>`; the samples keep them consistent); a transcript with only `<synthetic>` entries (nothing posted, nothing logged); `transcript_path` that is a directory (logged as not readable); the endpoint answering 200 with a non-JSON body (logged `sent` with counts shown as `?`); never use `spawnSync` in tests; every test cleans its temp root in `t.after` or a `finally`; no test reads the real `~/.claude` or `~/.claude.json` (`makeEnv` guard).
- Skills to read: `matt-pocock:tdd`, `debugging-discipline` (run G1 and G2 after every large edit).
- Done when: `node --test tests/reporter/` exits 0 with R1 to R10, E1 to E10, P1, P2 all present and passing; G2, G3, G7 pass; `node reporter/claude-usage-reporter.mjs --help` prints usage.

#### Slice 1.2: README section
- Files owned: `README.md` (add one section only).
- Build: insert `## Setting up the Reporter on a Machine` between the end of `## Conversation reports` and `## Deploying`. Plain style like the rest of the README, glossary words, no em or en dashes, never "session" for a Conversation. Content, in this order:
  1. One paragraph: the Reporter is one Node script that runs as two Claude Code hooks, after each turn and when a Conversation ends, and sends the current Conversation's report. Reporting older Conversations, opting a folder out, and sub-agent transcript files come later (say "not yet", no ticket numbers).
  2. Needs: Node 18 or later on the PATH that Claude Code uses (`node --version`), Claude Code signed in, the function URL and the Reporter key (`select reporter_key from claude_usage_config;`).
  3. Install, from a copy of this repository: `node reporter/claude-usage-reporter.mjs install --endpoint "https://<project>.supabase.co/functions/v1/claude-usage" --key "$REPORTER_KEY" --machine "office-pc"`. Explain each flag; `--machine` is optional (default: the computer's hostname, kept on later installs); `--node <path>` for when Claude Code cannot find `node`; `--no-check` skips the key check. Say what it does: checks the key with an empty report (a wrong key stops it and changes nothing), copies the script to `~/.claude/usage-reporter/`, writes `config.json` there (holds the key; readable only by you where the system allows), adds a Stop and a SessionEnd hook to `~/.claude/settings.json` without touching other settings or hooks, and saves `settings.json.before-usage-reporter` the first time. Running it again is safe: it updates the endpoint and key and never adds the hooks twice. If `CLAUDE_CONFIG_DIR` is set, that folder is used instead of `~/.claude`.
  4. Check it: finish a turn in Claude Code, then open Insights. To see exactly what would be sent without sending: `node ~/.claude/usage-reporter/claude-usage-reporter.mjs --dry-run --transcript <path to a .jsonl file under ~/.claude/projects/>`.
  5. When something goes wrong: the Reporter never stops or slows Claude Code (5 second limit, always succeeds as far as Claude Code is concerned); problems and each successful send are written to `~/.claude/usage-reporter/reporter.log` (kept under about 256 KB, the previous part in `reporter.log.old`).
  6. What is sent, as a list: Conversation id; Account email; Project (folder name only: the git repository's folder name, or for a git worktree the main repository's folder name, or else the folder's own name; never a path); Machine name; Claude Code version; and per UTC day, model and agent kind: number of requests, fresh input, cache-write, cache-read and output tokens, largest context in one request, tool calls and how many returned an error, first and last request time.
  7. What is never sent: prompt text, replies, thinking, tool input, tool output, file names, file contents, folder paths, git branch, costs. Say each report is cumulative, so sending it again changes nothing.
  8. Removing it: delete the Stop and SessionEnd entries whose command mentions `claude-usage-reporter.mjs` from `~/.claude/settings.json` (or restore `settings.json.before-usage-reporter` if nothing else changed since), then delete the `~/.claude/usage-reporter` folder.
  9. Testing the Reporter (no Docker needed): `node --test tests/reporter/`. The tests use small made-up transcripts and a local test server, and never read your own `~/.claude`.
- Interfaces: every flag, path, file name and number must match I-1 to I-7 and decisions M2 to M4, O1 (option A), P7, P9 exactly.
- Edge cases: the curl example in "Conversation reports" stays untouched; placeholders only (`$REPORTER_KEY`, `<project>`), never a real key or email; no other README line changes (G8).
- Skills to read: `matt-pocock:domain-modeling` (glossary words), `build-with-the-user-in-mind` (the reader is an admin setting up a Machine in one minute).
- Done when: G3, G6 and G8 pass; a reviewer finds every item 1 to 9 present and consistent with this plan.

---

### Wave 2: install  (parallel: no)

#### Slice 2.1: The install subcommand and its tests
- Files owned: `reporter/claude-usage-reporter.mjs` (replace the Slice 1.1 `install` stub and add install code only; do not change hook-run or dry-run behaviour), `tests/reporter/install.test.mjs` (new). Reads but does not edit `tests/reporter/helpers.mjs`; anything extra it needs lives in `install.test.mjs`.
- Build: `runInstall(values)`, in this order, all messages to stdout on success and stderr on failure; exit 1 on any refusal, having written nothing:
  1. Validate: `--endpoint` required, `new URL()` parses, protocol `http:` or `https:` (else `The endpoint must be an http or https URL.`); `--key` required, 1 to 200 characters, no whitespace; `--machine` if given 1 to 200 characters, no control characters; `--node` if given a non-empty path without `"`. Target script path `path.join(reporterDir(), "claude-usage-reporter.mjs")`; refuse if it or the node path contains `"`, `` ` `` or `$` (they would break the hook command).
  2. Read settings: missing file means `{}`. Otherwise `JSON.parse`; refuse with `~/.claude/settings.json is not valid JSON. Nothing was changed.` (show the real path) if it does not parse or is not a plain object, or if `hooks` exists and is not a plain object, or if `hooks.Stop` or `hooks.SessionEnd` exists and is not an array.
  3. Key check unless `--no-check`: `postBatch(endpoint, key, { action: "ingest", conversations: [] }, 5000)`. 200: print `Reporter key accepted.` 401 or 403: refuse with `The endpoint refused this Reporter key (HTTP <status>). Nothing was changed.` Any other status: print a warning `The key check got HTTP <status>; installing anyway.` No answer: warning `Could not reach the endpoint (<error>); installing anyway. Reports will be sent once it is reachable.`
  4. `fs.mkdirSync(reporterDir(), { recursive: true })`. Copy the running file (`fileURLToPath(import.meta.url)`) to the target, unless they are the same file (`path.resolve` compare, case-insensitive on win32).
  5. Config: read the existing config if any; write `{ endpoint, key, machine }` where `machine` = `--machine` value, else the existing config's `machine`, else omitted (P9). Write with `{ mode: 0o600 }` then `fs.chmodSync(path, 0o600)` in try/catch.
  6. Backup: if `settings.json` exists and `settings.json.before-usage-reporter` does not, copy it byte for byte.
  7. Hooks: command = `node "<target with forward slashes>"`, or `"<node path with forward slashes>" "<target with forward slashes>"` with `--node`. For each event `Stop`, `SessionEnd`: take `settings.hooks[event]` (create `[]`); for each group that is a plain object with a `hooks` array, remove hook objects whose `command` is a string containing `claude-usage-reporter.mjs`; drop a group only if this removal emptied it; then append `{ "hooks": [ { "type": "command", "command": <command>, "timeout": 30 } ] }`. Every other key, event and group keeps its content and order.
  8. Write `JSON.stringify(settings, null, 2) + "\n"` to `settings.json.tmp-usage-reporter`, then `fs.renameSync` over `settings.json`.
  9. Print: where the script, config and log are, the hook command, the dry-run command, and `Remove it by deleting the two hook entries that mention claude-usage-reporter.mjs and the usage-reporter folder.` Exit 0.
- Tests `install.test.mjs` (use `makeEnv`, `startServer`, `closedPortUrl`, `runReporter`; every case asserts the real home is untouched by working only in the temp root). Starting settings for I1: `{ "model": "opus", "permissions": { "allow": ["Bash(ls:*)"] }, "hooks": { "PreToolUse": [ { "matcher": "Bash", "hooks": [ { "type": "command", "command": "echo pre" } ] } ], "Stop": [ { "hooks": [ { "type": "command", "command": "echo stop" } ] } ] } }`.
  - I1 install with server `"ok"`: exit 0; server got exactly one request with body `{"action":"ingest","conversations":[]}` and the key header; `model`, `permissions`, `hooks.PreToolUse` deep-equal the originals; `hooks.Stop` is the original group then ours; `hooks.SessionEnd` is ours only; our command ends with `claude-usage-reporter.mjs"` and points into the temp claude dir; `timeout` 30; config.json equals `{ endpoint, key }` (and on non-Windows its mode `& 0o777` is `0o600`); the copied script's bytes equal `SCRIPT`'s; the backup's bytes equal the original settings text.
  - I2 run the same install again: settings deep-equal the result of I1 (no duplicates); backup still equals the original text.
  - I3 settings text `{ "hooks": ` : exit 1; stderr mentions `not valid JSON`; settings bytes unchanged; no `usage-reporter` folder; server got 0 requests (settings are checked before the key check).
  - I4 server `401` then a second case with `403`: exit 1; stderr mentions `refused`; settings bytes unchanged; no config, no copied script.
  - I5 endpoint `closedPortUrl()`: exit 0, stdout mentions `installing anyway`, hooks and config written.
  - I6 `--no-check`: server got 0 requests; installed. And `--endpoint ftp://x`: exit 1, nothing written.
  - I7 end to end: after I1's install, copy `counting.jsonl` into the temp root and run the installed copy as Claude Code would (`spawn(process.execPath, [<copied script>])` with hook stdin): the server receives the R1 body; `assertValidBatch` passes.
  - I8 no settings.json at all: created, containing only `hooks.Stop` and `hooks.SessionEnd` with ours; no backup file.
  - I9 install with `--machine studio-pc`, then again without `--machine`: config keeps `machine: "studio-pc"`; with `--machine lab-pc`: becomes `lab-pc`.
  - I10 settings `{ "hooks": { "Stop": {} } }`: exit 1, unchanged.
  - I11 `--node "C:/Tools/node.exe"` (any made-up path): the command is `"C:/Tools/node.exe" "<target>"`.
- Interfaces: I-1, I-2, I-3, I-6 (`postBatch`, `log`, `claudeDir`, `reporterDir`), decisions M2, O1 option A, P9, P10.
- Edge cases: a settings.json with a BOM (strip a leading `\uFEFF` before parsing); groups that are not objects or lack a `hooks` array are kept as is; an older entry of ours with a different path or interpreter is replaced, not duplicated; never touch `settings.local.json`; install never writes to the log (it talks to the person directly).
- Skills to read: `matt-pocock:tdd`, `debugging-discipline`, `update-config` (how Claude Code hooks are shaped in settings.json; read only, do not change this machine's settings).
- Done when: `node --test tests/reporter/` exits 0 with I1 to I11 added and every Wave 1 test still passing; G2 to G7 pass.

---

### Wave 3: gate and review  (parallel: no)

#### Slice 3.1: Gate run and corrections
- Files owned: any file from Waves 1 and 2 that a gate or the reviewer points at (one builder at a time).
- Build: the manager runs G1 to G9, then the reviewer checks: the acceptance table row by row; the count-once rule and P2 to P5 in `readTranscript`; that the payload is built only from the I-5 allow-list; that nothing writes to stdout in hook mode; that no log line can carry transcript text or the key; the install merge against I1, I2, I10; glossary words in comments and README.
- Interfaces: none new.
- Edge cases: if G5 fails, the cause is outside this ticket (nothing here edits the function): stop and report, do not "fix" the function.
- Skills to read: `verification-before-completion`, `requesting-code-review`.
- Done when: G1 to G8 green, G9 recorded, reviewer sign-off; the PR body lists the owner's manual check (below) as "not yet run".

Owner's manual check before merge (not automatable here): install on this Machine with the real endpoint and Reporter key, finish one turn, confirm one `info sent` line in `~/.claude/usage-reporter/reporter.log` and the Conversation in Insights; run the dry-run on one real transcript and read the output. Real transcripts are read only on the owner's Machine and never copied into the repo.

## Risks and things out of scope

Risks:
- **Double counting across resumed or forked Conversations.** If Claude Code copies earlier entries into a new transcript file with a new session id on resume, both files report the same requests under two Conversation ids. Before the PR, the manager should check by structure only (no content): count `requestId` values that appear in more than one main transcript file on this Machine. If any do, raise it as an owner decision for #4 (dedupe by request id across files needs the state file).
- **Node not found by Claude Code** on Machines with the native installer or a short GUI PATH: the hook then fails quietly every turn and nothing is reported. Mitigated by O1 (`--node`) and the README's "Needs"; the owner's manual check catches it on this Machine.
- **The Stop hook runs after every turn**: the worst case adds up to 5 s (slow endpoint) plus the parse time of the transcript. G9 measures the parse; an unreachable endpoint fails at once. If it is felt in practice, #4's state file and a detached sender are the fix.
- **Transcript format can change** with Claude Code updates (entry types, the repeat pattern, `session-owner`, `knownAccounts`). Unknown entries are ignored and missing fields fall back, so a change gives smaller or unattributed figures, not a broken hook. The account file shape was confirmed only by structure on one Machine.
- **`stripTypeScriptTypes` is marked experimental in Node** (P1). If a future Node removes it, the contract check fails loudly and can be swapped for the hand-copied rules.
- **A `.git` folder in a home directory** (a dotfiles repository) would make every Project under home report as the home folder's name. Rare; #4's opt-out list or a later rule can handle it.
- **settings.json formatting**: install rewrites the file with 2-space indentation; content and key order are kept, whitespace may change. The one-time backup keeps the original.
- **Stacked PR**: this branch sits on PR #14 (ticket #2). Merge #14 first; the Reporter's endpoint needs the #2 function and database script deployed.

Out of scope (later tickets, do not build): state file, catch-up sweep, first-setup backfill and per-folder opt-out (#4); sub-agent transcript files under `<conversation>/subagents/` (#5); Machines screen, Reporter key show and replace, setup command in the page (#8); any change to the page, the edge function or SQL; an `uninstall` subcommand (README gives the manual steps); any deploy.

This is about one day of build work: half a day for Slice 1.1, an hour for 1.2 in parallel, two to three hours for 2.1, then the gate. The plan does not stretch it.
