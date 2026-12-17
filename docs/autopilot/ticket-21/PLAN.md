# Ticket #21: Models matched to their Model limit by key, not label

Approved: 2026-12-17, Defaulted (run-autopilot, non-interactive): the owner started the run with "/run-autopilot: find the order and do it"; the manager approved the plan as written.

## Feasibility, read first

Matching by key CAN be done with the fields the page already receives. Every row in `report.windows` and `report.surfaces` already carries `k` (key), `l` (label) and `kind` (`supabase/migrations/202612030001_schema.sql`, lines 292 to 299). No change to the edge function, the SQL, or the stored history format is needed or allowed.

One fact the builder must know: the hand-made sample from #19 (`tests/insights/sample.json`) stores its model rows under the key `scoped:fable` (kind `model`), while the real edge function writes `model:fable` (`supabase/functions/claude-usage/index.ts` line 421: `"model:" + sl.toLowerCase()`). `sample.json` cannot be corrected without re-capturing `expected.json` (the key is copied into the `wins` field of the result), and re-capturing is forbidden here. So the rule for a model's identity must accept both forms: it takes the part of the key after the first `:`, ignoring case. This is Decision 4, and it was checked: the planner built the change below in a scratch copy and all 6 sample scenarios still equal `expected.json` exactly, and 18 of 18 tests pass with the new test file added. Against the current module, 5 of the 6 new tests fail, so they test the change.

No STOP item: no figure for the #19 sample changes.

## Mission and goal

Ticket #21 (parent spec #13). In **Insights**, a model is matched to its own **Model limit** by key instead of by display label, so a change to the wording of a **Limit**'s label in the edge function no longer empties the models part of **Insights**. The list of "other" **Limits** stops using label text to leave out a model's own **Model limit**. **Product** rows stay identified by their stored kind and key, read in one place.

Scope is ticket #21 only:

- Not #20: no restructuring of the module into named definitions per glossary term, and none of the broad case tests listed in spec #13.
- No change to the edge function, the SQL, the stored history format, `netlify-deploy/index.html`, `_headers`, `netlify.toml`, `tests/insights/sample.json`, `tests/insights/capture.js`, `tests/insights/expected.json`, or `tests/insights/measures.test.js`.
- The **Team** and **Account** filters stay instant: the figures stay in the page-side module. No build step, no dependency, no package.json.
- Edits to `netlify-deploy/insights-measures.js` are as few and as local as possible, because #19's move will be redone on top of #10, #11 and #12 (PRs #23, #15, #22) and this change must then be carried along. The planner checked: none of those three PRs touches the lines changed here (`modelNames`, `capStats`, `capLabels`, `realLimit`, the `models` block, the **Product** key line).

Size: about 2 hours of building and checking. There is no more valuable work inside this ticket's scope, so the plan is small on purpose: 1 wave, 1 slice.

## Done test

All of these pass on the branch, run from the worktree root:

