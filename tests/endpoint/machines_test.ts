// Endpoint tests for the Reporter key, the Machine list, renaming a Machine and hiding names from viewers.
// They call the served function over HTTP only. Nothing here imports from supabase/functions/ or reads
// results from the database. dbQuery is used only to put back or change the Reporter key the way another
// isolate or a direct edit would.
// Every name (Project, Machine, display name) is unique per run, so entries are always looked up by name:
// other runs may have left Machines and Conversations in the local database.
// Tests run in file order. M10 to M12 change the Reporter key and run last; each puts the key back in `finally`.
import { assert, assertEquals, assertNotEquals } from "jsr:@std/assert@1";
import { dbQuery, makeConversation, makeRow, post, setup } from "./helpers.ts";

const env = await setup();
const R = env.run;
const OPTS = { sanitizeOps: false, sanitizeResources: false };

/** UTC midnight `daysAgo` days back plus the given time: a row there never crosses midnight. */
function at(daysAgo: number, hour: number, min = 0): Date {
  const n = new Date();
  return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate() - daysAgo, hour, min));
}

// deno-lint-ignore no-explicit-any
type L = any;

const PS = `mp-${R}-s`, PA = `mp-${R}-a`, PB = `mp-${R}-b`, PP = `mp-${R}-p`, PU = `mp-${R}-u`;
const MS = `mm-${R}-s`, MP = `mm-${R}-p`, MU = `mm-${R}-u`, MX = `mm-${R}-x`, MA = `mm-${R}-a`, MB = `mm-${R}-b`;
const DN = `Desk ${R}`;
const LABEL_PR = /^Project [A-Z2-7]{6}$/, LABEL_MC = /^Machine [A-Z2-7]{6}$/;
const REPORTER_ONLY = "This is a Reporter key. It can only send Conversation reports.";

const ingest = (conversations: unknown[], key: string | null = env.keys.reporter) => post("ingest", { conversations }, key);
const history = (key: string, days = 7) => post("history", { days, tz: "UTC" }, key);
const conv = (key: string, extra: Record<string, unknown> = {}) => post("conversations", { days: 7, tz: "UTC", ...extra }, key);
const inTop = (json: L, id: string): L => json.conversations.top.find((x: L) => x.c === id);
const inBig = (json: L, id: string): L => json.conversations.big.find((x: L) => x.c === id);
const byK = (list: L[], k: string): L => list.find((m: L) => m.k === k);
const machinesOf = async (key: string): Promise<L[]> => {
  const r = await post("machines", {}, key);
  assertEquals(r.status, 200, JSON.stringify(r.json));
  return r.json.machines;
};
const hide = async (on: boolean) => assertEquals((await post("set_hide_names", { on }, env.keys.admin)).status, 200);
const withHidden = async (fn: () => Promise<void>) => {
  try {
    await hide(true);
    await fn();
  } finally {
    await hide(false);
  }
};
const rename = (key: string, name: string, display_name: unknown) => post("rename_machine", { name, display_name }, key);

// Seed, posted once. sa and sb have identical tokens so their Weighted and total tokens tie.
const tokens = { input: 5000, cache_write: 0, cache_read: 0, output: 500, max_context: 5000, model: "claude-opus-5-5" };
const cv = (email: string, id: string, project: string, machine: string, row: ReturnType<typeof makeRow>) =>
  makeConversation(email, [row], { id: `t-${R}-${id}`, project, machine });
const s1 = cv(env.shared.email, "m1", PS, MS, makeRow(at(2, 9), { input: 1000, cache_write: 0, cache_read: 199000, output: 100, max_context: 200000 }));
const sa = cv(env.shared.email, "ma", PA, MA, makeRow(at(2, 11), tokens));
const sb = cv(env.shared.email, "mb", PB, MB, makeRow(at(2, 11), tokens));
const sp = cv(env.personal.email, "mp", PP, MP, makeRow(at(2, 12)));
const su = cv(env.unmatchedEmail, "mu", PU, MU, makeRow(at(2, 13)));
const sx = cv(env.shared.email, "mx", PS, MX, makeRow(at(2, 14)));
let seeded: Promise<void> | null = null;
function seed(): Promise<void> {
  seeded ??= (async () => {
    for (const c of [s1, sa, sb, sp, su, sx]) {
      const r = await ingest([c]);
      assertEquals(r.status, 200, JSON.stringify(r.json));
    }
  })();
  return seeded;
}

