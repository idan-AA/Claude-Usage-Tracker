# Cycle plan: main agent versus sub-agents (ticket #5)
Approved: 2026-12-17 by owner (run-autopilot, non-interactive). Every row not `Signed in grilling` is `Manager default, owner to confirm in PR` (option A or the planner recommendation).

**Ingest contract: NO change.** The server already stores rows keyed by (Conversation id, UTC day, model, agent kind) and the ingest already accepts `agent: "main" | "sub"`. The Reporter only starts sending `sub` rows from sub-agent files. **Edge function: NO change** (`supabase/functions/claude-usage/index.ts` untouched, `VERSION` stays 6): the new report fields pass through as they are and carry no Project or Machine names, so `neutralize()` needs nothing. The database report goes from `v: 3` to `v: 4`.

**Copies of sub-agent files: solved without cross-file state.** Measured on this Machine (structure and counts only): when Claude Code resumes a Conversation it copies the earlier Conversation's sub-agent files into the new Conversation's folder, and every entry of such a copy keeps the earlier Conversation's `sessionId`. No sub-agent file carries `requestSessionId` or `forkedFrom`, so #4's marker rule alone would count those copies twice (1,413 request ids here). New rule D2.

## Mission and goal of this cycle

Spec #1 wants Insights to show what uses the Limits so usage can be cut. Today the Reporter (#3, #4) reads only each Conversation's main transcript, so all sub-agent work is missing: on this Machine the sub-agent transcripts hold 2.8 GB against 1.8 GB of main transcripts, and 59,437 request ids, roughly twice the main transcripts' 31,326. Insights therefore undercounts exactly the parallel agent work the owner suspects is filling the Limits.