1. `node --test tests/insights/` passes: 18 tests (the 12 from #19 plus 6 new), 0 failures.
2. `git diff --quiet 18c8fc0 -- tests/insights/expected.json tests/insights/sample.json tests/insights/capture.js tests/insights/measures.test.js` exits 0 (none of them changed; `expected.json` was NOT re-captured).
3. `node --check netlify-deploy/insights-measures.js` passes.
4. `git diff -U0 18c8fc0 -- netlify-deploy/insights-measures.js | grep "^@@"` prints exactly these 6 hunk headers (text after the second `@@` may follow):
   ```
   @@ -52 +52,6 @@
   @@ -62,2 +67,2 @@
   @@ -128 +132,0 @@
   @@ -130 +134 @@
   @@ -133,3 +137,3 @@
   @@ -137 +141 @@
   ```
5. `git diff --name-only 18c8fc0` lists only: `netlify-deploy/insights-measures.js`, `tests/insights/model-limit-keys.test.js`, `README.md`, `docs/autopilot/ticket-21/PLAN.md`, `docs/autopilot/ticket-21/STATE.md`.
6. No added line contains an en dash or em dash: `git diff 18c8fc0 -- . | node -e "const t=require('fs').readFileSync(0,'utf8');const b=t.split('\n').filter(l=>l.startsWith('+')&&/[\u2013\u2014]/.test(l));console.log(b.length);b.forEach(l=>console.log(l))"` prints `0`.
7. In added prose (comments, test names, README) "session" is not used except for the **Session limit**.
8. The PR body lists every changed line range of `netlify-deploy/insights-measures.js`, in old and new line numbers (the table in Slice 1.1, item 3), and says this change must be carried along when #19's move is redone on top of #10, #11 and #12.
9. Browser check (Slice 1.1, Done when): the models part of **Insights** checked in a real browser.

## Decisions

| # | Question | Options (recommended first) | Who decides | Sign-off |
|---|---|---|---|---|
| 1 | Figures stay page side; no change to the edge function, SQL or stored history format | A: yes, the module reads `k` and `kind` already in the report. B: add a model id field in the function | Spec #13 and owner brief | Signed in grilling (spec #13) |
| 2 | Do figures for the #19 sample change? | A: no; `expected.json` is not re-captured and must still match. B: re-capture | Spec #13 ("Figures for the sample from #19 are unchanged") | Signed in grilling (spec #13) |
| 3 | Scope | A: ticket #21 only; no named definitions per glossary term, no broad case tests (#20). B: fold in #20 | Owner brief | Signed (owner brief) |
| 4 | How a model is identified from its key | A: the part of the key after the first `:`, lower case. `model:fable` (what the function writes) and `scoped:fable` (what the #19 sample holds) both give `fable`. B: only keys starting `model:`; this empties the models part for the #19 sample, so `expected.json` would change (STOP). C: keep grouping models by label and only look up the **Model limit** by key | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 5 | Which **Limit** rows are a model's own **Model limit** | A: kind `other` and either `scoped:<Name>` with `<Name>` equal to the model's id ignoring case, or the old-style `seven_day_<name>` with `_` read as a space (`seven_day_claude_fable` is model `claude fable`). B: only `scoped:` keys; old-style rows that the label match finds today (`seven_day_fable`, labelled `Weekly / Fable`) would be lost on real history | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 6 | Models are grouped by key; what name is shown | A: the label of that model's latest **Limit window** (largest end time; on a tie the first one met). Today's names are kept because the model's label is its display name. B: the first label met | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 7 | Order of models | A: by shown name, with the same plain string order as today's `.sort()`. B: by key | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 8 | How the "other" list leaves out a model's own **Model limit** | A: a row is left out when it is the **Model limit** (Decision 5) of a model present in the current view, exactly the set of models used today. Its label is no longer read. B: leave out every `scoped:` row | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 9 | The `realLimit` rule on key prefixes (which kind `other` rows are real **Limits**) | A: keep the line unchanged. It is the rule on stored kind and key the function writes (`seven_day_`, `scoped:`, `codex:`, `limit:` minus `limit:session:`); it reads no label. Removing it would show rows that older function versions stored under codenames, and would change the #19 sample's `other` list (`misc:z`, `limit:session:x`), so `expected.json` would change (STOP). B: remove it | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 10 | **Product** key | A: leave line 119 (`x.k.replace(/^surface:/, "")`) unchanged. In **Insights** it is already the only place that reads a **Product** key, after picking rows by kind `surface`. A new test proves rows are grouped by key and not by label. B: wrap it in a named helper (more changed lines to carry into the redo) | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 11 | A **Model limit** stored both as `seven_day_<name>` and as `scoped:<Name>` | A: leave as today (both rows count, as the label match also counts both). The function half of #13 keeps only the scoped one. B: drop the duplicate in the module (a figure change on real data, owned by the function half) | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 12 | Where the new tests and their data live | A: a new file `tests/insights/model-limit-keys.test.js` that builds its own small hand-made history inline. `sample.json` and `expected.json` stay untouched, and the existing "scenario names equal the sample's" test keeps passing. B: a separate JSON sample file plus test file. C: add scenarios to `sample.json` (needs a re-capture: STOP) | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 13 | README | A: one bullet in "Testing the Insights figures" naming the new test file and that its data is hand-made. B: no README change | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 14 | Module header comment (line 1 says the figures moved "unchanged") | A: leave the header as is; the new comment above `modelId` says what this ticket changed. The header is rewritten anyway when the move is redone. B: reword line 1 (one more changed line to carry) | Planner recommends | Defaulted (run-autopilot, non-interactive): option A |
| 15 | Matching is now case-blind and reads `_` as a space in old-style keys | A: accept. On real data a figure can only change where the old label match missed a model's own **Model limit** (a name of two words in old-style form, or a difference in case). B: keep the case-sensitive behaviour | Owner (flagged: a possible visible change on real data, not on the sample; fully reversible by reverting the PR) | Defaulted (run-autopilot, non-interactive): option A |

Nothing in this ticket is irreversible: it changes only page-side code and adds a test; reverting the PR restores today's behaviour.

## Wave 1

### Slice 1.1: match by key, add the key tests, one README bullet

**Files owned:** `netlify-deploy/insights-measures.js` (6 local edits only), `tests/insights/model-limit-keys.test.js` (new), `README.md` (one bullet). Must not touch any other file. In particular not `netlify-deploy/index.html`, `tests/insights/sample.json`, `tests/insights/expected.json`, `tests/insights/capture.js`, `tests/insights/measures.test.js`, anything in `supabase/`.

**Build:**

1. `netlify-deploy/insights-measures.js`. Base is commit 18c8fc0 (165 lines). Make exactly these edits. Keep LF line endings, keep the 2-space indent of `computeIns`'s body, do not re-indent, rename, reformat or reword any other line. Use exact string replacement (the Edit tool), one edit per item.

   a. Line 52. Replace
   ```js
     const modelNames = Array.from(new Set(wins.filter((w) => w.kind === "model").map((w) => w.l))).sort();
   ```
   with these 6 lines:
   ```js
     /* a model and its own Model limit are matched by key, never by label: modelId("model:fable") = modelId("scoped:Fable") = "fable", and seven_day_fable is the old-style form */
     const modelId = (k) => String(k).slice(String(k).indexOf(":") + 1).toLowerCase();
     const isCapOf = (w, id) => w.kind === "other" && (/^scoped:/.test(w.k) ? modelId(w.k) === id : /^seven_day_/.test(w.k) && w.k.slice(10).replace(/_/g, " ") === id);
     const modelLast = new Map();
     wins.filter((w) => w.kind === "model").forEach((w) => { const id = modelId(w.k), o = modelLast.get(id); if (!o || w.end > o.end) modelLast.set(id, { id, name: w.l, end: w.end }); });
     const modelList = Array.from(modelLast.values()).sort((x, y) => (x.name > y.name) - (x.name < y.name));
   ```

   b. Lines 62 and 63. Replace
   ```js
     const capStats = (name, filterFn) => {
       const ws = wins.filter((w) => w.kind === "other" && w.l === "Weekly / " + name && filterFn(w));
   ```
   with
   ```js
     const capStats = (id, filterFn) => {
       const ws = wins.filter((w) => isCapOf(w, id) && filterFn(w));
   ```
   The comment line above `capStats` (line 61, "e.g. Weekly / Fable") stays unchanged.

   c. Line 128. Delete the whole line
   ```js
     const capLabels = new Set(modelNames.map((n) => "Weekly / " + n));
   ```
   The comment on line 127 and the `realLimit` line 129 stay unchanged.

   d. Line 130. In
   ```js
     const other = surf.filter((x) => x.kind === "other" && !capLabels.has(x.l) && realLimit(x.k)).sort((x, y) => y.p - x.p);
   ```
   replace only `!capLabels.has(x.l)` with `!modelList.some((m) => isCapOf(x, m.id))`. Result:
   ```js
     const other = surf.filter((x) => x.kind === "other" && !modelList.some((m) => isCapOf(x, m.id)) && realLimit(x.k)).sort((x, y) => y.p - x.p);
   ```

   e. Lines 133 to 135. Replace
   ```js
     const models = modelNames.map((name) => {
       const only = (w) => w.l === name;
       const per = rows.filter((r) => r.a.provider !== "codex").map((r) => ({ r, share: modelShare((w) => only(w) && w.a === r.a.id), cap: capStats(name, (w) => w.a === r.a.id) }))
   ```
   with
   ```js
     const models = modelList.map(({ id, name }) => {
       const only = (w) => modelId(w.k) === id;
       const per = rows.filter((r) => r.a.provider !== "codex").map((r) => ({ r, share: modelShare((w) => only(w) && w.a === r.a.id), cap: capStats(id, (w) => w.a === r.a.id) }))
   ```
   Line 136 (`      .filter((x) => x.share || x.cap);`) stays unchanged.

   f. Line 137. Replace
   ```js
       return { name, share: modelShare(only), cap: capStats(name, () => true), per };
   ```
   with
   ```js
       return { name, share: modelShare(only), cap: capStats(id, () => true), per };
   ```

   Nothing else in the file changes. Line 119 (**Product** key) and line 129 (`realLimit`) stay exactly as they are (Decisions 9 and 10). The returned object keeps exactly its 29 fields and each `models` entry keeps exactly `{ name, share, cap, per }`.

2. `tests/insights/model-limit-keys.test.js` (new), exactly this content (LF line endings):
   ```js
   process.env.TZ = "America/New_York";
   /* Insights tells a model's own Model limit, the "other" Limits and the Products apart by stored kind and key, never by label.
      Hand-made data: one made-up Claude Account, no real names, emails or tokens. Kept apart from sample.json so expected.json is not re-captured. */
   const test = require("node:test");
   const assert = require("node:assert");
   const path = require("path");
   const { computeIns } = require(path.join(__dirname, "..", "..", "netlify-deploy", "insights-measures.js"));

   const A = "b2000000-0000-4000-8000-000000000001";
   const NOW = "2026-12-17T15:00:00.000Z";
   const WEEK_END = "2026-12-10T15:00:00.000Z";
   const HIT = "2026-12-09T15:00:00.000Z";
   const win = (k, l, kind, peak, hit, e) => ({ a: A, k, l, kind, e: e || WEEK_END, mins: null, peak, f: "2026-12-03T15:00:00.000Z", la: e || WEEK_END, n: 10, hit: hit || null });
   const surf = (k, l, kind, p) => ({ a: A, k, l, kind, p });
   function history(windows, surfaces) {
     return {
       days: 30, now: NOW,
       accounts: [{ id: A, name: "Account K", provider: "claude", team: "", monthly_cost: null, plan: "max", personal: false }],
       previous: null,
       report: {
         since: "2026-11-17T15:00:00.000Z", until: NOW, first_at: "2026-11-01T15:00:00.000Z",
         names: [{ a: A, n: "Account K", pr: "claude", plan: "max", last: NOW }],
         totals: [{ a: A, w: 50, s: 0, x: 0, u: 0, act: 0, blk: 0, hs: 0, hw: 0 }],
         daily: [], heat: [], events: [], windows, surfaces: surfaces || [],
       },
     };
   }
   const run = (d) => computeIns(d, "", { under: 30, moreH: 2 }, d.now);
   const weekly = win("seven_day", "Weekly / all models", "weekly", 80);
   const fable = win("model:fable", "Fable", "model", 20);
   const fullCap = { avg: 100, peak: 100, hits: 1, atCap: 1440 };

   test("a Model limit with a differently worded label is still found by key", () => {
     const c = run(history([weekly, fable, win("scoped:Fable", "Weekly limit: Fable", "other", 100, HIT)]));
     assert.strictEqual(c.models.length, 1);
     assert.strictEqual(c.models[0].name, "Fable");
     assert.strictEqual(c.models[0].share.pct, 25);
     assert.deepStrictEqual(c.models[0].cap, fullCap);
     assert.deepStrictEqual(c.models[0].per[0].cap, fullCap);
   });

   test("the old-style seven_day_<model> key is the same model's Model limit, also for a name of two words", () => {
     const one = run(history([weekly, fable, win("seven_day_fable", "Fable cap", "other", 100, HIT)]));
     assert.deepStrictEqual(one.models[0].cap, fullCap);
     const two = run(history([weekly, win("model:claude fable", "Claude Fable", "model", 20), win("seven_day_claude_fable", "Weekly / Claude fable", "other", 100, HIT)]));
     assert.strictEqual(two.models[0].name, "Claude Fable");
     assert.deepStrictEqual(two.models[0].cap, fullCap);
   });

   test("a Limit whose label only looks like the model's is not taken as its Model limit", () => {
     const c = run(history([weekly, fable, win("limit:weekly_other:Fable", "Weekly / Fable", "other", 100, HIT)]));
     assert.strictEqual(c.models[0].cap, null);
   });

   test("one model per key; its name is the label of its latest window", () => {
     const older = win("model:fable", "Fable (old name)", "model", 10, null, "2026-12-03T15:00:00.000Z");
     const c = run(history([win("seven_day", "Weekly / all models", "weekly", 40, null, "2026-12-03T15:00:00.000Z"), older, weekly, fable]));
     assert.strictEqual(c.models.length, 1);
     assert.strictEqual(c.models[0].name, "Fable");
     assert.strictEqual(c.models[0].share.pct, 25);
   });

   test("the other Limits leave out the model's own Model limit by key, not by label", () => {
     const c = run(history([weekly, fable], [
       surf("scoped:Fable", "Weekly limit: Fable", "other", 12),
       surf("seven_day_fable", "Weekly / Fable", "other", 3),
       surf("limit:weekly_other:Fable", "Weekly / Fable", "other", 7),
       surf("scoped:Opus", "Weekly / Opus", "other", 5),
     ]));
     assert.deepStrictEqual(c.other.map((o) => o.k), ["limit:weekly_other:Fable", "scoped:Opus"]);
   });

   test("Products are told apart by kind and key, not label", () => {
     const c = run(history([weekly], [
       surf("surface:claude_code", "Claude Code", "surface", 10),
       surf("surface:claude_code", "Code (renamed)", "surface", 4),
       surf("surface:chat", "Claude Code", "surface", 6),
       surf("scoped:Chat", "Chat", "other", 9),
     ]));
     assert.deepStrictEqual(c.surfaces.map((s) => [s.key, s.label, s.total]), [["claude_code", "Claude Code", 14], ["chat", "Claude Code", 6]]);
   });
   ```
   Why these numbers: the **Model share** is 20 / 80 = 25%; the **Model limit** window ended 7 days before now (so it is done, avg 100), reached 100% one day before it ended (hits 1, inside the range), so 1440 minutes at 100%. In the "latest window" test the older week gives 10 / 40, the latest 20 / 80, so the share is 30 / 120 = 25%.

3. Line ranges for the PR body (record exactly; old = base 18c8fc0, new = this branch):

   | Old lines | New lines | Change |
   |---|---|---|
   | 52 | 52 to 57 | `modelNames` (by label) replaced by `modelId`, `isCapOf`, `modelLast`, `modelList` (by key) |
   | 62 to 63 | 67 to 68 | `capStats` takes the model id and finds rows with `isCapOf` |
   | 128 | (deleted) | `capLabels` removed |
   | 130 | 134 | `other` leaves out a model's own **Model limit** with `isCapOf` |
   | 133 to 135 | 137 to 139 | `models` built from `modelList`; `only` compares `modelId(w.k)` |
   | 137 | 141 | `capStats(id, ...)` |

4. `README.md`, section "## Testing the Insights figures" (around line 65). Add one bullet directly after the bullet that begins "- The sample in `tests/insights/sample.json` is hand-made", exactly:
   ```
   - `tests/insights/model-limit-keys.test.js` checks that a model is matched to its own **Model limit** by key, not by label, with its own small hand-made data, so `sample.json` and `expected.json` stay as they are.
   ```
   No other README change.

**Interfaces:** none between slices. The module's exports (`computeIns`, `insAccounts`, `inFilter`), their arguments, and the result's 29 fields are unchanged, so `netlify-deploy/index.html` and its renderers and CSV exports need no edit (they read `m.name`, `m.share`, `m.cap`, `m.per`, `o.l`, `o.p`, `o.a`, `s.key`, `s.label`, `s.total`, `s.per`; none of these change shape).

**Edge cases:**
- The #19 sample's model rows use key `scoped:fable` with kind `model`; the real function writes `model:fable`. `modelId` takes the part after the first `:` for exactly this reason (Decision 4). Do not "fix" `sample.json`.
- A key with no `:` (for example `seven_day_fable`): `indexOf` gives -1 and `modelId` returns the whole key in lower case. That is why `isCapOf` handles the `seven_day_` form separately and never uses `modelId` for it.
- The `seven_day` key itself has kind `weekly`, so `isCapOf` never takes it.
- A display name that contains `:` still works: only the first `:` (the prefix) is cut.
- Two keys whose labels are the same now give two model entries with the same name; one key whose label changed over time now gives one entry. This is the intended effect of grouping by key. It does not occur in the #19 sample.
- The models in view are still taken from `wins` after the **Team** or **Account** filter, exactly as `modelNames` was, so the "other" list for a filter leaves out the same rows as before.
- The test "the module reads no page state" in `measures.test.js` fails if the module source contains the words `document`, `localStorage`, `INS`, `state` or `thresholds`. The new comment must not contain them (the text in item 1a does not).
- If `node --test tests/insights/` shows any scenario failing, the edit is wrong. Do NOT run `capture.js` and do not touch `expected.json`; compare your lines with item 1 character by character.

**Skills to read:** `verification-before-completion`, `browser-verification` (for the browser check), `debugging-discipline` (only if a test fails).

**Done when:**
- Every item of the Done test above, 1 to 7.
- `node tests/insights/capture.js --out "<scratchpad>/after.json"` then `node -e "const a=require(process.argv[1]),b=require(process.argv[2]);console.log(JSON.stringify(a)===JSON.stringify(b))" "<scratchpad>/after.json" "<worktree>/tests/insights/expected.json"` prints `true` (with `--out`, `expected.json` itself is not rewritten).
- Optional red check, without touching the repo and without `git stash`: the planner already ran the new tests against the base module in a scratch copy and saw 5 fail and the **Product** test pass. No need to repeat it.
- Browser check, the ticket's acceptance criterion "the models part of **Insights** checked by hand in a real browser". Serve the publish folder with the Node one-liner from `docs/autopilot/ticket-19/PLAN.md` (Slice 2.1, Done when, port 8719), run in the background and stopped afterwards by its task id. In the isolated browser:
  1. `insights-measures.js` returns 200 and the page shows no new console error (a favicon 404 is known and also on the base).
  2. In the console, build the history from the first test (the reworded label "Weekly limit: Fable") by pasting the `history(...)` object, run `InsightsMeasures.computeIns(h, "", {under: 30, moreH: 2}, h.now).models`, and confirm one model named "Fable" with `cap.hits` 1.
  3. If the manager has the view-only link used for #19's real-data check, open **Insights** for 30 days on this branch and on the base branch (`autopilot/ticket-19-insights-measures`) and compare the text of the models part (the **Model share** tile, the model table with its "limit" column) and the "other" **Limits** table: they must be equal. If no key is available, say so in the PR under "Not verified" and list it for the owner's hand check.
- `git status --short` shows only the three owned files (plus the docs files the manager writes).

## Risks and out of scope

- **Redo of #19's move over #10, #11, #12.** This change sits inside the moved module. When the move is redone, these 6 hunks must be carried along; the PR's line-range table (Slice 1.1, item 3) is the checklist. The planner checked the diffs of PRs #23, #15 and #22: none edits the lines changed here, so carrying them along should be mechanical. The README's redo bullet (which names #19's move check) is not edited here; the PR body says the move check in `docs/autopilot/ticket-19/PLAN.md` compares against `main`'s page and will flag these 6 hunks as differences, which is expected after #21.
- **Sample key form.** The #19 sample's model key (`scoped:fable`) is not the form the function writes (`model:fable`). This plan works with both. When #20 legitimately re-captures, it may correct the sample to `model:fable`; then `modelId` still works unchanged.
- **Possible change on real data (Decision 15).** Only where the old label match missed a model's own **Model limit**: a two-word name in the old-style key form, or a case difference. Reverting the PR restores today's figures.
- **Duplicate Model limit rows** (`seven_day_<name>` and `scoped:<Name>` for one model) still both count, as today (Decision 11). Fixed in the function half of #13, not here.
- **The page's dashboard code** (`netlify-deploy/index.html` around lines 530 to 593 and 926) still builds names from keys such as `scoped:` and `seven_day_`. That is the account cards and "Customize limits", owned by the **Limits** half of spec #13, not **Insights**; out of scope. The **Insights** renderers read no key prefixes.
- Out of scope: #20 (named definitions per glossary term, broad case tests), any edit to the edge function, the SQL, the stored history format, `index.html`, `_headers`, `netlify.toml`, `sample.json`, `expected.json`, `capture.js`, `measures.test.js`.
