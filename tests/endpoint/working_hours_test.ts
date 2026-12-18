// Endpoint tests for Blocked hours inside Working hours (ticket #10).
// They call the served function over HTTP only (the `history` action, the `list` action and
// `set_prefs`). dbQuery is used only through seedSnapshots, to seed Limit snapshots. Every
// test uses a fresh Account id and only looks at that Account; nothing is deleted.
// Working hours are shared preferences, so each test reads the current ones, sets what it
// needs and puts the originals back in `finally`. Do not edit Costs & teams on the local
// stack while this file runs.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { post, type SnapIn, seedSnapshots, setup } from "./helpers.ts";

const env = await setup();
const OPTS = { sanitizeOps: false, sanitizeResources: false };
const BERLIN = "Europe/Berlin";
const NEW_YORK = "America/New_York";

type Parts = { y: number; m: number; d: number };
type Fig = { blk: number; blkw: number };

/** Offset of `tz` from UTC at instant `t`, in minutes (east is positive). */
function offsetMin(tz: string, t: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(t);
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return Math.round((asUtc - Math.floor(t.getTime() / 1000) * 1000) / 60000);
}

/** The instant of local wall-clock time y-m-d hh:mm in `tz`. Month and day may overflow (d + 1). */
function local(tz: string, y: number, m: number, d: number, hh: number, mm: number): Date {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let t = guess - offsetMin(tz, new Date(guess)) * 60000;
  t = guess - offsetMin(tz, new Date(t)) * 60000;
  return new Date(t);
}

/** "YYYY-MM-DD" of instant `t` in `tz`. */
function localDay(tz: string, t: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(t);
}

/** "YYYY-MM-DD" of local date `p` plus `plus` days (any time zone: a plain calendar date). */
function dayOf(p: Parts, plus = 0): string {
  return new Date(Date.UTC(p.y, p.m - 1, p.d + plus)).toISOString().slice(0, 10);
}

/**
 * The latest local date in `tz` that falls on ISO weekday `dow`, is at least `minDaysAgo` days
 * back, and has the same UTC offset at noon on each day from 3 before to 4 after (so no
 * daylight saving change touches the stretch). Steps back a week at a time, at most 8 tries.
 */
function pickDate(tz: string, dow: number, minDaysAgo: number): Parts {
  const [y0, m0, d0] = localDay(tz, new Date()).split("-").map(Number);
  let c = new Date(Date.UTC(y0, m0 - 1, d0 - minDaysAgo));
  for (let i = 0; i < 7 && (c.getUTCDay() || 7) !== dow; i++) c = new Date(c.getTime() - 86400000);
  for (let tries = 0; tries < 8; tries++) {
    const p: Parts = { y: c.getUTCFullYear(), m: c.getUTCMonth() + 1, d: c.getUTCDate() };
    const offs = new Set<number>();
    for (let k = -3; k <= 4; k++) offs.add(offsetMin(tz, local(tz, p.y, p.m, p.d + k, 12, 0)));
    if (offs.size === 1) return p;
    c = new Date(c.getTime() - 7 * 86400000);
  }
  throw new Error(`No date without a daylight saving change found for weekday ${dow} in ${tz}`);
}

/** Blocked snapshots every 30 minutes from `from` while before `to`, then one unblocked snapshot at `to`. */
function stretch(from: Date, to: Date): SnapIn[] {
  const out: SnapIn[] = [];
  for (let t = from.getTime(); t < to.getTime(); t += 30 * 60000) out.push({ at: new Date(t), percent: 100 });
  out.push({ at: to, percent: 40 });
  return out;
}

function newAccount(label: string) {
  return {
    id: crypto.randomUUID(),
    name: `WH ${label} ${env.run}`,
    email: `wh-${label.toLowerCase()}-${env.run}@example.test`,
  };
}

/** Seeds one Account's snapshots; the Weekly reset is a week after the last snapshot. */
async function seed(acc: { id: string; name: string; email: string }, snaps: SnapIn[]): Promise<void> {
  const last = Math.max(...snaps.map((s) => s.at.getTime()));
  await seedSnapshots(acc.id, snaps, { name: acc.name, email: acc.email, resetsAt: new Date(last + 7 * 86400000) });
}

/**
 * Runs `fn` with the shared Working hours set to `work` (a null `work` removes the three keys, so
 * the default applies). All other preferences are kept; the original object is put back in `finally`.
 */
async function withWorkHours<T>(work: Record<string, unknown> | null, fn: () => Promise<T>): Promise<T> {
  const listed = await post("list", {}, env.keys.admin);
  assertEquals(listed.status, 200);
  const original: Record<string, unknown> =
    listed.json?.prefs && typeof listed.json.prefs === "object" && !Array.isArray(listed.json.prefs) ? listed.json.prefs : {};
  const next: Record<string, unknown> = { ...original };
  delete next.work_days;
  delete next.work_from;
  delete next.work_to;
  if (work !== null) Object.assign(next, work);
  try {
    assertEquals((await post("set_prefs", { prefs: next }, env.keys.admin)).status, 200);
    return await fn();
  } finally {
    assertEquals((await post("set_prefs", { prefs: original }, env.keys.admin)).status, 200);
  }
}

