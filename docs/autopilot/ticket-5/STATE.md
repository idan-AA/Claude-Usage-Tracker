# Autopilot state (ticket #5)
Cycle: 1 (ticket #5 "Main agent versus sub-agents")   Phase: DONE (PR open; NEXT skipped by the session manager)
Branch: autopilot/ticket-5-sub-agents   Base: autopilot/join-reporter-and-insights (PR #34, at 8ae81fa)
Worktree: C:/Users/Idan Malka/Desktop/Netlify/.claude/worktrees/ticket-5
PRs: ticket 5 https://github.com/idan-AA/Claude-Usage-Tracker/pull/35 (open, base autopilot/join-reporter-and-insights)
Review rounds this cycle: 2 (round 1 PASS with should-fix test gaps + matt-pocock:code-review Standards and Spec; round 2 PASS with one small fix and one test, made by the manager)

## Wave ledger (current cycle)
| Wave | Slice | Files owned | Builder | Status | Result |
|---|---|---|---|---|---|
| 1 | 1.1 Reporter reads sub-agent files | script, helpers.mjs, subagents.test.mjs, sweep.test.mjs S9 | sonnet-builder | DONE | 8d5ee74 |
| 1 | 1.2 SQL agents + agents_test.ts | schema.sql (report fn), tests/endpoint/agents_test.ts | sonnet-builder | DONE | 8d5ee74 |
| 1 | 1.3 Page main vs sub | index.html (Conversations region) | sonnet-builder | DONE | 8d5ee74 |
| 1 | 1.4 README | README.md | sonnet-builder | DONE | 8d5ee74 |
| R1 | review round 1 + code-review | | opus-reviewer, 2 code-review agents | DONE | PASS; Spec: hook watchdog, AG2/AG3 robustness, sub.ok order, parentIdOf, dry-run message |
| A | A.1 Reporter review fixes F1 to F7, SA17 to SA20 | script, subagents.test | sonnet-builder | DONE | 160 pass |
| A | A.2 endpoint test robustness | agents_test.ts | sonnet-builder | DONE | deno check 0 |
| A | README corrections | README.md | manager | DONE | 9c31f84 |
| R2 | review round 2 | | opus-reviewer | DONE | PASS; manager fixed hook current path sub.ok order + SA21 (mutation check: SA21 fails without the fix) |
| 2 | 2.1 perf-sweep sub-agent files, F5, F6 | tests/reporter/perf-sweep.mjs | sonnet-builder | DONE | 3da31f1 |

## Measurements
G1 `node --test tests/reporter/`: 161 pass, 0 fail, 0 skipped (137 earlier + 24 new: SA1 to SA21 with SA5b, SA6b, SA8b).
G16 `node tests/reporter/perf-sweep.mjs` (5,000 made-up Conversations, 1,250 with 8 sub-agent files each = 10,000 sub-agent files), Node v26, Windows 11, manager run:
| step | ms | target | result |
|---|---|---|---|
| F1 fill (backfill) | 8046 | info | exit 0, 32 batches, 5000 of 5000 |
| F2 no change x5 (median) | 510 | < 800, 0 posts | runs 399/539/510/487/535 |
| F3 10 changed | 446 | < 1500 | 1 post of 10 |
| F4 state lost | 595 | < 8000 | 2 posts, 1+50 |
| F5 upgrade reread | 2039 | < 8000 | 1250 signatures reset, 1 + 49 Conversations all with sub rows |
| F5 runs until nothing posts | - | info | 25 further hook runs |
| F6 big current Conversation (200 sub-agent files, about 50 MB) | 583 | < 4000 | 1 post with sub row |
(Ticket 4 F2 was 149 ms without sub-agent files: listing the sub-agent folders costs about 350 ms per run at 10,000 sub-agent files.)
G17 dry run on a temp copy of 3 real folders (1 with copied sub-agent files), counts only, copy deleted: 38 main transcripts, 396 sub-agent transcripts; structure count 7,963 requests of which 5,056 sub-agent; Reporter backfill --dry-run: exit 0, 34 Conversations, 7,959 requests, 5,056 sub-agent (exact match), 0 path or .meta.json leaks. The 4 missing main requests are one forked Conversation without sub-agent files that the base commit 8ae81fa also leaves out (pre-existing #4 behaviour, not this ticket).

## Final measurements (after all fixes)
G16 perf-sweep: F1 7259 ms info; F2 388 ms median (< 800); F3 451 (< 1500); F4 570 (< 8000); F5 1800 (< 8000, 1 + 49 Conversations all with sub rows; 25 further runs to drain); F6 515 (< 4000). Exit 0.
G17 rerun: identical counts (7,959 requests, 5,056 sub-agent = structure count; 0 leaks).

## Log (newest first)
2026-12-17 | PR | Opened https://github.com/idan-AA/Claude-Usage-Tracker/pull/35 (stacked on #34). NEXT step skipped as instructed.
2026-12-17 | PR | Round 2 PASS. Final gates G1 to G17 green; G18 done by the round 1 reviewer. Pushing and opening the PR.
2026-12-17 | CORRECT | Round 1: opus-reviewer PASS (G18 browser check done by the reviewer: admin, viewer with hidden names, owner, 390 px, v 3 note, no console messages). code-review Spec found the hook watchdog gap for >32 MB sweep reads and endpoint test robustness; Standards found duplication (merge rule twice, page helpers) as judgement calls, left as follow-ups. Fix wave A built.
2026-12-17 | REVIEW | Waves 1 and 2 committed (8d5ee74, 3da31f1). Manager fixes: symlinked subagents folder not followed; per-Account Sub-agents % uses convAgentPct. G16 and G17 recorded above. Spawning opus-reviewer.
2026-12-17 | BUILD | Plan written (314 lines, 17 open decisions defaulted). Approved non-interactively. Manager checked AG expected numbers against claude_usage_weights by hand (all match). Wave 1 dispatched.
2026-12-17 | PLAN | Started. Read #5 and spec #1. Spawning opus-planner.