Deno.test("M1 only admin and owner read the Reporter key", OPTS, async () => {
  for (const key of [env.keys.admin, env.keys.owner]) {
    const r = await post("get_reporter_key", {}, key);
    assertEquals(r.status, 200);
    assertEquals(r.json.reporter_key, env.keys.reporter);
  }
  const v = await post("get_reporter_key", {}, env.keys.viewer);
  assertEquals(v.status, 403);
  assertEquals("reporter_key" in v.json, false);
  assertEquals((await post("get_reporter_key", {}, "wrong-key-" + R)).status, 401);
  assertEquals((await post("rotate_reporter_key", {}, env.keys.viewer)).status, 403);
  assertEquals((await post("rotate_reporter_key", {}, "wrong-key-" + R)).status, 401);
  // Neither refused call changed the key: it still sends reports.
  // Its own Project, so M6's Conversation count for PS stays 2.
  assertEquals((await ingest([cv(env.shared.email, "m1k", `mp-${R}-k`, MS, makeRow(at(2, 15)))])).status, 200);
});

Deno.test("M2 the Reporter key is in no other response", OPTS, async () => {
  await seed();
  for (const key of [env.keys.admin, env.keys.owner, env.keys.viewer]) {
    const calls: [string, Record<string, unknown>][] = [
      ["ping", {}], ["list", {}], ["history", { days: 7, tz: "UTC" }], ["conversations", { days: 7, tz: "UTC" }],
      ["machines", {}], ["nope", {}], ["rename_machine", { name: MS, display_name: "x" }], ["set_hide_names", { on: "x" }],
    ];
    for (const [action, body] of calls) {
      const body0 = action === "rename_machine" ? { name: `mm-${R}-none`, display_name: "x" } : body;
      const r = await post(action, body0, key);
      assert(!JSON.stringify(r.json).includes(env.keys.reporter), `${action} for ${key === env.keys.viewer ? "viewer" : "admin or owner"}`);
    }
  }
});

Deno.test("M3 who sees which Machine", OPTS, async () => {
  await seed();
  const admin = await machinesOf(env.keys.admin);
  for (const k of [MS, MX, MA, MB]) assert(byK(admin, k), `admin lists ${k}`);
  for (const k of [MP, MU]) assertEquals(byK(admin, k), undefined, `admin does not list ${k}`);
  for (const m of admin) assertEquals("own" in m, false);
  const owner = await machinesOf(env.keys.owner);
  for (const k of [MS, MX, MA, MB, MP, MU]) assert(byK(owner, k), `owner lists ${k}`);
  assertEquals(byK(owner, MP).own, true);
  assertEquals(byK(owner, MU).own, true);
  assertEquals(byK(owner, MS).own, false);
  for (const list of [admin, owner]) {
    const m = byK(list, MS);
    assertEquals([m.k, m.mc], [MS, MS]);
    assert(Number.isFinite(Date.parse(m.at)), "last report time");
    assert(m.n30 >= 1, "Conversations in 30 days");
  }
  assertEquals((await post("machines", {}, env.keys.viewer)).status, 403);
  assertEquals((await post("machines", {}, env.keys.reporter)).status, 403);
});

Deno.test("M4 admin figures for a mixed Machine come from shared reports only", OPTS, async () => {
  await seed();
  const a1 = byK(await machinesOf(env.keys.admin), MX);
  const o1 = byK(await machinesOf(env.keys.owner), MX);
  await new Promise((res) => setTimeout(res, 1100));
  assertEquals((await ingest([cv(env.personal.email, "m4p", PP, MX, makeRow(at(1, 10)))])).status, 200);
  const a2 = byK(await machinesOf(env.keys.admin), MX);
  const o2 = byK(await machinesOf(env.keys.owner), MX);
  assertEquals(a2.at, a1.at);
  assertEquals(a2.n30, a1.n30);
  assert(Date.parse(o2.at) > Date.parse(o1.at), "the owner sees the personal report time");
  assert(Date.parse(o2.at) > Date.parse(a1.at), "the owner's time is later than the admin's");
});

