# Autopilot state (ticket #8)
Cycle: ticket-8   Phase: REVIEW
Branch: autopilot/ticket-8-machines   Base: autopilot/ticket-7-weighted-tokens (0a51f6a, PR #30 open, stacked on #25 and #14)
PRs: none yet
Review rounds this cycle: 0

## Wave ledger (current cycle)
| Wave | Slice | Files owned | Builder | Status | Result |
|---|---|---|---|---|---|
| 1 | 1.1 SQL machine list, names, k | supabase/migrations/202612030001_schema.sql | sonnet-builder | DONE | G2 G3 G4 green (manager rerun) |
| 1 | 1.2 Function actions, hide names, VERSION 6 | supabase/functions/claude-usage/index.ts | sonnet-builder | DONE | manager read the diff line by line; G1 green (manager rerun) |
| 1 | 1.3 Page Machines block, empty state | netlify-deploy/index.html | sonnet-builder | DONE | G5, G9 (19 PASS) green (manager rerun) |
| 2 | 2.1 Endpoint tests M1 to M13 | tests/endpoint/machines_test.ts, claude_usage_test.ts | sonnet-builder | DONE | G1 green (manager rerun); manager fixed M1 Project and the second version assertion (line 181); not run, needs Docker |
| 2 | 2.2 README and GLOSSARY | README.md, GLOSSARY.md | manager | DONE | G6 clean |

## Log (newest first)
2026-12-17 | REVIEW | Spawning opus-reviewer (with security focus).
2026-12-17 | BUILD | Wave 2 committed 650c124: tests and docs; G1 with machines_test green.
2026-12-17 | BUILD | Wave 1 committed af15d7b; manager reviewed diffs and reran G1, G2, G3, G5, G6, G9.
2026-12-17 | BUILD | Plan approved (run-autopilot, non-interactive); D1 to D15 signed as manager defaults (option A), owner to confirm in PR.
2026-12-17 | PLAN | Worktree on autopilot/ticket-8-machines at 0a51f6a; manager read #8, #1, index.ts, the Conversation SQL; spawning opus-planner.
