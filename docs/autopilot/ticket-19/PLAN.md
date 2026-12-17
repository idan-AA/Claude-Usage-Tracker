# Ticket #19: Insights measures move to their own file, proven unchanged

Approved: 2026-12-17, Defaulted (run-autopilot, non-interactive): owner started the run with "/run-autopilot" and "start #19 now from main"; every open decision takes the recommended option.

## Mission and goal

Ticket #19 (parent spec #13, the "Insights measures" half, the MOVE part only). The **Insights** figures (`computeIns` and the small helpers it needs) move out of the page's inline script into one plain script file in the publish folder, `netlify-deploy/insights-measures.js`. The page looks and behaves the same, every figure is the same for the same data, and a test under Node's built-in runner proves it against output captured from `main` before the move.

Not in this ticket: #20 (one named definition per glossary term, case tests) and #21 (matching a model to its **Model limit** by key). No figure changes value. The result object keeps exactly its 29 fields. Renderers and CSV exports are not edited.

This is deliberately mechanical: tickets #10, #11 and #12 edit `computeIns` and the renderers on their own branches, so this move will be redone on top of them later. Moved code keeps its order and wording; only the lines that read page state change (6 lines in total, listed in Slice 2.1).

Size: about half a day of building. There is no more valuable work inside this ticket's scope, so the plan is small on purpose.

Feasibility was checked by the planner in a scratch folder: a mechanical move built from `main` passes the move check below, and the `node:vm` capture of the page code and the moved module give byte-identical serialized output for three filters. `node --test <dir>` on Node v26.13.1 runs only `*.test.js` files in the folder (so `capture.js` is not run as a test), and a runtime `process.env.TZ` assignment is honoured.

## Done test

All of these pass on the branch:

1. `node --test tests/insights/` passes (run from the worktree root).
2. `node --check netlify-deploy/insights-measures.js` passes.
3. The page's inline script parses (command in Slice 2.1, Done when).
4. The move check prints `MOVE OK` (script in Slice 2.1).
5. `git diff --numstat main -- netlify-deploy/index.html` prints `4	147	netlify-deploy/index.html`.
6. `git diff --name-only main` lists only: `docs/autopilot/ticket-19/PLAN.md`, `docs/autopilot/ticket-19/STATE.md`, `netlify-deploy/index.html`, `netlify-deploy/insights-measures.js`, `README.md`, `tests/insights/sample.json`, `tests/insights/capture.js`, `tests/insights/expected.json`, `tests/insights/measures.test.js`.
7. No added line contains an en dash or em dash: `git diff main -- . | node -e "const t=require('fs').readFileSync(0,'utf8');const b=t.split('\n').filter(l=>l.startsWith('+')&&/[\u2013\u2014]/.test(l));console.log(b.length);b.forEach(l=>console.log(l))"` prints `0`. (Checked: none of the moved lines contain one; the only dash in that area of the page is in `money()`, which does not move.)
8. In added prose (README, comments, test names) "session" is used only for the **Session limit**. Moved code keeps its existing identifiers (`sessions`, `avgSess`) verbatim.
9. `git log main..HEAD --oneline -- tests/insights/expected.json` shows `expected.json` was first committed in a commit that does not touch `netlify-deploy/` (capture before move).
10. Browser check (Slice 2.1): page served from the publish folder loads with no new console error, `insights-measures.js` returns 200, `typeof InsightsMeasures.computeIns === "function"`, and `InsightsMeasures.computeIns` runs on the sample in the browser and returns the 29 fields.

Not verified in this run (no signed-in key): **Insights** and its CSV exports against real data, and the **Team** and **Account** filters on real data. Listed for the owner's hand check.

## Decisions