Deno.test("M5 rename a Machine", OPTS, async () => {
  await seed();
  try {
    const r = await rename(env.keys.admin, MS, "  " + DN + "  ");
    assertEquals(r.status, 200, JSON.stringify(r.json));
    assertEquals([r.json.d, r.json.mc], [DN, DN]);
    const m = byK(await machinesOf(env.keys.admin), MS);
    assertEquals([m.d, m.mc], [DN, DN]);

    for (const key of [env.keys.admin, env.keys.viewer]) {
      const j = (await history(key)).json;
      const top = inTop(j, s1.id);
      assert(top, "s1 is in the top list");
      assertEquals([top.mc, top.k], [DN, MS]);
      assertEquals(byK(j.conversations.machines, MS).mc, DN);
    }
    const n = (await conv(env.keys.admin, { machine: MS })).json;
    assert(inTop(n, s1.id), "narrowing by the reported name still works");
    assertEquals(inTop(n, sa.id), undefined);

    for (const bad of ["x".repeat(61), "a\u0007b", "a\u202eb", "a\u200bb", "a\u061cb", 42]) {
      assertEquals((await rename(env.keys.admin, MS, bad)).status, 400, JSON.stringify(bad));
    }

    const none = await rename(env.keys.admin, `mm-${R}-none`, "x");
    const hidden = await rename(env.keys.admin, MP, "x");
    assertEquals(none.status, 400);
    assertEquals(none.json.error, "That Machine does not exist.");
    assertEquals([hidden.status, hidden.json.error], [none.status, none.json.error]);
    assertEquals((await rename(env.keys.owner, MP, "Private " + R)).status, 200);
    assertEquals(byK(await machinesOf(env.keys.owner), MP).mc, "Private " + R);
    assertEquals((await rename(env.keys.owner, MP, "")).status, 200);

    assertEquals((await rename(env.keys.viewer, MS, "x")).status, 403);
    assertEquals((await rename(env.keys.reporter, MS, "x")).status, 403);
  } finally {
    await rename(env.keys.owner, MS, "");
    await rename(env.keys.owner, MP, "");
  }
  const cleared = await rename(env.keys.admin, MS, "");
  assertEquals(cleared.status, 200);
  assertEquals(cleared.json.mc, MS);
  assertEquals(byK(await machinesOf(env.keys.admin), MS).mc, MS);
});

Deno.test("M6 hide names gives viewers neutral labels", OPTS, async () => {
  await seed();
  try {
    assertEquals((await rename(env.keys.admin, MS, DN)).status, 200);
    await withHidden(async () => {
      assertEquals((await post("list", {}, env.keys.viewer)).json.prefs?.hide_names, true);
      const checkLabels = (C: L) => {
        assertEquals(C.hidden_names, true);
        for (const list of [C.top, C.big]) {
          for (const x of list) {
            assert(x.pr === "" || LABEL_PR.test(x.pr), `pr ${x.pr}`);
            for (const f of ["mc", "k"]) assert(x[f] === "" || LABEL_MC.test(x[f]), `${f} ${x[f]}`);
          }
        }
        for (const x of C.projects) assert(x.pr === "" || LABEL_PR.test(x.pr), `project ${x.pr}`);
        for (const x of C.machines) for (const f of ["k", "mc"]) assert(x[f] === "" || LABEL_MC.test(x[f]), `machine ${x[f]}`);
      };
      const h = await history(env.keys.viewer);
      const c = await conv(env.keys.viewer);
      for (const r of [h, c]) {
        assertEquals(r.status, 200);
        checkLabels(r.json.conversations);
        const text = JSON.stringify(r.json);
        for (const real of [`mp-${R}`, `mm-${R}`, DN]) assert(!text.includes(real), `no real name ${real}`);
      }

      const C = h.json.conversations;
      const top = inTop(h.json, s1.id), big = inBig(h.json, s1.id);
      assert(top && big, "s1 is in top and big");
      assertEquals([top.pr, top.mc, top.k], [big.pr, big.mc, big.k]);
      assertEquals(top.mc, top.k);
      const projects = C.projects.filter((x: L) => x.a === env.shared.id && x.pr === top.pr);
      assertEquals(projects.length, 1);
      assertEquals(projects[0].n, 2); // s1 and sx are both in Project PS
      assertEquals(C.machines.filter((x: L) => x.a === env.shared.id && x.k === top.mc).length, 1);
      assertEquals(inTop(c.json, s1.id).pr, top.pr);
      assertEquals(inTop(c.json, s1.id).mc, top.mc);

      const again = inTop((await history(env.keys.viewer)).json, s1.id);
      assertEquals([again.pr, again.mc], [top.pr, top.mc]);
      assertNotEquals(inTop(h.json, sa.id).pr, inTop(h.json, sb.id).pr);

      for (const key of [env.keys.admin, env.keys.owner]) {
        const j = (await history(key)).json;
        assertEquals(j.conversations.hidden_names, undefined);
        const t = inTop(j, s1.id);
        assertEquals([t.pr, t.k, t.mc], [PS, MS, DN]);
      }
    });
  } finally {
    await rename(env.keys.admin, MS, "");
  }
});