// deno-lint-ignore no-explicit-any
async function report(days: number, tz: string, key: string = env.keys.admin): Promise<any> {
  const r = await post("history", { days, tz }, key);
  assertEquals(r.status, 200);
  assert(r.json?.report, "history returned a report");
  return r.json.report;
}

// deno-lint-ignore no-explicit-any
function figures(rep: any, id: string): { total: Fig; byDay: Record<string, Fig> } {
  // deno-lint-ignore no-explicit-any
  const t = (rep.totals ?? []).find((x: any) => x.a === id);
  const byDay: Record<string, Fig> = {};
  // deno-lint-ignore no-explicit-any
  for (const x of (rep.daily ?? []) as any[]) {
    if (x.a === id && (x.blk > 0 || x.blkw > 0)) byDay[x.d] = { blk: x.blk, blkw: x.blkw };
  }
  return { total: t ? { blk: t.blk, blkw: t.blkw } : { blk: 0, blkw: 0 }, byDay };
}

const fig = (blk: number, blkw: number): Fig => ({ blk, blkw });

Deno.test("WH1 a stretch crossing the start and end of a working day", OPTS, async () => {
  const tz = BERLIN;
  const W = pickDate(tz, 3, 7);
  const acc = newAccount("WH1");
  await seed(acc, [
    ...stretch(local(tz, W.y, W.m, W.d, 8, 0), local(tz, W.y, W.m, W.d, 10, 0)),
    ...stretch(local(tz, W.y, W.m, W.d, 17, 0), local(tz, W.y, W.m, W.d, 19, 0)),
  ]);
  await withWorkHours(null, async () => {
    const rep = await report(45, tz);
    assert(rep.v >= 4, `report.v is ${rep.v}`);
    assertEquals(rep.wh, { days: [1, 2, 3, 4, 5], from: "09:00", to: "18:00" });
    const f = figures(rep, acc.id);
    assertEquals(f.total, fig(240, 120));
    assertEquals(f.byDay, { [dayOf(W)]: fig(240, 120) });
    // blkw is not hidden from viewers
    const v = figures(await report(45, tz, env.keys.viewer), acc.id);
    assertEquals(v.total, fig(240, 120));
  });
});

Deno.test("WH2 nights and a full weekend", OPTS, async () => {
  const tz = BERLIN;
  const F = pickDate(tz, 5, 10);
  const acc = newAccount("WH2");
  await seed(acc, stretch(local(tz, F.y, F.m, F.d, 17, 0), local(tz, F.y, F.m, F.d + 3, 10, 0)));
  await withWorkHours(null, async () => {
    const f = figures(await report(45, tz), acc.id);
    assertEquals(f.total, fig(3900, 120));
    assertEquals(f.byDay, {
      [dayOf(F)]: fig(420, 60),
      [dayOf(F, 1)]: fig(1440, 0),
      [dayOf(F, 2)]: fig(1440, 0),
      [dayOf(F, 3)]: fig(600, 60),
    });
  });
});

Deno.test("WH3 a zone where a UTC calculation would be wrong", OPTS, async () => {
  const tz = NEW_YORK;
  const T = pickDate(tz, 2, 7);
  const acc = newAccount("WH3");
  await seed(acc, stretch(local(tz, T.y, T.m, T.d, 17, 30), local(tz, T.y, T.m, T.d, 20, 0)));
  await withWorkHours(null, async () => {
    const f = figures(await report(45, tz), acc.id);
    assertEquals(f.total, fig(150, 30));
    // the single local day: no row for the next day, even though the UTC date changes in winter
    assertEquals(f.byDay, { [dayOf(T)]: fig(150, 30) });
  });
});

Deno.test("WH4 an overnight window belongs to the day it starts", OPTS, async () => {
  const tz = BERLIN;
  const F = pickDate(tz, 5, 10);
  const acc = newAccount("WH4");
  await seed(acc, [
    ...stretch(local(tz, F.y, F.m, F.d, 21, 0), local(tz, F.y, F.m, F.d + 1, 7, 0)),
    ...stretch(local(tz, F.y, F.m, F.d + 2, 21, 0), local(tz, F.y, F.m, F.d + 3, 7, 0)),
  ]);
  await withWorkHours({ work_days: [1, 2, 3, 4, 5], work_from: "22:00", work_to: "06:00" }, async () => {
    const rep = await report(45, tz);
    assertEquals(rep.wh, { days: [1, 2, 3, 4, 5], from: "22:00", to: "06:00" });
    const f = figures(rep, acc.id);
    assertEquals(f.total, fig(1200, 480));
    // Saturday shows 360 because Friday's window runs into it; Sunday night and Monday morning count 0
    assertEquals(f.byDay, {
      [dayOf(F)]: fig(180, 120),
      [dayOf(F, 1)]: fig(420, 360),
      [dayOf(F, 2)]: fig(180, 0),
      [dayOf(F, 3)]: fig(420, 0),
    });
  });
});

