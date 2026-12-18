# Ticket #12: Forecast of when an Account reaches its Weekly limit

Approved: 2026-12-17 by owner (run-autopilot, non-interactive)

## Mission and goal

Parent spec: #1 ("Conversation-level usage tracking"). Ticket: #12.

Each **Account** shows when it is expected to reach 100% of its **Weekly limit** at its current pace, so the admin can move work before the **Account** is **Blocked**. The forecast appears:

1. on every account card, as one line under the "Weekly · all models" meter (Claude) or the "Codex / Weekly" meter (Codex);
2. in **Insights**, as a new "Reaches weekly limit" column in the "By account" table;
3. in **Insights**, as one line in "What the data says" listing the **Accounts** expected to be **Blocked** before their reset.

Value: today the admin only learns an **Account** is out of room after it is **Blocked**. This gives a day and time in advance, or a clear "not before the reset" so nobody reacts to accounts that are fine.

Size: about half a day of building. This is one small feature in one page plus two doc edits. No edge function, SQL or deploy work.

### What the research found (confirmed, not assumed)

- The cards only have the live `usage` from the `list` action: the current weekly % and `resets_at` (Claude `usage.seven_day` or `usage.limits[kind=weekly_all]`; Codex `usage.codex_windows` entry with `bucket === "Codex"` and `minutes === 10080`). No history.
- The `history` action (`supabase/functions/claude-usage/index.ts`, `history()`) is allowed for every role, including view-only and public links, and returns `report.daily`: one row per **Account** per local day in the `tz` passed, `{a, d: "YYYY-MM-DD", w, s, x, u, act, blk}`. `w` = **Weekly limit** points gained that day (a reset counts the new window from 0, so a reset inside the stretch is already handled correctly by the SQL), `act` = **Active time** minutes, `blk` = **Blocked** minutes (Session or Weekly at 100%). Every tracked day has a row even with zero use, because the `mns` part of the report has a row per snapshot day; a day with no snapshots at all (tracking down) has no row.
- The report starts exactly `days * 24h` before now, so the oldest local day returned is partial. Asking for `days: 8` and keeping only the last 7 local days gives 7 whole-or-today days.
- Insights loads only when opened, with the range the user picks (7, 30, 90, 365 days). So the cards need their own small background fetch. The existing `history` action is enough: **no edge function or SQL change is needed**.
- The weekly meter kind in the history (`kind = 'weekly'`) is exactly the Claude `seven_day` meter or the Codex main-bucket 10080-minute window, one per **Account**, matching what the card shows.
- Baseline health: the page script passes `node --check` (extracted from `netlify-deploy/index.html`). The repo has no test runner (ticket #2 sets one up), so this ticket ships worked examples instead of tests.
- Note for whoever runs the examples on this Windows machine: Node here ignores `TZ=Asia/Jerusalem` but honours `TZ=UTC` and `TZ=America/New_York`. The examples use those two.

## Done test

The ticket is done when all of these hold:

1. `node --check` passes on the `<script>` block extracted from `netlify-deploy/index.html`.
2. A scratch script (not committed) that copies `weeklyForecast` and `localKey` verbatim from `netlify-deploy/index.html` reproduces every row of the worked examples table below exactly (run examples 1 to 8 and 10 with `TZ=UTC`, example 9 with `TZ=America/New_York` and its contrast run with `TZ=UTC`). The planner already ran the plan's code on these examples and got exactly the listed outputs.
3. Opening the page (locally or on a preview) with any key shows, within a few seconds of the account list loading, one forecast line under the weekly meter of each card that has enough recent activity, no line on cards that are **Blocked** or have too little activity, and the same answer for the same **Account** in the Insights "Reaches weekly limit" column.
4. `git diff --stat` shows changes only in `netlify-deploy/index.html`, `README.md`, `GLOSSARY.md` (plus this plan). No change in `supabase/`.
5. The diff does not touch: the "% of weekly capacity used" tile in `tilesHtml`, the first "You used ... of the weekly capacity" line in `recsHtml`, `computeIns`, or the accounts CSV column list (those belong to tickets #11 and #2).

## Decisions

| # | Question | Options (recommended first) | Who decides | Sign-off |
|---|----------|-----------------------------|-------------|----------|
| 1 | How is pace defined? | Weekly limit Points gained over a recent stretch of Active time, projected to the end of the current Limit window; shown as expected time of reaching 100% or "not before the reset"; computed on the page from data it already has where possible | Owner (spec #1) | Signed in grilling 2026-12-17 |
| 2 | Where do the cards get recent history from? | A) Page calls the existing `history` action in the background (`days: 8`, viewer tz) after the account list loads, at most every 30 minutes, and cards and Insights share that one result. B) New edge action or extra field on `list` returning the last 7 days per account (needs function redeploy and SQL). C) Forecast only in Insights, none on cards (breaks the acceptance criterion) | Planner recommends A | Manager default (planner recommendation), owner to confirm in PR |
| 3 | How long is the "recent stretch"? | A) The last 7 local days in the viewer's time zone, today included (today counts only up to now). B) Last 3 days (reacts faster, but a Monday stretch would include an idle weekend and a Friday one would miss it). C) Only the current Limit window (too little data right after a reset) | Planner recommends A | Manager default (planner recommendation), owner to confirm in PR |
| 4 | Minimum activity before a forecast is shown | A) All three: at least 2 hours of Active time, at least 5 Weekly limit Points, and at least 24 hours of tracked, not-Blocked time in the stretch. B) Only 2 hours of Active time. C) No minimum | Planner recommends A | Manager default (planner recommendation), owner to confirm in PR |
| 5 | Does time spent Blocked count in the stretch? | A) No: Blocked minutes are taken out of the elapsed time, so a stretch where the Account was stopped for 2 days does not understate its real pace. B) Yes, plain calendar time | Planner recommends A | Manager default (planner recommendation), owner to confirm in PR |
| 6 | What counts as "already Blocked" (no forecast)? | A) The glossary meaning: Session limit or Weekly limit at 100% right now (same test the card's red banner already uses, `avail(a).limited`). B) Only Weekly limit at 100% | Planner recommends A (it is the ticket's own wording) | Manager default (planner recommendation), owner to confirm in PR |
| 7 | What if the card's live usage is old (sign-in expired, checks failing)? | A) No forecast when the account's last successful check is more than 60 minutes old. B) Forecast anyway from the old % | Planner recommends A | Manager default (planner recommendation), owner to confirm in PR |
| 8 | Where on the card? | A) One small line inside the weekly meter, under its "Resets in ..." line. B) A separate line at the bottom of the card | Planner recommends A | Manager default (planner recommendation), owner to confirm in PR |
| 9 | Copy on the card and in Insights | Card: "Weekly limit at this pace: Sun 12:00 AM (in 2d 12h)" or "Weekly limit at this pace: not before the reset (about 70% by then)". Insights column "Reaches weekly limit": "Sun 12:00 AM", "Not before reset", "Blocked until Thu 9:00 AM", or the empty-cell placeholder. Hover shows the numbers behind it | Planner recommends | Manager default (planner recommendation), owner to confirm in PR |
| 10 | Add a forecast column to the accounts CSV? | A) No, leave out in this ticket (avoids colliding with #11, which changes those columns; not required by #12). B) Yes | Orchestrator decided A | Decided by orchestrator |
| 11 | Add "Forecast" to GLOSSARY.md? | A) Yes, one short entry under Measures, because the page now uses the word for a specific thing. B) No new term | Planner recommends A | Manager default (planner recommendation), owner to confirm in PR |

