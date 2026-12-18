# Cycle 1 plan: Capacity per provider in the headline figure (ticket #11)
Approved: 2026-12-17 by owner (run-autopilot, non-interactive)

## Mission and goal of this cycle

Spec #1 says Insights must stop adding Claude and Codex **Accounts** together, because their **Limits** are not comparable. Ticket #11 does that for the headline **Capacity** figure and for the other figures that add **Points** across providers.

Goal: when **Accounts** of both providers are in view, every figure that adds **Points** shows them per provider or says plainly that it adds them. When only one provider is in view, the rendered page stays byte-for-byte as it is today. The one exception is the trend in one case: the previous period had the other provider and the current view does not (see D6).

This is a small ticket of about half a day. It has one wave with one slice, because all edits are in one file (`netlify-deploy/index.html`) plus one README bullet. There is no backend work: the history action already returns each **Account**'s provider (`accounts[].provider`, and `report.names[].pr` / `previous.names[].pr` for removed **Accounts**). This ticket needs no deploy, no database change and no edge function change.

Base: `origin/main` at `2c1980a`. All line numbers below are for that commit.

Two other agents are editing `netlify-deploy/index.html` at the same time: ticket #2 adds a "Where can usage be cut?" section above "More detail", plus new tables and ingest. Ticket #12 adds the Weekly limit forecast to the account cards, the By account table and "What the data says". So:
- Make the smallest, most local edits possible. Do not reformat, reorder, rename or restyle any code that this plan does not name.
- Do not touch `accountsHtml()`, the account cards (`card*`/`render*` functions above line 1160), `renderIns()`, `loadIns()`, or the row objects built inside `computeIns()` (the `rows = totals.map(...)` block, lines 1260 to 1281). Ticket #12 will almost certainly add fields there.
- Do not add a test runner. Ticket #2 sets one up.

## Done test for the cycle

The owner (or the reviewer) loads the page locally and injects the mock data described in Slice 1.1, "Done when", then sees the following:
1. Mock A (Claude and Codex) shows two headline tiles, "Of weekly capacity used (Claude)" and "Of weekly capacity used (Codex)", each with its own trend. It shows no combined percentage anywhere. The first line of "What the data says" gives both figures in one sentence.
2. Mock B (Claude only, previous period Claude only), Mock C (Codex only) and Mock A filtered to one **Account** each give an `insBody.innerHTML` string identical to the one rendered by the `origin/main` page from the same mock.
3. Mock D (Claude only now, but the previous period had a since-removed Codex **Account**) shows the trend computed against Claude's previous **Points** only.
4. "More figures", the daily chart tooltip, the heat map note and the By week table behave as in D7 to D12. At a 390px wide viewport the tiles wrap cleanly.
5. Export CSV, then "Account summary", has a `provider` value of `claude` or `codex` on every row and a `capacity_points` column at the end. Summing `weekly_points` and `capacity_points` per provider reproduces the tile percentages.

## Decisions (owner signs off every row)

