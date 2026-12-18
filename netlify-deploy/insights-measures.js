/* Insights measures: the figures behind Insights, moved out of index.html unchanged except that what they read from the page is now passed in.
   Loads as a plain script in the page (globalThis.InsightsMeasures) and under Node (module.exports).
   Reads nothing from the page: the Team or Account filter, the levels each Suggestion is judged against, and the current time (at) are arguments.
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

function computeIns(d, filter, th, at) {
  const R = d.report, P = d.previous;
  const accs = insAccounts(d);
  const keep = (id) => inFilter(accs.get(id), filter);
  const now = new Date(at).getTime(), since = new Date(R.since).getTime();
  const days = d.days;
  const hasW = !!(R.wh && typeof R.wh === "object");
  const totals = (R.totals || []).filter((t) => keep(t.a));
  /* trends only when tracking already ran for the whole previous period */
  const prevTracked = P && R.first_at && new Date(R.first_at).getTime() <= new Date(R.since).getTime() - days * 86400000 + 86400000;
  const ptot = prevTracked ? (P.totals || []).filter((t) => keep(t.a)) : null;
  const daily = (R.daily || []).filter((x) => keep(x.a));
  const heat = (R.heat || []).filter((x) => keep(x.a));
  const surf = (R.surfaces || []).filter((x) => keep(x.a));
  const events = (R.events || []).filter((x) => keep(x.a));
  const wins = (R.windows || []).filter((x) => keep(x.a)).map((w) => Object.assign({}, w, { end: new Date(w.e).getTime() }));
  const lastSeen = new Map((R.names || []).map((n) => [n.a, n.last ? new Date(n.last).getTime() : null]));

  /* capacity counts only while an account was tracked: from its first day in range, to now (or its last check, once removed) */
  const firstDay = new Map();
  daily.forEach((x) => { const t = new Date(x.d + "T00:00:00").getTime(); if (!firstDay.has(x.a) || t < firstDay.get(x.a)) firstDay.set(x.a, t); });

  /* capped models (Fable): weekly points per weekly window, matched to the account's weekly window that resets at the same time */
  const weeklyByEnd = new Map();
  wins.filter((w) => w.kind === "weekly").forEach((w) => weeklyByEnd.set(w.a + "|" + w.e, w));
  /* a model and its own Model limit are matched by key, never by label: modelId("model:fable") = modelId("scoped:Fable") = "fable", and seven_day_fable is the old-style form */
  const modelId = (k) => String(k).slice(String(k).indexOf(":") + 1).toLowerCase();
  const isCapOf = (w, id) => w.kind === "other" && (/^scoped:/.test(w.k) ? modelId(w.k) === id : /^seven_day_/.test(w.k) && w.k.slice(10).replace(/_/g, " ") === id);
  const modelLast = new Map();
  wins.filter((w) => w.kind === "model").forEach((w) => { const id = modelId(w.k), o = modelLast.get(id); if (!o || w.end > o.end) modelLast.set(id, { id, name: w.l, end: w.end }); });
  const modelList = Array.from(modelLast.values()).sort((x, y) => (x.name > y.name) - (x.name < y.name));
  const modelShare = (filterFn) => {
    let m = 0, all = 0;
    wins.filter((w) => w.kind === "model" && filterFn(w)).forEach((w) => {
      const wk = weeklyByEnd.get(w.a + "|" + w.e);
      if (wk && wk.peak > 0) { m += Math.min(w.peak, wk.peak); all += wk.peak; }
    });
    return all > 0 ? { m, all, pct: m / all * 100 } : null;
  };
  /* a capped model's own limit (e.g. Weekly / Fable): how full it got, how often it hit 100%, hours spent at 100% */
  const capStats = (id, filterFn) => {
    const ws = wins.filter((w) => isCapOf(w, id) && filterFn(w));
    if (!ws.length) return null;
    const done = ws.filter((w) => w.end <= now);
    const hits = ws.filter((w) => w.hit && new Date(w.hit).getTime() >= since);
    const atCap = sum(ws.filter((w) => w.hit), (w) => Math.max(0, Math.min(w.end, now) - new Date(w.hit).getTime()) / 60000);
    return { avg: done.length ? avg(done.map((w) => w.peak)) : null, peak: Math.max(...ws.map((w) => w.peak)), hits: hits.length, atCap };
  };

  const has5h = wins.some((w) => w.kind === "session") || totals.some((t) => t.s > 0 || t.hs > 0);

  const rows = totals.map((t) => {
    const a = accs.get(t.a) || { id: t.a, name: "Unknown", provider: "claude", removed: true };
    const start = Math.max(since, firstDay.get(t.a) || since);
    const end = a.removed && lastSeen.get(t.a) ? Math.min(now, lastSeen.get(t.a) + 5 * 60000) : now;
    const tracked = Math.max(1 / 24, Math.min(days, (end - start) / 86400000));
    const wk = wins.filter((w) => w.a === t.a && w.kind === "weekly");
    const wkDone = wk.filter((w) => w.end <= now);
    const cur = wk.filter((w) => w.end > now).sort((x, y) => x.end - y.end)[0];
    const ss = wins.filter((w) => w.a === t.a && w.kind === "session" && w.end <= now);
    const toLimit = ss.filter((w) => w.hit).map((w) => (new Date(w.hit).getTime() - (w.end - (w.mins || 300) * 60000)) / 60000).filter((m) => m >= 0);
    const avgWk = wkDone.length ? avg(wkDone.map((w) => w.peak)) : (cur ? cur.peak : null);
    const blkPerWeek = t.blk / Math.max(1, tracked / 7);
    const blkwPerWeek = hasW ? (t.blkw || 0) / Math.max(1, tracked / 7) : blkPerWeek;
    const pt = ptot ? ptot.find((x) => x.a === t.a) : null;
    const periodCost = a.cost != null ? a.cost * tracked / 30.44 : null;
    let sugg = "ok", why = "Usage fits the plan.";
    if (blkwPerWeek >= th.moreH * 60 || t.hw > 0) { sugg = "more"; why = "Blocked " + hrs(blkwPerWeek) + " a week" + (hasW ? " in working hours" : "") + " on average" + (t.hw ? " and hit the weekly limit " + t.hw + "×" : "") + "."; }
    else if (avgWk != null && avgWk < th.under && tracked >= 7) { sugg = "less"; why = "Uses " + Math.round(avgWk) + "% of its weekly limit on average, under the " + th.under + "% threshold."; }
    const ms = modelShare((w) => w.a === t.a);
    return { a, t, pt, tracked, avgWk, maxWk: wkDone.length ? Math.max.apply(null, wkDone.map((w) => w.peak)) : null, cur: cur ? cur.peak : null,
      sessions: ss.length, avgSess: avg(ss.map((w) => w.peak)), toLimit: avg(toLimit), periodCost, ms,
      costPerWeekUsed: periodCost != null && t.w > 0 ? periodCost / (t.w / 100) : null, sugg, why };
  }).sort((x, y) => y.t.w - x.t.w);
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

  const W = sum(totals, (t) => t.w), X = sum(totals, (t) => t.x), U = sum(totals, (t) => t.u);
  const BLK = sum(totals, (t) => t.blk), ACT = sum(totals, (t) => t.act), HS = sum(totals, (t) => t.hs), HW = sum(totals, (t) => t.hw);
  const BLKW = hasW ? sum(totals, (t) => t.blkw || 0) : BLK;
  const capacity = sum(rows, (r) => r.tracked / 7 * 100);
  const costRows = rows.filter((r) => r.periodCost != null);
  const sub = costRows.length ? sum(costRows, (r) => r.periodCost) : null;
  const cost = sub == null && !(U > 0) ? null : (sub || 0) + (U || 0);
  const costCap = sum(costRows, (r) => r.tracked / 7 * 100);
  const unused = costCap > 0 ? sum(byProv.filter((b) => b.costCap > 0), (b) => b.sub * Math.max(0, 1 - b.costUsed / b.costCap)) : null;
  const P_ = ptot ? { W: sum(ptot, (t) => t.w), BLK: sum(ptot, (t) => t.blk), BLKW: hasW ? sum(ptot, (t) => t.blkw || 0) : sum(ptot, (t) => t.blk), ACT: sum(ptot, (t) => t.act), HW: sum(ptot, (t) => t.hw), HITS: sum(ptot, (t) => t.hs + t.hw) } : null;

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
  const other = surf.filter((x) => x.kind === "other" && !modelList.some((m) => isCapOf(x, m.id)) && realLimit(x.k)).sort((x, y) => y.p - x.p);

  /* models: share of weekly usage and the model's own cap, overall and per account */
  const models = modelList.map(({ id, name }) => {
    const only = (w) => modelId(w.k) === id;
    const per = rows.filter((r) => r.a.provider !== "codex").map((r) => ({ r, share: modelShare((w) => only(w) && w.a === r.a.id), cap: capStats(id, (w) => w.a === r.a.id) }))
      .filter((x) => x.share || x.cap);
    return { name, share: modelShare(only), cap: capStats(id, () => true), per };
  });

  /* rebalance: an account blocked while another account on the same provider ended that same weekly window under the threshold */
  const pairs = new Map();
  events.forEach((e) => {
    const ea = accs.get(e.a);
    if (!ea || !(e.min > 0)) return;
    const t = new Date(e.start).getTime();
    wins.forEach((w) => {
      if (w.kind !== "weekly" || w.a === e.a || w.end > now || w.peak >= th.under) return;
      if (t < w.end - 7 * 86400000 || t >= w.end) return;
      const wa = accs.get(w.a);
      if (!wa || wa.removed || wa.provider !== ea.provider) return;
      const key = e.a + "|" + w.a + "|" + w.e;
      const p = pairs.get(key) || { from: ea, to: wa, weekStart: w.end - 7 * 86400000, peak: w.peak, min: 0 };
      p.min += e.min;
      pairs.set(key, p);
    });
  });
  const rebalance = Array.from(pairs.values()).sort((x, y) => y.min - x.min)[0] || null;

  return { R, accs, rows, W, X, U, BLK, BLKW, hasW, wh: hasW ? R.wh : null, ACT, HS, HW, capacity, byProv, cost, sub, unused, P_, dayKeys, byDay, grid, surfaces, other, models, events, wins, now, days, daily, has5h, th, rebalance };
}

const api = { computeIns, insAccounts, inFilter, PROVS, provOf };
if (typeof module === "object" && module && module.exports) module.exports = api;
else globalThis.InsightsMeasures = api;
})();
