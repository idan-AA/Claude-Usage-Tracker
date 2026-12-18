# Ticket #20: One named definition per glossary term, with tests

Approved: 2026-12-18, Defaulted (run-autopilot, non-interactive): the manager approved the plan as written; decisions marked Defaulted take the planner's option A.

## Feasibility, read first

The extraction CAN be done with no figure changing value. The planner built it in a scratch copy and checked it four ways:

1. With the new module in place of the old one, `node --test tests/insights/` passes 19 of 19 (the 7 captured-output scenarios, the 33-field test, the identity relations, purity, "the module reads no page state", `inFilter`, and the 6 key tests from #21).
2. `node tests/insights/capture.js --out <scratch>/after.json` gives a file byte-for-byte equal to `tests/insights/expected.json` (compared with `JSON.stringify`).
3. A differential check (Slice 1.1, Done when) ran the old and the new module on 3000 generated histories (random filters, levels, Working hours on and off, previous periods, removed Accounts, prices, Codex Accounts, model and Model limit windows): 0 differences in the full result. Coverage in those 3000: unused spend 1159, Model limit statistics 1227, Model share 1560, trends 1121, rebalance finding 260, Suggestions "more" 1526, "less" 419, "ok" 816.
4. With the four new test files from Wave 2 added: 53 of 53 pass. A mutation check (9 one-line breakages of the module) made the new tests fail for 8 of them; the ninth (dropping the per-Account Codex guard in `models`) cannot be seen with data the function writes (Decision 12).

No STOP item: no figure has to change value to be extracted. One acceptance criterion reads stronger than today's behaviour ("empty report data gives no data, not zeros"): see Decision 9. The tests pin today's figures and the gap is a follow-up, as the owner's brief requires.

One trap found while prototyping: the test "the module reads no page state" forbids the text `window.` anywhere in the module, comments included. A comment sentence that ends with the word "window" followed by a full stop fails it ("Limit window." does; "Limit windows." and "Limit window in view." do not). The module text in Slice 1.1 avoids it; builders must not reword comments.

## Mission and goal

Ticket #20 (parent spec #13). Inside the **Insights** measures module (`netlify-deploy/insights-measures.js`, from #19 and #21), each glossary term gets one named definition that can be found by its glossary word and tested alone: **Capacity**, **Suggestion** (one **Account**'s row and the levels in, a verdict and its reason out), **Model share**, and the **Model limit** statistics. Cost, unused spend, trends and the rebalance finding become named pieces too. `computeIns` keeps its interface and its result and is rebuilt from those pieces. New tests call each piece alone and `computeIns` as a whole, with small hand-made data.

Value for the owner: #9 to #12 and later changes to a figure land on a module where each figure has one place and its own tests, so a mistake shows up as a failing test instead of a wrong number on the page.

Scope is ticket #20 only:

- No figure changes value. `tests/insights/expected.json` and `tests/insights/sample.json` are not edited and never re-captured.
- The result of `computeIns` keeps exactly its 33 fields, in order, and every field keeps its shape. Reshaping the result is out of scope (spec #13).
- No change to `netlify-deploy/index.html`, the edge function, the SQL, `_headers`, `netlify.toml`, `tests/insights/measures.test.js`, `tests/insights/capture.js`, `tests/insights/model-limit-keys.test.js`.
- The module stays one classic script (an IIFE that sets `globalThis.InsightsMeasures` in the browser and `module.exports` under Node). No build step, no dependency, no package.json.

Size: about 1 day of building and checking. That is all the valuable work this ticket holds, so the plan is small on purpose: 2 waves, 5 slices.

## Done test

All of these pass on the branch, run from the worktree root (`C:/Users/Idan Malka/Desktop/Netlify/.claude/worktrees/ticket-20`). Base commit: `fb3f82a` (= `autopilot/ticket-21-model-limit-by-key`).

1. `node --test tests/insights/` passes: 53 tests (19 today plus 11, 7, 8 and 8 new), 0 failures.
2. `git diff --stat autopilot/ticket-21-model-limit-by-key -- tests/insights/expected.json tests/insights/sample.json` prints nothing. (If the local branch name is missing in this worktree, use `fb3f82a`.)
3. `git diff --quiet fb3f82a -- tests/insights/capture.js tests/insights/measures.test.js tests/insights/model-limit-keys.test.js netlify-deploy/index.html` exits 0.
4. `node --check netlify-deploy/insights-measures.js` passes.
5. `node tests/insights/capture.js --out "<scratchpad>/after.json"` then `node -e "const a=require(process.argv[1]),b=require(process.argv[2]);console.log(JSON.stringify(a)===JSON.stringify(b))" "<scratchpad>/after.json" "<worktree>/tests/insights/expected.json"` prints `true`.
6. `git diff --name-only fb3f82a` lists only: `netlify-deploy/insights-measures.js`, `tests/insights/capacity-suggestion.test.js`, `tests/insights/model-figures.test.js`, `tests/insights/costs-trends.test.js`, `tests/insights/filters-empty.test.js`, `README.md`, `docs/autopilot/ticket-20/PLAN.md`, `docs/autopilot/ticket-20/STATE.md`.
7. No added line contains an en dash or em dash: `git diff fb3f82a -- . | node -e "const t=require('fs').readFileSync(0,'utf8');const b=t.split('\n').filter(l=>l.startsWith('+')&&/[\u2013\u2014]/.test(l));console.log(b.length);b.forEach(l=>console.log(l))"` prints `0`.
8. In added prose (comments, test names, README) "session" is not used except for the **Session limit**. (The new test data uses the stored kind `"session"` and key `"five_hour"` as data; that is not prose.)
9. README: exactly one bullet added under "## Testing the Insights figures" naming the four new test files (Slice 2.4).
10. Browser smoke (manager): the page still loads the module. Copy `netlify-deploy/` to a scratch folder, rewrite that copy's `API` line to `http://127.0.0.1:9/blocked` (so nothing reaches the hosted function and no real data is read), serve the copy with the Node one-liner from `docs/autopilot/ticket-19/PLAN.md` (Slice 2.1, Done when, port 8719; run in the background and stop it afterwards by its task id), and in the isolated browser confirm: `insights-measures.js` returns 200; `typeof InsightsMeasures.computeIns === "function"` and `typeof InsightsMeasures.suggestion === "function"`; no console error that the base branch served the same way does not also show; pasting the `main` history from `tests/insights/sample.json` as `h` and running `Object.keys(InsightsMeasures.computeIns(h, "", {under: 30, moreH: 2}, h.now)).length` gives 33. Never the hosted function, never real data.

## Decisions

| # | Question | Options (recommended first) | Who decides | Sign-off |
|---|---|---|---|---|
| 1 | Do any figures change value? | A: no; `expected.json` and `sample.json` stay as they are and the captured-output tests pass after every slice. B: re-capture | Spec #13 and #20 ("No figure changes value") | Signed in grilling (spec #13) |
| 2 | Is the result of `computeIns` reshaped? | A: no; the same 33 fields in order, the same shapes, the same identity relations; `index.html` needs no change. B: reshape | Spec #13 ("Reshaping it is left for later") | Signed in grilling (spec #13) |
| 3 | Where the figures live | A: page side, in the one plain script file from #19; no build step, no dependency. B: move to the function or the database | Spec #13 | Signed in grilling (spec #13) |
| 4 | Form of a named definition | A: a plain function at the top level of the module whose arguments are plain data (rows, Limit windows, totals, times in ms, levels), added to the exported object next to today's five exports; `computeIns` calls them. B: keep them as closures inside `computeIns` and expose them for tests only. C: a second file | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 5 | Names | A: glossary words where there is one: `capacity`, `suggestion`, `modelShare`, `modelLimitStats`; plain names for the rest: `trackedDays`, `weeklyUse`, `periodCost`, `costPerWeekUsed`, `subscriptionCost`, `totalCost`, `byProvider`, `unusedSpend`, `trendsComparable`, `trends`, `rebalanceFinding`; #21's local helpers become `modelId` and `isModelLimitOf` (was `isCapOf`). Result fields keep their names; inside `computeIns` the local for the `capacity` field is `cap` and the row's period cost local is `pc`, so the function names are not shadowed. B: keep the old inner names | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 6 | Interface of **Suggestion** | A: `suggestion(row, th, hasW)`: the **Account**'s row (`{ t, tracked, avgWk }`, the same object `computeIns` puts in `rows` works) and the levels in, `{ sugg, why }` out. `hasW` is a third argument because Working hours decide which Blocked minutes count. B: pass the whole report | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 7 | How `unusedSpend` decides "no price at all" | A: `null` when no provider has priced Capacity (`byProv.filter(b => b.costCap > 0)` is empty). Equal to today's "total priced Capacity > 0" because each priced row adds at least 100/168 and `sum` turns NaN into 0 in both forms; proven on the sample and 3000 generated histories. B: pass the total priced Capacity as a second argument to keep the old expression literally | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 8 | `modelShare` builds its lookup of Weekly limit windows on every call | A: accept; it was built once per `computeIns`, now once per call (about 20 calls of a few thousand windows: no felt cost, filters stay instant). B: take a prebuilt lookup as an argument (a less plain interface) | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 9 | "Empty report data gives no data, not zeros that look like real usage" | A: pin today's behaviour and record the gap as a follow-up. Today, with no report rows in view: `rows` and `byProv` are empty, `capacity` is 0 (the page shows "n/a"), `cost`, `sub`, `unused`, `P_`, `rebalance` are null, `models`, `surfaces`, `other` are empty, and the page shows "No history in this range yet" without calling `computeIns` when the report has no snapshots. But `W`, `X`, `U`, `BLK`, `BLKW`, `ACT`, `HS`, `HW` are 0, which the tiles show as "0h" and "0", and with a previous period `P_` compares against zeros. The tests assert the no-data fields and pin the zeros with a comment. B: make those sums null when no **Account** is in view (a figure change, needs renderer changes in `index.html`; breaks Decision 1) | Owner (flagged: the criterion is only partly met today) | Defaulted (run-autopilot, non-interactive): option A |
| 10 | What "**Capacity** for an **Account** tracked for none of the range" means | A: an **Account** in view with no totals row in the range adds no **Capacity** (it has no row). `trackedDays` never goes below one hour (1/24 day) for an **Account** that has a row; pinned as today. B: also test an **Account** with a totals row but tracked before the range only (cannot come from the report) | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 11 | **Model limit** time at 100% for a hit before the range start | A: pin today: `atCap` counts from the hit even when the hit came before `since` (only `hits` is limited to the range). Recorded as a possible follow-up. B: clip to `since` (a figure change) | Owner (flagged: a figure that may read high on short ranges) | Defaulted (run-autopilot, non-interactive): option A |
| 12 | How the Codex test is built | A: realistic data only: a Codex **Account** with a Weekly limit window and a `codex:` **Limit**, as the function stores them (never kind `model`). The test shows it is in `rows` but not in any model figure. The per-**Account** guard (`r.a.provider !== "codex"`) is not reachable with such data and is pinned only by the captured-output scenarios. B: give the Codex **Account** a kind `model` window (data the function never writes; it would pin that the overall **Model share** counts it, the opposite of the criterion) | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 13 | Where the tests live | A: four new files in `tests/insights/`, one per theme, each with its own small hand-made data inline, so they are built in parallel and `sample.json` stays untouched; `filters-empty.test.js` reads `toPlain` from `capture.js` (read only). B: one file. C: new scenarios in `sample.json` (needs a re-capture: forbidden) | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 14 | How "each filter narrows every figure" is shown | A: for a **Team** filter, the other **Team**, an **Account** filter and an **Account** filter on a Codex **Account**, every field but `R` and `accs` equals the result for the same history with only those **Accounts** in it; and 15 figures differ from the unfiltered result, so the test cannot pass by doing nothing. B: hand-computed numbers per figure | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 15 | Existing test files | A: no edits to `measures.test.js`, `capture.js`, `model-limit-keys.test.js`; the new exports are tested in the new files. B: extend `measures.test.js` | Owner brief | Signed (owner brief) |
| 16 | README | A: one bullet in "Testing the Insights figures" naming the four new files and what they cover. B: no README change | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 17 | Module header comment | A: add two lines saying each glossary term has one named definition, exported so a test can call it alone; the first three lines stay. B: rewrite the header | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |

Nothing here is irreversible: page-side code and tests only; reverting the PR restores today's module.

## Acceptance criteria to tests

| Acceptance criterion of #20 | Test file | Test name |
|---|---|---|
| Named definitions for **Capacity**, **Suggestion**, **Model share**, **Model limit** statistics; cost, unused spend, trends, rebalance finding named | `netlify-deploy/insights-measures.js` (Slice 1.1) and every new file below, which calls each by name | (all tests below) |
| **Capacity**: full range, part of a range, none of it | `tests/insights/capacity-suggestion.test.js` | "trackedDays: full range, part of the range from the first day, a removed Account up to its last check, and none of it"; "capacity is 100 Weekly limit points for each 7 days tracked"; "Capacity in computeIns: full range, part of the range, and an Account tracked for none of it" |
| **Suggestion**: needs more by **Blocked** time | `tests/insights/capacity-suggestion.test.js` | "Suggestion: needs more by Blocked time" |
| **Suggestion**: needs more by a **Weekly limit** hit | same | "Suggestion: needs more by a Weekly limit hit, even with no Blocked time over the level" |
| **Suggestion**: underused, right-sized, underused withheld under a week | same | "Suggestion: underused, right-sized, and underused withheld for an Account tracked under a week"; "computeIns gives each row the Suggestion of its own row, and withholds underused under a week" |
| **Suggestion**: the effect of changing each threshold | same | "Suggestion: changing the Blocked hours level"; "Suggestion: changing the underused level"; "Suggestion: with Working hours, only Blocked time inside them counts" |
| **Model share** for one **Account** | `tests/insights/model-figures.test.js` | "Model share for one Account" |
| **Model share** for several **Accounts** | same | "Model share for several Accounts, and picked for one" |
| **Model share** with a **Limit window** with no matching **Weekly limit** window | same | "Model share leaves out a model Limit window with no matching Weekly limit window" |
| **Model limit** statistics: average, peak, hits in range, time at 100% | same | "Model limit statistics: average, peak, hits inside the range, time at 100%"; "Model limit statistics: null with no Model limit window, matched by key not label, and picked per Account"; "computeIns: Model share and Model limit statistics overall and per Account come from the named definitions" |
| **Team** filter and **Account** filter each narrow every figure | `tests/insights/filters-empty.test.js` | "the Team filter narrows every figure to its Accounts"; "the other Team narrows every figure to its Accounts"; "the Account filter narrows every figure to its Accounts"; "the Account filter on a Codex Account narrows every figure to its Accounts"; guarded by "FIGURES lists every field but R and accs" and "the test history exercises the figures it narrows" |
| Cost and unused spend with costs on some **Accounts** and not others | `tests/insights/costs-trends.test.js` | "cost and unused spend with prices on some Accounts and not others"; "periodCost, costPerWeekUsed, subscriptionCost and totalCost"; "unusedSpend: the priced Capacity nobody used, per provider"; "no prices: no subscription cost and no unused spend; usage credits alone still make a cost" |
| A Codex **Account** in view is absent from model figures | `tests/insights/model-figures.test.js` | "a Codex Account in view does not appear in the model figures" |
| Empty report data gives "no data", not zeros | `tests/insights/filters-empty.test.js` | "empty report data: figures that say no data"; "a filter with no Account in it: the same no-data figures" (both pin today's zeros, Decision 9) |
| Captured-output test from #19 still passes unchanged | `tests/insights/measures.test.js` (unchanged) | "figures match the capture from the page: ..." (7 scenarios) and the rest of that file; Done test items 1, 2, 5 |
| (named pieces, not in a criterion of their own) trends and the rebalance finding | `tests/insights/costs-trends.test.js` | "trends: compared only when tracking ran for the whole previous period"; "trends: the previous period's figures"; "trends in computeIns: shown with a fully tracked previous period, per provider too"; "rebalance finding: Blocked minutes paired with a same-provider Account under the level that same week" |

## The named definitions (the interface every slice builds against)

All are top-level functions in `netlify-deploy/insights-measures.js`, exported on the same object as `computeIns, insAccounts, inFilter, PROVS, provOf`. Times are in ms (`Date.parse` of an ISO string). "Limit window as computeIns holds it" means a row of `report.windows` (`a, k, l, kind, e, mins, peak, f, la, n, hit`) plus `end = new Date(e).getTime()`. `th` is the levels object `{ under, moreH }` (percent, hours a week).

| Definition | Arguments | Returns |
|---|---|---|
| `trackedDays({ since, now, days, first, removed, last })` | `first`: first local day in range of the **Account** (ms) or `undefined`; `removed`: boolean; `last`: last check (ms) or `null` | days tracked, between `1/24` and `days` |
| `capacity(rows)` | rows with `tracked` (days) | **Capacity** in **Weekly limit** points: sum of `tracked / 7 * 100` |
| `weeklyUse(wk, now)` | one **Account**'s **Weekly limit** windows (`end`, `peak`) | `{ avgWk, maxWk, cur }` (each a number or `null`) |
| `suggestion(row, th, hasW)` | `row = { t: { blk, blkw?, hw }, tracked, avgWk }` | `{ sugg: "more" or "less" or "ok", why: string }` |
| `modelId(k)` | a key | the model id: the part after the first `:`, lower case |
| `isModelLimitOf(w, id)` | a window (`kind`, `k`), a model id | boolean |
| `modelShare(windows, pick)` | windows (`a, e, kind, peak`); `pick` optional predicate on model windows | `{ m, all, pct }` or `null` |
| `modelLimitStats(windows, id, now, since, pick)` | windows as computeIns holds them; `pick` optional | `{ avg, peak, hits, atCap }` or `null` |
| `periodCost(monthly, tracked)` | monthly price or `null`, days | spend for the days tracked, or `null` |
| `costPerWeekUsed(spend, w)` | spend or `null`, **Weekly limit** points used | number or `null` |
| `subscriptionCost(rows)` | rows with `periodCost` | sum of the priced rows' `periodCost`, or `null` |
| `totalCost(sub, credits)` | subscription spend or `null`, usage credits | number or `null` |
| `byProvider(rows, ptot, provId)` | rows from `computeIns`; previous totals in view or `null`; `provId(accountId)` gives `"claude"` or `"codex"` | `[{ p, label, W, capacity, wks, sub, costCap, costUsed, PW }]`, providers without rows left out |
| `unusedSpend(byProv)` | `[{ sub, costCap, costUsed }]` | number or `null` |
| `trendsComparable(report, previous, days)` | `report = { since, first_at }` | boolean |
| `trends(ptot, hasW)` | previous totals in view or `null` | `{ W, BLK, BLKW, ACT, HW, HITS }` or `null` |
| `rebalanceFinding(events, windows, accs, now, under)` | events (`a, start, min`); windows as computeIns holds them; `accs` from `insAccounts`; `under` = `th.under` | `{ from, to, weekStart, peak, min }` or `null`; `from` and `to` are entries of `accs` |

## Wave 1

### Slice 1.1: the named definitions, computeIns built from them

**Files owned:** `netlify-deploy/insights-measures.js`. Must not touch any other file.

**Build:**

1. Replace the whole content of `netlify-deploy/insights-measures.js` with exactly the text below (Write the file; LF line endings are fine, git normalizes them). Do not reformat, rename, reorder or reword anything, comments included: the comments were checked against the "module reads no page state" test.

```js
/* Insights measures: the figures behind Insights, moved out of index.html unchanged except that what they read from the page is now passed in.
   Loads as a plain script in the page (globalThis.InsightsMeasures) and under Node (module.exports).
   Reads nothing from the page: the Team or Account filter, the levels each Suggestion is judged against, and the current time (at) are arguments.
   Each glossary term has one named definition below (Capacity, Suggestion, Model share, the Model limit statistics), and so do cost, unused spend,
   trends and the rebalance finding. computeIns puts them together; every one is exported so a test can call it alone.
   Tests: tests/insights (see README). */
(function () {
const SURF_ORDER = ["claude_code", "chat", "cowork"];
const sum = (xs, f) => xs.reduce((a, x) => a + (Number(f ? f(x) : x) || 0), 0);
const avg = (xs) => xs.length ? sum(xs) / xs.length : null;
const r1 = (n) => Math.round(n * 10) / 10;
function hrs(min) { const h = (min || 0) / 60; return h >= 10 ? Math.round(h) + "h" : r1(h) + "h"; }
function localKey(t) { return t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0"); }

/* who is in the current filter */
function insAccounts(d) {
  const out = new Map();
  (d.report.names || []).forEach((n) => out.set(n.a, { id: n.a, name: n.n, provider: n.pr, plan: n.plan, team: "", cost: null, removed: true }));
  (d.accounts || []).forEach((a) => out.set(a.id, { id: a.id, name: a.name, provider: a.provider, plan: a.plan || (out.get(a.id) || {}).plan || "", team: a.team || "", cost: a.monthly_cost, removed: false }));
  return out;
}
/* Claude and Codex limits are not comparable, so Capacity and Points are counted per provider (fixed order). Anything that is not "codex" is Claude. */
const PROVS = [["claude", "Claude"], ["codex", "Codex"]];
function provOf(acc) { return acc && acc.provider === "codex" ? "codex" : "claude"; }
function inFilter(acc, filter) {
  const f = filter;
  if (!f) return true;
  if (!acc) return false;
  if (f.indexOf("team:") === 0) return acc.team === f.slice(5);
  return acc.id === f.slice(3);
}

/* Capacity, part 1: the days an Account was tracked inside the range, from its first day in range (first, or since when it has none)
   to now (or to its last check plus 5 minutes, once removed). Never less than one hour (1/24) or more than the range. Times in ms. */
function trackedDays({ since, now, days, first, removed, last }) {
  const start = Math.max(since, first || since);
  const end = removed && last ? Math.min(now, last + 5 * 60000) : now;
  return Math.max(1 / 24, Math.min(days, (end - start) / 86400000));
}
/* Capacity: the Weekly limit points the given rows' Accounts could have used, 100 for each 7 days tracked. */
function capacity(rows) { return sum(rows, (r) => r.tracked / 7 * 100); }

/* how full one Account's Weekly limit got: average and highest peak of its ended Limit windows, and the peak of the current one.
   With no ended window the average is the current peak. Windows carry end (ms) and peak. */
function weeklyUse(wk, now) {
  const done = wk.filter((w) => w.end <= now);
  const cur = wk.filter((w) => w.end > now).sort((x, y) => x.end - y.end)[0];
  return { avgWk: done.length ? avg(done.map((w) => w.peak)) : (cur ? cur.peak : null), maxWk: done.length ? Math.max.apply(null, done.map((w) => w.peak)) : null, cur: cur ? cur.peak : null };
}

/* Suggestion: one Account's row ({ t, tracked, avgWk }) and the levels (th.moreH Blocked hours a week, th.under percent) in, a verdict and its reason out.
   "more" when Blocked th.moreH hours a week or more (inside Working hours when hasW) or the Weekly limit was hit; else "less" when the average
   Weekly limit use is under th.under and the Account was tracked 7 days or more; else "ok". */
function suggestion(row, th, hasW) {
  const t = row.t, tracked = row.tracked, avgWk = row.avgWk;
  const blkPerWeek = t.blk / Math.max(1, tracked / 7);
  const blkwPerWeek = hasW ? (t.blkw || 0) / Math.max(1, tracked / 7) : blkPerWeek;
  let sugg = "ok", why = "Usage fits the plan.";
  if (blkwPerWeek >= th.moreH * 60 || t.hw > 0) { sugg = "more"; why = "Blocked " + hrs(blkwPerWeek) + " a week" + (hasW ? " in working hours" : "") + " on average" + (t.hw ? " and hit the weekly limit " + t.hw + "×" : "") + "."; }
  else if (avgWk != null && avgWk < th.under && tracked >= 7) { sugg = "less"; why = "Uses " + Math.round(avgWk) + "% of its weekly limit on average, under the " + th.under + "% threshold."; }
  return { sugg, why };
}

/* a model and its own Model limit are matched by key, never by label: modelId("model:fable") = modelId("scoped:Fable") = "fable", and seven_day_fable is the old-style form */
function modelId(k) { return String(k).slice(String(k).indexOf(":") + 1).toLowerCase(); }
function isModelLimitOf(w, id) { return w.kind === "other" && (/^scoped:/.test(w.k) ? modelId(w.k) === id : /^seven_day_/.test(w.k) && w.k.slice(10).replace(/_/g, " ") === id); }

/* Model share: of the Weekly limit points of the picked model Limit windows, the part the model used. A model window counts only next to the same
   Account's Weekly limit window that resets at the same time (same e); its points are capped at that window's peak. null when nothing counts. */
function modelShare(windows, pick) {
  const weeklyByEnd = new Map();
  windows.filter((w) => w.kind === "weekly").forEach((w) => weeklyByEnd.set(w.a + "|" + w.e, w));
  let m = 0, all = 0;
  windows.filter((w) => w.kind === "model" && (!pick || pick(w))).forEach((w) => {
    const wk = weeklyByEnd.get(w.a + "|" + w.e);
    if (wk && wk.peak > 0) { m += Math.min(w.peak, wk.peak); all += wk.peak; }
  });
  return all > 0 ? { m, all, pct: m / all * 100 } : null;
}

/* Model limit statistics for one model (id from modelId): average peak of its ended Limit windows, highest peak, hits of 100% inside the range
   (hit at or after since), and minutes spent at 100% (from each hit to the window's end or now). null when the model has no Model limit window in view. */
function modelLimitStats(windows, id, now, since, pick) {
  const ws = windows.filter((w) => isModelLimitOf(w, id) && (!pick || pick(w)));
  if (!ws.length) return null;
  const done = ws.filter((w) => w.end <= now);
  const hits = ws.filter((w) => w.hit && new Date(w.hit).getTime() >= since);
  const atCap = sum(ws.filter((w) => w.hit), (w) => Math.max(0, Math.min(w.end, now) - new Date(w.hit).getTime()) / 60000);
  return { avg: done.length ? avg(done.map((w) => w.peak)) : null, peak: Math.max(...ws.map((w) => w.peak)), hits: hits.length, atCap };
}

/* cost: an Account's subscription spend for the days it was tracked (monthly price over 30.44 days); null without a price */
function periodCost(monthly, tracked) { return monthly != null ? monthly * tracked / 30.44 : null; }
/* cost: spend per weekly limit's worth used (w Weekly limit points); null without a price or without use */
function costPerWeekUsed(spend, w) { return spend != null && w > 0 ? spend / (w / 100) : null; }
/* cost: subscription spend of the rows that have a price; null when none has one */
function subscriptionCost(rows) {
  const cr = rows.filter((r) => r.periodCost != null);
  return cr.length ? sum(cr, (r) => r.periodCost) : null;
}
/* cost for the period: subscription spend plus usage credits; null when there is neither */
function totalCost(sub, credits) { return sub == null && !(credits > 0) ? null : (sub || 0) + (credits || 0); }

/* per provider (D1): Capacity, Points and costs never mix Claude and Codex. provId(account id) gives the provider of a previous-period total. */
function byProvider(rows, ptot, provId) {
  return PROVS.map(([p, label]) => {
    const pr = rows.filter((r) => provOf(r.a) === p);
    if (!pr.length) return null;
    const cr = pr.filter((r) => r.periodCost != null);
    return { p, label, W: sum(pr, (r) => r.t.w), capacity: capacity(pr), wks: Math.max(1 / 7, Math.max(...pr.map((r) => r.tracked)) / 7),
      sub: subscriptionCost(pr), costCap: capacity(cr), costUsed: sum(cr, (r) => r.t.w),
      PW: ptot ? sum(ptot.filter((t) => provId(t.a) === p), (t) => t.w) : null };
  }).filter(Boolean);
}

/* unused spend: per provider, the subscription spend times the share of the priced Accounts' Capacity nobody used; null when no Account has a price */
function unusedSpend(byProv) {
  const priced = byProv.filter((b) => b.costCap > 0);
  return priced.length ? sum(priced, (b) => b.sub * Math.max(0, 1 - b.costUsed / b.costCap)) : null;
}

/* trends: the previous period is compared only when tracking already ran for the whole of it (first_at no later than one day after it starts) */
function trendsComparable(report, previous, days) {
  return !!(previous && report.first_at && new Date(report.first_at).getTime() <= new Date(report.since).getTime() - days * 86400000 + 86400000);
}
/* trends: the previous period's figures from its totals in view (ptot), or null when there is nothing to compare */
function trends(ptot, hasW) {
  return ptot ? { W: sum(ptot, (t) => t.w), BLK: sum(ptot, (t) => t.blk), BLKW: hasW ? sum(ptot, (t) => t.blkw || 0) : sum(ptot, (t) => t.blk), ACT: sum(ptot, (t) => t.act), HW: sum(ptot, (t) => t.hw), HITS: sum(ptot, (t) => t.hs + t.hw) } : null;
}

/* rebalance finding: an Account Blocked while another Account of the same provider, not removed, ended that same weekly Limit window under the
   level (under, percent). Pairs are summed by Blocked minutes; the largest is returned (the first one met on a tie), or null. */
function rebalanceFinding(events, windows, accs, now, under) {
  const pairs = new Map();
  events.forEach((e) => {
    const ea = accs.get(e.a);
    if (!ea || !(e.min > 0)) return;
    const t = new Date(e.start).getTime();
    windows.forEach((w) => {
      if (w.kind !== "weekly" || w.a === e.a || w.end > now || w.peak >= under) return;
      if (t < w.end - 7 * 86400000 || t >= w.end) return;
      const wa = accs.get(w.a);
      if (!wa || wa.removed || wa.provider !== ea.provider) return;
      const key = e.a + "|" + w.a + "|" + w.e;
      const p = pairs.get(key) || { from: ea, to: wa, weekStart: w.end - 7 * 86400000, peak: w.peak, min: 0 };
      p.min += e.min;
      pairs.set(key, p);
    });
  });
  return Array.from(pairs.values()).sort((x, y) => y.min - x.min)[0] || null;
}

function computeIns(d, filter, th, at) {
  const R = d.report, P = d.previous;
  const accs = insAccounts(d);
  const keep = (id) => inFilter(accs.get(id), filter);
  const now = new Date(at).getTime(), since = new Date(R.since).getTime();
  const days = d.days;
  const hasW = !!(R.wh && typeof R.wh === "object");
  const totals = (R.totals || []).filter((t) => keep(t.a));
  const ptot = trendsComparable(R, P, days) ? (P.totals || []).filter((t) => keep(t.a)) : null;
  const daily = (R.daily || []).filter((x) => keep(x.a));
  const heat = (R.heat || []).filter((x) => keep(x.a));
  const surf = (R.surfaces || []).filter((x) => keep(x.a));
  const events = (R.events || []).filter((x) => keep(x.a));
  const wins = (R.windows || []).filter((x) => keep(x.a)).map((w) => Object.assign({}, w, { end: new Date(w.e).getTime() }));
  const lastSeen = new Map((R.names || []).map((n) => [n.a, n.last ? new Date(n.last).getTime() : null]));

  /* first local day in range of each Account (for Capacity) */
  const firstDay = new Map();
  daily.forEach((x) => { const t = new Date(x.d + "T00:00:00").getTime(); if (!firstDay.has(x.a) || t < firstDay.get(x.a)) firstDay.set(x.a, t); });

  /* models in view, one per key; the name is the label of its latest Limit window */
  const modelLast = new Map();
  wins.filter((w) => w.kind === "model").forEach((w) => { const id = modelId(w.k), o = modelLast.get(id); if (!o || w.end > o.end) modelLast.set(id, { id, name: w.l, end: w.end }); });
  const modelList = Array.from(modelLast.values()).sort((x, y) => (x.name > y.name) - (x.name < y.name));

  const has5h = wins.some((w) => w.kind === "session") || totals.some((t) => t.s > 0 || t.hs > 0);

  const rows = totals.map((t) => {
    const a = accs.get(t.a) || { id: t.a, name: "Unknown", provider: "claude", removed: true };
    const tracked = trackedDays({ since, now, days, first: firstDay.get(t.a), removed: a.removed, last: lastSeen.get(t.a) });
    const wu = weeklyUse(wins.filter((w) => w.a === t.a && w.kind === "weekly"), now);
    const ss = wins.filter((w) => w.a === t.a && w.kind === "session" && w.end <= now);
    const toLimit = ss.filter((w) => w.hit).map((w) => (new Date(w.hit).getTime() - (w.end - (w.mins || 300) * 60000)) / 60000).filter((m) => m >= 0);
    const pt = ptot ? ptot.find((x) => x.a === t.a) : null;
    const pc = periodCost(a.cost, tracked);
    const s = suggestion({ t, tracked, avgWk: wu.avgWk }, th, hasW);
    const ms = modelShare(wins, (w) => w.a === t.a);
    return { a, t, pt, tracked, avgWk: wu.avgWk, maxWk: wu.maxWk, cur: wu.cur,
      sessions: ss.length, avgSess: avg(ss.map((w) => w.peak)), toLimit: avg(toLimit), periodCost: pc, ms,
      costPerWeekUsed: costPerWeekUsed(pc, t.w), sugg: s.sugg, why: s.why };
  }).sort((x, y) => y.t.w - x.t.w);
  const prevPr = new Map(((P && P.names) || []).map((n) => [n.a, n.pr]));
  const provId = (id) => provOf(accs.get(id) || { provider: prevPr.get(id) });
  const byProv = byProvider(rows, ptot, provId);

  const W = sum(totals, (t) => t.w), X = sum(totals, (t) => t.x), U = sum(totals, (t) => t.u);
  const BLK = sum(totals, (t) => t.blk), ACT = sum(totals, (t) => t.act), HS = sum(totals, (t) => t.hs), HW = sum(totals, (t) => t.hw);
  const BLKW = hasW ? sum(totals, (t) => t.blkw || 0) : BLK;
  const cap = capacity(rows);
  const sub = subscriptionCost(rows);
  const cost = totalCost(sub, U);
  const unused = unusedSpend(byProv);
  const P_ = trends(ptot, hasW);

  /* daily series over the whole range (local days) */
  const dayKeys = [];
  for (let t = new Date(since); t.getTime() <= now; t.setDate(t.getDate() + 1)) dayKeys.push(localKey(t));
  const byDay = new Map(dayKeys.map((k) => [k, { w: 0, blk: 0, blkw: 0, act: 0, per: [] }]));
  daily.forEach((x) => { const b = byDay.get(x.d); if (!b) return; b.w += x.w; b.blk += x.blk; b.blkw += hasW ? (x.blkw || 0) : x.blk; b.act += x.act; if (x.w > 0) b.per.push([x.a, x.w]); });

  /* heat 7x24 */
  const grid = Array.from({ length: 7 }, () => new Array(24).fill(0));
  heat.forEach((x) => { if (x.dow >= 1 && x.dow <= 7) grid[x.dow - 1][x.h] += x.w || 0; });

  /* products (weekly points per product) */
  const surfBy = new Map();
  surf.filter((x) => x.kind === "surface").forEach((x) => {
    const key = x.k.replace(/^surface:/, "");
    if (!surfBy.has(key)) surfBy.set(key, { key, label: x.l, total: 0, per: new Map() });
    const o = surfBy.get(key); o.total += x.p; o.per.set(x.a, (o.per.get(x.a) || 0) + x.p);
  });
  const surfaces = Array.from(surfBy.values()).filter((x) => x.total >= 0.5).sort((x, y) => {
    const i = SURF_ORDER.indexOf(x.key), j = SURF_ORDER.indexOf(y.key);
    return (i < 0 ? 9 : i) - (j < 0 ? 9 : j) || y.total - x.total;
  });
  /* model and app limits, minus the capped models' own limits (shown with the model share) */
  const realLimit = (k) => /^(seven_day_|scoped:|codex:)/.test(k) || (/^limit:/.test(k) && !/^limit:session:/.test(k));
  const other = surf.filter((x) => x.kind === "other" && !modelList.some((m) => isModelLimitOf(x, m.id)) && realLimit(x.k)).sort((x, y) => y.p - x.p);

  /* models: share of weekly usage and the model's own cap, overall and per account (Claude only) */
  const models = modelList.map(({ id, name }) => {
    const only = (w) => modelId(w.k) === id;
    const per = rows.filter((r) => r.a.provider !== "codex").map((r) => ({ r, share: modelShare(wins, (w) => only(w) && w.a === r.a.id), cap: modelLimitStats(wins, id, now, since, (w) => w.a === r.a.id) }))
      .filter((x) => x.share || x.cap);
    return { name, share: modelShare(wins, only), cap: modelLimitStats(wins, id, now, since), per };
  });

  const rebalance = rebalanceFinding(events, wins, accs, now, th.under);

  return { R, accs, rows, W, X, U, BLK, BLKW, hasW, wh: hasW ? R.wh : null, ACT, HS, HW, capacity: cap, byProv, cost, sub, unused, P_, dayKeys, byDay, grid, surfaces, other, models, events, wins, now, days, daily, has5h, th, rebalance };
}

const api = { computeIns, insAccounts, inFilter, PROVS, provOf,
  trackedDays, capacity, weeklyUse, suggestion, modelId, isModelLimitOf, modelShare, modelLimitStats,
  periodCost, costPerWeekUsed, subscriptionCost, totalCost, byProvider, unusedSpend, trendsComparable, trends, rebalanceFinding };
if (typeof module === "object" && module && module.exports) module.exports = api;
else globalThis.InsightsMeasures = api;
})();
```

2. What changed, for the PR body (old = `fb3f82a`, 186 lines; new = 250 lines):

   | Old | New |
   |---|---|
   | header, 4 lines | 2 lines added describing the named definitions (Decision 17) |
   | lines 39 to 41 `prevTracked`, `ptot` | `trendsComparable` (a boolean now; it was only ever tested for truth) and the same `ptot` line |
   | lines 53 to 55 `weeklyByEnd` | moved into `modelShare` |
   | lines 56 to 58 `modelId`, `isCapOf` | top-level `modelId`, `isModelLimitOf` |
   | lines 62 to 69 `modelShare` closure | top-level `modelShare(windows, pick)` |
   | lines 70 to 78 `capStats` closure | top-level `modelLimitStats(windows, id, now, since, pick)` |
   | lines 84 to 86 start, end, tracked | `trackedDays` |
   | lines 87 to 89, 92 weekly windows | `weeklyUse` |
   | lines 93, 94, 97 to 99 | `suggestion` |
   | line 96, line 103 `costPerWeekUsed` | `periodCost`, `costPerWeekUsed` |
   | lines 108 to 115 `byProv` (lines 106 and 107, `prevPr` and `provId`, stay in `computeIns`) | `byProvider` |
   | lines 120 to 126 capacity, cost, unused, `P_` | `capacity`, `subscriptionCost`, `totalCost`, `unusedSpend`, `trends` |
   | lines 161 to 178 rebalance | `rebalanceFinding` |
   | line 183 exports | the 17 named definitions added |

**Interfaces:** the table "The named definitions" above. `computeIns(d, filter, th, at)` keeps its arguments and its result exactly. `netlify-deploy/index.html` keeps using only `computeIns`, `insAccounts`, `inFilter`, `PROVS`, `provOf` and needs no change.

**Edge cases (all already handled in the text above; do not "fix" them):**
- Summation order is kept everywhere: `sum` runs over the same arrays in the same order as before (rows sorted by `t.w`, per provider in `PROVS` order), so floating point results are the same.
- `sum` turns non-numbers and NaN into 0; `avg([])` is `null`. Both helpers are unchanged.
- `Math.max(...[])` would give `-Infinity`: `modelLimitStats` returns `null` before it when there is no window, and `byProvider` skips a provider with no rows before it.
- `weeklyUse.maxWk` keeps `Math.max.apply(null, ...)`; the current window is the earliest-ending window not yet ended (`sort` on a filtered copy, stable).
- `hasW` is passed to `suggestion` and `trends`; without Working hours, `BLKW` falls back to `blk` exactly as before.
- `trendsComparable` returns a boolean. Before, `prevTracked` could be `null`, `undefined` or `""`; it was only used as a condition and is not in the result.
- `unusedSpend` returns `null` when no provider has priced Capacity (Decision 7).
- The row object keeps its 15 fields in the same order: `a, t, pt, tracked, avgWk, maxWk, cur, sessions, avgSess, toLimit, periodCost, ms, costPerWeekUsed, sugg, why`.
- The result keeps its 33 fields in order; `capacity: cap` sits where the shorthand `capacity` was.
- `rebalanceFinding` keeps `.sort((x, y) => y.min - x.min)[0]` over pairs in first-met order, so a tie gives the same pair as before.
- `trackedDays` keeps `first || since` and `removed && last` (truthiness, as before).
- The "why" text keeps the multiplication sign `×` (U+00D7) after the hit count. It is not a dash.
- The module must not contain `document`, `localStorage`, `INS`, `state`, `thresholds` as whole words, nor `window.`, `Date.now(`, `new Date()` anywhere, comments included. The levels are called `th` and "levels".
- If any captured scenario fails, the file differs from the text above. Do NOT run `capture.js` without `--out`, do not touch `expected.json`; compare the file with the text above.

**Skills to read:** `verification-before-completion`, `debugging-discipline` (only if a test fails).

**Done when:**
- `node --check netlify-deploy/insights-measures.js` passes.
- `node --test tests/insights/` passes 19 of 19.
- Done test items 2, 3 and 5 pass.
- Differential check (the manager may run it instead of the builder). Write the old module and this script to the scratchpad, never into the repo:
  - `git show fb3f82a:netlify-deploy/insights-measures.js > "<scratchpad>/old-measures.js"`
  - Save this as `<scratchpad>/diffcheck.js` (it is a scratch tool, not a repo file; the three paths it takes may be relative or absolute):

```js
process.env.TZ = "America/New_York";
const abs = (p) => require("path").resolve(p);
const oldM = require(abs(process.argv[2])), newM = require(abs(process.argv[3]));
const { toPlain } = require(abs(process.argv[4]));
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const pick = (xs) => xs[Math.floor(rnd() * xs.length)];
const NOW = Date.parse("2026-12-17T15:00:00.000Z"), DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString();
let diffs = 0;
for (let n = 0; n < 3000; n++) {
  const days = pick([7, 30, 90]);
  const since = NOW - days * DAY;
  const ids = ["x1", "x2", "x3", "x4", "x5"].slice(0, 1 + Math.floor(rnd() * 5));
  const accounts = ids.filter(() => rnd() < 0.8).map((id) => ({ id, name: "N" + id, provider: rnd() < 0.3 ? "codex" : "claude", team: pick(["", "T1", "T2"]), monthly_cost: rnd() < 0.5 ? null : pick([0, 20, 100, 200]), plan: "max" }));
  const names = ids.map((a) => ({ a, n: "N" + a, pr: pick(["claude", "codex"]), plan: "pro", last: rnd() < 0.3 ? null : iso(NOW - rnd() * days * 1.5 * DAY) }));
  const totals = ids.filter(() => rnd() < 0.9).map((a) => ({ a, w: Math.round(rnd() * 500 * 10) / 10, s: rnd() * 50, x: rnd() < 0.5 ? 0 : rnd() * 9, u: rnd() < 0.7 ? 0 : rnd() * 30, act: rnd() * 9000, blk: pick([0, rnd() * 2000]), blkw: rnd() < 0.5 ? undefined : rnd() * 900, hs: Math.floor(rnd() * 5), hw: pick([0, 0, 1, 2]) }));
  const daily = []; ids.forEach((a) => { for (let i = 0; i < 4; i++) if (rnd() < 0.5) { const t = new Date(since + rnd() * days * DAY); daily.push({ a, d: t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0"), w: rnd() * 20, blk: rnd() * 60, blkw: rnd() * 30, act: rnd() * 200 }); } });
  const windows = []; ids.forEach((a) => { for (let i = 0; i < 6; i++) { const e = iso(Math.round((NOW - rnd() * days * DAY + 3 * DAY) / 3600000) * 3600000); const kind = pick(["weekly", "weekly", "session", "model", "other"]);
    const k = kind === "weekly" ? "seven_day" : kind === "session" ? "five_hour" : kind === "model" ? pick(["model:fable", "scoped:fable", "model:opus"]) : pick(["scoped:Fable", "seven_day_fable", "codex:x", "scoped:Opus"]);
    windows.push({ a, k, l: k, kind, e, mins: kind === "session" ? 300 : null, peak: pick([0, rnd() * 100, 100]), hit: rnd() < 0.4 ? iso(Date.parse(e) - rnd() * 8 * DAY) : null });
    if (kind === "model" && rnd() < 0.7) windows.push({ a, k: "seven_day", l: "W", kind: "weekly", e, mins: null, peak: rnd() * 100, hit: null }); } });
  const events = []; ids.forEach((a) => { if (rnd() < 0.6) events.push({ a, start: iso(NOW - rnd() * days * DAY), end: iso(NOW), min: pick([0, rnd() * 500]), l: "x" }); });
  const surfaces = []; ids.forEach((a) => { surfaces.push({ a, k: pick(["surface:chat", "surface:claude_code", "scoped:Fable", "limit:x", "codex:y"]), l: "L", kind: pick(["surface", "other"]), p: rnd() * 40 }); });
  const report = { since: iso(since), until: iso(NOW), first_at: rnd() < 0.2 ? null : iso(since - pick([0, days * DAY, 2 * days * DAY])), names, totals, daily, heat: [{ a: ids[0], dow: 2, h: 3, w: 4 }], surfaces, events, windows };
  if (rnd() < 0.3) report.wh = { days: [1, 2] };
  const previous = rnd() < 0.3 ? null : { names: names.slice(0, 2), totals: ids.map((a) => ({ a: a === "x5" ? "gone" : a, w: rnd() * 300, blk: rnd() * 100, blkw: rnd() < 0.5 ? undefined : 3, act: 50, hs: 1, hw: pick([0, 1]) })) };
  const d = { days, now: iso(NOW), accounts, previous, report };
  const filter = pick(["", "", "team:T1", "id:x2", "id:zz"]);
  const th = { under: pick([30, 60]), moreH: pick([2, 6]) };
  const A = JSON.stringify(toPlain(oldM.computeIns(JSON.parse(JSON.stringify(d)), filter, th, d.now)));
  const B = JSON.stringify(toPlain(newM.computeIns(JSON.parse(JSON.stringify(d)), filter, th, d.now)));
  { const r = newM.computeIns(JSON.parse(JSON.stringify(d)), filter, th, d.now); global.S = global.S || {}; const inc = (k, c) => { if (c) S[k] = (S[k] || 0) + 1; }; inc("unused", r.unused != null); inc("rebal", r.rebalance); inc("cap", r.models.some((m) => m.cap)); inc("share", r.models.some((m) => m.share)); inc("P_", r.P_); inc("more", r.rows.some((x) => x.sugg === "more")); inc("less", r.rows.some((x) => x.sugg === "less")); inc("ok", r.rows.some((x) => x.sugg === "ok")); inc("cost", r.cost != null); }
  if (A !== B) { diffs++; if (diffs < 3) { for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) { console.log(n, A.slice(i - 80, i + 80), "\n", B.slice(i - 80, i + 80)); break; } } }
}
console.log("diffs", diffs, JSON.stringify(S));
```
  - Run `node "<scratchpad>/diffcheck.js" "<scratchpad>/old-measures.js" "<worktree>/netlify-deploy/insights-measures.js" "<worktree>/tests/insights/capture.js"`. It must print `diffs 0` followed by the coverage counts (the planner saw `{"unused":1159,"cap":1227,"share":1560,"P_":1121,"more":1526,"ok":816,"cost":1455,"less":419,"rebal":260}`).
- `git status --short` shows only `netlify-deploy/insights-measures.js` changed.

## Wave 2

All four slices start after Slice 1.1 is committed, run in parallel, and own disjoint files. Each new test file is exactly the text given (LF line endings), uses only Node's built-in runner, sets `process.env.TZ = "America/New_York";` as its first line, and holds only made-up names and ids. None of them edits another file. If a test fails, the module is wrong, not the test: report it to the manager; do not change the module or the test values.

### Slice 2.1: Capacity and Suggestion tests

**Files owned:** `tests/insights/capacity-suggestion.test.js` (new).

**Build:** create the file with exactly this content:

```js
process.env.TZ = "America/New_York";
/* Capacity and Suggestion, each tested alone and through computeIns.
   Hand-made data: made-up Accounts and ids only, no real names, emails or tokens. */
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const M = require(path.join(__dirname, "..", "..", "netlify-deploy", "insights-measures.js"));

const DAY = 86400000;
const NOW = "2026-12-17T15:00:00.000Z";
const SINCE = "2026-11-17T15:00:00.000Z";
const now = Date.parse(NOW), since = Date.parse(SINCE);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + " is not " + b);
const LV = { under: 30, moreH: 2 };

const A = "c3000000-0000-4000-8000-000000000001";
const B = "c3000000-0000-4000-8000-000000000002";
const C = "c3000000-0000-4000-8000-000000000003";
const acc = (id, name) => ({ id, name, provider: "claude", team: "", monthly_cost: null, plan: "max", personal: false });
const tot = (a, o) => Object.assign({ a, w: 100, s: 0, x: 0, u: 0, act: 0, blk: 0, hs: 0, hw: 0 }, o || {});
const day = (a, d) => ({ a, d, w: 5, s: 0, x: 0, u: 0, act: 60, blk: 0 });
const weekly = (a, e, peak) => ({ a, k: "seven_day", l: "Weekly / all models", kind: "weekly", e, mins: null, peak, f: e, la: e, n: 10, hit: null });
function history(o) {
  return {
    days: 30, now: NOW, previous: null,
    accounts: o.accounts,
    report: { since: SINCE, until: NOW, first_at: "2026-11-01T15:00:00.000Z", names: o.names || [], totals: o.totals || [], daily: o.daily || [],
      heat: [], surfaces: [], events: [], windows: o.windows || [] },
  };
}

test("trackedDays: full range, part of the range from the first day, a removed Account up to its last check, and none of it", () => {
  assert.strictEqual(M.trackedDays({ since, now, days: 30, first: undefined, removed: false, last: null }), 30);
  assert.strictEqual(M.trackedDays({ since, now, days: 30, first: since - 3 * DAY, removed: false, last: null }), 30);
  assert.strictEqual(M.trackedDays({ since, now, days: 30, first: now - 10 * DAY, removed: false, last: null }), 10);
  near(M.trackedDays({ since, now, days: 30, first: undefined, removed: true, last: since + 5 * DAY }), 5 + 5 / 1440);
  assert.strictEqual(M.trackedDays({ since, now, days: 30, first: undefined, removed: true, last: since - 2 * DAY }), 1 / 24);
  assert.strictEqual(M.trackedDays({ since, now, days: 30, first: undefined, removed: false, last: since - 2 * DAY }), 30);
});

test("capacity is 100 Weekly limit points for each 7 days tracked", () => {
  assert.strictEqual(M.capacity([]), 0);
  near(M.capacity([{ tracked: 7 }, { tracked: 3.5 }]), 150);
});

test("Capacity in computeIns: full range, part of the range, and an Account tracked for none of it", () => {
  const d = history({
    accounts: [acc(A, "Account Full"), acc(B, "Account Part"), acc(C, "Account None")],
    totals: [tot(A), tot(B)],
    daily: [day(A, "2026-11-17"), day(B, "2026-12-07"), day(B, "2026-12-09")],
  });
  const c = M.computeIns(d, "", LV, NOW);
  const full = c.rows.find((r) => r.a.id === A), part = c.rows.find((r) => r.a.id === B);
  assert.strictEqual(full.tracked, 30);
  /* first local day 2026-12-07 starts at 05:00 UTC in New York: 10 days and 10 hours before now */
  near(part.tracked, 10 + 10 / 24);
  assert.strictEqual(c.rows.some((r) => r.a.id === C), false);
  near(c.capacity, (30 + 10 + 10 / 24) / 7 * 100);
  near(c.capacity, M.capacity(c.rows));
});

test("weeklyUse: average and highest of the ended Limit windows, else the current peak", () => {
  const w = (endMs, peak) => ({ end: endMs, peak });
  assert.deepStrictEqual(M.weeklyUse([w(now - 7 * DAY, 40), w(now - 14 * DAY, 20), w(now + DAY, 90)], now), { avgWk: 30, maxWk: 40, cur: 90 });
  assert.deepStrictEqual(M.weeklyUse([w(now + DAY, 90), w(now + 8 * DAY, 5)], now), { avgWk: 90, maxWk: null, cur: 90 });
  assert.deepStrictEqual(M.weeklyUse([], now), { avgWk: null, maxWk: null, cur: null });
});

/* one Account's row: t is its totals row (blk and blkw in minutes, hw Weekly limit hits), tracked in days, avgWk in percent */
const row = (t, tracked, avgWk) => ({ t: Object.assign({ blk: 0, hw: 0 }, t), tracked, avgWk });

test("Suggestion: needs more by Blocked time", () => {
  assert.deepStrictEqual(M.suggestion(row({ blk: 240 }, 14, 90), LV, false), { sugg: "more", why: "Blocked 2h a week on average." });
});

test("Suggestion: needs more by a Weekly limit hit, even with no Blocked time over the level", () => {
  assert.deepStrictEqual(M.suggestion(row({ hw: 1 }, 14, 10), LV, false), { sugg: "more", why: "Blocked 0h a week on average and hit the weekly limit 1×." });
});

test("Suggestion: underused, right-sized, and underused withheld for an Account tracked under a week", () => {
  assert.deepStrictEqual(M.suggestion(row({}, 14, 20), LV, false), { sugg: "less", why: "Uses 20% of its weekly limit on average, under the 30% threshold." });
  assert.deepStrictEqual(M.suggestion(row({}, 14, 50), LV, false), { sugg: "ok", why: "Usage fits the plan." });
  assert.strictEqual(M.suggestion(row({}, 6.9, 20), LV, false).sugg, "ok");
  assert.strictEqual(M.suggestion(row({}, 7, 20), LV, false).sugg, "less");
  assert.strictEqual(M.suggestion(row({}, 14, null), LV, false).sugg, "ok");
});

test("Suggestion: changing the Blocked hours level", () => {
  const r = row({ blk: 240 }, 14, 50);
  assert.strictEqual(M.suggestion(r, { under: 30, moreH: 2 }, false).sugg, "more");
  assert.strictEqual(M.suggestion(r, { under: 30, moreH: 3 }, false).sugg, "ok");
  assert.strictEqual(M.suggestion(r, { under: 60, moreH: 3 }, false).sugg, "less");
  /* under a week tracked, Blocked minutes are not spread: 120 minutes in 3 days is 2 hours a week */
  assert.strictEqual(M.suggestion(row({ blk: 120 }, 3, 50), LV, false).sugg, "more");
});

test("Suggestion: changing the underused level", () => {
  const r = row({}, 14, 40);
  assert.strictEqual(M.suggestion(r, { under: 30, moreH: 2 }, false).sugg, "ok");
  assert.strictEqual(M.suggestion(r, { under: 40, moreH: 2 }, false).sugg, "ok");
  assert.deepStrictEqual(M.suggestion(r, { under: 50, moreH: 2 }, false), { sugg: "less", why: "Uses 40% of its weekly limit on average, under the 50% threshold." });
});

test("Suggestion: with Working hours, only Blocked time inside them counts", () => {
  assert.strictEqual(M.suggestion(row({ blk: 600, blkw: 0 }, 14, 50), LV, true).sugg, "ok");
  assert.deepStrictEqual(M.suggestion(row({ blk: 0, blkw: 240 }, 14, 50), LV, true), { sugg: "more", why: "Blocked 2h a week in working hours on average." });
  assert.strictEqual(M.suggestion(row({ blk: 0, blkw: 240 }, 14, 50), LV, false).sugg, "ok");
});

test("computeIns gives each row the Suggestion of its own row, and withholds underused under a week", () => {
  const d = history({
    accounts: [acc(A, "Account Low"), acc(B, "Account New")],
    totals: [tot(A, { w: 40 }), tot(B, { w: 10 })],
    daily: [day(A, "2026-11-17"), day(B, "2026-12-14")],
    windows: [weekly(A, "2026-12-10T15:00:00.000Z", 20), weekly(A, "2026-12-03T15:00:00.000Z", 20), weekly(B, "2026-12-20T15:00:00.000Z", 5)],
  });
  const c = M.computeIns(d, "", LV, NOW);
  const low = c.rows.find((r) => r.a.id === A), fresh = c.rows.find((r) => r.a.id === B);
  assert.strictEqual(low.sugg, "less");
  assert.ok(fresh.tracked < 7);
  assert.strictEqual(fresh.avgWk, 5);
  assert.strictEqual(fresh.sugg, "ok");
  for (const r of c.rows) assert.deepStrictEqual({ sugg: r.sugg, why: r.why }, M.suggestion(r, LV, c.hasW));
});
```

Why these numbers: the range is 30 days to 2026-12-17 15:00 UTC. A first local day of 2026-12-07 starts at 05:00 UTC in New York, 10 days and 10 hours before now. 240 Blocked minutes over 14 days is 120 minutes (2h) a week, equal to the level of 2 hours, and the rule is "at least". Under a week tracked, minutes are divided by 1, not spread (`Math.max(1, tracked / 7)`).

**Interfaces:** `trackedDays`, `capacity`, `weeklyUse`, `suggestion`, `computeIns` (see the table).

**Edge cases:** the boundaries tested are the ones in the code: `>=` for Blocked hours, `<` for the underused level, `>= 7` days for underused.

**Skills to read:** `verification-before-completion`.

**Done when:** `node --test tests/insights/capacity-suggestion.test.js` passes 11 of 11, and `node --test tests/insights/` passes with no failure.

### Slice 2.2: Model share, Model limit statistics, Codex out of model figures

**Files owned:** `tests/insights/model-figures.test.js` (new).

**Build:** create the file with exactly this content:

```js
process.env.TZ = "America/New_York";
/* Model share and the Model limit statistics, each tested alone and through computeIns; a Codex Account stays out of the model figures.
   Hand-made data: made-up Accounts and ids only, no real names, emails or tokens. */
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const M = require(path.join(__dirname, "..", "..", "netlify-deploy", "insights-measures.js"));

const DAY = 86400000, HOUR = 3600000;
const NOW = "2026-12-17T15:00:00.000Z";
const SINCE = "2026-11-17T15:00:00.000Z";
const now = Date.parse(NOW), since = Date.parse(SINCE);
const iso = (ms) => new Date(ms).toISOString();
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + " is not " + b);

const A = "d4000000-0000-4000-8000-000000000001";
const B = "d4000000-0000-4000-8000-000000000002";
const X = "d4000000-0000-4000-8000-000000000003";
const E1 = "2026-12-10T15:00:00.000Z", E2 = "2026-12-03T15:00:00.000Z";
/* a Limit window as computeIns holds it: the report row plus end in ms */
const win = (a, k, kind, e, peak, hit) => ({ a, k, l: k, kind, e, end: Date.parse(e), mins: null, peak, f: e, la: e, n: 10, hit: hit || null });
const weekly = (a, e, peak) => win(a, "seven_day", "weekly", e, peak);
const fable = (a, e, peak) => Object.assign(win(a, "model:fable", "model", e, peak), { l: "Fable" });
const cap = (a, e, peak, hit) => win(a, "scoped:Fable", "other", e, peak, hit);

test("Model share for one Account", () => {
  assert.deepStrictEqual(M.modelShare([weekly(A, E1, 80), fable(A, E1, 20)]), { m: 20, all: 80, pct: 25 });
  /* the model's points never count above the Weekly limit window's peak */
  assert.deepStrictEqual(M.modelShare([weekly(A, E1, 80), fable(A, E1, 95)]), { m: 80, all: 80, pct: 100 });
});

test("Model share for several Accounts, and picked for one", () => {
  const ws = [weekly(A, E1, 80), fable(A, E1, 20), weekly(B, E1, 40), fable(B, E1, 30)];
  const s = M.modelShare(ws);
  assert.strictEqual(s.m, 50);
  assert.strictEqual(s.all, 120);
  near(s.pct, 50 / 120 * 100);
  assert.deepStrictEqual(M.modelShare(ws, (w) => w.a === B), { m: 30, all: 40, pct: 75 });
});

test("Model share leaves out a model Limit window with no matching Weekly limit window", () => {
  /* same end but another Account, or same Account but another end: neither matches */
  assert.strictEqual(M.modelShare([fable(A, E1, 20), weekly(B, E1, 80)]), null);
  assert.strictEqual(M.modelShare([fable(A, E1, 20), weekly(A, E2, 80)]), null);
  assert.deepStrictEqual(M.modelShare([weekly(A, E1, 80), fable(A, E1, 20), fable(A, E2, 50)]), { m: 20, all: 80, pct: 25 });
  /* a Weekly limit window at 0% counts as no match */
  assert.strictEqual(M.modelShare([weekly(A, E1, 0), fable(A, E1, 0)]), null);
});

test("Model limit statistics: average, peak, hits inside the range, time at 100%", () => {
  const ws = [
    cap(A, E2, 100, iso(Date.parse(E2) - DAY)),
    cap(A, E1, 60),
    /* still running: counts for peak, hits and time at 100% up to now, not for the average */
    cap(A, iso(now + 2 * DAY), 100, iso(now - 2 * HOUR)),
    /* reached 100% before the range started: not a hit in the range, but its time at 100% still counts */
    cap(A, iso(since + DAY), 100, iso(since - DAY)),
  ];
  const s = M.modelLimitStats(ws, "fable", now, since);
  near(s.avg, (100 + 60 + 100) / 3);
  assert.strictEqual(s.peak, 100);
  assert.strictEqual(s.hits, 2);
  near(s.atCap, 1440 + 120 + 2880);
});

test("Model limit statistics: null with no Model limit window, matched by key not label, and picked per Account", () => {
  assert.strictEqual(M.modelLimitStats([weekly(A, E1, 100), fable(A, E1, 40)], "fable", now, since), null);
  const ws = [Object.assign(cap(A, E1, 70), { l: "Weekly limit: Fable (renamed)" }), cap(B, E1, 30), win(A, "seven_day_opus", "other", E1, 99)];
  assert.deepStrictEqual(M.modelLimitStats(ws, "fable", now, since), { avg: 50, peak: 70, hits: 0, atCap: 0 });
  assert.deepStrictEqual(M.modelLimitStats(ws, "fable", now, since, (w) => w.a === B), { avg: 30, peak: 30, hits: 0, atCap: 0 });
  assert.strictEqual(M.modelId("model:Fable"), "fable");
  assert.strictEqual(M.isModelLimitOf(win(A, "seven_day_fable", "other", E1, 1), "fable"), true);
  assert.strictEqual(M.isModelLimitOf(win(A, "limit:weekly_other:Fable", "other", E1, 1), "fable"), false);
});

function history() {
  const acc = (id, name, provider) => ({ id, name, provider, team: "", monthly_cost: null, plan: "max", personal: false });
  return {
    days: 30, now: NOW, previous: null,
    accounts: [acc(A, "Account One", "claude"), acc(B, "Account Two", "claude"), acc(X, "Account Codex", "codex")],
    report: {
      since: SINCE, until: NOW, first_at: "2026-11-01T15:00:00.000Z",
      names: [], daily: [], heat: [], surfaces: [], events: [],
      totals: [A, B, X].map((a) => ({ a, w: a === X ? 300 : 100, s: 0, x: 0, u: 0, act: 0, blk: 0, hs: 0, hw: 0 })),
      windows: [weekly(A, E1, 80), fable(A, E1, 20), cap(A, E1, 100, iso(Date.parse(E1) - DAY)), weekly(B, E1, 40), fable(B, E1, 30),
        weekly(X, E1, 90), win(X, "codex:secondary", "other", E1, 100, iso(Date.parse(E1) - DAY))],
    },
  };
}

test("computeIns: Model share and Model limit statistics overall and per Account come from the named definitions", () => {
  const c = M.computeIns(history(), "", { under: 30, moreH: 2 }, NOW);
  assert.strictEqual(c.models.length, 1);
  const m = c.models[0];
  assert.strictEqual(m.name, "Fable");
  assert.deepStrictEqual(m.share, M.modelShare(c.wins, (w) => M.modelId(w.k) === "fable"));
  assert.deepStrictEqual(m.cap, M.modelLimitStats(c.wins, "fable", c.now, since));
  assert.deepStrictEqual(m.cap, { avg: 100, peak: 100, hits: 1, atCap: 1440 });
  assert.deepStrictEqual(m.per.map((p) => p.r.a.id).sort(), [A, B].sort());
  assert.deepStrictEqual(c.rows.find((r) => r.a.id === A).ms, { m: 20, all: 80, pct: 25 });
});

test("a Codex Account in view does not appear in the model figures", () => {
  const c = M.computeIns(history(), "", { under: 30, moreH: 2 }, NOW);
  const m = c.models[0];
  assert.ok(c.rows.some((r) => r.a.id === X), "the Codex Account is in view");
  assert.strictEqual(m.per.some((p) => p.r.a.id === X), false);
  assert.strictEqual(m.share.all, 120, "the Codex Weekly limit points are not in the Model share");
  assert.strictEqual(c.rows.find((r) => r.a.id === X).ms, null);
  const onlyCodex = M.computeIns(history(), "id:" + X, { under: 30, moreH: 2 }, NOW);
  assert.deepStrictEqual(onlyCodex.models, []);
});
```

Why these numbers: one **Account** at 20 of 80 points is 25%; two at 20 of 80 and 30 of 40 give 50 of 120. For the **Model limit** statistics: the windows ending 2026-12-03, 2026-12-10 and one day after `since` have ended (average of 100, 60, 100); the running window's hit 2 hours ago and the 2026-12-03 window's hit a day before its end are inside the range (2 hits); time at 100% is 1440 + 120 + 2880 minutes, the last from a hit before the range started (Decision 11).

**Interfaces:** `modelShare`, `modelLimitStats`, `modelId`, `isModelLimitOf`, `computeIns`.

**Edge cases:** a model window matches a **Weekly limit** window only with the same **Account** and the exact same `e` string. The Codex test uses only data the function writes (Decision 12).

**Skills to read:** `verification-before-completion`.

**Done when:** `node --test tests/insights/model-figures.test.js` passes 7 of 7, and `node --test tests/insights/` passes with no failure.

### Slice 2.3: cost, unused spend, trends and the rebalance finding

**Files owned:** `tests/insights/costs-trends.test.js` (new).

**Build:** create the file with exactly this content:

```js
process.env.TZ = "America/New_York";
/* cost, unused spend, trends and the rebalance finding, each tested alone and through computeIns.
   Hand-made data: made-up Accounts, ids and prices only, no real names, emails or tokens. */
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const M = require(path.join(__dirname, "..", "..", "netlify-deploy", "insights-measures.js"));

const DAY = 86400000;
const NOW = "2026-12-17T15:00:00.000Z";
const SINCE28 = "2026-11-19T15:00:00.000Z";
const now = Date.parse(NOW);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + " is not " + b);
const LV = { under: 30, moreH: 2 };

const A = "e5000000-0000-4000-8000-000000000001";
const B = "e5000000-0000-4000-8000-000000000002";
const C = "e5000000-0000-4000-8000-000000000003";
const D = "e5000000-0000-4000-8000-000000000004";
const acc = (id, name, provider, cost) => ({ id, name, provider, team: "", monthly_cost: cost, plan: "max", personal: false });
const tot = (a, w, u) => ({ a, w, s: 0, x: 0, u: u || 0, act: 0, blk: 0, hs: 0, hw: 0 });
/* 28 days, so each Account tracked for the whole range has a Capacity of 400 */
function history(accounts, totals) {
  return {
    days: 28, now: NOW, previous: null, accounts,
    report: { since: SINCE28, until: NOW, first_at: "2026-10-01T15:00:00.000Z", names: [], totals, daily: [], heat: [], surfaces: [], events: [], windows: [] },
  };
}

test("periodCost, costPerWeekUsed, subscriptionCost and totalCost", () => {
  near(M.periodCost(200, 30.44), 200);
  assert.strictEqual(M.periodCost(null, 30), null);
  assert.strictEqual(M.periodCost(0, 30), 0, "a price of 0 is still a price");
  assert.strictEqual(M.costPerWeekUsed(100, 50), 200);
  assert.strictEqual(M.costPerWeekUsed(100, 0), null);
  assert.strictEqual(M.costPerWeekUsed(null, 50), null);
  assert.strictEqual(M.subscriptionCost([{ periodCost: null }]), null);
  assert.strictEqual(M.subscriptionCost([{ periodCost: 10 }, { periodCost: null }, { periodCost: 5 }]), 15);
  assert.strictEqual(M.totalCost(null, 0), null);
  assert.strictEqual(M.totalCost(null, 12), 12);
  assert.strictEqual(M.totalCost(30, 0), 30);
  assert.strictEqual(M.totalCost(30, 12), 42);
});

test("unusedSpend: the priced Capacity nobody used, per provider", () => {
  assert.strictEqual(M.unusedSpend([]), null);
  assert.strictEqual(M.unusedSpend([{ sub: null, costCap: 0, costUsed: 0 }]), null);
  assert.strictEqual(M.unusedSpend([{ sub: 100, costCap: 400, costUsed: 100 }, { sub: 20, costCap: 400, costUsed: 500 }]), 75);
});

test("cost and unused spend with prices on some Accounts and not others", () => {
  const d = history(
    [acc(A, "Account Priced", "claude", 200), acc(B, "Account Unpriced", "claude", null), acc(C, "Account Codex Priced", "codex", 20)],
    [tot(A, 100), tot(B, 400, 12), tot(C, 400)]);
  const c = M.computeIns(d, "", LV, NOW);
  const r = (id) => c.rows.find((x) => x.a.id === id);
  const pA = 200 * 28 / 30.44, pC = 20 * 28 / 30.44;
  near(r(A).periodCost, pA);
  assert.strictEqual(r(B).periodCost, null);
  assert.strictEqual(r(B).costPerWeekUsed, null);
  near(r(A).costPerWeekUsed, pA / 1);
  near(c.sub, pA + pC);
  near(c.cost, pA + pC + 12);
  const claude = c.byProv.find((b) => b.p === "claude"), codex = c.byProv.find((b) => b.p === "codex");
  near(claude.capacity, 800);
  near(claude.costCap, 400);
  assert.strictEqual(claude.costUsed, 100, "the unpriced Account's points do not count against the priced Capacity");
  near(codex.costCap, 400);
  /* Claude: 3/4 of the priced Capacity unused; Codex: used past its Capacity, so nothing unused */
  near(c.unused, pA * 0.75);
  near(c.unused, M.unusedSpend(c.byProv));
});

test("no prices: no subscription cost and no unused spend; usage credits alone still make a cost", () => {
  const none = M.computeIns(history([acc(A, "Account One", "claude", null)], [tot(A, 100)]), "", LV, NOW);
  assert.strictEqual(none.sub, null);
  assert.strictEqual(none.unused, null);
  assert.strictEqual(none.cost, null);
  const credits = M.computeIns(history([acc(A, "Account One", "claude", null)], [tot(A, 100, 12)]), "", LV, NOW);
  assert.strictEqual(credits.cost, 12);
  assert.strictEqual(credits.unused, null);
});

test("trends: compared only when tracking ran for the whole previous period", () => {
  const since = "2026-11-17T15:00:00.000Z", sinceMs = Date.parse(since);
  const rep = (firstMs) => ({ since, first_at: firstMs == null ? null : new Date(firstMs).toISOString() });
  const edge = sinceMs - 30 * DAY + DAY;
  assert.strictEqual(M.trendsComparable(rep(edge), {}, 30), true);
  assert.strictEqual(M.trendsComparable(rep(edge + 1), {}, 30), false);
  assert.strictEqual(M.trendsComparable(rep(edge), null, 30), false);
  assert.strictEqual(M.trendsComparable(rep(null), {}, 30), false);
});

test("trends: the previous period's figures", () => {
  assert.strictEqual(M.trends(null, false), null);
  const ptot = [{ w: 10, blk: 60, blkw: 30, act: 5, hs: 1, hw: 2 }, { w: 5, blk: 0, act: 1, hs: 0, hw: 0 }];
  assert.deepStrictEqual(M.trends(ptot, true), { W: 15, BLK: 60, BLKW: 30, ACT: 6, HW: 2, HITS: 3 });
  assert.deepStrictEqual(M.trends(ptot, false), { W: 15, BLK: 60, BLKW: 60, ACT: 6, HW: 2, HITS: 3 });
});

test("trends in computeIns: shown with a fully tracked previous period, per provider too", () => {
  const d = history([acc(A, "Account One", "claude", null), acc(C, "Account Codex", "codex", null)], [tot(A, 100), tot(C, 50)]);
  d.previous = { names: [], totals: [tot(A, 40), tot(C, 70)] };
  const c = M.computeIns(d, "", LV, NOW);
  assert.deepStrictEqual(c.P_, { W: 110, BLK: 0, BLKW: 0, ACT: 0, HW: 0, HITS: 0 });
  assert.deepStrictEqual(c.byProv.map((b) => [b.p, b.PW]), [["claude", 40], ["codex", 70]]);
  d.report.first_at = "2026-12-01T15:00:00.000Z";
  const late = M.computeIns(d, "", LV, NOW);
  assert.strictEqual(late.P_, null);
  assert.deepStrictEqual(late.byProv.map((b) => b.PW), [null, null]);
});

test("rebalance finding: Blocked minutes paired with a same-provider Account under the level that same week", () => {
  const E = "2026-12-10T15:00:00.000Z", end = Date.parse(E);
  const accs = M.insAccounts({ report: { names: [{ a: D, n: "Account Removed", pr: "claude", last: null }] },
    accounts: [acc(A, "Account Busy", "claude", null), acc(B, "Account Quiet", "claude", null), acc(C, "Account Codex", "codex", null)] });
  const wk = (a, peak, e) => ({ a, k: "seven_day", kind: "weekly", e: e || E, end: Date.parse(e || E), peak });
  const ev = (a, startMs, min) => ({ a, start: new Date(startMs).toISOString(), min });
  const windows = [wk(B, 10), wk(C, 5), wk(D, 5), wk(A, 100)];
  const f = M.rebalanceFinding([ev(A, end - 2 * DAY, 120), ev(A, end - DAY, 30), ev(A, end + DAY, 500)], windows, accs, now, 30);
  assert.strictEqual(f.from, accs.get(A));
  assert.strictEqual(f.to, accs.get(B));
  assert.strictEqual(f.weekStart, end - 7 * DAY);
  assert.strictEqual(f.peak, 10);
  assert.strictEqual(f.min, 150);
  assert.strictEqual(M.rebalanceFinding([ev(A, end - DAY, 60)], [wk(B, 30)], accs, now, 30), null, "at the level is not under it");
  assert.strictEqual(M.rebalanceFinding([ev(A, end - DAY, 60)], [wk(B, 10)], accs, end - 1, 30), null, "the week has not ended");
  assert.strictEqual(M.rebalanceFinding([ev(A, end - DAY, 0)], [wk(B, 10)], accs, now, 30), null, "no Blocked minutes");
  assert.strictEqual(M.rebalanceFinding([ev(C, end - DAY, 60)], [wk(B, 10)], accs, now, 30), null, "another provider");
});
```

Why these numbers: over 28 days each fully tracked **Account** has a **Capacity** of 400. The priced Claude **Account** used 100 of its 400, so three quarters of its spend is unused; the unpriced Claude **Account**'s 400 points do not count against priced **Capacity**; the priced Codex **Account** used 400 of 400, so none of its spend is unused.

**Interfaces:** `periodCost`, `costPerWeekUsed`, `subscriptionCost`, `totalCost`, `unusedSpend`, `trendsComparable`, `trends`, `rebalanceFinding`, `insAccounts`, `computeIns`.

**Edge cases:** a monthly price of 0 is a price (`periodCost(0, 30)` is 0, not `null`). The rebalance finding never pairs with a removed **Account**, another provider, a window not yet ended, or a peak at the level.

**Skills to read:** `verification-before-completion`.

**Done when:** `node --test tests/insights/costs-trends.test.js` passes 8 of 8, and `node --test tests/insights/` passes with no failure.

### Slice 2.4: filters narrow every figure, empty data, README bullet

**Files owned:** `tests/insights/filters-empty.test.js` (new), `README.md` (one bullet).

**Build:**

1. Create `tests/insights/filters-empty.test.js` with exactly this content:

```js
process.env.TZ = "America/New_York";
/* The Team filter and the Account filter each narrow every figure, and empty report data says "no data".
   Hand-made data: made-up Accounts, Teams and ids only, no real names, emails or tokens. */
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const { toPlain } = require("./capture.js");
const M = require(path.join(__dirname, "..", "..", "netlify-deploy", "insights-measures.js"));

const NOW = "2026-12-17T15:00:00.000Z";
const SINCE = "2026-11-17T15:00:00.000Z";
const LV = { under: 30, moreH: 2 };
const E1 = "2026-12-10T15:00:00.000Z", E2 = "2026-12-03T15:00:00.000Z";

const A = "f6000000-0000-4000-8000-000000000001";
const B = "f6000000-0000-4000-8000-000000000002";
const C = "f6000000-0000-4000-8000-000000000003";
const D = "f6000000-0000-4000-8000-000000000004";
const IDS = [A, B, C, D];
const TEAM = { [A]: "Red", [B]: "Blue", [C]: "Red", [D]: "Blue" };
const PROV = { [A]: "claude", [B]: "claude", [C]: "codex", [D]: "claude" };
const COST = { [A]: 200, [B]: null, [C]: 20, [D]: 100 };

/* every kind of report row for each Account, with different numbers per Account, so any row that leaks through a filter changes a figure */
function history() {
  const n = (a) => IDS.indexOf(a) + 1;
  const win = (a, k, kind, e, peak, hit) => ({ a, k, l: k === "model:fable" ? "Fable" : k, kind, e, mins: kind === "session" ? 300 : null, peak, f: e, la: e, n: 10, hit: hit || null });
  const windows = [], daily = [], heat = [], surfaces = [], events = [];
  for (const a of IDS) {
    const i = n(a);
    windows.push(win(a, "seven_day", "weekly", E1, i === 4 ? 10 : 20 * i), win(a, "seven_day", "weekly", E2, 15 * i, i === 2 ? "2026-12-02T15:00:00.000Z" : null),
      win(a, "five_hour", "session", "2026-12-09T20:00:00.000Z", 100, "2026-12-09T18:00:00.000Z"));
    if (PROV[a] === "claude") windows.push(win(a, "model:fable", "model", E1, 5 * i), win(a, "scoped:Fable", "other", E1, 30 * i > 100 ? 100 : 30 * i, i === 4 ? "2026-12-09T15:00:00.000Z" : null));
    daily.push({ a, d: "2026-11-2" + i, w: 3 * i, s: i, x: 0, u: 0, act: 10 * i, blk: 7 * i, blkw: 2 * i });
    heat.push({ a, dow: i, h: i + 8, w: 2 * i });
    surfaces.push({ a, k: "surface:chat", l: "Chat", kind: "surface", p: 4 * i }, { a, k: i % 2 ? "codex:secondary" : "scoped:Opus", l: "x", kind: "other", p: 6 * i });
    events.push({ a, start: "2026-12-0" + (4 + i) + "T12:00:00.000Z", end: "2026-12-0" + (4 + i) + "T14:00:00.000Z", min: 30 * i, l: "Weekly / all models" });
  }
  return {
    days: 30, now: NOW,
    accounts: IDS.map((a) => ({ id: a, name: "Account " + n(a), provider: PROV[a], team: TEAM[a], monthly_cost: COST[a], plan: "max", personal: false })),
    previous: { names: IDS.map((a) => ({ a, n: "Account " + n(a), pr: PROV[a] })), totals: IDS.map((a) => ({ a, w: 11 * n(a), s: 0, x: 0, u: 0, act: n(a), blk: 9 * n(a), blkw: n(a), hs: 1, hw: n(a) % 2 })) },
    report: {
      since: SINCE, until: NOW, first_at: "2026-10-01T15:00:00.000Z", snapshots: 100, wh: { days: [1, 2, 3, 4, 5], from: 9, to: 18 },
      names: IDS.map((a) => ({ a, n: "Account " + n(a), pr: PROV[a], plan: "max", last: NOW })),
      totals: IDS.map((a) => ({ a, w: 50 * n(a), s: 4 * n(a), x: n(a), u: n(a) === 2 ? 9 : 0, act: 100 * n(a), blk: 70 * n(a), blkw: 20 * n(a), hs: n(a), hw: n(a) === 2 ? 1 : 0 })),
      daily, heat, surfaces, events, windows,
    },
  };
}

/* the same history with only the given Accounts in it */
function only(d, ids) {
  const k = (x) => ids.includes(x.a);
  const out = JSON.parse(JSON.stringify(d));
  out.accounts = out.accounts.filter((a) => ids.includes(a.id));
  for (const f of ["names", "totals", "daily", "heat", "surfaces", "events", "windows"]) out.report[f] = out.report[f].filter(k);
  out.previous.names = out.previous.names.filter(k);
  out.previous.totals = out.previous.totals.filter(k);
  return out;
}

/* every figure of the result, as plain JSON; R (the report as given) and accs (everyone, for the filter list) are not figures */
const FIGURES = ["rows", "W", "X", "U", "BLK", "BLKW", "hasW", "wh", "ACT", "HS", "HW", "capacity", "byProv", "cost", "sub", "unused", "P_", "dayKeys", "byDay", "grid", "surfaces", "other", "models", "events", "wins", "now", "days", "daily", "has5h", "th", "rebalance"];
const figures = (c) => Object.fromEntries(FIGURES.map((f) => [f, JSON.parse(JSON.stringify(toPlain(c[f])))]));

test("FIGURES lists every field but R and accs", () => {
  const c = M.computeIns(history(), "", LV, NOW);
  assert.deepStrictEqual(Object.keys(c).filter((f) => f !== "R" && f !== "accs"), FIGURES);
});

for (const [name, filter, ids] of [["the Team filter", "team:Red", [A, C]], ["the other Team", "team:Blue", [B, D]], ["the Account filter", "id:" + B, [B]], ["the Account filter on a Codex Account", "id:" + C, [C]]]) {
  test(name + " narrows every figure to its Accounts", () => {
    const all = figures(M.computeIns(history(), "", LV, NOW));
    const narrowed = figures(M.computeIns(history(), filter, LV, NOW));
    const alone = figures(M.computeIns(only(history(), ids), "", LV, NOW));
    for (const f of FIGURES) assert.deepStrictEqual(narrowed[f], alone[f], f);
    for (const f of ["rows", "W", "BLK", "BLKW", "ACT", "HS", "capacity", "byDay", "grid", "surfaces", "other", "events", "wins", "daily", "P_"]) {
      assert.notDeepStrictEqual(narrowed[f], all[f], f + " is narrowed");
    }
  });
}

test("the test history exercises the figures it narrows", () => {
  const c = M.computeIns(history(), "", LV, NOW);
  assert.ok(c.cost > 0 && c.unused > 0 && c.sub > 0, "cost and unused spend");
  assert.ok(c.models.length === 1 && c.models[0].share && c.models[0].cap, "models");
  assert.ok(c.rebalance, "rebalance finding");
  assert.ok(c.P_, "trends");
  assert.ok(c.rows.some((r) => r.sugg === "more") && c.rows.some((r) => r.sugg !== "more"), "Suggestions");
});

test("empty report data: figures that say no data", () => {
  const d = { days: 30, now: NOW, accounts: [], previous: null, report: { since: SINCE, until: NOW } };
  const c = M.computeIns(d, "", LV, NOW);
  assert.deepStrictEqual(c.rows, []);
  assert.deepStrictEqual(c.byProv, []);
  assert.strictEqual(c.capacity, 0, "the page shows a Capacity of 0 as n/a");
  for (const f of ["cost", "sub", "unused", "P_", "rebalance", "wh"]) assert.strictEqual(c[f], null, f);
  for (const f of ["models", "surfaces", "other", "events", "wins", "daily"]) assert.deepStrictEqual(c[f], [], f);
  assert.strictEqual(c.has5h, false);
  /* today these sums are 0, not "no data": pinned as they are; changing them is a figure change left for a later ticket */
  for (const f of ["W", "X", "U", "BLK", "BLKW", "ACT", "HS", "HW"]) assert.strictEqual(c[f], 0, f);
});

test("a filter with no Account in it: the same no-data figures", () => {
  const c = M.computeIns(history(), "id:f6000000-0000-4000-8000-0000000000ff", LV, NOW);
  assert.deepStrictEqual(c.rows, []);
  assert.deepStrictEqual(c.byProv, []);
  assert.strictEqual(c.capacity, 0);
  for (const f of ["cost", "sub", "unused", "rebalance"]) assert.strictEqual(c[f], null, f);
  assert.deepStrictEqual(c.models, []);
  /* trends: the previous period has no totals in view, so they compare against zeros; pinned as today */
  assert.deepStrictEqual(c.P_, { W: 0, BLK: 0, BLKW: 0, ACT: 0, HW: 0, HITS: 0 });
});
```

2. `README.md`, section "## Testing the Insights figures". Add one bullet directly after the bullet that begins "- `tests/insights/model-limit-keys.test.js` checks", exactly:

   ```
   - `tests/insights/capacity-suggestion.test.js`, `model-figures.test.js`, `costs-trends.test.js` and `filters-empty.test.js` call each named definition in `insights-measures.js` (**Capacity**, **Suggestion**, **Model share**, the **Model limit** statistics, cost, unused spend, trends, the rebalance finding) alone and through `computeIns`, and check that the **Team** and **Account** filters narrow every figure, each with its own small hand-made data.
   ```
   No other README change.

**Interfaces:** `computeIns`, and `toPlain` from `tests/insights/capture.js` (read only, not edited).

**Edge cases:** the empty-data tests pin today's zeros for `W`, `X`, `U`, `BLK`, `BLKW`, `ACT`, `HS`, `HW` and the zero trends (Decision 9). Do not change the assertions to `null`. The narrowing test compares every field but `R` and `accs`; "FIGURES lists every field but R and accs" fails first if the result ever gains a field.

**Skills to read:** `verification-before-completion`.

**Done when:** `node --test tests/insights/filters-empty.test.js` passes 8 of 8; `node --test tests/insights/` passes 53 of 53 once all four slices are in; `git diff fb3f82a -- README.md` shows exactly one added line.

## Risks and out of scope

- **The "no data" criterion is only partly met by today's figures** (Decision 9). The tests pin the zeros so that a later ticket changes them on purpose. Suggested follow-up: when no **Account** is in view, the sums (`W`, `BLK`, `HW` and the rest) say "no data", with the matching renderer change in `index.html`.
- **Time at 100% for a Model limit counts from a hit before the range** (Decision 11). Pinned; a possible follow-up.
- **Codex guard in the per-Account model list** cannot be shown with data the function writes (Decision 12). If the function ever stores a kind `model` window for a Codex **Account**, the overall **Model share** would count it.
- **Comments and the page-state test.** Any later comment that ends a sentence with "window." fails "the module reads no page state". Worth knowing for #9 to #12.
- **Parallel Wave 2.** The four test slices own disjoint files and only read the module. If Slice 1.1 lands with any difference from the given text, Wave 2 tests may fail; the fix is in the module, made by the manager or a new builder, never by editing a test value.
- **Carry-along into #9 to #12.** Those tickets now change named definitions instead of lines inside `computeIns`. Their own tests are theirs; this plan does not touch them.
- Out of scope: reshaping the result, any figure change, the duplicate **Model limit** fix (function half of #13), any edit to `index.html`, the edge function, the SQL, `sample.json`, `expected.json`, `capture.js`, `measures.test.js`, `model-limit-keys.test.js`.