Deno.test("M7 the order does not follow the names", OPTS, async () => {
  await seed();
  await withHidden(async () => {
    const h = (await history(env.keys.viewer)).json;
    const a = inTop(h, sa.id), b = inTop(h, sb.id);
    assert(a && b, "sa and sb are in the top list");
    const first = (list: L[], field: string, x: string, y: string) => {
      const ix = list.findIndex((e: L) => e.a === env.shared.id && e[field] === x);
      const iy = list.findIndex((e: L) => e.a === env.shared.id && e[field] === y);
      assert(ix >= 0 && iy >= 0, "both entries are listed");
      return ix < iy;
    };
    const [pLow, pHigh] = a.pr < b.pr ? [a.pr, b.pr] : [b.pr, a.pr];
    assert(first(h.conversations.projects, "pr", pLow, pHigh), "the smaller Project label comes first");
    const [mLow, mHigh] = a.mc < b.mc ? [a.mc, b.mc] : [b.mc, a.mc];
    assert(first(h.conversations.machines, "k", mLow, mHigh), "the smaller Machine label comes first");
  });
});

Deno.test("M8 a viewer narrows by label and a real name is refused", OPTS, async () => {
  await seed();
  await withHidden(async () => {
    const h = (await history(env.keys.viewer)).json;
    const t = inTop(h, s1.id);
    assert(t, "s1 is in the top list");
    const p = await conv(env.keys.viewer, { project: t.pr });
    assertEquals(p.status, 200, JSON.stringify(p.json));
    assert(inTop(p.json, s1.id), "s1 is in its Project");
    assertEquals(inTop(p.json, sa.id), undefined);
    assert(p.json.conversations.top.every((x: L) => x.pr === t.pr));
    const m = await conv(env.keys.viewer, { machine: t.mc });
    assertEquals(m.status, 200, JSON.stringify(m.json));
    assert(inTop(m.json, s1.id), "s1 is on its Machine");
    assertEquals(inTop(m.json, sa.id), undefined);
    assert(m.json.conversations.top.every((x: L) => x.mc === t.mc));

    const real = await conv(env.keys.viewer, { project: PS });
    const unknown = await conv(env.keys.viewer, { project: "Project AAAAAA" });
    assertEquals(real.status, 400);
    assertEquals(real.json.error, "Unknown Project.");
    assertEquals([unknown.status, unknown.json.error], [real.status, real.json.error]);
    const realM = await conv(env.keys.viewer, { machine: MS });
    const unknownM = await conv(env.keys.viewer, { machine: "Machine AAAAAA" });
    assertEquals(realM.status, 400);
    assertEquals(realM.json.error, "Unknown Machine.");
    assertEquals([unknownM.status, unknownM.json.error], [realM.status, realM.json.error]);

    const admin = await conv(env.keys.admin, { project: PS });
    assertEquals(admin.status, 200);
    assert(inTop(admin.json, s1.id), "admin narrows by the real name");
  });
});