Deno.test("WH5 equal start and end is 24 hours on one working day", OPTS, async () => {
  const tz = BERLIN;
  const W = pickDate(tz, 3, 7);
  const acc = newAccount("WH5");
  await seed(acc, stretch(local(tz, W.y, W.m, W.d, 7, 0), local(tz, W.y, W.m, W.d + 1, 9, 0)));
  await withWorkHours({ work_days: [3], work_from: "08:00", work_to: "08:00" }, async () => {
    const rep = await report(45, tz);
    assertEquals(rep.wh, { days: [3], from: "08:00", to: "08:00" });
    const f = figures(rep, acc.id);
    assertEquals(f.total, fig(1560, 1440));
    assertEquals(f.byDay, { [dayOf(W)]: fig(1020, 960), [dayOf(W, 1)]: fig(540, 480) });
  });
});

Deno.test("WH6 invalid preferences fall back, valid parts are kept", OPTS, async () => {
  const tz = BERLIN;
  const W = pickDate(tz, 3, 7);
  const acc = newAccount("WH6");
  await seed(acc, stretch(local(tz, W.y, W.m, W.d, 8, 0), local(tz, W.y, W.m, W.d, 10, 0)));

  await withWorkHours({ work_days: "weekdays", work_from: "9am", work_to: "25:00" }, async () => {
    const rep = await report(45, tz);
    assertEquals(rep.wh, { days: [1, 2, 3, 4, 5], from: "09:00", to: "18:00" });
    const f = figures(rep, acc.id);
    assertEquals(f.total, fig(120, 60));
    assertEquals(f.byDay, { [dayOf(W)]: fig(120, 60) });
  });

  await withWorkHours({ work_days: [5, 1, 1, 9, "3", 2.5], work_from: "9:00", work_to: "17:00" }, async () => {
    const rep = await report(45, tz);
    assertEquals(rep.wh, { days: [1, 5], from: "09:00", to: "17:00" });
    const f = figures(rep, acc.id);
    // Wednesday is not a working day, so blkw is 0
    assertEquals(f.total, fig(120, 0));
    assertEquals(f.byDay, { [dayOf(W)]: fig(120, 0) });
  });
});

Deno.test("WH7 the most recent daylight saving change", OPTS, async () => {
  const tz = NEW_YORK;
  const [y0, m0, d0] = localDay(tz, new Date()).split("-").map(Number);
  // Latest local date D, at least 2 days back, whose midnight offset differs from the next midnight's.
  let D: Parts | null = null;
  for (let back = 2; back <= 380 && D === null; back++) {
    const c = new Date(Date.UTC(y0, m0 - 1, d0 - back));
    const p: Parts = { y: c.getUTCFullYear(), m: c.getUTCMonth() + 1, d: c.getUTCDate() };
    if (offsetMin(tz, local(tz, p.y, p.m, p.d, 0, 0)) !== offsetMin(tz, local(tz, p.y, p.m, p.d + 1, 0, 0))) D = p;
  }
  assert(D !== null, "found a daylight saving change in the last 380 days");
  const start = local(tz, D.y, D.m, D.d - 1, 23, 0);
  const end = local(tz, D.y, D.m, D.d, 7, 0);
  const blk = (end.getTime() - start.getTime()) / 60000;
  const blkw = (local(tz, D.y, D.m, D.d, 6, 0).getTime() - local(tz, D.y, D.m, D.d, 0, 0).getTime()) / 60000;
  // A calculation that ignored the change would give 360.
  assert(blkw === 300 || blkw === 420, `expected working minutes 300 or 420, got ${blkw}`);
  const days = Math.ceil((Date.now() - start.getTime()) / 86400000) + 2;
  assert(days <= 400, `days ${days} is within the history cap of 400`);

  const acc = newAccount("WH7");
  await seed(acc, stretch(start, end));
  await withWorkHours({ work_days: [1, 2, 3, 4, 5, 6, 7], work_from: "00:00", work_to: "06:00" }, async () => {
    const rep = await report(days, tz);
    assertEquals(rep.wh, { days: [1, 2, 3, 4, 5, 6, 7], from: "00:00", to: "06:00" });
    const f = figures(rep, acc.id);
    assertEquals(f.total, fig(blk, blkw));
    assertEquals(f.byDay, {
      [dayOf(D, -1)]: fig(60, 0),
      [dayOf(D)]: fig(blk - 60, blkw),
    });
  });
});