This cycle (ticket #5 only):
1. **Reporter reads sub-agent files.** Every path that builds a Conversation (hook run for the current Conversation, the catch-up sweep, `backfill`, `--dry-run --transcript`, `--dry-run --sweep`) also reads that Conversation's sub-agent transcripts, reports them under the parent Conversation with agent kind `sub`, counts each request once across all files of the Conversation, leaves out sub-agent files copied from another Conversation, charges them to the parent's Account, and applies the opt-out to every folder a sub-agent ran in.
2. **Insights totals by agent kind.** The Conversation report returns totals per Account and agent kind for the range (same measures as the rest of the section: requests, four token kinds, total tokens, Weighted tokens, estimated Points), and each top and large-context Conversation's sub-agent portion.
3. **The page shows it.** "Where can usage be cut?" gains a "Main agent and sub-agents" block, and the Conversations tables gain a "Sub-agents" column.
4. **Measured and documented.** The speed script covers sub-agent files; a counts-only dry run on a temp copy of real folders proves the count-once rule; README updated.

Out of this cycle (do not build): findings, Suggestions text and CSV (#9, which will read the fields named in I-21 and I-23); narrowing the tables to one agent kind (needs a function change, D11 option C); a cache of finished sub-agent files (D9 option B); any change to the edge function; Codex.

Environment: Node v26.13.1 here, no Docker, no Supabase CLI, no psql (`npx -y deno@2.1.4` works for type checks only; endpoint tests cannot run here). Baseline: `node --test tests/reporter/` gives 137 pass, 0 fail in about 18 s; `node --check reporter/claude-usage-reporter.mjs` passes. The Reporter must keep running on Node 18.

### Facts measured on this Machine (structure and counts only, no content)

Layout under `~/.claude/projects` (30 folders, 409 main transcripts `<folder>/<uuid>.jsonl`, 0 Conversation folders with sub-agent files but no main file):
- 153 Conversation folders `<folder>/<uuid>/`; 114 hold sub-agent transcripts, 39 hold none.
- 2,789 sub-agent transcripts: 2,757 at `<folder>/<uuid>/subagents/agent-<17 hex>.jsonl` and 32 at `<folder>/<uuid>/subagents/workflows/wf_<id>/agent-<17 hex>.jsonl`. Every one has `agent-<17 hex>.meta.json` beside it (keys: `agentType`, `isBuiltIn`, `description`, `toolUseId`, `spawnDepth` 1 or 2, `parentAgentId` on 866, `model`, `finished`, worktree fields on some; never needed). Nested sub-agents (spawnDepth 2) are flat files in the same `subagents/` folder. All 2,789 names match `agent-[0-9a-f]{17}`.
- Other files that must be ignored: `subagents/model-calls/calls.jsonl.record` (39), `subagents/workflows/wf_<id>/journal.jsonl` (3), `<uuid>/workflows/...` (5 files), `<uuid>/custom-title.json` (20), `<uuid>/ccr-tip.json` (1), `<uuid>/tool-results/*` (1,353), `<folder>/memory/*.md`, `<folder>/bridge-pointer.json`.
- Per Conversation: median 8 sub-agent files, 90th percentile 67, max 335. Sub-agent file size: median 0.7 MB, p90 1.5 MB, p99 5.3 MB, max 41.3 MB. Sub-agent bytes per Conversation: median 6.2 MB, p90 66.9 MB, max 388.6 MB (that Conversation's main file is 12.2 MB); 25 Conversations exceed 32 MiB; 1 exceeds 256 MiB in total.

Entries in sub-agent files (key names and types only):
- Entry types: `user`, `assistant`, `attachment`, `system`, `api-request`, `api-request-blob`, `api-request-shape`, `data-flow-records`. 125,123 `assistant` entries; usage shape identical to main files (`message.usage` with the four token keys, `message.model`, `message.id`, `requestId` on all but 25, 42 `<synthetic>`).
- `isSidechain: true` on every assistant entry (125,123 of 125,123). `agentId` (string) equals the file's hex on 2,789 of 2,789 files. `version` present in every file. `cwd` present.
- **No `session-owner` entry in any sub-agent file** (0 files): the Account must come from the parent (D4).
- **No `requestSessionId` and no `forkedFrom` in any sub-agent file** (0).
- `sessionId`: one value per file (0 files with two values). It equals the parent Conversation folder's id in 2,653 files. In 136 files it names another Conversation; each of those 136 is a copy of a file with the same name in that other Conversation's folder (136 of 136), holding 1,413 request ids, all of which also occur in the original (1,413 of 1,413). Those are the only request ids found in two sub-agent files.
- Request ids found in both a main file and a sub-agent file: 0. Inline `isSidechain: true` assistant entries in main files (the older layout #3 counts as `sub`): 0.
- `cwd`: 651 sub-agent files have a cwd different from the parent's first cwd; 48 have a cwd that never appears in the parent's main file (sub-agents in their own git worktree).
- Only 1 sub-agent file has a later modification time than its main file.
- Models (assistant entries): sonnet-5-5 64,953; opus-5-5 57,844; fable-5-2 1,992; haiku-5-5 292.

Timing (warm cache, Node v26, Windows 11): listing and statting the 409 main files 5 to 15 ms; adding the 127 sub-agent folder listings and 2,789 stats about 43 ms in all. Reading and `JSON.parse` of every line of the largest Conversation (main plus 335 sub-agent files, 401 MB, 54,912 lines): 1,398 ms. #4 measured: no-change hook run on 5,000 made-up transcripts 149 ms median.

## Done test for the cycle

The manager runs these from the worktree root `C:/Users/Idan Malka/Desktop/Netlify/.claude/worktrees/ticket-5` in Git Bash after each wave. Base for diffs: `8ae81fa`. One heavy process at a time.

- G1 Reporter tests: `node --test tests/reporter/` exits 0, 0 fail, in under 90 s; the 137 existing tests stay (only S9 changes, as Slice 1.1 says) and the new SA tests are added.
- G2 Script parses: `node --check reporter/claude-usage-reporter.mjs` and `node --check tests/reporter/perf-sweep.mjs` exit 0.
- G3 Type check, exit 0: `npx -y deno@2.1.4 check supabase/functions/claude-usage/index.ts tests/endpoint/helpers.ts tests/endpoint/claude_usage_test.ts tests/endpoint/breakdowns_test.ts tests/endpoint/weighted_test.ts tests/endpoint/machines_test.ts tests/endpoint/agents_test.ts`.
- G4 No destructive SQL added: `git diff 8ae81fa -- supabase/migrations/202612030001_schema.sql | grep -E '^\+' | grep -inE '\b(drop|delete|truncate)\b'` prints nothing.
- G5 Cron block still last: `tail -n 16 supabase/migrations/202612030001_schema.sql | grep -c "cron.schedule"` prints 1, and the line of `create or replace function public.claude_usage_conversations_report` is smaller than the line of `select cron.schedule(`.
- G6 Page script parses: `node -e "const fs=require('fs');const s=fs.readFileSync('netlify-deploy/index.html','utf8');const m=s.match(/<script>([\s\S]*?)<\/script>/);fs.writeFileSync(process.argv[1],m[1])" "$TEMP/page-check.js" && node --check "$TEMP/page-check.js"` exits 0.
- G7 Page render harness (Slice 1.3 writes it in the scratchpad, never committed; reviewer reruns it): exit 0 with the cases in Slice 1.3.
- G8 `git diff --check 8ae81fa` prints nothing.
- G9 No em or en dashes added: `git diff 8ae81fa | grep -E '^\+' | LC_ALL=C.UTF-8 grep -nP '[\x{2013}\x{2014}]'` prints nothing.
- G10 Only planned files changed: `git diff 8ae81fa --stat` lists only `reporter/claude-usage-reporter.mjs`, `tests/reporter/helpers.mjs`, `tests/reporter/subagents.test.mjs`, `tests/reporter/sweep.test.mjs`, `tests/reporter/perf-sweep.mjs`, `supabase/migrations/202612030001_schema.sql`, `tests/endpoint/agents_test.ts`, `netlify-deploy/index.html`, `README.md`, and files under `docs/autopilot/ticket-5/`. `supabase/functions/claude-usage/index.ts`, `tests/endpoint/helpers.ts` and `GLOSSARY.md` are unchanged.
- G11 Node 18 only in the script: `grep -nE 'globSync|\.toSorted\(|\.toReversed\(|\.toSpliced\(|Object\.groupBy|Map\.groupBy|withResolvers|import\.meta\.(dirname|filename)|AbortSignal\.any|\.union\(|\.intersection\(|\.difference\(|readdirSync\([^)]*recursive|fs\.promises\.glob|\.parentPath' reporter/claude-usage-reporter.mjs` prints nothing.
- G12 Samples and tests made up: `grep -rhoE '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]+' tests/reporter tests/endpoint/agents_test.ts | sort -u` shows only `@example.test` addresses; no new file under `tests/reporter/samples/` (sub-agent transcripts are generated by helpers in temp folders).
- G13 "Session" is not used for a Conversation: `git diff 8ae81fa | grep -E '^\+' | grep -in session` shows only Claude Code identifiers (`sessionId`, `session_id`, `requestSessionId`, `session-owner`, `SessionEnd`, `--session-id`) or the Session limit. Reviewer reads it.
- G14 Region check (reviewer, from `git diff 8ae81fa -U0 -- <file> | grep '^@@'`): schema hunks only inside `claude_usage_conversations_report` and its comment block; page hunks only between `/* Conversations: "Where can usage be cut?" */` and `async function convFilter`; README hunks only in the "Insights (usage history)" bullet "Where can usage be cut?", the "Conversation reports" section, and the "Setting up the Reporter on a Machine" section.
- G15 Arithmetic mirror (manager, scratchpad, not committed): a Node script that applies the Slice 1.2 SQL rules (sum per Account and agent kind, the weights table rows for opus-5-5, sonnet-5-5, haiku-5-5, `ep = round(wc * wt / awt, 2)`) to the seed listed in Slice 1.2 and prints the same numbers the endpoint test asserts. Every asserted number must match.
- G16 Speed (manager, after Wave 2): `node tests/reporter/perf-sweep.mjs` exits 0 with the targets of Slice 2.1. Record the printed table in STATE.md.
- G17 Dry run on a TEMP COPY (manager, after Wave 2; counts only, never sending): pick 2 or 3 real project folders that hold sub-agent files, including the one whose Conversations hold copied sub-agent files (sessionId of another Conversation). Copy them into a new scratchpad folder `<tmp>/claude/projects/`, copy `~/.claude.json` to `<tmp>/claude/.claude.json`, write no config. Then `CLAUDE_CONFIG_DIR=<tmp>/claude node reporter/claude-usage-reporter.mjs backfill --since 2025-01-01 --dry-run > <tmp>/out.jsonl`. Separately, a structure-only Node count over the same copy: distinct request keys (requestId, else `m:`+message id) per Conversation over the main file and its sub-agent files, leaving out main entries with a `requestSessionId`/`forkedFrom.sessionId` other than their `sessionId`, sub-agent entries whose `sessionId` differs from the parent folder id, and `<synthetic>`. Pass: exit 0; every line parses; sum of `requests` over all rows equals the structure count; sum over rows with `agent: "sub"` equals the structure count of sub-agent requests; `grep -c` of the scratchpad path and of `.meta.json` in the output is 0. Record only the counts in STATE.md. Delete the copy afterwards with a Node `fs.rmSync(dir, { recursive: true, force: true })` one-liner. Nothing from it goes into the repo, a test or a report.
- G18 Browser check (manager or reviewer, Wave 3): copy `netlify-deploy/index.html` to the scratchpad, add a fetch stub that answers `history` with a made-up `v: 4` report (two Accounts, Conversations with and without sub-agent work, one unmatched row for the owner case) and `conversations` (narrowed) with the same shape; open it with the chrome-devtools tools as admin and as viewer (hide names on), at desktop width and at 390 px. Check: the "Main agent and sub-agents" block and the "Sub-agents" column render, follow the range, Team and Account filters, tooltips read correctly, Weighted tokens and Est. Points are labelled estimates, no horizontal page scroll at 390 px outside `.tbl-wrap`, no console errors; then a `v: 3` report shows the admin note and no new block, and the viewer sees no note.

Acceptance criteria of #5 mapped to slices and tests:

| # | Acceptance criterion | Built in | Proven by |
|---|---|---|---|
| 1 | Sub-agent work reported under its parent Conversation, marked as sub-agent, counted once | 1.1 | subagents.test SA1, SA2, SA3, SA4, SA16; G17 |
| 2 | Sub-agent transcripts picked up by the hook run and by the catch-up sweep (and backfill, dry runs) | 1.1 | SA1 (hook), SA8 (sweep), SA13 (backfill, `--dry-run --sweep`), SA12 (`--dry-run --transcript`); S9 |
| 3 | Insights returns totals by agent kind for the range; the page shows main versus sub-agents in "Where can usage be cut?" | 1.2, 1.3 | agents_test AG1 to AG8; G7, G18 |
| 4 | The top Conversations table shows each Conversation's sub-agent portion | 1.2, 1.3 | agents_test AG2; G7 cases P2, P3; G18 |
| 5 | Reporter tests cover attribution to the parent; endpoint tests cover totals by agent kind | 1.1, 1.2 | G1, G3 |
| spec | Opt-out covers sub-agent work; Account rules apply to sub-agent requests | 1.1 | SA5, SA6, SA6b |

Owner's manual check before merge (not automatable here): run install again on this Machine (it copies the new script), run `backfill --since <date> --dry-run` and look at a few `sub` rows, then the real backfill, then open Insights and read the "Main agent and sub-agents" block; run the database script on the hosted database first (the page shows the note until then).

## Decisions (owner signs off every row)

| # | Question | Options (recommended first) | Who decides | Sign-off |
|---|---|---|---|---|
| S1 | Spec decisions that apply here, unchanged: sub-agent transcripts are read too and attributed to their parent Conversation, marked as sub-agent; the builder confirms the on-disk layout against real files first (done, see Facts); count usage once per request id, falling back to message id; rows keyed by (Conversation, UTC day, model, agent kind); nothing but counts is sent; Insights returns totals by agent kind for the range, aggregated in the database; the page shows main agent versus sub-agents inside "Where can usage be cut?", following the existing filters and visual language; viewers get the figures without costs; personal and unmatched rows only for the owner key, absent from every total for other roles; Weighted tokens and estimated Points always labelled estimates; database script stays one re-runnable file; tests at the two seams (Reporter as a process with made-up files; endpoint over HTTP), Reporter test "sub-agent work is attributed to its parent Conversation and marked as sub-agent". | As listed | Owner | Signed in grilling 2026-12-17 |
| S2 | Decisions of #3 (M1 to M12, P1 to P13), #4 (D1 to D28) and #6 to #8 stay as they are, except where a row below says otherwise. | As listed | Owner | Manager default, owner to confirm in PR (as for #3, #4) |
| D1 | Which files are sub-agent transcripts of Conversation `<id>` | Planner recommends: files named `agent-<name>.jsonl` (`<name>` 1 to 64 of `A-Za-z0-9_-`) directly in `<folder>/<id>/subagents/` or in a folder at most 2 levels below it (covers `workflows/wf_<id>/`); symbolic links never followed; nothing else is read: never `.meta.json` (holds task descriptions and worktree paths), `journal.jsonl`, `model-calls/`, `tool-results/`, `custom-title.json`, or anything outside `subagents/`. A missing `subagents` folder means main file only. Deeper or unknown layouts are ignored, not guessed at. | Planner recommends | Manager default, owner to confirm in PR |
| D2 | A sub-agent file copied from another Conversation (136 files, 1,413 request ids here) | Planner recommends: in a sub-agent file, an assistant entry whose `sessionId` is a non-empty string different from the parent Conversation's id (the name of the folder that holds `subagents/`) is a copy and is left out; it is counted in the Conversation it names, whose own file has the original (136 of 136 measured). #4's `requestSessionId` / `forkedFrom` rule also applies inside sub-agent files. Entries with no `sessionId` are not copies. Limit (README): if the original Conversation's folder was deleted before it was reported, those requests are not reported. | Planner recommends | Manager default, owner to confirm in PR |
| D3 | A request found in two files of one Conversation (0 measured, but possible) | A) Counted once, merged like repeated entries inside one file (earliest time, largest figure of each token kind, tool call ids joined); its agent kind is `sub` when any occurrence is in a sub-agent file or marked `isSidechain: true`. The sub-agent file is the specific record of that work. B) Main file wins, kind `main`. C) Count it in both (overcount). | Owner | Manager default, owner to confirm in PR |
| D4 | Which Account a sub-agent request is charged to (sub-agent files record none) | Planner recommends: the parent's Account at that moment: the Account of the latest main-file request at or before the sub-agent request's time, else the main file's first recorded Account. If a later Claude Code version writes `session-owner` lines into sub-agent files, those win. When the main file records no Account either, #4 D6 (install-time cutoff) applies to the sub-agent requests exactly as to the main ones. | Planner recommends | Manager default, owner to confirm in PR |
| D5 | How the state file notices sub-agent changes, and the one-time reread | Planner recommends: the signature of a Conversation with sub-agent files becomes `<size>:<mtime>:s<count>.<total sub-agent bytes>.<latest sub-agent mtime>`; a Conversation without sub-agent files keeps `<size>:<mtime>`, so it is never reread. On upgrade only Conversations with sub-agent files are reread once (114 here, about 2.8 GB), worked off within the existing per-run caps of the sweep (32 MiB, 4 s, 50 Conversations per hook run) or at once by `backfill`. Measured cost of the extra listing and stats: about 40 ms per run here. | Planner recommends | Manager default, owner to confirm in PR |
| D6 | Bounds on reading one Conversation | A) Per file 256 MiB (as today), at most 2,000 sub-agent files, at most 1 GiB in all per Conversation; over any bound the whole Conversation is "too large" (`:u`, never sent partly, counted in the existing "too large to read" log line) until it changes. Largest here: 335 files, 401 MB. B) Same with 512 MiB in all (faster worst-case turn, but the single largest Conversation here would stop being reported once it grows past it). C) No total bound. | Owner | Manager default, owner to confirm in PR |
| D7 | A sub-agent file or folder that cannot be listed or read | Planner recommends: the whole Conversation waits for a later run (sweep: left over; backfill: counted as "could not be read"; hook: `warn skipped: transcript not readable`), so a Conversation is never sent with part of its sub-agent work missing (a later full report could not shrink a stored row back). This replaces #4's "a later file that cannot be read is skipped". | Planner recommends | Manager default, owner to confirm in PR |
| D8 | "Changed recently" and date checks | Planner recommends: the sweep's quiet-for-2-minutes check (#4 D8), its install-time check (#4 D7), `backfill --since`, and the newest-first order all use the latest modification time of any file of the Conversation (a sub-agent can run in the background while the main file is quiet). | Planner recommends | Manager default, owner to confirm in PR |
| D9 | The current Conversation is reread in full after every turn, now with all its sub-agent files | A) Accept it and measure (G16 adds a case): typical Conversations add a few MB; the largest here adds about 1.5 s per turn, still far inside the 15 s watchdog; README says so. B) Also cache per finished sub-agent file (meta `finished: true`) its totals in the state file so it is never reread (bigger state, more code; a later ticket if A is felt). | Owner | Manager default, owner to confirm in PR |
| D10 | Response fields (exact names in I-21, I-22) | Planner recommends: new `agents` list (per Account and agent kind: `a`, `ag`, `n`, `req`, `in`, `cw`, `cr`, `out`, `tot`, `wt`, `ep`), new `stot`, `swt`, `sreq` on every `top` and `big` row (the existing `sub` boolean stays), `v` 3 to 4. All read the same filtered rows (`rr`) as the rest of the report; none carries a name. | Planner recommends | Manager default, owner to confirm in PR |
| D11 | Does the main/sub block follow click-to-narrow, and can agent kind be clicked | A) Like Model mix: follows range, Team and Account; does not change when a Project, Machine or model family is clicked (the narrowed table still shows each Conversation's Sub-agents column); agent kind is not clickable. B) The block follows the narrowing too (inconsistent with the other breakdowns). C) Make agent kind a narrowing filter (needs a function change; later). | Owner | Manager default, owner to confirm in PR |
| D12 | The Sub-agents column | Planner recommends: in both Conversations tables (top and large context), right after "Length": the sub-agent share of the Conversation's Weighted tokens (Total when the report has no Weighted tokens), shown as `None`, `<1%` or `N%`; tooltip with sub-agent requests, total tokens and Weighted tokens (estimate). Shown only when the report has `v >= 4`. | Planner recommends | Manager default, owner to confirm in PR |
| D13 | Shares in the new block | Planner recommends: shares of Weighted tokens (the measure the section ranks by), with total tokens, requests, output and Est. Points beside them; plain total tokens when the report is older (`v < 3`, never with `v 4` in practice). | Planner recommends | Manager default, owner to confirm in PR |
| D14 | Opt-out and sub-agent folders | Planner recommends: a Conversation is left out when ANY of its files (main or sub-agent) records a cwd inside a left-out folder (48 sub-agent files here ran in a folder their parent never recorded, mostly worktrees). Already how `prepareConversation` merges cwds; tests prove it. The safer direction. | Planner recommends | Manager default, owner to confirm in PR |
| D15 | Function version | Planner recommends: no function change, `VERSION` stays 6; the page detects the new database by `conversations.v >= 4` and shows the existing "run the database script again" note pattern otherwise. | Planner recommends | Manager default, owner to confirm in PR |
| D16 | Glossary | Planner recommends: no change. "Agent kind" already defines main agent versus sub-agent; the README uses "sub-agent" in plain words. | Planner recommends | Manager default, owner to confirm in PR |
| D17 | Wave layout | Planner recommends: Wave 1 four parallel slices on disjoint files (Reporter, SQL plus endpoint test, page, README), all bound by the interfaces below; Wave 2 the speed script (needs Wave 1's helper and script); Wave 3 the manager's measurements and the review. | Planner recommends | Manager default, owner to confirm in PR |

## Waves

Shared interfaces. Builders copy these exactly. I-1 to I-16 of the ticket-3 and ticket-4 plans still hold except where changed here.

**I-17. Constants** (top of the script, after the existing ones): `MAX_SUB_FILES = 2000`, `MAX_CONVERSATION_BYTES = 1073741824`, `SUB_DIR_DEPTH = 2`, `SUB_FILE_RE = /^agent-[A-Za-z0-9_-]{1,64}\.jsonl$/`. Test overrides through the existing `envLimit`: `maxSubFiles()` reads `CLAUDE_USAGE_REPORTER_TEST_MAX_SUB_FILES`, `maxConversationBytes()` reads `CLAUDE_USAGE_REPORTER_TEST_MAX_CONVERSATION_BYTES`.

**I-18. Listing sub-agent files.** `listSubAgentFiles(convDir)` returns `{ ok: boolean, files: Array<{ path, rel, size, mtimeMs }> }`:
- Looks only in `path.join(convDir, "subagents")`. `ENOENT` or `ENOTDIR` on it: `{ ok: true, files: [] }`.
- Lists it with `fs.readdirSync(dir, { withFileTypes: true })`. A Dirent that `isFile()` and whose name matches `SUB_FILE_RE` is statted (`fs.statSync`; must be a file) and added; one that `isDirectory()` is descended into while its depth below `subagents` is at most `SUB_DIR_DEPTH` (so `subagents/a/agent-x.jsonl` and `subagents/a/b/agent-x.jsonl` are found, `subagents/a/b/c/agent-x.jsonl` is not). Symbolic links are neither files nor directories to it (never followed). Every other name is ignored.
- `rel` = path below `subagents` with `/` separators, e.g. `agent-0a1b.jsonl`, `workflows/wf_1/agent-0a1b.jsonl`. `files` sorted by `rel` ascending (plain `<` compare).
- Any other listing or stat error inside: `{ ok: false, files: [] }`. Listing stops early once `maxSubFiles() + 1` files are found (the Conversation is then too large anyway).
- Never opens a file, never reads a `.meta.json`.

**I-19. Entries** (from `discoverTranscripts` and `currentEntry`) gain: `sub` (the I-18 result), `totalSize` (= `size` + sum of `sub.files[].size`), `latestMs` (= max of `mtimeMs` and every `sub.files[].mtimeMs`). `mtimeMs` and `size` stay the main file's.
- `discoverTranscripts(dir)`: while listing a folder, collect the names of its directories; for a main file `<id>.jsonl` whose `<id>` is one of them, `sub = listSubAgentFiles(path.join(dir, folder, id))`, else `{ ok: true, files: [] }`.
- `currentEntry(transcriptPath, convId, st)`: `sub = listSubAgentFiles(path.join(path.dirname(transcriptPath), path.basename(transcriptPath, ".jsonl")))` (works for a transcript outside the projects folder too).
- `parentIdOf(entry)` = `path.basename(entry.path, ".jsonl")`.

**I-20. Seams.**
- `conversationFiles(entry)` returns `[{ path: entry.path, agent: "main", parentId: null }, ...entry.sub.files.map((f) => ({ path: f.path, agent: "sub", parentId: parentIdOf(entry) }))]`.
- `conversationSignature(entry)`: no sub-agent files: `` `${entry.size}:${Math.trunc(entry.mtimeMs)}` `` (unchanged); else `` `${entry.size}:${Math.trunc(entry.mtimeMs)}:s${n}.${subBytes}.${Math.trunc(subLatest)}` `` with `n` = number of sub-agent files, `subBytes` their summed size, `subLatest` their largest `mtimeMs`. (`stripFlag` and the `:o`/`:r`/`:u`/`:e<n>` flags work unchanged on it.)
- `entryTooLarge(entry)` = `entry.size > maxTranscriptBytes() || entry.sub.files.length > maxSubFiles() || entry.sub.files.some((f) => f.size > maxTranscriptBytes()) || entry.totalSize > maxConversationBytes()`.
- `readTranscript(filePath, agent, parentId = null)`: (1) copy rule extended (D2): `entryCopied` is also true when `agent === "sub" && typeof parentId === "string" && parentId !== "" && typeof e.sessionId === "string" && e.sessionId !== "" && e.sessionId !== parentId`; (2) each returned request record keeps `rid` (its request id or `null`) and `mid` (the first message id seen for it, or `null`); nothing else changes, and neither field ever reaches a row.
- `prepareConversation({ id, files, hookCwd, ctx })`:
  1. Reads every file in order with `readTranscript(f.path, f.agent, f.parentId)`. **Any** file that cannot be read makes it throw (D7).
  2. Merges across files (D3): keep maps of `rid` to request and `mid` to request over the files read so far; a request of a later file that matches an earlier one by `rid` (or, when it has no match by `rid`, by `mid`, applying the same "a message id links only when it does not join two different request ids" rule as inside a file) is merged into it: `at` = min, each token kind = max, `toolUseIds` joined, `agent` = `"sub"` if either is `"sub"`, `accountUuid` kept from the earlier one unless that is `null`. Count merged requests into `merged`.
  3. Account (D4): for every request from a `sub` file whose `accountUuid` is `null`: the `accountUuid` of the latest main-file request with `at <=` its `at`; if none, the main file's first `session-owner` Account (`owners[0]` of file 0); else stays `null`.
  4. `erroredToolUseIds`, `cwds` joined over all files; `copied` summed; `firstCwd` and `version` from the first file that has them (the main file in practice). Opt-out, Project and build exactly as today.
  5. Returns `{ id, conversation, notes, copied, merged, cutoff, optedOut }`.

**I-21. Report fields** (`claude_usage_conversations_report`, `v: 4`):
- `agents`: array of `{ a: uuid | null, ag: "main" | "sub", n: integer /* distinct Conversations with rows of that kind */, req: integer, in: integer, cw: integer, cr: integer, out: integer, tot: integer /* in+cw+cr+out */, wt: integer /* rounded Weighted tokens */, ep: number | null /* estimated weekly Points, 2 decimals; null when a is null */ }`, one per visible Account (null for unmatched, owner key only) and agent kind present in the filtered rows; ordered by `wt desc, tot desc, ag, a`.
- On every `top` and `big` row: `stot` (integer, total tokens of that Conversation's `sub` rows in range), `swt` (integer, rounded Weighted tokens of its `sub` rows), `sreq` (integer, requests of its `sub` rows). All 0 when it has none. `sub` (boolean) stays.

**I-22. Units.** Tokens are plain counts. Weighted tokens: 1 = one fresh input token on Opus 5.5 (`claude_usage_weights`). `ep` in weekly Points. Same rules as `models` (`ep = round(est.wc * wt / est.awt, 2)` when `est.awt > 0`, `0` when the Account has no Weighted tokens base, `null` for unmatched).

**I-23. Page helper for #9.** `convAgentTotals(C, keep)` returns `{ main: T, sub: T }` where `T = { n, req, in, cw, cr, out, tot, wt, ep }` summed over `C.agents` rows with `keep(row.a)` true (`ep` is `null` when every summed row had `ep == null`); rows missing for a kind give zeros. `C` without `agents` (older database) gives `null`.

---

### Wave 1: Reporter, database report, page and README  (parallel: yes)

#### Slice 1.1: The Reporter reads sub-agent files
- Files owned: `reporter/claude-usage-reporter.mjs`, `tests/reporter/helpers.mjs`, `tests/reporter/subagents.test.mjs` (new), `tests/reporter/sweep.test.mjs` (only test S9).
- Build (test first, per `matt-pocock:tdd`):
  1. I-17 constants and limit functions; `listSubAgentFiles` (I-18); entry fields (I-19) in `discoverTranscripts` and `currentEntry`; `conversationFiles`, `conversationSignature`, `entryTooLarge`, `readTranscript`, `prepareConversation` per I-20. Replace the comment "Seam for sub-agent files: lists main transcripts only..." with one that states the layout (D1) and that it was confirmed by structure on real transcripts; put the D2 rule in the copy-marker comment.
  2. `selectSweep`: use `entryTooLarge(e)` where it now tests `e.size > maxBytes` (mark `:u`, count `tooLarge`); an entry with `!e.sub.ok` is left over (`left++`, no state change); the byte budget adds `e.totalSize` (not `e.size`); the active check, the never-seen baseline check and the sort use `e.latestMs` (D8).
  3. `runBackfill`: the same three changes (`entryTooLarge` for the `:u` case, `!e.sub.ok` counted as `unreadable` and not marked, `latestMs` for the since check, the active check and the sort).
  4. `hookWork`, current Conversation: after `currentEntry`, if `!entry.sub.ok` log `warn skipped: transcript not readable` and send nothing for it; if `entryTooLarge(entry)` log `info current Conversation too large to read; skipped` (no id: it may be opted out), mark `<sig>:u` when it has a state key, send nothing for it. Everything else unchanged.
  5. `dryRun`: when `prep.merged > 0`, print `<n> requests appeared in more than one transcript file of this Conversation and are counted once.` to stderr. A too-large current transcript in a dry run: stderr `This Conversation is too large to read (over the Reporter's limits); nothing would be sent.`, empty body on stdout, exit 0. `prepare()` keeps using `currentEntry` and `conversationFiles`.
  6. Header comment and `USAGE`: say that a Conversation's sub-agent transcripts are read too. Nothing else in the CLI changes.
  7. Helpers (add only; nothing existing changes):
     ```js
     // A made-up sub-agent transcript: per request one user line and one assistant line, every entry isSidechain true,
     // agentId, sessionId (defaults to parentId), cwd. No session-owner line.
     export function makeSubAgentTranscript({ parentId, agentId, cwd, requests, sessionId, version = "2.1.3", isSidechain = true }): string;
       // requests as makeTranscript: [{ id, at, model?, input?, output?, toolUse?: string /* adds a tool_use block with this id */ }]
     // Writes <claudeDir>/projects/<folder>/<parentId>/subagents/[<sub>/]agent-<agentId>.jsonl and, beside it,
     // agent-<agentId>.meta.json = {"agentType":"general-purpose","description":"ZZMETA made-up task","model":"claude-sonnet-5-5"}.
     // Sets both files' times to ageMs ago. Returns the .jsonl path.
     export function putSubAgent(e, { folder = "C--work-sample-project", parentId, agentId, text, sub = "", ageMs = 600000 }): string;
     ```
- Tests `subagents.test.mjs` (env from `sweepEnv`; transcripts from `makeTranscript`, `putTranscript`, `makeSubAgentTranscript`, `putSubAgent`; cwd under `e.root`; dates in March 2026; every post through `assertPost`; account file `claude.json`, so `acc-1` is `first@example.test` and `acc-2` is `second@example.test`; models: main `claude-opus-5-5`, sub-agents `claude-sonnet-5-5` unless stated):
  - SA1 hook run for main `conv-a` (2 requests, `acc-1`) with sub-agent `a1` (3 requests) directly in `subagents/` and `w1` (2 requests) in `subagents/workflows/wf_1/`: one post; Conversation `conv-a` has a `main` opus row with requests 2 and a `sub` sonnet row with requests 5, summed tokens exact, email `first@example.test`, Project the main cwd's folder name.
  - SA2 a request id in the main file (isSidechain false) and in `a1` with larger output: counted once, in the `sub` row, output the larger value; main row has one request fewer; `--dry-run --transcript` stderr has `appeared in more than one transcript file`.
  - SA3 the same request id in `a1` and `a2` of one Conversation: counted once.
  - SA4 copies: `conv-a` with `a1` (3 requests), and `conv-b` (own 1 request) whose folder also holds `agent-a1.jsonl` made with `sessionId: "conv-a"` (same request ids): `backfill --since 2026-03-01` posts `conv-a` with sub requests 3 and `conv-b` with no `sub` row; total sub requests over the posts 3. A hook run for `conv-b` alone (no `conv-a` anywhere) also sends no `sub` row.
  - SA5 Account from the parent: main built by hand: `session-owner acc-1`, request at 10:00, `session-owner acc-2`, request at 11:00; sub-agent requests at 10:30 (model `claude-opus-5-5`) and 11:30 (model `claude-sonnet-5-5`): the `sub` opus row carries `email: "first@example.test"`, the `sub` sonnet row has no row email, Conversation email `second@example.test`.
  - SA5b main with no `session-owner` line, `installedAt` after every request: nothing posted, log has `no Account recorded and made before` or the no-email note as for a main-only file; with `installedAt` before them, the sub row goes to `signed-in@example.test`.
  - SA6 opt-out: main cwd `<root>/work/p1`, sub-agent `a1` cwd `<root>/clients/ZZSECRET-client/wt` (opted out with `opt-out add <root>/clients/ZZSECRET-client`): hook run posts nothing, the log has no line from this run and no `ZZSECRET`, state value ends `:o`; `--dry-run --transcript` prints the empty body; `backfill` counts it as left out.
  - SA6b the same with the sub-agent cwd outside the opted-out folder: posted (control).
  - SA7 ignored files: `a1.meta.json` (written by `putSubAgent`, holds `ZZMETA`), `subagents/model-calls/calls.jsonl.record`, `subagents/workflows/wf_1/journal.jsonl` and `subagents/a/b/c/agent-deep.jsonl` (both full of assistant entries with usage), `<conv>/tool-results/x.txt`, `subagents/notes.jsonl`: none counted; no request body contains `ZZMETA`.
  - SA8 sweep picks up sub-agent changes: after a first hook run for `conv-x` (reports `conv-a` too), append one request to `a1` only (set its age to 3 minutes, main untouched): the next hook run for `conv-x` posts `conv-a` with sub requests one higher; a third run posts nothing; `readState` value for `conv-a` contains `:s2.`.
  - SA8b a sub-agent file changed within the last 2 minutes keeps its Conversation out of the sweep; after `setAge(file, 180000)` it is posted.
  - SA9 upgrade: write `state.json` (v 1) where `conv-a` (has sub-agent files) and `conv-c` (none) hold their old main-only signatures: the next hook run for `conv-x` posts `conv-a` (with its `sub` row) and not `conv-c`.
  - SA10 no `subagents` folder, an empty `subagents` folder, and `subagents` being a file: each posts exactly the main-only body (deep-equal to the `--dry-run --transcript` body), no warning.
  - SA11 bounds: with `CLAUDE_USAGE_REPORTER_TEST_MAX_SUB_FILES=3` and 4 sub-agent files, the swept Conversation is not posted, state ends `:u`, log has `too large to read`; the same through `CLAUDE_USAGE_REPORTER_TEST_MAX_CONVERSATION_BYTES` set below main plus sub-agent bytes but above the main file; as the current Conversation: log has `current Conversation too large to read`, no id in that line.
  - SA12 `--dry-run --transcript <main>` prints the `sub` rows; `--dry-run --transcript` for a transcript outside the projects folder with a `<name>/subagents/` folder beside it reads them too.
  - SA13 `backfill --since 2026-03-01` and `--dry-run --sweep` both include `sub` rows equal to SA1's.
  - SA14 a truncated last line in a sub-agent file is tolerated (rows as without that line).
  - SA15 a sub-agent cwd in another folder (a worktree) does not change the Project (still the main cwd's name).
  - SA16 a sub-agent file whose entries say `isSidechain: false` still gives `agent: "sub"`.
- `sweep.test.mjs` S9 only: rename to `"S9 main transcripts and their sub-agent files are read; nothing else"`; write the sub-agent file with `makeSubAgentTranscript({ parentId: "conv-a", agentId: "a1", ... 3 requests })` instead of `text(e, "agent-a1", 3)`; expect the `conv-a` body to hold the main row (requests 2) and a `sub` row (requests 3); keep the other ignored files and the state assertions (state keys still `[F1]` and `["conv-a"]`).
- Interfaces: I-17 to I-20; #4's I-10, I-11, I-15, I-16 unchanged otherwise. Slice 2.1 imports `makeSubAgentTranscript`.
- Edge cases: sub-agent request before the first main request (gets `owners[0]`); a main file with no requests but sub-agent files with requests (Conversation still sent, Project from the main file's cwd if any, else the first sub-agent cwd); a sub-agent file of only copies (nothing from it, no note); ids are case-sensitive; Windows paths (`rel` always uses `/`); the `:s` signature part never ends a value in a way `stripFlag` would cut; never `spawnSync`; never read `.meta.json`; Node 18 only (G11: no `recursive` readdir, no `Dirent.parentPath`).
- Skills to read: `matt-pocock:tdd`, `debugging-discipline` (run G1 and G2 after every large edit), `latency-and-efficiency` (per-file work in a loop).
- Done when: G1 (137 earlier tests plus SA1 to SA16, S9 as changed), G2, G9, G11, G12 pass.

#### Slice 1.2: Database report by agent kind, and its endpoint tests
- Files owned: `supabase/migrations/202612030001_schema.sql` (only `claude_usage_conversations_report` and its comment block above it), `tests/endpoint/agents_test.ts` (new).
- Build (SQL, additive, no reformatting of untouched lines):
  1. In `conv`, after `bool_or(agent = 'sub') as sub`, add `coalesce(sum(tk) filter (where agent = 'sub'), 0)::bigint as stot`, `coalesce(sum(wtk) filter (where agent = 'sub'), 0) as swt`, `coalesce(sum(requests) filter (where agent = 'sub'), 0)::bigint as sreq`.
  2. In the `top` and `big` objects, after `'sub', sub` add `, 'stot', stot, 'swt', round(swt), 'sreq', sreq`.
  3. New CTEs after `mdl2`:
     ```sql
     agt as (
       select aid as a, agent as ag, count(distinct conversation_id) as n,
              sum(requests)::bigint as req, sum(input_tokens)::bigint as inp,
              sum(cache_write_tokens)::bigint as cw, sum(cache_read_tokens)::bigint as cr,
              sum(output_tokens)::bigint as outp, sum(tk)::bigint as tot, sum(wtk) as wt
         from rr group by aid, agent
     ),
     agt2 as (
       select agt.*, case when est.awt > 0 then round(est.wc * agt.wt / est.awt, 2) when agt.a is not null then 0 end as ep
         from agt left join est on est.a = agt.a
     ),
     ```
  4. In the result, after `'models'`: `'agents', (select coalesce(jsonb_agg(jsonb_build_object('a', a, 'ag', ag, 'n', n, 'req', req, 'in', inp, 'cw', cw, 'cr', cr, 'out', outp, 'tot', tot, 'wt', round(wt), 'ep', ep) order by wt desc, tot desc, ag, a), '[]'::jsonb) from agt2),`.
  5. `'v', 3` becomes `'v', 4` in this function only (`claude_usage_report` keeps its own `v`).
  6. Comment block: `v result version, 4`; add `agents per Account (null for unmatched) and agent kind ag ('main' or 'sub'): n Conversations, req, in/cw/cr/out, tot, wt, ep; follows pr, mc and models like models` and on the `top` line `stot/swt/sreq the sub-agent rows' total tokens, Weighted tokens and requests`. Mention in the p_opts paragraph that the filters narrow `agents` too.
- Tests `agents_test.ts` (pattern of `weighted_test.ts`: `setup()`, unique names per run `R`, accounts added through `dbQuery` insert like `addAccount`, snapshots like `seedSnaps`, reports through `post("ingest", ..., env.keys.reporter)`, reads through `post("history" | "conversations", ...)` only; nothing deleted). `at(daysAgo, hour, min)` as in weighted_test. Seed:
  - Account A (shared), Project `apr-${R}-1`, Machine `amc-${R}`:
    - c1 day 2: `main` row `claude-opus-5-5` 10:00 to 10:30, req 2, in 1000, cw 0, cr 0, out 100 (tot 1100, wt 1500); `sub` row `claude-sonnet-5-5` 10:05 to 10:20, req 3, in 400, cw 800, cr 10000, out 320 (tot 11520, wt 1750).
    - c2 day 1: `main` only, `claude-opus-5-5` 09:00 to 09:10, req 1, in 200, out 20 (tot 220, wt 300).
    - c3 day 1, Project `apr-${R}-2`: `sub` only, `claude-haiku-5-5` 11:00 to 11:05, req 4, in 1000, out 1000 (tot 2000, wt 150).
    - c4 day 9: `sub` row (outside a 7-day range).
    - Weekly snapshots of A on day 2: 10:00 10, 10:05 12, 10:10 15, 10:15 15 (5 covered Points).
  - Account P (personal): c5 day 1 with a `main` and a `sub` row.
  - Unmatched email `au-${R}@example.test`: c6 day 1, `sub` row.
  - Expected for A (7-day range): `agents` main `{ n: 2, req: 3, in: 1200, cw: 0, cr: 0, out: 120, tot: 1320, wt: 1800, ep: 2.43 }`, sub `{ n: 2, req: 7, in: 1400, cw: 800, cr: 10000, out: 1320, tot: 13520, wt: 1900, ep: 2.57 }` (Account base 3700 Weighted tokens, `5 * 1800 / 3700 = 2.432`, `5 * 1900 / 3700 = 2.568`). Top rows: c1 `stot 11520, swt 1750, sreq 3, sub true`; c2 `0, 0, 0, sub false`; c3 `2000, 150, 4`.
  - AG1 `history` (admin, days 7): `conversations.v === 4`; A's two `agents` rows equal the expected objects; no row for P; no row with `a === null`.
  - AG2 top rows c1, c2, c3 have the expected `stot`, `swt`, `sreq`; c4 absent; every `big` row in the response (rows of other runs may be there) has numeric `stot`, `swt` and `sreq`.
  - AG3 owner key: P's `agents` rows present (main and sub), and one `a === null` sub row with `n: 1` for the unmatched email; admin and viewer never get them.
  - AG4 `conversations` with `project: apr-${R}-1` (admin): A's `agents` = main as above, sub `{ n: 1, req: 3, tot: 11520, wt: 1750 }`.
  - AG5 `conversations` with `models: ["claude-haiku-5-5"]`: A has exactly one `agents` row, `ag: "sub"`, `n: 1, req: 4, tot: 2000, wt: 150`; `ep` still from the unfiltered base (`round(5 * 150 / 3700, 2) = 0.2`).
  - AG6 for A, `ep(main) + ep(sub)` equals the sum of A's `models` `ep` within 0.02, and `tot(main) + tot(sub)` equals the sum of A's `models` `tot`.
  - AG7 viewer with hide names on (`set_hide_names` as admin, restored to its earlier value in a `finally`): each `agents` row's keys, sorted, are exactly `a, ag, cr, cw, ep, in, n, out, req, tot, wt`; the figures equal the admin's; top rows still carry `stot`, `swt`, `sreq`.
  - AG8 range: with `days: 7` (AG1) the day-9 row c4 never counts (A's sub `n: 2`); with `history` `days: 10` it does (A's sub `n: 3`, `req` 7 plus c4's requests).
- Interfaces: I-21, I-22. Slice 1.3 reads exactly these names.
- Edge cases: `jsonb_build_object` stays under 100 arguments; no `drop`, `delete` or `truncate`; the function stays `language sql stable`, `create or replace`, same signature, same `revoke`/`grant` lines; the cron block stays last; `est` already exists before `agt2` (CTE order).
- Skills to read: `query-efficiency` (one grouped pass, read `rr` once more only), `database-write-safety` (re-runnable script), `security-rls-permissions` (visibility comes only from `rv`).
- Done when: G3, G4, G5, G8, G9 pass; the manager's G15 mirror gives every asserted number; the reviewer reads the SQL against I-21.

#### Slice 1.3: The page shows main agent versus sub-agents
- Files owned: `netlify-deploy/index.html` (only between `/* Conversations: "Where can usage be cut?" */` and `async function convFilter`).
- Build (reuse `detSec`, `hbar`, `.mix`, `.legend`, `convNum`, `convPts`, `fmtTok`, `esc`, `sum`, `r1`; no new CSS unless a single inline style is unavoidable):
  1. `function convA(C) { return !!C && C.v >= 4; }`.
  2. `convAgentTotals(C, keep)` per I-23.
  3. Sub-agents column (D12): in `convHead(C, sortable)`, when `convA(C)`, add `<th class="r" data-tip="...">Sub-agents</th>` right after the Length header; tip: `Share of each Conversation's Weighted tokens done by sub-agents it started (Total when Weighted tokens are not available). Weighted tokens are an estimate: the provider does not publish how tokens count against the Limits.` In `convRowHtml(r, accs, C, cov)`, when `convA(C)`, add the matching cell after the Length cell: measure `m = convW(C) ? "wt" : "tot"`, `part = convW(C) ? r.swt : r.stot`; text `None` when `part` is 0 or missing, `<1%` when the share rounds to 0, else `Math.round(part / r[m] * 100) + "%"`; `data-tip` = `Sub-agents: <sreq> requests, <fmtTok(stot)> tokens, <fmtTok(swt)> Weighted tokens (estimate).` (exact numbers with `toLocaleString`). Both tables (top and large context) get it because they share these two functions.
  4. New block `convAgentHtml(C, keep, accs)` placed with `detSec("conv-ag", "Main agent and sub-agents", sub, inner)` right after the Model mix block, only when `convA(C)`. Data: `C.agents` filtered by `keep(x.a)` (never the narrowed `src`, D11). Measure `m` as in 3.
     - Sub text: `How reported usage splits between the main agent of each Conversation and the sub-agents it started, for the Accounts in view. Shares use Weighted tokens. Weighted tokens and Est. Points are estimates: the provider does not publish how tokens count against the Limits.` (when `!convW(C)`: `Shares use total tokens.` and no estimates sentence).
     - Inner: a `.mix` bar with two parts (Main agent `var(--viz-1)`, Sub-agents `var(--viz-2)`), each with a tip `<label>: <pct>% (<fmtTok(wt)> Weighted tokens, <fmtTok(tot)> tokens)`; a `.legend` with the two labels and percentages (plain spans, not buttons); a table (`.tbl-wrap` > `.tbl`) with header `Agent | Conversations | Requests | Output | Total | Weighted tokens | Est. Points` (last two only when `convW(C)`, with the same `data-tip`s the other tables use) and rows `Main agent`, `Sub-agents` from `convAgentTotals` (Est. Points cell: `convPts(ep)`, or `No Account` with the same tip as `convBreakTable` when `ep == null`); then, when more than one Account in view has rows, a per-Account table `Account | <.mix bar for that Account> | Sub-agents N%` with the Account name as the existing `data-ins-acct` button (`Not connected` for a null `a`), sorted by the Account's total measure descending.
     - When the sub-agent measure is 0: inner is the table plus `<p class="note">No sub-agent work was reported in this range.</p>` and no bar. When both are 0 (no rows kept): return `""` (the empty states above already cover it).
  5. Older database note (D15): next to the existing `C.v >= 2 && C.v < 3` note, add `if (C.v >= 3 && C.v < 4 && isAdmin()) out += '<div class="ins-sec"><p class="note" style="margin:0">The database report is older than this page: run supabase/migrations/202612030001_schema.sql again (safe to re-run) to see how usage splits between the main agent and sub-agents.</p></div>';`. Viewers see nothing extra.
  6. Nothing else in the page changes. No reordering, no reformatting of untouched lines.
- Harness (G7, scratchpad, never committed): read the page, extract the script, take the Conversations region text plus the sources of `esc`, `r1`, `sum`, `hbar`, `hrs`, `fmtWhen`, `dur`, `insAccounts`, `inFilter`, `detSec`; stub `state`, `INS`, `isAdmin`; evaluate with `new Function`. Cases:
  - P1 `v: 4` report with two Accounts, `agents` main/sub for both: `convHtml` contains `Main agent and sub-agents`, both percentages add to 100 (within 1), the per-Account table has both names.
  - P2 a top row with `swt 1750, wt 3250`: its Sub-agents cell reads `54%`; a row with `swt 0`: `None`; a row with `swt 1, wt 100000`: `<1%`.
  - P3 `v: 3` report: no `Sub-agents` header, no `conv-ag` block, admin gets the new note, viewer does not.
  - P4 Account filter on one Account (`INS.filter`): the block shows only that Account's figures, no per-Account table.
  - P5 hostile data: an `agents` row with `ag: "<img src=x onerror=alert(1)>"`, `a` set to a quoted string, `tot` as a string `"12"`, and a top row with `swt: null`: output contains no unescaped `<img`, no `NaN`, no `undefined`.
  - P6 no sub-agent rows at all: block shows the note `No sub-agent work was reported in this range.` and no `.mix` bar inside `conv-ag`.
  - P7 `C.agents` missing on a `v: 4` object: no throw; block omitted.
  - P8 `convAgentTotals` sums two Accounts correctly and returns `ep: null` when all `ep` are null.
- Interfaces: I-21, I-22, I-23; field names exactly as Slice 1.2 returns them.
- Edge cases: 390 px (tables scroll inside `.tbl-wrap`, the legend wraps); figures as numbers or numeric strings; `wt` 0 with `tot` > 0 (use the `tot` share when `wt` sum is 0); viewer sees the same block (no costs in it); names never come from `agents`.
- Skills to read: `build-with-the-user-in-mind`, `dataviz` (two-part share bar and legend), `mobile-view-optimization`.
- Done when: G6, G7, G9, G14 (page part) pass.

#### Slice 1.4: README
- Files owned: `README.md` (only the regions named in G14).
- Build (plain style of the file, glossary words, never "session" for a Conversation, no em or en dashes):
  1. Insights bullet "Where can usage be cut?": after the Model mix clause add: "how usage splits between the main agent and the sub-agents it started (for everything in view and per Account; not changed by clicking a Project, model or Machine)", and after "shows Est. Points" add: "and each Conversation's share done by sub-agents".
  2. "Conversation reports": after "Insights shows the biggest Conversations under..." add one sentence: "Rows with agent kind sub come from the transcripts of the sub-agents a Conversation started; they are reported under that Conversation."
  3. Reporter section: replace "Sub-agent transcript files are not read yet." with "Each Conversation's sub-agent transcripts are read too and reported under it as sub-agent work." Add a paragraph **Sub-agents.** after **Resumed Conversations.**: Claude Code keeps each sub-agent's work in its own transcript next to the Conversation's (`<Conversation id>/subagents/agent-<id>.jsonl`, also one or two folders below it); the Reporter reads those files and nothing else in that folder (not the `.meta.json` files beside them); each request is counted once, even when it appears in two files; a sub-agent transcript copied from an earlier Conversation when one is resumed is counted only in that earlier Conversation, and if that earlier Conversation's files were deleted before it was reported those requests are not reported; sub-agent work is charged to the Account the Conversation used at that time; a Conversation is left out when any of its sub-agents ran in a folder that is left out; the layout has changed between Claude Code versions, so a layout the Reporter does not know is skipped rather than guessed (the main transcript is still reported).
  4. **Catching up.**: after the 256 MB sentence add: "A Conversation is also not read when it has more than 2,000 sub-agent transcripts or more than 1 GB of transcripts in all." After the first install of this version, Conversations with sub-agent transcripts are read once more and sent again with their sub-agent work (this changes nothing else).
  5. **When something goes wrong.**: after "Most runs take well under a second." add "A Conversation with very many sub-agents takes longer, because its whole transcript and every sub-agent transcript are read after each turn: about 1.5 seconds for the largest measured (about 400 MB)."
  6. **What is never sent.**: add "Nothing from the `.meta.json` files beside sub-agent transcripts."
- Interfaces: numbers and file names exactly as I-17, I-18, D2, D6, D9 (if the owner picks D6 option B, the manager changes "1 GB" to "512 MB").
- Edge cases: no line outside the three regions changes; placeholders only.
- Skills to read: `matt-pocock:domain-modeling`, `build-with-the-user-in-mind`.
- Done when: G9, G13, G14 (README part) pass; the reviewer finds items 1 to 6 consistent with the code.

---

### Wave 2: speed with sub-agent files  (parallel: no)

#### Slice 2.1: Extend the speed script
- Files owned: `tests/reporter/perf-sweep.mjs`.
- Build: keep every existing step, target and printed row. Add option `--sub-share <k, default 4>`: every k-th generated Conversation gets 8 sub-agent files of 10 requests each (`makeSubAgentTranscript` from helpers, `parentId` = its id, cwd as its main file, model `claude-sonnet-5-5`), in `<id>/subagents/`, with the last of the 8 in `subagents/workflows/wf_1/`; plus one `.meta.json` per file (made-up). Generated before F1 so F1 to F4 measure a tree with sub-agent files (with 5,000 Conversations: 1,250 with 10,000 sub-agent files).
  New steps, appended after F4 (restore a filled state first by running the hook until a run posts nothing, at most 120 runs, as F1's hook path does):
  - F5 upgrade: rewrite `state.json` so every Conversation with sub-agent files holds its old main-only signature; one hook run under 8,000 ms, one sweep post of at most 50 Conversations, each holding a `sub` row; then count the hook runs until a run posts nothing (info, at most 120).
  - F6 a big current Conversation: one extra Conversation whose main file has 200 requests and 200 sub-agent files of about 250 KB each (about 50 MB in all, made-up text padding in a `text` block); a hook run for it with the sweep already up to date: under 4,000 ms, one post holding it with a `sub` row.
  Print the same table with the new rows; exit 1 if F2, F3, F4, F5 or F6 misses its target. F2's target stays under 800 ms median with the sub-agent files present.
- Interfaces: I-17 to I-20 (signature form for F5); helpers from Slice 1.1.
- Edge cases: never touches the real `~/.claude`; files written one at a time, never all held in memory; temp root removed unless `--keep`.
- Skills to read: `latency-and-efficiency`.
- Done when: `node --check tests/reporter/perf-sweep.mjs` passes and `node tests/reporter/perf-sweep.mjs --files 1000` prints the table with F1 to F6 and exits 0; the full run is G16.

---

### Wave 3: measurements, gate and review  (parallel: no)

#### Slice 3.1: Manager measurements and review
- Files owned: none for building; `docs/autopilot/ticket-5/STATE.md` for the records. Any fix goes to a fresh builder on the one file it concerns.
- Build: run G1 to G16, then G17 (dry run on a temp copy, counts only) and G18 (browser check); record G16's table and G17's counts in STATE.md. Then the reviewer checks: the acceptance table row by row; the layout rule against "Facts measured"; that every path that builds a Conversation (hook current, sweep, backfill, both dry runs) goes through `conversationFiles` and `conversationSignature`; that no path sends a Conversation with part of its sub-agent files missing (D7); that nothing from a left-out folder, a `.meta.json` or a path reaches a body, the log or dry-run output; the hook's worst case (current Conversation read plus 4 s sweep reading plus posts) stays under the 15 s watchdog; the SQL against I-21 (every new figure from `rr`, nothing from `rv` directly, no names); the page region and the viewer view.
- Edge cases: if G3 fails in a file this cycle did not touch, stop and report; do not change the function.
- Skills to read: `verification-before-completion`, `requesting-code-review`.
- Done when: G1 to G18 green and recorded, reviewer sign-off; the PR body lists the owner's manual check as not yet run and asks the owner to confirm D3, D6, D9 and D11.

## Risks and out of scope

Risks:
- **Hook time on huge Conversations (D9).** The current Conversation is reread with all its sub-agent files after every turn. Measured parse of the largest one here (401 MB) is about 1.4 s warm; a cold disk or a slower Machine could make it several seconds per turn. Bounded by D6 and the 15 s watchdog; if it is felt, D9 option B is the follow-up.
- **One-time reread after upgrade (D5).** About 2.8 GB here is read once, spread over hook runs by the existing caps (a few hundred turns at 32 MiB per run) or done at once by `backfill`. During that time Insights shows sub-agent work only for the Conversations already reread.
- **Layout changes.** The layout was confirmed on one Machine with Claude Code versions in use in December 2026. A different layout is skipped (main file still reported), which silently undercounts sub-agent work; README says so. The copy rule depends on copied files keeping the earlier `sessionId` (136 of 136 here).
- **Rows growing on the server.** Old Conversations gain `sub` rows on reread; their `main` rows stay the same (no inline sidechain entries here), so totals only grow by the sub-agent work that was missing.
- **Rows per Conversation.** Sub rows add (day, model) rows; a Conversation over 500 rows already keeps only its 500 most recent (#3 behaviour).
- **Endpoint tests cannot run here** (no Docker, no Supabase CLI); G15's mirror and the reviewer's reading are the checks until CI or the owner runs them.
- **Shared files with open PRs.** #10 (PR #23), #11 (PR #15), #12 (PR #22) also edit `netlify-deploy/index.html` and the schema; this cycle edits only inside the Conversations region and `claude_usage_conversations_report`, additively, so merges should be mechanical. #9 comes after and reads I-21 and I-23.

Out of scope: findings, Suggestions text and CSV (#9); narrowing by agent kind (D11 C); caching finished sub-agent files (D9 B); any function change; Codex transcripts; reading `.meta.json` (agent type or description per sub-agent would be useful later but sends nothing today and is not needed); deleting rows already sent.