Deno.test("M9 who can switch hide names", OPTS, async () => {
  await seed();
  const orig = { ...((await post("list", {}, env.keys.admin)).json.prefs ?? {}) };
  delete orig.hide_names;
  try {
    for (const key of [env.keys.viewer, env.keys.reporter]) {
      assertEquals((await post("set_hide_names", { on: true }, key)).status, 403);
    }
    assertEquals((await post("set_hide_names", { on: "yes" }, env.keys.admin)).status, 400);
    assertEquals((await post("set_hide_names", { on: true }, env.keys.owner)).status, 200);
    assertEquals((await post("list", {}, env.keys.viewer)).json.prefs?.hide_names, true);
    // A stale page saving another setting cannot switch it off.
    assertEquals((await post("set_prefs", { prefs: { ...orig, hide_names: false } }, env.keys.admin)).status, 200);
    assertEquals((await post("list", {}, env.keys.admin)).json.prefs?.hide_names, true);
    const t = inTop((await history(env.keys.viewer)).json, s1.id);
    assert(LABEL_PR.test(t.pr), "the viewer is still labelled");
    await hide(false);
    const j = (await history(env.keys.viewer)).json;
    assertEquals(j.conversations.hidden_names, undefined);
    assertEquals(inTop(j, s1.id).pr, PS);
  } finally {
    await hide(false);
    await post("set_prefs", { prefs: orig }, env.keys.admin);
  }
});

Deno.test("M13 the setup check covers Machines", OPTS, async () => {
  const j = (await post("list", {}, env.keys.admin)).json;
  assert(j.version >= 6, "function version");
  assertEquals(j.setup?.machines, true);
});

const HEX48 = /^[0-9a-f]{48}$/;
const putKeyBack = () => dbQuery("update claude_usage_config set reporter_key = $1 where id = 1", [env.keys.reporter]);
const sendReport = (key: string, id: string) => ingest([cv(env.shared.email, id, PS, MS, makeRow(at(2, 16)))], key);

Deno.test("M10 replacing the key stops the old one at once", OPTS, async () => {
  let k2 = "";
  try {
    const r = await post("rotate_reporter_key", {}, env.keys.admin);
    assertEquals(r.status, 200, JSON.stringify(r.json));
    k2 = r.json.reporter_key;
    assert(HEX48.test(k2), "48 hex characters");
    assertNotEquals(k2, env.keys.reporter);
    assertEquals((await sendReport(env.keys.reporter, "m10a")).status, 401);
    assertEquals((await sendReport(k2, "m10b")).status, 200);
    assertEquals((await post("get_reporter_key", {}, env.keys.owner)).json.reporter_key, k2);
  } finally {
    await putKeyBack();
  }
  assertEquals((await sendReport(env.keys.reporter, "m10c")).status, 200);
  assertEquals((await sendReport(k2, "m10d")).status, 401);
});

Deno.test("M11 a key changed elsewhere works at once", OPTS, async () => {
  const k3 = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
  try {
    await dbQuery("update claude_usage_config set reporter_key = $1 where id = 1", [k3]);
    assertEquals((await sendReport(env.keys.reporter, "m11a")).status, 401);
    assertEquals((await sendReport(k3, "m11b")).status, 200);
    assertEquals((await post("get_reporter_key", {}, env.keys.admin)).json.reporter_key, k3);
  } finally {
    await putKeyBack();
  }
  assertEquals((await sendReport(env.keys.reporter, "m11c")).status, 200);
  assertEquals((await sendReport(k3, "m11d")).status, 401);
});

Deno.test("M12 the Reporter key still only sends reports", OPTS, async () => {
  const calls: [string, Record<string, unknown>][] = [
    ["get_reporter_key", {}], ["rotate_reporter_key", {}], ["machines", {}],
    ["rename_machine", { name: MS, display_name: "x" }], ["set_hide_names", { on: true }],
  ];
  for (const [action, body] of calls) {
    const r = await post(action, body, env.keys.reporter);
    assertEquals(r.status, 403, action);
    assertEquals(r.json.error, REPORTER_ONLY, action);
    assertEquals("reporter_key" in r.json, false, action);
  }
  assertEquals((await post("get_reporter_key", {}, env.keys.admin)).json.reporter_key, env.keys.reporter);
});