## Waves

Wave 1 has two slices that can run in parallel; they own different files.

### Slice A: forecast function, cards and Insights (netlify-deploy/index.html)

**Files owned:** `netlify-deploy/index.html` only.

Other agents (tickets #2 and #11) edit this same file at the same time. Make only the edits listed below, anchored on the quoted strings. Do not reformat, reorder, rename or restyle anything else. Do not touch `tilesHtml`, `computeIns`, the first `if (c.capacity > 0 && c.W > 0)` block of `recsHtml`, or the `$("insExport").onchange` CSV handler.

**Build:**

Edit 1, CSS. Directly after the existing line `.limit { color: var(--bad); font-weight: 600; }` add exactly one line:

```css
.fc-soon { color: var(--warn-text); font-weight: 600; }
```

Edit 2, the forecast block. Insert this new block directly after the closing `}` of `function fiveHourReset(a) { ... }` and before the blank line and `/* rendering */` comment. Copy it as written (the `"\u2013"` escape in `fcCellHtml` is the same empty-cell mark the By account table already uses; keep it as the escape).

```js
/* Weekly limit forecast. Pace = weekly points gained over the last FC_DAYS local days (today up to now),
   per minute of time the account was tracked and not Blocked; that is points per Active hour times Active hours a day.
   The page fetches the days in the background with the existing history action and shares them with Insights. */
const FC_DAYS = 7, FC_MIN_ACT = 120, FC_MIN_POINTS = 5, FC_MIN_TRACKED = 1440, FC_STALE_MS = 3600000, FC_REFRESH_MS = 1800000;
const FC = { key: null, at: 0, busy: false, err: false, rows: null };
/* Pure: same inputs, same output (local days follow the runtime's time zone, which is the viewer's).
   in:  { pct, resetsAt, now, fetchedAt, blocked, blockedUntil, days: [{ d: "YYYY-MM-DD", w, act, blk }] }, times in ms
   out: { state: "blocked", until } | { state: "none", why: "stale" | "no_window" | "too_little", ... }
        | { state: "eta", eta, ... } | { state: "after_reset", atReset, ... }
        with points, activeMin, blockedMin, trackedMin (and perActiveHour, activeHoursPerDay once there is enough data) */
function weeklyForecast(inp) {
  const now = inp.now, pct = inp.pct, resetsAt = inp.resetsAt;
  if (inp.blocked || (isNum(pct) && pct >= 100)) {
    return { state: "blocked", until: inp.blockedUntil != null ? inp.blockedUntil : (isNum(pct) && pct >= 100 && isNum(resetsAt) ? resetsAt : null) };
  }
  if (!isNum(inp.fetchedAt) || now - inp.fetchedAt > FC_STALE_MS) return { state: "none", why: "stale" };
  if (!isNum(pct) || !isNum(resetsAt) || resetsAt <= now) return { state: "none", why: "no_window" };
  const keys = new Set(), today = localKey(new Date(now));
  for (let i = 0; i < FC_DAYS; i++) { const t = new Date(now); t.setHours(0, 0, 0, 0); t.setDate(t.getDate() - i); keys.add(localKey(t)); }
  let W = 0, A = 0, B = 0, T = 0;
  const seen = new Set();
  (inp.days || []).forEach((x) => {
    if (!x || !keys.has(x.d) || seen.has(x.d)) return;
    seen.add(x.d);
    const s = new Date(x.d + "T00:00:00"), e = new Date(s);
    e.setDate(e.getDate() + 1);
    T += ((x.d === today ? now : e.getTime()) - s.getTime()) / 60000;
    W += Number(x.w) || 0; A += Number(x.act) || 0; B += Number(x.blk) || 0;
  });
  const avail = T - B;
  const stats = { points: W, activeMin: A, blockedMin: B, trackedMin: avail };
  if (A < FC_MIN_ACT || W < FC_MIN_POINTS || avail < FC_MIN_TRACKED) return Object.assign({ state: "none", why: "too_little" }, stats);
  const rate = W / avail; /* points per minute */
  stats.perActiveHour = W / (A / 60);
  stats.activeHoursPerDay = (A / 60) / (avail / 1440);
  const eta = now + (100 - pct) / rate * 60000;
  if (eta < resetsAt) return Object.assign({ state: "eta", eta }, stats);
  return Object.assign({ state: "after_reset", atReset: pct + rate * (resetsAt - now) / 60000 }, stats);
}
/* the account's main weekly limit right now: Claude's all-models weekly, or Codex's own weekly window */
function weeklyMeterOf(usage) {
  if (!usage || typeof usage !== "object") return null;
  if (Array.isArray(usage.codex_windows)) {
    const w = usage.codex_windows.find((x) => x && x.bucket === "Codex" && x.minutes === 10080 && isNum(x.percent));
    return w ? { key: w.key, p: w.percent, resetsAt: w.resets_at || null } : null;
  }
  const m = allMeters(usage).find((x) => x.key === "seven_day");
  return m ? { key: m.key, p: m.v.utilization, resetsAt: m.v.resets_at || null } : null;
}
function forecastFor(a) {
  if (!a) return { state: "none", why: "not_tracked" };
  const wk = weeklyMeterOf(a.usage), av = avail(a);
  const ready = FC.key === state.key && FC.rows != null;
  const f = weeklyForecast({
    pct: wk ? wk.p : null, resetsAt: wk && wk.resetsAt ? new Date(wk.resetsAt).getTime() : null, now: Date.now(),
    fetchedAt: a.fetched_at ? new Date(a.fetched_at).getTime() : null, blocked: av.limited, blockedUntil: av.until,
    days: ready ? (FC.rows.get(a.id) || []) : []
  });
  if (!ready && f.state === "none" && f.why === "too_little") return { state: "none", why: FC.err ? "unavailable" : "loading" };
  return f;
}
function fcTip(f) {
  if (f.state === "none") return ({ too_little: "Too little activity in the last 7 days to forecast.", no_window: "No weekly limit window is running.",
    stale: "No fresh usage data for this account.", loading: "Loading the forecast…", unavailable: "The forecast could not be loaded. It tries again every 30 minutes.",
    not_tracked: "" })[f.why] || "";
  if (f.state === "blocked") return "Blocked now, so there is no forecast.";
  return "Based on the last 7 days: " + Math.round(f.points) + " weekly points in " + hrs(f.activeMin) + " of active time, about " +
    (Math.round(f.activeHoursPerDay * 10) / 10) + " active hours a day" + (f.blockedMin > 0 ? ", not counting " + hrs(f.blockedMin) + " blocked" : "") + "." +
    (f.state === "after_reset" ? " About " + Math.min(99, Math.round(f.atReset)) + "% by the reset." : "");
}
/* the line under the card's weekly meter; "" when there is nothing to show */
function forecastLineHtml(a) {
  const f = forecastFor(a);
  if (f.state === "eta") return '<div class="reset fc-soon" title="' + esc(fcTip(f)) + '">Weekly limit at this pace: ' + esc(fmtClock(new Date(f.eta), true)) + " (in " + esc(relText(f.eta - Date.now())) + ")</div>";
  if (f.state === "after_reset") return '<div class="reset" title="' + esc(fcTip(f)) + '">Weekly limit at this pace: not before the reset (about ' + Math.min(99, Math.round(f.atReset)) + "% by then)</div>";
  return "";
}
/* the Insights "Reaches weekly limit" cell, for an account id from the report */
function fcCellHtml(id) {
  const f = forecastFor(state.accounts.find((x) => x.id === id));
  const tip = fcTip(f);
  const wrap = (cls, txt) => '<span' + (cls ? ' class="' + cls + '"' : "") + (tip ? ' title="' + esc(tip) + '"' : "") + ">" + esc(txt) + "</span>";
  if (f.state === "eta") return wrap("fc-soon", fmtClock(new Date(f.eta), true));
  if (f.state === "after_reset") return wrap("", "Not before reset");
  if (f.state === "blocked") return wrap("", f.until != null ? "Blocked until " + fmtClock(new Date(f.until), true) : "Blocked");
  return wrap("", "\u2013"); /* the same empty-cell mark the table already uses */
}
/* background fetch of the last FC_DAYS local days for every account; never toasts or signs out */
async function loadForecast() {
  if (FC.busy || state.key == null) return;
  FC.busy = true;
  const key = state.key;
  let tz = "UTC";
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch (e) {}
  try {
    const d = await call("history", { days: FC_DAYS + 1, tz });
    if (!d.report) throw new Error("no report");
    const rows = new Map();
    (Array.isArray(d.report.daily) ? d.report.daily : []).forEach((x) => {
      if (!rows.has(x.a)) rows.set(x.a, []);
      rows.get(x.a).push({ d: x.d, w: x.w, act: x.act, blk: x.blk });
    });
    FC.rows = rows; FC.err = false;
  } catch (e) {
    if (FC.key !== key) FC.rows = null;
    FC.err = true;
  } finally {
    FC.busy = false; FC.key = key; FC.at = Date.now();
  }
  if (key !== state.key) return;
  render();
  if (INS.open && INS.data) renderIns();
}
```

Edit 3, `meterHtml`. Change the signature `function meterHtml(m) {` to `function meterHtml(m, extra) {` and, in its final `return` statement, change the tail `credits + resetEl + "</div>";` to `credits + resetEl + (extra || "") + "</div>";`. Nothing else in `meterHtml` changes. (The early return for extra-usage meters without a percent stays as is.)

Edit 4, `cardHtml`. Replace the line

```js
  const meters = buildMeters(a.usage).map(meterHtml).join("");
```

with

```js
  const wkKey = (weeklyMeterOf(a.usage) || {}).key, fcLine = forecastLineHtml(a);
  const meters = buildMeters(a.usage).map((m) => meterHtml(m, m.key === wkKey ? fcLine : "")).join("");
```

Note: the old `.map(meterHtml)` passed the array index as a second argument, so this edit is required for Edit 3 to be safe. `meterHtml` has no other caller.

Edit 5, `load()`. Inside the `try` block of `async function load(force)`, directly after the existing `render();` line (the one right after `state.lastRefresh = Date.now();`), add:

```js
    if (FC.key !== state.key || Date.now() - FC.at > FC_REFRESH_MS) loadForecast();
```

Do not `await` it. Do not touch `lock()`, `startApp()` or `tick()`: a forecast fetched under another key is ignored by the `FC.key === state.key` check, and the relative "(in 2d 12h)" text refreshes on every `render()` (every 2 minutes with the list poll), which is accurate enough.

Edit 6, `accountsHtml` (Insights "By account").
- Header: change `<th class="r">This week</th>` to `<th class="r">This week</th><th>Reaches weekly limit</th>`.
- Body: directly after the row line that renders "This week" (the line containing `(r.cur == null ?` and `esc(fmtPct(r.cur))`) add the line `"<td>" + fcCellHtml(r.a.id) + "</td>" +`.
- Empty-table colspan: change `const cols = 8 + ` to `const cols = 9 + `.
- Sub text: in the same function's `<div class="sub">` string, change `Hover a suggestion for the reason.</div>` to `Hover a suggestion for the reason. Reaches weekly limit: when the weekly limit is expected to hit 100% at the pace of the last 7 days; hover it for the numbers.</div>`.

Edit 7, `recsHtml` ("What the data says"). Directly before the line `const rb = c.rebalance;` insert:

```js
  const soon = c.rows.filter((r) => !r.a.removed).map((r) => ({ r, f: forecastFor(state.accounts.find((x) => x.id === r.a.id)) }))
    .filter((x) => x.f.state === "eta").sort((x, y) => x.f.eta - y.f.eta);
  if (soon.length === 1) out.push("At the current pace, <b>" + esc(soon[0].r.a.name) + "</b> will hit its weekly limit " + esc(fmtClock(new Date(soon[0].f.eta), true)) + ", before it resets. Move work to an account with room before then.");
  else if (soon.length > 1) {
    const named = soon.slice(0, 5).map((x) => "<b>" + esc(x.r.a.name) + "</b> (" + esc(fmtClock(new Date(x.f.eta), true)) + ")");
    const list = soon.length > 5 ? named.join(", ") + " and " + (soon.length - 5) + " more" : named.slice(0, -1).join(", ") + " and " + named[named.length - 1];
    out.push("At the current pace, " + list + " will hit their weekly limits before they reset. Move work to accounts with room before then.");
  }
```

This line follows the Insights Team and Account filter (it uses `c.rows`), and is the same answer the table and the cards show because all three call `forecastFor`.

**Interfaces:**
- `weeklyForecast(inp)` is the single pure function and the seam ticket #2's test runner can cover later. Input and output shapes are in its comment above. It only depends on `isNum` and `localKey`, both already in the page.
- `forecastFor(a)` takes an account object from `state.accounts` (or `undefined`) and returns the `weeklyForecast` output, or `{state: "none", why: "loading" | "unavailable" | "not_tracked"}`.
- Cards, the Insights column and the Insights line all call `forecastFor`, so they always agree. `computeIns` is not changed and does not hold forecasts.
- Data: `FC.rows` is a `Map` of account id to `[{d, w, act, blk}]` from `call("history", { days: 8, tz })`. No server change.

**Worked examples** (exact inputs; `D(s)` means `new Date(s).getTime()`; unless stated: `now = D("2026-12-17T12:00:00Z")`, `fetchedAt = now - 180000`, `blocked = false`, `blockedUntil = null`).

"Steady days" = rows `2026-12-11` to `2026-12-16` each `{w: 10, act: 180, blk: 0}`, plus `{d: "2026-12-17", w: 5, act: 90, blk: 0}`. Tracked time = 6 x 1440 + 720 = 9360 minutes, 65 points, so 144 minutes per point (10 points a day).

| # | Case | TZ | Inputs | Expected output |
|---|------|----|--------|-----------------|
| 1 | Steady pace reaches 100% before reset | UTC | pct 75, resetsAt `D("2026-12-20T12:00:00Z")`, steady days | `state: "eta"`, `eta = D("2026-12-20T00:00:00Z")`, points 65, activeMin 1170, blockedMin 0, trackedMin 9360, perActiveHour 3.333, activeHoursPerDay 3. Card: "Weekly limit at this pace: Sun 12:00 AM (in 2d 12h)" |
| 2 | Steady pace does not reach it | UTC | pct 40, same reset, steady days | `state: "after_reset"`, `atReset = 70`. Card: "Weekly limit at this pace: not before the reset (about 70% by then)". Table: "Not before reset" |
| 3 | Too little activity: points | UTC | pct 40, same reset, days `[{d:"2026-12-15", w:3, act:600, blk:0}, {d:"2026-12-16", w:1, act:60, blk:0}]` | `state: "none", why: "too_little"`, points 4 (under 5). No card line; table placeholder, tooltip "Too little activity in the last 7 days to forecast." |
| 4 | Too little activity: Active time, and too short a stretch | UTC | (a) days `[{d:"2026-12-15", w:20, act:60}, {d:"2026-12-16", w:0, act:30}]` (90 active minutes). (b) only `[{d:"2026-12-17", w:20, act:300, blk:0}]` (720 tracked minutes). (c) `days: []` | all three `state: "none", why: "too_little"` |
| 5 | Already Blocked (Weekly) | UTC | pct 100, resetsAt `D("2026-12-18T09:00:00Z")`, blocked true, blockedUntil `D("2026-12-18T09:00:00Z")`, steady days | `state: "blocked", until: D("2026-12-18T09:00:00Z")`. Card: no forecast line (the existing red banner shows when it resets). Table: "Blocked until Fri 9:00 AM" |
| 6 | Already Blocked (Session only) | UTC | pct 50, resetsAt `D("2026-12-20T12:00:00Z")`, blocked true, blockedUntil `D("2026-12-17T14:00:00Z")` | `state: "blocked", until: D("2026-12-17T14:00:00Z")` |
| 7 | Projection lands past the reset | UTC | (a) pct 75, resetsAt `D("2026-12-19T23:00:00Z")`, steady days (would reach 100% at Dec 20 00:00, one hour after the reset). (b) pct 75, resetsAt `D("2026-12-17T11:00:00Z")` (reset already passed, stale window). (c) pct 0, resetsAt null | (a) `state: "after_reset"`, `atReset = 99.583`, shown "about 99% by then" (capped at 99 so it never reads 100%). (b) and (c) `state: "none", why: "no_window"` |
| 8 | Reset inside the stretch (points from the previous window count) | UTC | pct 20, resetsAt `D("2026-12-23T06:00:00Z")`, days: `12-11..12-13` each `{w:25, act:300, blk:0}`, `12-14 {w:25, act:300, blk:600}`, `12-15 {w:0, act:0, blk:1440}`, `12-16 {w:10, act:120, blk:360}` (reset at 06:00), `12-17 {w:10, act:120, blk:0}` | points 120, blockedMin 2400, trackedMin 6960 (9360 minus blocked), 58 minutes per point, `state: "eta"`, `eta = D("2026-12-20T17:20:00Z")`, perActiveHour 5, activeHoursPerDay 4.966 |
| 9 | Viewer time zone (local-day boundaries) | America/New_York | now `D("2026-12-17T12:00:00-05:00")`, fetchedAt now minus 3 min, pct 70, resetsAt `D("2026-12-21T00:00:00-05:00")`, days `[{d:"2026-12-10", w:50, act:600, blk:0}, {d:"2026-12-16", w:10, act:240, blk:0}, {d:"2026-12-17", w:5, act:200, blk:0}]` | The 12-10 row is outside the 7 local days and ignored. Today counts from local midnight: trackedMin 2160, points 15, `state: "eta"`, `eta = D("2026-12-20T12:00:00-05:00")` (17:00Z), shown "Sun 12:00 PM". With pct 50 instead: `after_reset`, `atReset = 85`. Same inputs run with TZ=UTC give trackedMin 2460 and eta `2026-12-21T03:00:00Z`, which proves the day boundaries follow the viewer's zone |
| 10 | Stale live data | UTC | as example 1 but fetchedAt `now - 7200000` (2 hours old) | `state: "none", why: "stale"` |

**Edge cases** (all handled by the code above; the builder must not add more rules):
- Removed accounts in Insights: not in `state.accounts`, so `forecastFor(undefined)` gives `not_tracked` and the cell shows the placeholder with no tooltip.
- Personal accounts: only the owner key gets them from both `list` and `history`, so no other role can see their forecast.
- Codex accounts: use the Codex main weekly window; Codex accounts without one get `no_window`.
- Weekly meter hidden through Customize: the line lives inside that meter, so it is hidden with it. Insights still shows the column.
- `history` fails (old function, report not set up, network): no toast, no sign-out, cards show no line, Insights cells say "The forecast could not be loaded." on hover. Retried on the next list refresh after 30 minutes.
- Key changes mid-fetch (lock, sign in as someone else): result ignored because `FC.key !== state.key`, and the next `load()` refetches.
- Rename in progress or drag in progress: `render()` already defers itself; nothing to add.
- Duplicate day rows for one account: only the first is used (`seen` set).
- `eta` exactly equal to the reset: counts as `after_reset`, shown as at most 99%.

**Skills to read:** `timezone-handling` (local day boundaries, DST), `build-with-the-user-in-mind` (check each surface from the admin's seat), `verify-before-done`.

**Done when:**
1. `node --check` passes on the extracted page script.
2. A scratch script with `weeklyForecast`, `localKey` and `isNum` copied verbatim from the page reproduces every row of the worked examples table (TZ as listed). Keep the script out of the repo; paste its output in the hand-off.
3. In a browser (local file or preview, any working key), cards with recent activity show the line under the weekly meter, Blocked cards show only the existing banner, and the Insights "Reaches weekly limit" column and the "What the data says" line agree with the cards for the same accounts. No console errors.
4. `git diff` touches only the seven edits above in `netlify-deploy/index.html`.

### Slice B: README and GLOSSARY

**Files owned:** `README.md`, `GLOSSARY.md`.

**Build:**

README: in the "Insights (usage history)" section, directly after the paragraph that ends with "Blocked means the 5-hour or weekly limit is at 100%.", add this paragraph (blank line before and after):

```
**Weekly limit forecast.** Each account card, and the By account table in Insights, shows when the account is expected to reach 100% of its weekly limit. The page takes the weekly points the account used over the last 7 days in your time zone (today up to now), divides them by the time it was tracked and not blocked (the same as points per active hour times active hours a day), and projects that pace from the current weekly % to the next reset; if 100% is not reached first, it says "not before the reset", and "What the data says" lists the accounts that will hit it. No forecast is shown while an account is blocked, when its last check is over an hour old, or when the last 7 days have under 2 active hours, under 5 points or under a day of tracking.
```

GLOSSARY: in the "Measures" section, directly after the **Active time** entry (after its `_Avoid_` line, keeping the blank line pattern), add:

```
**Forecast**:
When an **Account** is expected to reach 100% of its **Weekly limit**, at the pace of its last 7 days, if that happens before its **Limit window** ends.
_Avoid_: Prediction, ETA, projection
```

**Interfaces:** none with code. Wording must match Slice A's numbers (7 days, 2 active hours, 5 points, one day, one hour) and copy ("not before the reset", "What the data says").

**Edge cases:** tickets #2 and #11 also edit both files. Insert only the text above at the named anchors; do not rewrap or edit other lines.

**Skills to read:** `matt-pocock:domain-modeling` (glossary entry style).

**Done when:** `git diff README.md GLOSSARY.md` shows only the two additions above, and neither contains an em dash or en dash.

## Risks and out of scope

Risks:
- **Merge conflicts in `netlify-deploy/index.html`** with tickets #2 and #11. Mitigated by small anchored edits away from their regions; Edit 7 sits after the "needs more room"/"underused" lines, three unchanged lines below the capacity line #11 rewrites. If #11 rewrites `accountsHtml`'s header or row lines, the manager resolves by re-applying Edit 6's three one-line insertions.
- **Daily granularity.** The stretch is whole local days, so a burst this morning weighs the same per minute as an average day. Seven days smooths this; the first days after tracking began (Dec 11) or after a long outage give fewer days, which the 24-hour minimum guards.
- **Extra load.** One `history` call (two report queries) per open page every 30 minutes, including public view links. Small, but if the owner later sees function cost rise, Decision 2 option B moves this into one lighter query.
- **The pace is an average.** Weekend gaps and holidays shift real arrival time; the copy says "at this pace" and the tooltip shows the numbers so nobody reads it as a promise.
- **Node on this Windows machine ignores some TZ names** (Asia/Jerusalem); examples use UTC and America/New_York for that reason.

Out of scope:
- Any change to the edge function or the SQL report.
- A forecast column in the accounts CSV (Decision 10).
- Forecasts for the Session limit or Model limits (Fable).
- Automated tests and a test runner (ticket #2 sets these up; `weeklyForecast` is ready for them).
- Notifications or emails when an account is about to be Blocked.