| # | Question | Options (recommended first) | Who decides | Sign-off |
|---|---|---|---|---|
| 1 | Is this a move only, with no figure changing value and the result keeping its fields? | A: yes, move only; renderers and CSV exports untouched. B: reshape while moving | Spec #13 | Signed in grilling (spec #13) |
| 2 | Build step or dependency? | A: none; plain script, drag-and-drop deploy of the publish folder still works. B: bundler | Spec #13 | Signed in grilling (spec #13) |
| 3 | Where do the figures run? | A: page side, so the **Team** and **Account** filters stay instant. B: in the function or database | Spec #13 | Signed in grilling (spec #13) |
| 4 | Test runner | A: Node's built-in runner (`node:test`, `node:assert`), no dependencies. B: a test framework | Spec #13 | Signed in grilling (spec #13) |
| 5 | Sample data | A: hand-made, made-up names ("Account A", team "Design"), fake ids, no emails or tokens. B: anonymised real data | Spec #13 | Signed in grilling (spec #13) |
| 6 | File name and place | A: `netlify-deploy/insights-measures.js`, next to `index.html`, loaded with a relative `src`. B: `netlify-deploy/js/insights.js` | Manager (settled design) | Defaulted (run-autopilot, non-interactive) |
| 7 | How the file exposes itself | A: classic script wrapped in an IIFE; browser gets `globalThis.InsightsMeasures`, Node gets `module.exports`; exports `computeIns`, `insAccounts`, `inFilter`. B: ES module (`type="module"`), which Node would not `require` without a package.json or `.mjs` | Manager (settled design) | Defaulted (run-autopilot, non-interactive) |
| 8 | Helpers the figures use (`SURF_ORDER`, `sum`, `avg`, `r1`, `hrs`, `localKey`) | A: the module gets private copies; the page keeps its own definitions unchanged, so renderer code stays byte-identical and the redo over #10 to #12 is cheapest. `SURF_ORDER` and `localKey` become unused on the page; they stay. B: delete those two now-unused page lines. C: the page reads helpers from the module | Manager (settled design) | Defaulted (run-autopilot, non-interactive) |
| 9 | Argument lists | A: `computeIns(d, filter, th, at)`, `inFilter(acc, filter)`, `insAccounts(d)`. `d` is the history response (it carries the report, previous report, **Accounts** and range days, which covers the spec's "report data, **Accounts**, range"). B: unpack `d` into separate arguments (more body edits) | Manager (settled design) | Defaulted (run-autopilot, non-interactive) |
| 10 | Which "now" the page passes | A: `d.now`, the server time in the history response, exactly what the page uses today. B: the browser clock | Manager (settled design) | Defaulted (run-autopilot, non-interactive) |
| 11 | Where tests live | A: `tests/insights/` at the repo root, outside the publish folder, so nothing test-related is deployed. B: inside `netlify-deploy/` | Manager (settled design) | Defaulted (run-autopilot, non-interactive) |
| 12 | Time zone in tests | A: fixed `America/New_York` set at the top of `capture.js` and `measures.test.js`, before any Date use, because the figures use local days. B: UTC | Manager (settled design) | Defaulted (run-autopilot, non-interactive) |
| 13 | How the "before" output is captured | A: `capture.js --page <file>` loads main's original inline Insights code into `node:vm` with a stub `state`, captured before the module exists and committed in its own commit. B: hand-written expected values | Manager (settled design) | Defaulted (run-autopilot, non-interactive) |
| 14 | package.json | A: none; run with `node --test tests/insights/`. B: add one for an `npm test` script | Manager (settled design) | Defaulted (run-autopilot, non-interactive) |
| 15 | When re-capturing `expected.json` is allowed | A: only in a ticket that intentionally changes a figure, with the change explained in its PR; never to make a failing move or refactor pass. B: freely | Manager (settled design) | Defaulted (run-autopilot, non-interactive) |
| 16 | How moved lines sit in the IIFE | A: not re-indented (column 0 as today), so a line-by-line check against main is exact. B: indent by two spaces | Planner recommends | Defaulted (run-autopilot, non-interactive) |
| 17 | `"use strict"` in the module | A: no, the page script has none and the move must not change behaviour. B: add it | Planner recommends | Defaulted (run-autopilot, non-interactive) |
| 18 | Serialized form for comparing results | A: Maps as `{"__map": [[k, v], ...]}`, non-finite numbers as `"Infinity"`, `"-Infinity"`, `"NaN"`, `undefined` kept as `{"__undef": true}`, key order as produced, compared after a JSON round trip (so `-0` and `0` compare equal), written with `JSON.stringify(x, null, 1)`. B: drop undefined | Planner recommends | Defaulted (run-autopilot, non-interactive) |
| 19 | Where the README text goes | A: one new section at the end, "Testing the Insights figures", plus the publish folder sentence in Deploying step 3. #10 also appends a test section at the end; merging is "keep both". B: inside the Insights section, which #10, #11 and #12 all edit | Planner recommends | Defaulted (run-autopilot, non-interactive) |

## Wave 1

### Slice 1.1: capture the figures before the move

**Files owned:** `tests/insights/sample.json` (new), `tests/insights/capture.js` (new), `tests/insights/expected.json` (new, generated). Must not touch `netlify-deploy/` or any other file.

**Build:**

1. `tests/insights/sample.json`, hand-made, shaped exactly like the `history` action's response (`supabase/functions/claude-usage/index.ts`, `history()`, and the `claude_usage_report` SQL in `supabase/migrations/202612030001_schema.sql`). Top-level shape:
   ```
   { "histories": { "main": <history response> },
     "scenarios": [ { "name": "...", "history": "main", "filter": "...", "th": { "under": n, "moreH": n }, "report": { optional fields merged over report } } ] }
   ```
   A history response is `{ "days": 30, "tz": "America/New_York", "now": "2026-12-17T15:00:00.000Z", "version": 4, "report": {...}, "previous": {...}, "accounts": [...] }`.
   - `report`: `v: 3`, `since: "2026-11-17T15:00:00+00:00"` (exactly 30 days before `now`), `until` equal to `now` in the same `+00:00` form, `tz`, `first_at: "2026-08-01T00:00:00+00:00"` (early enough that trends are on), `snapshots` (a positive count), and arrays `names`, `totals`, `daily`, `heat`, `surfaces`, `events`, `windows`. Field names and types per row exactly as the SQL builds them: names `{a, n, pr, plan, last}`; totals `{a, w, s, x, u, act, blk, hs, hw}`; daily `{a, d: "YYYY-MM-DD", w, s, x, u, act, blk}`; heat `{a, dow: 1..7, h: 0..23, w, s}`; surfaces `{a, k, l, kind, p}`; events `{a, start, end, min, l}` (newest first); windows `{a, k, l, kind, e, mins, peak, f, la, n, hit}` ordered by `e`. Timestamps in Postgres JSON form (`"2026-12-12T15:00:00+00:00"`).
   - `previous`: a summary report (same top fields, `totals` and `names` filled, `daily`, `heat`, `surfaces`, `events`, `windows` all `null`), `since` 60 days before `now`, `until` equal to `report.since`.
   - `accounts`: `{id, name, provider, team, monthly_cost, plan, personal: false}`.
   - Accounts (ids like `"a1000000-0000-4000-8000-000000000001"`, names "Account A" to "Account E"):
     - A: Claude, team "Design", `monthly_cost: 200`, heavy: blocked often (totals `blk` large enough that blocked minutes per week reach 120 at default thresholds), one **Weekly limit** hit (`hw: 1`), **Session limit** windows (kind `session`, `mins: 300`) with `hit` set on some.
     - B: Claude, team "Design", no `monthly_cost` (null), light use: done weekly windows averaging under 30 so it is underused at default thresholds, tracked the whole range.
     - C: Claude, team "Research", `monthly_cost: 100`, middling (right-sized at default thresholds); its first `daily` row starts about 10 days into the range (tracked for part of the range).
     - D: Codex, team "Research", `monthly_cost: 20`, weekly and session windows (keys starting `codex:`), no `model` windows.
     - E: removed Claude account: present in `report.names` (with `last` about 12 days before `now`) and in `totals`, `daily`, `windows`, but NOT in `accounts`.
   - `windows`: for A, B, C weekly windows (kind `weekly`, `l: "Weekly / all models"`) ending on four past weekly resets plus one current one ending after `now`; kind `model` windows with `l: "Fable"` whose `e` equals the same account's weekly `e` (so **Model share** is found), plus one `model` window with no matching weekly window; kind `other` windows with `l: "Weekly / Fable"`, at least one with `hit` inside the range and done before `now`, and one current window with `hit` set (time at 100% runs to `now`).
   - `events`: at least one blocked stretch for A (`min > 0`) whose `start` falls inside a past weekly window of B where B's `peak` is under 30, so a rebalance is found; one event for D.
   - `surfaces`: kind `surface` rows with keys `surface:claude_code`, `surface:chat`, `surface:cowork`, one unknown product key (for example `surface:other_app`, sorts last), and one product whose total stays under 0.5 (dropped). Kind `other` rows with keys: `scoped:fable` labelled `Weekly / Fable` (excluded because it is the capped model's own limit), `seven_day_opus` labelled `Weekly / Opus` (kept), `limit:session:x` (excluded), `limit:weekly:y` (kept), `codex:secondary` for D (kept), and one key that matches no rule (for example `misc:z`, excluded).
   - `daily` rows spanning the range for each account (C starting later, E ending at its `last`), `heat` rows across several weekdays and hours.
   - `totals` with `u` (usage credits) on at least one account, and `x` on one.
   - `previous.totals` for A, B, C only (D has none, so its `pt` is undefined).
   - Scenarios, all with `history: "main"`:
     1. `all-default`: filter `""`, th `{under: 30, moreH: 2}`.
     2. `team-design`: filter `"team:Design"`, default th.
     3. `account-c`: filter `"id:<C's id>"`, default th.
     4. `removed-e`: filter `"id:<E's id>"`, default th (uses E's `lastSeen`).
     5. `all-changed-thresholds`: filter `""`, th `{under: 60, moreH: 6}` (both inside the page's clamps: under 0 to 100, moreH 0 to 168).
     6. `late-start`: filter `""`, default th, `report: { "first_at": "2026-11-25T09:00:00+00:00" }` (tracking began inside the range, so no trends).
2. `tests/insights/capture.js`, CommonJS, no dependencies. First line: `process.env.TZ = "America/New_York";`. Exports (Slice 2.1 depends on these names and behaviours):
   - `loadSample()`: reads and parses `sample.json` next to the file (`path.join(__dirname, "sample.json")`).
   - `scenarioInput(sample, scenario)`: a fresh deep copy (`JSON.parse(JSON.stringify(...))`) of `sample.histories[scenario.history]`, with `scenario.report` fields (if any) assigned over `report`.
   - `runPage(pagePath, sample)`: reads the page file, splits lines on `/\r?\n/`, takes the lines from the first line starting with `const INS = {` through the first line equal to `}` after the line `function computeIns(d) {`; throws a clear error if either marker is missing. Runs that text plus `\n;globalThis.__h = { INS, computeIns };` with `vm.runInContext` in a context created as `vm.createContext({ state: { prefs: {} } })`. For each scenario: sets `ctx.__h.INS.filter = scenario.filter`, sets `ctx.state.prefs = { ins_under: scenario.th.under, ins_more_h: scenario.th.moreH }`, calls `ctx.__h.computeIns(scenarioInput(...))`. Returns `{ [scenario.name]: result }` in scenario order.
   - `runModule(sample)`: `require(path.join(__dirname, "..", "..", "netlify-deploy", "insights-measures.js"))`, calls `computeIns(input, scenario.filter, scenario.th, input.now)` per scenario. If the file does not exist, throws `insights-measures.js not found: use --page <index.html>`.
   - `toPlain(v)`: recursive. `undefined` becomes `{"__undef": true}`; a number that is not finite becomes `String(v)`; a Map (detect with `Object.prototype.toString.call(v) === "[object Map]"`, NOT `instanceof`, because page results come from another realm) becomes `{"__map": [[toPlain(k), toPlain(v)], ...]}` in insertion order; arrays (`Array.isArray`) map element by element; other objects copy own keys in `Object.keys` order; strings, booleans, null pass through. Shared references are simply copied (the result has none that are circular).
   - `build(results)`: `{ "fields": Object.keys(<first result>), "scenarios": { name: toPlain(result) } }`.
   - CLI, only when `require.main === module`: `node tests/insights/capture.js [--page <index.html>] [--out <file>]`. With `--page` it uses `runPage`, without it `runModule`. Default output `tests/insights/expected.json` (`path.join(__dirname, "expected.json")`). Writes `JSON.stringify(build(results), null, 1) + "\n"`. Then prints one line per scenario to stdout: `name | rows N | more N less N ok N | rebalance yes/no | trends yes/no | models N (share yes/no, cap hits N) | other N | products k1,k2,...`.
   - A comment at the top in plain words: what the file is for, the two modes, and that re-capturing is legitimate only in a ticket that intentionally changes a figure.
3. Capture `expected.json` from main's page (read-only git):
   ```
   git show main:netlify-deploy/index.html > "<scratchpad>/main-index.html"
   node tests/insights/capture.js --page "<scratchpad>/main-index.html"
   ```

**Interfaces:** Slice 2.1's test requires `./capture.js` and uses `loadSample`, `runModule`, `toPlain`, and reads `expected.json` (`{fields, scenarios}`).

**Edge cases:**
- The vm context is a separate realm: never use `instanceof Map` or `instanceof Array` in `toPlain`.
- The extracted page code references `esc`, `$`, `isAdmin` only inside functions that are never called by `computeIns`; do not stub them. Only `state` is needed.
- `expected.json` must not contain anything from real data. Re-read the sample for emails, real names, tokens or keys before committing.
- Determinism: running the capture twice must produce identical files.
- Do not write `expected.json` from the module in this slice; the module does not exist yet.

**Skills to read:** none needed beyond this plan. (`debugging-discipline` if the vm run throws.)

**Done when:**
- `node tests/insights/capture.js --page "<scratchpad>/main-index.html"` writes `tests/insights/expected.json`, and running it again produces a byte-identical file (`git diff --no-index` or a hash compare shows no change).
- `node -e "const e=require('./tests/insights/expected.json');console.log(e.fields.length, Object.keys(e.scenarios).join(','))"` prints `29 all-default,team-design,account-c,removed-e,all-changed-thresholds,late-start`.
- The printed summary shows: `all-default` has at least one each of more, less and ok, rebalance yes, trends yes, models 1 with share yes and cap hits at least 1, other at least 4, products starting `claude_code,chat,cowork` then the unknown one; `late-start` shows trends no; `all-changed-thresholds` differs from `all-default` in its more/less/ok counts; `team-design` has rows 2; `account-c` and `removed-e` have rows 1.
- `node tests/insights/capture.js` (no flag) fails with the "not found" message (module not built yet).
- `git status --short` shows only the three files under `tests/insights/` (plus the docs files).
- The manager commits these three files on their own before Wave 2.

## Wave 2

### Slice 2.1: the move, the test, the README

**Files owned:** `netlify-deploy/insights-measures.js` (new), `netlify-deploy/index.html` (only the script tag and the three Insights compute definitions), `tests/insights/measures.test.js` (new), `README.md`. Must not edit `tests/insights/sample.json`, `capture.js` or `expected.json`.

**Build:**

1. `netlify-deploy/insights-measures.js`, exactly this layout, LF line endings:
   ```
   /* Insights measures: the figures behind Insights, moved out of index.html unchanged.
      Loads as a plain script in the page (globalThis.InsightsMeasures) and under Node (module.exports).
      Reads no page state: the Team or Account filter, the thresholds and the current time are arguments.
      Tests: tests/insights (see README). */
   (function () {
   <moved helpers>
   (blank line)
   <moved filter block>
   (blank line)
   <moved computeIns>
   (blank line)
   const api = { computeIns, insAccounts, inFilter };
   if (typeof module === "object" && module && module.exports) module.exports = api;
   else globalThis.InsightsMeasures = api;
   })();
   ```
   - The header comment may be worded differently but must be plain words, no dashes of the en or em kind, and must stay above the `(function () {` line.
   - `<moved helpers>`: these six lines of `main`'s `index.html`, copied character for character, in this order, one after another: the line starting `const SURF_ORDER = `, `const sum = `, `const avg = `, `const r1 = `, `function hrs(`, `function localKey(`.
   - `<moved filter block>`: main's line `/* who is in the current filter */`, then `function insAccounts(d) {` through its closing `}`, then `function inFilter(acc) {` through its closing `}`, verbatim except these two lines:
     - `function inFilter(acc) {` becomes `function inFilter(acc, filter) {`
     - `  const f = INS.filter;` becomes `  const f = filter;`
   - `<moved computeIns>`: main's `function computeIns(d) {` through its closing `}` (the `return { R, accs, ... rebalance };` line then `}`), verbatim except:
     - `function computeIns(d) {` becomes `function computeIns(d, filter, th, at) {`
     - `  const keep = (id) => inFilter(accs.get(id));` becomes `  const keep = (id) => inFilter(accs.get(id), filter);`
     - `  const now = new Date(d.now).getTime(), since = new Date(R.since).getTime();` becomes `  const now = new Date(at).getTime(), since = new Date(R.since).getTime();`
     - `  const th = thresholds();` is deleted.
   - No re-indenting, no `"use strict"`, no renaming, no reformatting, no other edits.
2. `netlify-deploy/index.html`:
   - Insert one line `<script src="insights-measures.js"></script>` directly above the existing line `<script>` (currently line 375). Relative path, no `defer`, `async` or `type`.
   - Replace the 6-line `insAccounts` definition and the 7-line `inFilter` definition (keep the comment line `/* who is in the current filter */` above them) with exactly:
     ```
     function insAccounts(d) { return InsightsMeasures.insAccounts(d); }
     function inFilter(acc) { return InsightsMeasures.inFilter(acc, INS.filter); }
     ```
   - Replace the whole `function computeIns(d) { ... }` (134 lines) with exactly:
     ```
     function computeIns(d) { return InsightsMeasures.computeIns(d, INS.filter, thresholds(), d.now); }
     ```
   - Nothing else changes: `INS`, `DOW`, `SURF_ORDER`, `sum`, `avg`, `r1`, `money`, `hrs`, `dur`, `fmtDay`, `fmtWhen`, `weekStart`, `localKey`, `hbar`, `trend`, `TH_DEFAULT`, `thresholds`, every renderer, `renderIns`, the CSV export and its hourly line `inFilter(c.accs.get(x.a))` all stay byte-identical.
3. `tests/insights/measures.test.js`, CommonJS. First line `process.env.TZ = "America/New_York";`, then `require("node:test")`, `require("node:assert")`, `require("./capture.js")`, and `require("./expected.json")`. Tests:
   - For each scenario in `loadSample().scenarios`: `assert.deepStrictEqual(JSON.parse(JSON.stringify(toPlain(result))), expected.scenarios[name])`, one `test()` per scenario named after it.
   - The scenario names in `expected.scenarios` equal the sample's scenario names, in order.
   - `expected.fields` equals this literal list, and `Object.keys(result)` equals it for every scenario: `["R","accs","rows","W","X","U","BLK","ACT","HS","HW","capacity","cost","sub","unused","P_","dayKeys","byDay","grid","surfaces","other","models","events","wins","now","days","daily","has5h","th","rebalance"]`.
   - Identity relations the renderers rely on, for every scenario: each `models[i].per[j].r` is an element of `rows` (`rows.includes`); for each row whose `a.id` is in `accs`, `accs.get(r.a.id) === r.a`; when `rebalance` is set, `rebalance.from` and `rebalance.to` are values of `accs`.
   - Purity: computing a scenario twice gives equal serialized output, and the input object is unchanged afterwards (compare `JSON.stringify` before and after).
   - No page state: the module source, read as text, has no match for `/\b(document|localStorage|INS|state|thresholds)\b|window\.|Date\.now\(|new Date\(\)/`.
   - `inFilter`: `inFilter(acc, "")` is true, `inFilter(undefined, "team:Design")` is false, team and id filters match the sample's accounts as expected.
4. `README.md`:
   - Deploying step 3: change the last sentence to say the folder holds `index.html`, `insights-measures.js` (the **Insights** figures, loaded by the page) and `_headers` (security headers), and that all three must be deployed together.
   - Append at the end of the file a section `## Testing the Insights figures` covering, in plain words: the figures live in `netlify-deploy/insights-measures.js`; run `node --test tests/insights/` (Node 18 or newer, nothing to install); what the sample is (hand-made, made-up names, never real data); how `expected.json` was made (`git show main:netlify-deploy/index.html > <tmp file>` then `node tests/insights/capture.js --page <tmp file>`), and that `node tests/insights/capture.js` (no flag) writes it from the module; when re-capturing is legitimate (a ticket that intentionally changes a figure, with the changed figures explained in its PR) and when it is not (to make a failing move or refactor pass); that tests run in the New York time zone on purpose.
   - Use glossary terms; "session" only for the **Session limit**; no en or em dashes.

**Interfaces:** consumes Slice 1.1's `capture.js` exports and `expected.json`. Exposes `InsightsMeasures.computeIns(d, filter, th, at)`, `InsightsMeasures.insAccounts(d)`, `InsightsMeasures.inFilter(acc, filter)` to the page.

**Edge cases:**
- The IIFE is required, not optional: the page's inline script declares `const sum`, `const avg`, `const r1`, `const SURF_ORDER` at top level, and classic scripts share one global scope, so unwrapped copies would throw "Identifier has already been declared".
- The module script must load before the inline script runs, because `renderIns` and the CSV export call the wrappers. A plain synchronous `<script src>` above the inline one guarantees it.
- The CSP (`script-src 'self' 'unsafe-inline'`) already allows a same-origin file. Do not edit `_headers` or `netlify.toml`.
- `thresholds()` stays on the page and is called on every `computeIns`, as today, so changed thresholds under Costs & teams still apply at once.
- If `npm`, a `package.json`, or a test framework seems needed, stop: it is not.

**Skills to read:** `debugging-discipline` (moving code between files: run the syntax checks right after), `verification-before-completion`, `browser-verification` (for the browser check).

**Done when:**
- `node --test tests/insights/` passes, every scenario test listed.
- `node --check netlify-deploy/insights-measures.js` passes.
- Inline page script parses:
  ```
  node -e "const t=require('fs').readFileSync('netlify-deploy/index.html','utf8');require('fs').writeFileSync(process.argv[1],t.match(/<script>([\s\S]*?)<\/script>/)[1])" "<scratchpad>/inline.js" && node --check "<scratchpad>/inline.js"
  ```
- `git diff --numstat main -- netlify-deploy/index.html` prints `4	147	netlify-deploy/index.html`.
- Move check prints `MOVE OK` (save as `<scratchpad>/check-move.js`, then `git show main:netlify-deploy/index.html > "<scratchpad>/main-index.html"` and `node "<scratchpad>/check-move.js" "<scratchpad>/main-index.html" netlify-deploy/insights-measures.js`):
  ```js
  const fs = require("fs");
  const L = fs.readFileSync(process.argv[2], "utf8").split(/\r?\n/);
  const M = fs.readFileSync(process.argv[3], "utf8").split(/\r?\n/);
  const one = (pre) => L.find((l) => l.startsWith(pre));
  const upTo = (s) => { let k = s; while (L[k] !== "}") k++; return L.slice(s, k + 1); };
  const helpers = ["const SURF_ORDER = ", "const sum = ", "const avg = ", "const r1 = ", "function hrs(", "function localKey("].map(one);
  const c0 = L.indexOf("/* who is in the current filter */");
  const filt = [L[c0]].concat(upTo(c0 + 1), upTo(L.findIndex((l) => l.startsWith("function inFilter("))));
  const ci = upTo(L.indexOf("function computeIns(d) {"));
  const swap = { "function inFilter(acc) {": "function inFilter(acc, filter) {", "  const f = INS.filter;": "  const f = filter;",
    "function computeIns(d) {": "function computeIns(d, filter, th, at) {",
    "  const keep = (id) => inFilter(accs.get(id));": "  const keep = (id) => inFilter(accs.get(id), filter);",
    "  const now = new Date(d.now).getTime(), since = new Date(R.since).getTime();": "  const now = new Date(at).getTime(), since = new Date(R.since).getTime();",
    "  const th = thresholds();": null };
  let used = 0;
  const want = helpers.concat([""], filt, [""], ci).flatMap((l) => (l in swap) ? (used++, swap[l] === null ? [] : [swap[l]]) : [l]);
  const a = M.indexOf("(function () {"), b = M.indexOf("const api = { computeIns, insAccounts, inFilter };");
  const got = M.slice(a + 1, b - 1);
  if (used !== 6) { console.log("FAIL: expected 6 swapped lines in main, found " + used); process.exit(1); }
  for (let i = 0; i < Math.max(want.length, got.length); i++) if (want[i] !== got[i]) { console.log("FAIL at moved line " + (i + 1) + "\n want: " + want[i] + "\n got:  " + got[i]); process.exit(1); }
  console.log("MOVE OK: " + got.length + " lines match main with only the 6 planned line changes");
  ```
- Side by side: `node tests/insights/capture.js --out "<scratchpad>/module.json"` produces a file byte-identical to `tests/insights/expected.json`.
- Browser: serve the publish folder with Node's own `http` module (no packages), for example
  ```
  node -e "const h=require('http'),fs=require('fs'),p=require('path');const root=process.argv[1];h.createServer((q,r)=>{const f=p.join(root,decodeURIComponent(q.url.split('?')[0]).replace(/^\/+$/,'index.html'));fs.readFile(f,(e,b)=>{if(e){r.writeHead(404);return r.end()}r.writeHead(200,{'content-type':f.endsWith('.js')?'text/javascript':'text/html'});r.end(b)})}).listen(8719)" netlify-deploy
  ```
  (run in the background, stop it afterwards by its task id), open `http://localhost:8719/` in the isolated browser, and confirm: `insights-measures.js` returns 200; `typeof InsightsMeasures.computeIns === "function"` in the console; no console error that main served the same way does not also show; pasting the `main` history object from `sample.json` into the console and running `Object.keys(InsightsMeasures.computeIns(h, "", {under: 30, moreH: 2}, h.now)).length` gives 29. Figures against real data are left for the owner (see Risks).
- `git diff --name-only main` shows only the files in the Done test, item 6.
- No added line has an en or em dash (Done test, item 7).

## Risks and out of scope

- **Redo over #10, #11, #12.** Each of those branches edits `computeIns` (and #11 adds lines right after `insAccounts`; #10 adds code after `thresholds()` that may read `state.prefs` inside `computeIns`). When this move is redone on top of them, the six swapped lines still apply, but any new page-state read inside `computeIns` (for example working hours from `state.prefs`) must become another argument, the `swap` table in the move check grows by those lines, and `capture.js --page` may need extra stubs in its vm context. The capture-then-move order stays the same: capture from the merged page first, then move.
- **Late merge conflicts in README.** #10 also appends a test section at the end of README. Resolution is "keep both"; if #10 lands first, put this section under its "Running the tests" heading.
- **Dead lines on the page.** After the move, `SURF_ORDER` and `localKey` on the page are unused. Kept on purpose (decision 8) so the page diff stays at 4 added and 147 removed lines. A later ticket may delete them.
- **Deploy of only `index.html`.** If someone uploads `index.html` without `insights-measures.js`, **Insights** shows an error (the wrappers throw). The README Deploying step says all files deploy together; drag-and-drop of the folder does this.
- **Time zone sensitivity.** The figures use local days, so expected output is only valid in the fixed test zone. Both scripts set it before any Date use; a contributor who removes that line will see failures that are not real.
- **The browser check cannot use real data.** Same figures on real data, the **Team** and **Account** filters staying instant, and the five CSV exports matching the screen need a signed-in key. These go to the owner as a hand check after merge: open **Insights** for 30 days, switch to one **Team** and one **Account**, download each CSV, and compare with the live site before the deploy.
- Out of scope: #20 (named definitions per glossary term and their case tests), #21 (model matched to its **Model limit** by key), any figure change, renderer or CSV changes, the edge function, the database, `_headers`, `netlify.toml`.
