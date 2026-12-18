# Autopilot state: ticket #20
Cycle: 1   Phase: PR (work uncommitted; the manager commits, pushes and opens the PR)
Branch: autopilot/ticket-20-named-measures   Base: autopilot/ticket-21-model-limit-by-key (fb3f82a)
Worktree: C:/Users/Idan Malka/Desktop/Netlify/.claude/worktrees/ticket-20
PRs: none yet. PR body ready at C:/Users/Idan Malka/AppData/Local/Temp/claude/s/102617407158/scratchpad/t20/PR-BODY.md
Review rounds this cycle: 1 (opus-reviewer PASS with 2 should-fix and 3 nits; matt-pocock:code-review standards and spec: no hard violations)

## Wave ledger (current cycle)
| Wave | Slice | Files owned | Builder | Status | Result |
|---|---|---|---|---|---|
| 1 | 1.1 named definitions, computeIns built from them | netlify-deploy/insights-measures.js | sonnet-builder | DONE | manager re-ran: 19/19, capture equal to expected.json |
| 2 | 2.1 Capacity and Suggestion tests | tests/insights/capacity-suggestion.test.js | sonnet-builder | DONE | 11 tests |
| 2 | 2.2 Model share, Model limit statistics, Codex | tests/insights/model-figures.test.js | sonnet-builder | DONE | 7 tests (one assertion that could not fail removed by manager) |
| 2 | 2.3 cost, unused spend, trends, rebalance | tests/insights/costs-trends.test.js | sonnet-builder | DONE | 8 tests (rebalance data reordered by manager so the removed-Account rule is tested) |
| 2 | 2.4 filters, empty data, README bullet | tests/insights/filters-empty.test.js, README.md | sonnet-builder | DONE | 8 tests (FIGURES now read from expected.json fields by manager) |

## Acceptance criteria of #20
Mapped to named tests in PLAN.md, "Acceptance criteria to tests". All met except "empty report data gives no data, not zeros": partly met (Decision 9). The no-data fields are null or empty, but the sums W, X, U, BLK, BLKW, ACT, HS, HW (and capacity) are 0 today and are pinned at 0, because no figure may change value here. Follow-up needed.

## Log (newest first)
2026-12-18 | PR | Commit blocked by the commit hook; not committed on a relayed approval. Work left uncommitted, PR body written to the scratchpad for the manager.
2026-12-18 | CORRECT | Manager fixes: rebalance test data reordered (mutation without the removed-Account rule now fails), dead Model share assertion removed, Decision 10 comment, two module comments to glossary words, FIGURES derived from expected.json. 53/53, capture equal.
2026-12-18 | REVIEW | opus-reviewer PASS (12000 generated histories, 0 differences; 28 mutations, 25 caught). matt-pocock:code-review: standards judgement calls only; spec: empty-data criterion partly met (Decision 9), Codex guard not reachable (Decision 12).
2026-12-18 | BUILD | Wave 2 (4 test slices) done: 53/53.
2026-12-18 | BUILD | Wave 1 done: 19/19, capture equal, 3000 generated histories 0 diffs.
2026-12-18 | APPROVE | Plan approved; decisions 4 to 14, 16, 17 defaulted (run-autopilot, non-interactive); 1 to 3 carried from spec #13, 15 from the owner brief.
2026-12-18 | PLAN | opus-planner wrote PLAN.md.