| # | Question | Options (recommended first) | Who decides | Sign-off |
|---|---|---|---|---|
| D1 | How is the headline Capacity tile computed? | The headline **Capacity** tile is computed per provider. With one provider in view it looks as it does today; with both, it shows one figure per provider and no combined number. (Spec #1, Implementation Decisions) | Owner | Signed in grilling |
| D2 | What shape does the headline tile take with both providers? | (a) Two ordinary tiles side by side. Value is the percentage, label is "Of weekly capacity used (Claude)" / "Of weekly capacity used (Codex)", and the subline is that provider's own trend. This matches the existing "Fable share of weekly usage (Claude)" tile. (b) One tile showing "Claude 49% · Codex 14%" as its value; at 24px this wraps badly in a 190px tile. (c) One tile with Claude as the value and Codex in the subline, which suggests one provider matters more. | Planner recommends (a) | Manager default (a), owner to confirm in PR |
| D3 | In what order are the providers shown? | (a) Always Claude, then Codex, in tiles, the sentence, the tooltip and the By week rows. (b) The provider with more usage first. | Planner recommends (a) | Manager default (a), owner to confirm in PR |
| D4 | How does the "What the data says" line read with both providers? | (a) One line: "Of the weekly capacity you have, you used **49%** on Claude accounts (about 1 accounts' worth a week out of 2) and **14%** on Codex accounts (about 0.1 accounts' worth a week out of 1). Claude and Codex limits are not comparable, so they are not added together." (b) Two separate lines, one per provider, with no explanation. | Planner recommends (a) | Manager default (a), owner to confirm in PR |
| D5 | What counts as "both providers in view"? | (a) The **Accounts** with usage totals in the range under the current filter: the same set that the headline tile already counts as **Capacity**. (b) Every **Account** in the filter, including ones with no history in the range. | Planner recommends (a) | Manager default (a), owner to confirm in PR |
| D6 | With one provider in view, should the trend compare only against that provider's previous **Points**? | (a) Yes. The trend compares against previous-period **Points** of the same provider only (AC3). The output is identical to today unless the previous period also held the other provider, which is the misleading case this ticket fixes. (b) No, keep comparing against all previous **Points**, so the tile stays byte-identical in every case. | Planner recommends (a) | Manager default (a), owner to confirm in PR |
| D7 | What happens to "Weekly limits' worth used in total" (More figures)? | (a) Split: with both providers, show one tile per provider labelled "Weekly limits' worth used (Claude)" / "(Codex)". With one provider it is unchanged. (b) Keep one tile and change the label to say it adds both. | Planner recommends (a) | Manager default (a), owner to confirm in PR |
| D8 | What happens to "Subscription cost per weekly limit's worth used" (admins only)? | (a) Split the same way: one tile per provider, using that provider's subscription cost divided by its weekly limits' worth. (b) Hide it when both providers are in view. (c) Keep one combined tile. | Planner recommends (a) | Manager default (a), owner to confirm in PR |
| D9 | What happens to "Spend on capacity nobody used" (tile and the "What the data says" line)? It weighs used **Points** against **Capacity** across providers. | (a) Compute it per provider and add the dollar amounts, so the figure stays single. Dollars are comparable; **Points** are not. With one provider the result is identical. (b) Leave it as it is. | Planner recommends (a) | Manager default (a), owner to confirm in PR |
| D10 | What happens to the daily usage chart and its tooltip? | (a) Label: with both providers, the section note says the bars add Claude and Codex together. The tooltip shows "Dec 3: 14 points (Claude 10, Codex 4)" in place of "(0.1 weekly limits' worth)", followed by the per-**Account** list as today. (b) Split into two charts. (c) Leave unchanged. | Planner recommends (a) | Manager default (a), owner to confirm in PR |
| D11 | What happens to the heat map "When the team uses it"? It answers "when", not "how much of the **Capacity**". | (a) Label only: with both providers, append "Claude and Codex points are added together." to its note. (b) Leave unchanged. (c) Split per provider. | Planner recommends (a) | Manager default (a), owner to confirm in PR |
| D12 | What happens to the By week table? | (a) Split rows: with both providers among the finished weekly windows, each week gets one row per provider (Claude first). The provider name sits in small muted text under the date, and the note ends "per provider." With one provider it is unchanged. (b) Add a Provider column. (c) Label only. | Planner recommends (a) | Manager default (a), owner to confirm in PR |
| D13 | The "Share of usage" column in By account, and `share_of_usage_pct` in the CSV, are shares of all **Points** in view, across providers. Change them? | (a) Leave them for now and record a follow-up. `accountsHtml` is being edited by ticket #12, and a share of the **Points** used is a usage split, not a **Capacity** figure. (b) Make them shares within the provider now. | Planner recommends (a) | Manager default (a), owner to confirm in PR |
| D14 | What changes in the account summary CSV? | (a) Keep the existing `provider` column but write it normalised (`claude` or `codex`, never blank), and append a `capacity_points` column at the end (the **Account**'s **Capacity** in the range, 1 decimal), so the per-provider percentage can be reproduced exactly. (b) Only confirm the existing `provider` column. | Planner recommends (a) | Manager default (a), owner to confirm in PR |
| D15 | Should the README change? | (a) Yes, two small edits: the "Five figures" bullet says capacity is per provider when both are in view, and the CSV sentence lists `capacity points`. (b) No doc change. | Planner recommends (a) | Manager default (a), owner to confirm in PR |

## Waves

### Wave 1: Per-provider capacity and the figures that add Points  (parallel: no)

#### Slice 1.1: Split Capacity and Points figures by provider in Insights

- **Files owned**
  - `netlify-deploy/index.html` (only the lines named below)
  - `README.md` (only the two sentences named below)

- **Build**

  Use the literal strings below exactly. Wherever this plan says DASH, use the same one-character placeholder that line 1398 already uses (the en dash character, U+2013). Copy it from that line; do not retype it.

  **1. New helper (insert after line 1197, the closing `}` of `insAccounts`, before `function inFilter`):**
  ```js
  /* Claude and Codex limits are not comparable, so Capacity and Points are counted per provider (fixed order). Anything that is not "codex" is Claude. */
  const PROVS = [["claude", "Claude"], ["codex", "Codex"]];
  function provOf(acc) { return acc && acc.provider === "codex" ? "codex" : "claude"; }
  ```

  **2. `computeIns()`: per-provider figures.** Insert immediately after line 1281 (`}).sort((x, y) => y.t.w - x.t.w);`) and before line 1283 (`const W = ...`):
  ```js
    /* per provider (D1): Capacity, Points and costs never mix Claude and Codex */
    const prevPr = new Map(((P && P.names) || []).map((n) => [n.a, n.pr]));
    const provId = (id) => provOf(accs.get(id) || { provider: prevPr.get(id) });
    const byProv = PROVS.map(([p, label]) => {
      const pr = rows.filter((r) => provOf(r.a) === p);
      if (!pr.length) return null;
      const cr = pr.filter((r) => r.periodCost != null);
      return { p, label, W: sum(pr, (r) => r.t.w), capacity: sum(pr, (r) => r.tracked / 7 * 100), wks: Math.max(1 / 7, Math.max(...pr.map((r) => r.tracked)) / 7),
        sub: cr.length ? sum(cr, (r) => r.periodCost) : null, costCap: sum(cr, (r) => r.tracked / 7 * 100), costUsed: sum(cr, (r) => r.t.w),
        PW: ptot ? sum(ptot.filter((t) => provId(t.a) === p), (t) => t.w) : null };
    }).filter(Boolean);
  ```
  - `provId` handles an **Account** that appears only in the previous period (removed before this range). It is not in `accs`, so its provider comes from `previous.names[].pr`. If that is missing as well, it counts as Claude.
  - Replace line 1290 exactly:
    `  const unused = costCap > 0 ? sub * Math.max(0, 1 - costUsed / costCap) : null;`
    with
    `  const unused = costCap > 0 ? sum(byProv.filter((b) => b.costCap > 0), (b) => b.sub * Math.max(0, 1 - b.costUsed / b.costCap)) : null;`
    (D9). Leave lines 1286 to 1289 and 1291 unchanged. `costCap`, `costUsed` and `sub` are still used.
  - Line 1346 (the `return`): insert `byProv, ` immediately after `capacity, `. Change nothing else on that line.

  **3. `recsHtml()`: the capacity line (lines 1354 to 1357).** Put a new branch in front of the existing `if` and turn the existing `if` into `else if`. Leave the existing two inner lines (1355, 1356) unchanged:
  ```js
    if (c.byProv.length > 1 && c.W > 0) {
      out.push("Of the weekly capacity you have, you used " + c.byProv.map((b) => "<b>" + Math.round(b.W / b.capacity * 100) + "%</b> on " + b.label + " accounts (about " + r1(b.W / 100 / b.wks) + " accounts' worth a week out of " + r1(b.capacity / 100 / b.wks) + ")").join(" and ") + ". Claude and Codex limits are not comparable, so they are not added together.");
    } else if (c.capacity > 0 && c.W > 0) {
      ...existing lines 1355 and 1356 unchanged...
    }
  ```
  `b.capacity` is always above 0, because every row has `tracked >= 1/24`, so there is no division by zero.

  **4. `tilesHtml()`: headline tile (line 1384).** Replace line 1384 only:
  `  let h = insTile(c.capacity > 0 ? Math.round(c.W / c.capacity * 100) + "%" : "n/a", "Of weekly capacity used", P ? trend(c.W, P.W) : "") +`
  with
  ```js
    const caps = c.byProv.length > 1 ? c.byProv.map((b) => insTile(Math.round(b.W / b.capacity * 100) + "%", "Of weekly capacity used (" + b.label + ")", P ? trend(b.W, b.PW) : "")).join("")
      : insTile(c.capacity > 0 ? Math.round(c.W / c.capacity * 100) + "%" : "n/a", "Of weekly capacity used", P ? trend(c.W, c.byProv.length ? c.byProv[0].PW : P.W) : "");
    let h = caps +
  ```
  Lines 1385 to 1390 stay unchanged. With one provider, `byProv[0].PW` sums the same `ptot` items in the same order as `P.W` whenever the previous period held only that provider, so the output is identical. With no rows, `P.W` is used exactly as today.

  **5. `moreTilesHtml()`.**
  - Replace line 1395:
    `  let h = insTile(String(r1(c.W / 100)), "Weekly limits' worth used in total", "") +`
    with
    ```js
      let h = (c.byProv.length > 1 ? c.byProv.map((b) => insTile(String(r1(b.W / 100)), "Weekly limits' worth used (" + b.label + ")", "")).join("")
        : insTile(String(r1(c.W / 100)), "Weekly limits' worth used in total", "")) +
    ```
  - Replace line 1398, keeping the existing `insTile(...)` call as the `:` branch character for character:
    ```js
        h += (c.byProv.length > 1 ? c.byProv.map((b) => insTile(b.W > 0 && b.sub != null ? money(b.sub / (b.W / 100)) : "DASH", "Subscription cost per weekly limit's worth used (" + b.label + ")", "")).join("")
          : insTile(c.W > 0 && c.sub != null ? money(c.sub / (c.W / 100)) : "DASH", "Subscription cost per weekly limit's worth used", "")) +
    ```
    Line 1399 (`insTile(money(c.unused), "Spend on capacity nobody used", "");`) stays unchanged.

  **6. `dailyHtml()` (D10).**
  - Insert `  const two = c.byProv.length > 1;` directly above line 1424.
  - In line 1424, replace `" points (" + r1(v.w / 100) + " weekly limits' worth)"` with
    `" points (" + (two ? c.byProv.map((b) => b.label + " " + r1(sum(v.per.filter((p) => provOf(c.accs.get(p[0])) === b.p), (p) => p[1]))).join(", ") : r1(v.w / 100) + " weekly limits' worth") + ")"`.
    Line 1425 (the per-**Account** list) stays unchanged.
  - In line 1427, replace the string `"Usage in points: 100 = one account's whole weekly limit. Hover a bar to see who used it."` with
    `"Usage in points: 100 = one account's whole weekly limit. " + (two ? "Claude and Codex points are added together in these bars, although their limits differ. Hover a bar to see each provider's part and who used it." : "Hover a bar to see who used it.")`.

  **7. `heatHtml()` (D11).** In line 1445, replace `". Darker means more."` with `". Darker means more." + (c.byProv.length > 1 ? " Claude and Codex points are added together." : "")`.

  **8. `weeksHtml()` (D12).** Replace lines 1535 to 1541 (from `const by = new Map();` to the end of the `return`) with:
  ```js
    const two = new Set(done.map((w) => provOf(c.accs.get(w.a)))).size > 1;
    const by = new Map();
    done.forEach((w) => { const k = weekStart(w.end).getTime(), p = two ? provOf(c.accs.get(w.a)) : "", key = k + "|" + p; if (!by.has(key)) by.set(key, { k, p, ws: [] }); by.get(key).ws.push(w); });
    const weeks = Array.from(by.values()).sort((x, y) => y.k - x.k || (x.p === "codex") - (y.p === "codex"));
    return detSec("weeks", "By week", two ? "Weekly limits that reset that week, and how full they got, per provider." : "Weekly limits that reset that week, and how full they got.",
      '<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Week of</th><th class="r">Accounts</th><th>Average used</th><th class="r">Weekly limits\' worth used</th><th class="r">Hit the limit</th></tr></thead><tbody>' +
      weeks.map(({ k, p, ws }) => { const a = avg(ws.map((w) => w.peak)); return "<tr><td>" + esc(fmtDay(k)) + (p ? '<div class="gone">' + (p === "codex" ? "Codex" : "Claude") + "</div>" : "") + '</td><td class="r">' + ws.length + "</td><td>" + hbar(a, 100, fmtPct(a)) +
        '</td><td class="r">' + esc(r1(sum(ws, (w) => w.peak) / 100)) + " of " + ws.length + '</td><td class="r">' + ws.filter((w) => w.peak >= 100).length + "</td></tr>"; }).join("") + "</tbody></table></div>");
  ```
  This uses the providers of the finished weekly windows themselves (not `byProv`), so a table that only has one provider's windows stays unchanged. `.gone` already exists (line 188, muted, 11px).

  **9. CSV account summary (D14), lines 1645 to 1649.**
  - Line 1645: append `, "capacity_points"` after `"reason"` in the column list (so it is the last column).
  - Line 1646: change `provider: r.a.provider` to `provider: provOf(r.a)`.
  - Line 1649: change `suggestion: r.sugg, reason: r.why })));` to `suggestion: r.sugg, reason: r.why, capacity_points: r1(r.tracked / 7 * 100) })));`.
  - No other CSV export changes.

  **10. README.md (D15).**
  - In the "Five figures" bullet, change `% of weekly capacity used,` to `% of weekly capacity used (one figure per provider when Claude and Codex accounts are both in view, because their limits are not comparable),`.
  - In the Export CSV paragraph, change `(including the columns not shown in the table: peak week, active hours, cost per week used)` to `(including the columns not shown in the table: peak week, active hours, cost per week used, capacity points)`.
  - Touch nothing else in README.md. GLOSSARY.md stays unchanged.

- **Interfaces**
  - The new top-level `PROVS` and `provOf(acc)` are available to other code. Tickets #2 and #12 may use them but do not need to.
  - `computeIns()` returns one new field, `byProv`: an array of `{ p: "claude"|"codex", label: "Claude"|"Codex", W, capacity, wks, sub, costCap, costUsed, PW }` holding only the providers present in `rows`, always Claude before Codex. `PW` is `null` when there is no comparable previous period.
  - No existing field of the `computeIns()` result changes meaning, except `unused` (per provider, then added).

- **Edge cases**
  - **No rows** (filter with no usage, or empty totals): `byProv` is `[]`. The tile shows "n/a" with `trend(c.W, P.W)` exactly as today, the capacity line is not shown (as today), and the More figures tiles are unchanged.
  - **Only removed Accounts:** `r.a` comes from `report.names` (provider `pr`). An unknown id falls back to provider `claude` (line 1261), and `provOf` maps anything other than `codex` to Claude. No crash.
  - **Provider in the previous period but not the current one:** it is not shown at all (it is not in view). In a one-provider view the trend compares against that provider's previous **Points** only (D6). A previous-only **Account** missing from `accs` gets its provider from `previous.names`.
  - **Provider in the current period but not the previous one** (with a comparable previous period): that provider's `PW` is 0, so `trend()` prints "new this period".
  - **Codex only:** one provider, so the tile, line and tiles are exactly as today; the label has no "(Codex)".
  - **Both providers, one with 0 Points:** both tiles show, for example "0%", and the sentence includes "0%". The `c.W > 0` guard still hides the line when nobody used anything.
  - **Filter to one Account or one Team:** `rows` already follows the filter, so a single-provider filter gives the one-provider output.
  - **Viewer role:** the cost tiles stay hidden by the existing `isAdmin()` check, and the capacity tiles show for everyone as today.
  - **390px wide:** `.tiles` is `repeat(auto-fit, minmax(190px, 1fr))`, so the extra tile wraps onto its own row. The labels are short enough to fit on one or two lines without overflow. Check this in the browser.
  - **Floating point:** with one provider, every new sum adds the same items in the same order as the existing sum, so the rendered output is identical. `sum([x])` is `0 + x`, which equals `x`.

- **Skills to read**
  - `browser-verification` (how to open a local page and run scripts in it via chrome-devtools)
  - `verification-before-completion`

- **Done when**

  Do both of the following: (1) code reasoning, by re-reading every changed line against this plan, and (2) a real browser check with mock data injected locally. There is no test runner, so do not add one. Never commit mock data or any helper file; keep them in the session scratchpad.

  **How to render Insights without keys.** The page is static.
  1. Serve the worktree's folder: `python -m http.server 8811` run inside `netlify-deploy/`.
  2. Make a "before" copy with `git show origin/main:netlify-deploy/index.html > <scratchpad>/before/index.html` and serve that folder on port 8812.
  3. Open `http://localhost:8811/` in the chrome-devtools browser. On load, `init()` sends one read-only `ping` to the real function and then shows the key gate. Nothing is written.
  4. Then run in the page (DevTools console or `evaluate_script`; `state`, `INS`, `renderIns` and `$` are global bindings of the page script):
  ```js
  function mock(withCodex, prevCodex) {
    const DAY = 86400000, days = 30, now = new Date("2026-12-17T12:00:00Z"), since = new Date(now - days * DAY);
    const accounts = [{ id: "c1", name: "Claude A", provider: "claude", team: "", monthly_cost: 200, plan: "Max", personal: false },
      { id: "c2", name: "Claude B", provider: "claude", team: "", monthly_cost: 100, plan: "Pro", personal: false }]
      .concat(withCodex ? [{ id: "x1", name: "Codex A", provider: "codex", team: "", monthly_cost: 200, plan: "Pro", personal: false }] : []);
    const W = { c1: 300, c2: 120, x1: 60 };
    const names = accounts.map((a) => ({ a: a.id, n: a.name, pr: a.provider, plan: a.plan, last: now.toISOString() }));
    const lk = (t) => t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0");
    const daily = [], windows = [];
    accounts.forEach((a) => {
      for (let i = 0; i < days; i++) daily.push({ a: a.id, d: lk(new Date(since.getTime() + i * DAY)), w: W[a.id] / days, s: 0, x: 0, u: 0, act: 20, blk: 1 });
      for (let k = 1; k <= 4; k++) { const e = new Date(since.getTime() + k * 7 * DAY).toISOString(); windows.push({ a: a.id, k: "seven_day", l: "Weekly", kind: "weekly", e, mins: null, peak: Math.min(100, W[a.id] / 4), f: since.toISOString(), la: e, n: 100, hit: null }); }
    });
    const totals = accounts.map((a) => ({ a: a.id, w: W[a.id], s: 0, x: 0, u: 0, act: 600, blk: 30, hs: 0, hw: a.id === "c1" ? 1 : 0 }));
    const pt = [{ a: "c1", w: 250, s: 0, x: 0, u: 0, act: 500, blk: 20, hs: 0, hw: 0 }, { a: "c2", w: 100, s: 0, x: 0, u: 0, act: 300, blk: 0, hs: 0, hw: 0 }];
    const pn = names.filter((n) => n.pr === "claude");
    if (prevCodex) { const id = withCodex ? "x1" : "x9"; pt.push({ a: id, w: 90, s: 0, x: 0, u: 0, act: 100, blk: 0, hs: 0, hw: 0 }); pn.push({ a: id, n: "Codex old", pr: "codex", plan: "Pro", last: since.toISOString() }); }
    return { days, tz: "UTC", now: now.toISOString(), version: 4, accounts,
      report: { v: 3, since: since.toISOString(), until: now.toISOString(), tz: "UTC", first_at: new Date(now - 90 * DAY).toISOString(), snapshots: 1000, names, totals, daily, heat: [{ a: "c1", dow: 2, h: 10, w: 5, s: 0 }], surfaces: [], events: [], windows },
      previous: { totals: pt, names: pn } };
  }
  function show(d, filter) { state.role = "admin"; $("gate").hidden = true; $("app").hidden = false; $("insights").hidden = false; $("accountsView").hidden = true; INS.open = true; INS.filter = filter || ""; INS.data = d; renderIns(); return $("insBody").innerHTML; }
  ```
  Mocks: A = `mock(true, true)`, B = `mock(false, false)`, C = Codex only (take `mock(true, false)` with filter `"id:x1"`), D = `mock(false, true)`.

  **Checks.** All must pass. Take a screenshot for each of 1, 4 and 7.
  1. Mock A shows two headline tiles, "49%" / "Of weekly capacity used (Claude)" with "▲ 20% vs previous 30 days" and "14%" / "Of weekly capacity used (Codex)" with "▼ 33% vs previous 30 days". The combined 37% appears nowhere.
  2. In Mock A, the first "What the data says" line reads "Of the weekly capacity you have, you used **49%** on Claude accounts (about 1 accounts' worth a week out of 2) and **14%** on Codex accounts (about 0.1 accounts' worth a week out of 1). Claude and Codex limits are not comparable, so they are not added together."
  3. In Mock A, More figures shows "4.2" / "Weekly limits' worth used (Claude)" and "0.6" / "(Codex)". The cost tiles show about $70.40 (Claude) and about $328.52 (Codex). "Spend on capacity nobody used" is about $320 (it was about $309 before). By week has 8 rows, each week Claude then Codex, with the provider in small text under the date. A daily bar tooltip reads like "Dec 3: 16 points (Claude 14, Codex 2)". The daily and heat map notes carry the added sentences.
  4. At a 390px wide viewport (Mock A), the tiles wrap with no overflow or clipped text.
  5. Byte-identical: for Mock B, Mock C (filter `id:x1`), and Mock A filtered to `id:c1`, `show(...)` on port 8811 returns exactly the same string as on port 8812 (compare with `===` after copying both strings; the reviewer may also diff them).
  6. Mock D shows one tile, "49%" / "Of weekly capacity used", with "▲ 20% vs previous 30 days". `origin/main` would show "▼ 5%", because it mixes in the removed Codex **Account**'s 90 previous **Points**.
  7. Mock A, Export CSV, then Account summary: the `provider` column is `claude` or `codex`, `capacity_points` is the last column with 428.6 on each row, and (300+120)/(428.6+428.6) rounds to 49%.
  8. Viewer: in Mock A with `state.role = "viewer"`, the cost tiles are hidden and the capacity tiles still show.
  9. There are no console errors in any of the above.
  10. `git diff --stat` lists only `netlify-deploy/index.html` and `README.md`, and the diff has no whitespace or reformatting changes outside the named lines.

## Risks and things out of scope

- **Merge friction with tickets #2 and #12** in `index.html`. The likely contact points are the `return` line of `computeIns()` (line 1346, where #12 may add a field), the top of `recsHtml()` (where #12 adds a forecast line), and the README Insights bullets. Each conflict is a one-line, add-both resolution. Do not touch any of their regions to "pre-empt" it.
- **D6 changes one existing output on purpose:** a one-provider view whose previous period held the other provider shows a different trend than today. That is the fix AC3 asks for, but it is the one place where the one-provider view is not byte-identical.
- **D9 changes the dollar value** of "Spend on capacity nobody used" when both providers have costs. It is more correct, but owners who remember the old number may notice.
- **Out of scope:** the By account "Share of usage" column and CSV `share_of_usage_pct` (D13, follow-up once #12 lands). Hours blocked, limits hit and active hours are counts or durations, not **Points**, so they stay combined. Products and Models are already Claude only, and Rebalance already matches by provider. The daily and hourly CSVs are unchanged. There are no backend, database or deploy steps.
- **The production `ping` on page load** during the browser check is read-only. If the public view is on, the page may enter viewer mode before the mock is shown; `show()` overrides the role and the Insights body, so the check is unaffected.
