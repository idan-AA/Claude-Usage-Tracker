// Claude + Codex usage dashboard backend.
// One POST endpoint, body { action, ... }, header x-dashboard-key (owner key, admin key, view-only key, Reporter key, or empty for public view).
// The owner key can do everything the admin key can, and is the only key that sees personal accounts
// (their cards, their history and their part of Insights). Every other key acts as if they don't exist.
// The Reporter key can only send Conversation reports (action "ingest"); a Machine's Reporter uses it.
// Admin and owner read and replace the Reporter key, list and rename Machines, and switch hide names on or off.
import { createClient } from "npm:@supabase/supabase-js@2";

const CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
const AUTHORIZE_URL = "https://claude.ai/oauth/authorize";
const TOKEN_URL = "https://platform.claude.com/v1/oauth/token";
const REDIRECT_URI = "https://platform.claude.com/oauth/code/callback";
const SCOPE = "user:inference user:profile user:sessions:claude_code user:mcp_servers";
const USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const PROFILE_URL = "https://api.anthropic.com/api/oauth/profile";
const CACHE_MS = 90_000;
// Bump when the page needs something new from this function; the page warns when they don't match. 7: the account list sends Limits and no raw usage responses.
const VERSION = 8;
const MIN_FORCE_MS = 20_000;

const cors = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type, x-dashboard-key, authorization, apikey",
  "access-control-max-age": "86400",
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, "content-type": "application/json" } });

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const enc = new TextEncoder();
const b64 = (u: Uint8Array) => { let s = ""; for (const c of u) s += String.fromCharCode(c); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64url = (u: Uint8Array) => b64(u).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

let cfgCache: { seal: Uint8Array; dash: string; view: string; owner: string; reporterCol: boolean; pub: boolean; at: number } | null = null;
async function cfg() {
  if (cfgCache && Date.now() - cfgCache.at < 60_000) return cfgCache;
  // select * so the function still works before the database script adds owner_key or reporter_key
  const { data, error } = await db.from("claude_usage_config").select("*").eq("id", 1).single();
  if (error || !data) throw new Error("config missing");
  cfgCache = { seal: unb64(data.seal_key), dash: data.dashboard_key, view: data.view_key, owner: data.owner_key || "", reporterCol: "reporter_key" in data, pub: !!data.public_view, at: Date.now() };
  return cfgCache;
}
export type Role = "owner" | "admin" | "viewer" | "reporter";
const canEdit = (role: Role) => role === "owner" || role === "admin";
const canSee = (role: Role, acc: any) => role === "owner" || !acc?.personal;
// Changes to one account: a personal account is "not found" for anyone but the owner.
async function assertVisible(id: unknown, role: Role) {
  if (role === "owner") return;
  const { data, error } = await db.from("claude_usage_accounts").select("*").eq("id", String(id || "")).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.personal) throw new Error("That account no longer exists.");
}
async function hmac(key: Uint8Array, msg: string) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(msg)));
}
const verifierFor = async (state: string) => b64url(await hmac((await cfg()).seal, "pkce:" + state));
async function aesKey() {
  return crypto.subtle.importKey("raw", (await cfg()).seal, "AES-GCM", false, ["encrypt", "decrypt"]);
}
async function seal(plain: string, aad: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(aad) }, await aesKey(), enc.encode(plain)));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return b64(out);
}
async function unseal(blob: string, aad: string) {
  const u = unb64(blob);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: u.subarray(0, 12), additionalData: enc.encode(aad) }, await aesKey(), u.subarray(12));
  return new TextDecoder().decode(pt);
}
function safeEq(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function tokenPost(body: Record<string, string>) {
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 90_000);
  try {
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams(body).toString(), signal: ac.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      const err = new Error(`token endpoint ${res.status}: ${text.slice(0, 200)}`) as Error & { status?: number; reauth?: boolean };
      err.status = res.status;
      err.reauth = res.status === 401 || /invalid_grant/.test(text);
      throw err;
    }
    return JSON.parse(text);
  } finally { clearTimeout(t); }
}

async function start() {
  const state = b64url(crypto.getRandomValues(new Uint8Array(24)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(await verifierFor(state)))));
  const q = new URLSearchParams({
    code: "true", client_id: CLIENT_ID, response_type: "code", redirect_uri: REDIRECT_URI,
    scope: SCOPE, code_challenge: challenge, code_challenge_method: "S256", state,
  });
  return { url: `${AUTHORIZE_URL}?${q}` };
}

// Reconnect: put fresh tokens on an existing account row, so its name, order and history stay.
async function reconnectTarget(accountId: unknown, provider: string, role: Role) {
  if (!accountId) return null;
  const { data, error } = await db.from("claude_usage_accounts").select("*").eq("id", String(accountId)).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || !canSee(role, data)) throw new Error("That account no longer exists. Add it again instead.");
  if ((data.provider || "claude") !== provider) throw new Error("Provider mismatch for this account.");
  return data;
}
function checkSameAccount(target: any, email: string) {
  if (target?.account_email && email && target.account_email.toLowerCase() !== email.toLowerCase()) {
    throw new Error(`You signed in as ${email}, but this card is ${target.account_email}. Sign in with ${target.account_email} (a private window helps), or add ${email} as a new account.`);
  }
}
async function applyReconnect(id: string, row: Record<string, unknown>) {
  const { error } = await db.from("claude_usage_accounts").update({
    ...row, needs_reauth: false, last_error: null, last_fetched_at: null,
  }).eq("id", id);
  if (error) throw new Error(error.message);
  return { id, reconnected: true };
}

async function finish(name: string, pasted: string, accountId: unknown, role: Role, personal: boolean) {
  pasted = (pasted || "").trim();
  if (!pasted) throw new Error("Paste the code from Claude's page first.");
  const target = await reconnectTarget(accountId, "claude", role);
  const id = target ? target.id : crypto.randomUUID();
  let row: Record<string, unknown>;
  if (/^sk-ant-oat/.test(pasted)) {
    row = { kind: "setup_token", sealed_access: await seal(pasted, id), sealed_refresh: null, expires_at: 0, account_email: "" };
  } else if (/^[^\s#]+#[^\s#]+$/.test(pasted) && !pasted.startsWith("sk-")) {
    const i = pasted.indexOf("#");
    const code = pasted.slice(0, i), state = pasted.slice(i + 1);
    let j;
    try {
      j = await tokenPost({
        grant_type: "authorization_code", code, state, client_id: CLIENT_ID,
        redirect_uri: REDIRECT_URI, code_verifier: await verifierFor(state),
      });
    } catch (e) {
      throw new Error("That code belongs to an earlier sign-in attempt or was already used. Click Sign in again, approve, and paste the whole code once. (" + (e as Error).message + ")");
    }
    row = {
      kind: "oauth",
      sealed_access: await seal(j.access_token, id),
      sealed_refresh: j.refresh_token ? await seal(j.refresh_token, id + ":r") : null,
      expires_at: j.expires_in ? Date.now() + j.expires_in * 1000 : 0,
      account_email: j.account?.email_address ?? "",
    };
  } else {
    throw new Error("That doesn't look like a sign-in code (CODE#STATE) or a setup token (sk-ant-oat...). API keys have no subscription usage to show.");
  }
  if (target) {
    checkSameAccount(target, row.account_email as string);
    if (!row.account_email) delete row.account_email;
    return applyReconnect(id, { ...row, token_tail: pasted.slice(-4) });
  }
  const { count } = await db.from("claude_usage_accounts").select("id", { count: "exact", head: true });
  const finalName = (name || "").trim() || (row.account_email as string) || "Claude account";
  const { error } = await db.from("claude_usage_accounts").insert({
    id, name: finalName, token_tail: pasted.slice(-4), sort_order: count ?? 0, ...row,
    ...(personal && role === "owner" ? { personal: true } : {}),
  });
  if (error) throw new Error(error.message);
  return { id };
}

// Refresh tokens rotate on use. If two requests refresh at once, the loser gets invalid_grant even though
// the account is fine: re-read the row and use the token the winner stored before giving up.
async function rotatedElsewhere(acc: any): Promise<string | null> {
  const { data } = await db.from("claude_usage_accounts").select("sealed_access, sealed_refresh, expires_at").eq("id", acc.id).maybeSingle();
  if (data && data.sealed_refresh !== acc.sealed_refresh && (!data.expires_at || data.expires_at > Date.now() + 60_000)) {
    return unseal(data.sealed_access, acc.id);
  }
  return null;
}

async function accessTokenFor(acc: any): Promise<string> {
  if (acc.kind === "oauth" && acc.sealed_refresh && acc.expires_at && Date.now() >= acc.expires_at - 10 * 60_000) {
    const rt = await unseal(acc.sealed_refresh, acc.id + ":r");
    let j;
    try {
      j = await tokenPost({ grant_type: "refresh_token", refresh_token: rt, client_id: CLIENT_ID });
    } catch (e) {
      const other = await rotatedElsewhere(acc);
      if (other) return other;
      throw e;
    }
    const upd = {
      sealed_access: await seal(j.access_token, acc.id),
      sealed_refresh: j.refresh_token ? await seal(j.refresh_token, acc.id + ":r") : acc.sealed_refresh,
      expires_at: j.expires_in ? Date.now() + j.expires_in * 1000 : 0,
    };
    await db.from("claude_usage_accounts").update(upd).eq("id", acc.id);
    return j.access_token;
  }
  return unseal(acc.sealed_access, acc.id);
}

async function getJson(url: string, token: string) {
  const res = await fetch(url, {
    headers: {
      authorization: `Bearer ${token}`,
      "anthropic-beta": "oauth-2025-04-20",
      "content-type": "application/json",
      "user-agent": "claude-usage-dashboard/1.0",
    },
  });
  const text = await res.text();
  if (!res.ok) {
    const err = new Error(`${res.status}: ${text.slice(0, 200)}`) as Error & { status?: number };
    err.status = res.status; throw err;
  }
  return JSON.parse(text);
}

// Codex (ChatGPT) accounts: device-code sign-in with the Codex CLI's public client, all from this function.
const CODEX_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
const CODEX_ISSUER = "https://auth.openai.com";
const CODEX_USAGE_URL = "https://chatgpt.com/backend-api/wham/usage";
const CODEX_PENDING_AAD = "codex-pending";
const CODEX_PENDING_MS = 15 * 60_000;

async function codexFetch(url: string, init: RequestInit) {
  const res = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  let data: any = null;
  try { data = JSON.parse(text); } catch { /* non-JSON body */ }
  return { status: res.status, ok: res.ok, data, text };
}
function jwtClaims(jwt: string): any {
  try {
    const part = (jwt || "").split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(new TextDecoder().decode(unb64(part + "=".repeat((4 - part.length % 4) % 4))));
  } catch { return {}; }
}
const jwtExpiry = (jwt: string) => { const e = jwtClaims(jwt).exp; return typeof e === "number" ? e * 1000 : 0; };

async function codexStart() {
  const r = await codexFetch(`${CODEX_ISSUER}/api/accounts/deviceauth/usercode`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_id: CODEX_CLIENT_ID }),
  });
  const code = r.data?.user_code ?? r.data?.usercode;
  if (!r.ok || !r.data?.device_auth_id || !code) throw new Error(`OpenAI did not start a device sign-in (${r.status}).`);
  // The pending attempt is carried by the browser as a sealed blob, so nothing is stored until sign-in completes.
  const id = await seal(JSON.stringify({ d: r.data.device_auth_id, u: code, t: Date.now() }), CODEX_PENDING_AAD);
  return { id, url: `${CODEX_ISSUER}/codex/device`, code };
}

async function finishCodex(attempt: string, name: string, accountId: unknown, role: Role, personal: boolean) {
  const target = await reconnectTarget(accountId, "codex", role);
  let p: { d: string; u: string; t: number };
  try { p = JSON.parse(await unseal(String(attempt || ""), CODEX_PENDING_AAD)); }
  catch { throw new Error("Start Codex sign-in again."); }
  if (Date.now() - p.t > CODEX_PENDING_MS) throw new Error("That device code expired. Start Codex sign-in again.");
  const poll = await codexFetch(`${CODEX_ISSUER}/api/accounts/deviceauth/token`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ device_auth_id: p.d, user_code: p.u }),
  });
  if (poll.status === 403 || poll.status === 404) return { pending: true };
  if (!poll.ok || !poll.data?.authorization_code) throw new Error(`OpenAI sign-in failed (${poll.status}). Start Codex sign-in again.`);
  const ex = await codexFetch(`${CODEX_ISSUER}/oauth/token`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code", client_id: CODEX_CLIENT_ID, code: poll.data.authorization_code,
      redirect_uri: `${CODEX_ISSUER}/deviceauth/callback`, code_verifier: poll.data.code_verifier,
    }).toString(),
  });
  if (!ex.ok || !ex.data?.access_token) throw new Error(`OpenAI token exchange failed (${ex.status}). Start Codex sign-in again.`);
  const claims = jwtClaims(ex.data.id_token);
  const auth = claims["https://api.openai.com/auth"] || {};
  const email = claims.email || claims["https://api.openai.com/profile"]?.email || "";
  if (target) {
    checkSameAccount(target, email);
    const id = target.id;
    return applyReconnect(id, {
      kind: "oauth", ...(email ? { account_email: email } : {}),
      last_profile: { ...(target.last_profile || {}), ...(auth.chatgpt_plan_type ? { plan: auth.chatgpt_plan_type } : {}), ...(auth.chatgpt_account_id ? { account_id: auth.chatgpt_account_id } : {}) },
      sealed_access: await seal(ex.data.access_token, id),
      sealed_refresh: ex.data.refresh_token ? await seal(ex.data.refresh_token, id + ":r") : null,
      expires_at: jwtExpiry(ex.data.access_token),
    });
  }
  const id = crypto.randomUUID();
  const { count } = await db.from("claude_usage_accounts").select("id", { count: "exact", head: true });
  const { error } = await db.from("claude_usage_accounts").insert({
    id, provider: "codex", kind: "oauth", name: String(name || "").trim().slice(0, 80) || email || "Codex account",
    account_email: email, last_profile: { plan: auth.chatgpt_plan_type || "", account_id: auth.chatgpt_account_id || "" },
    token_tail: "", sealed_access: await seal(ex.data.access_token, id),
    sealed_refresh: ex.data.refresh_token ? await seal(ex.data.refresh_token, id + ":r") : null,
    expires_at: jwtExpiry(ex.data.access_token), sort_order: count ?? 0,
    ...(personal && role === "owner" ? { personal: true } : {}),
  });
  if (error) throw new Error(error.message);
  return { id };
}

async function codexRefreshToken(acc: any): Promise<string> {
  const r = await codexFetch(`${CODEX_ISSUER}/oauth/token`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ grant_type: "refresh_token", client_id: CODEX_CLIENT_ID, refresh_token: await unseal(acc.sealed_refresh, acc.id + ":r") }),
  });
  if (!r.ok || !r.data?.access_token) {
    const other = await rotatedElsewhere(acc);
    if (other) return other;
    const err = new Error(`token refresh ${r.status}: ${r.text.slice(0, 200)}`) as Error & { status?: number; reauth?: boolean };
    err.status = r.status === 400 ? 401 : r.status;
    err.reauth = r.status === 400 || r.status === 401;
    throw err;
  }
  await db.from("claude_usage_accounts").update({
    sealed_access: await seal(r.data.access_token, acc.id),
    sealed_refresh: r.data.refresh_token ? await seal(r.data.refresh_token, acc.id + ":r") : acc.sealed_refresh,
    expires_at: jwtExpiry(r.data.access_token),
  }).eq("id", acc.id);
  return r.data.access_token;
}

async function codexUsage(acc: any) {
  const get = (token: string) => codexFetch(CODEX_USAGE_URL, {
    headers: {
      authorization: `Bearer ${token}`, "user-agent": "codex-cli", accept: "application/json",
      ...(acc.last_profile?.account_id ? { "chatgpt-account-id": acc.last_profile.account_id } : {}),
    },
  });
  const stale = acc.sealed_refresh && acc.expires_at && Date.now() >= acc.expires_at - 10 * 60_000;
  let r = await get(stale ? await codexRefreshToken(acc) : await unseal(acc.sealed_access, acc.id));
  if (r.status === 401 && acc.sealed_refresh && !stale) r = await get(await codexRefreshToken(acc));
  if (!r.ok || !r.data) {
    const err = new Error(`${r.status}: ${r.text.slice(0, 200)}`) as Error & { status?: number };
    err.status = r.status; throw err;
  }
  const windows: unknown[] = [];
  const add = (key: string, bucket: string, rl: any) => {
    for (const slot of ["primary", "secondary"]) {
      const w = rl?.[slot + "_window"];
      if (!w || typeof w.used_percent !== "number") continue;
      windows.push({
        key: `codex:${key}:${slot}`, bucket, slot,
        minutes: w.limit_window_seconds ? Math.ceil(w.limit_window_seconds / 60) : null,
        percent: w.used_percent, resets_at: w.reset_at ? new Date(w.reset_at * 1000).toISOString() : null,
      });
    }
  };
  add("codex", "Codex", r.data.rate_limit);
  for (const x of Array.isArray(r.data.additional_rate_limits) ? r.data.additional_rate_limits : []) {
    if (x?.limit_name) add(String(x.limit_name), String(x.limit_name), x.rate_limit);
  }
  return { windows, plan: typeof r.data.plan_type === "string" ? r.data.plan_type : "" };
}

// Usage history: one row per account per check (every 5 minutes from pg_cron), with each limit flattened to
// { key, label, kind, percent, resets_at }. kind is session (5-hour), weekly (the main weekly limit),
// surface (weekly points per product: Claude Code, chat, ...; of_limit marks rows that hold points rather than a share),
// model (weekly points used by a model that has its own cap, e.g. Fable), extra (paid extra usage credits),
// spend (usage credits in dollars, used_usd) or other (model or app limits).
// Precise percents are used when the provider gives them, so point totals are not rounded on every check.
// The same rows feed the account cards (claudeCard, codexCard): claudeRows is the only code that reads a Claude usage response,
// codexRows the only code that reads stored Codex windows. Blocked is decided once, in availabilityOf.
// The account list never sends a raw usage response to anyone; the spend row (spendRow) goes to the owner and admins only.
// When nothing changed since the last row, a new row is only written every IDLE_SNAPSHOT_MS, to save space.
const SNAPSHOT_MS = 4 * 60_000;
const IDLE_SNAPSHOT_MS = 30 * 60_000;
const RAW_EVERY_MS = 60 * 60_000;
const isNum = (n: unknown): n is number => typeof n === "number" && isFinite(n);
const humanize = (k: string) => { const s = k.replace(/_/g, " ").trim(); return s.charAt(0).toUpperCase() + s.slice(1); };
// Only the Session limit and the Weekly limit can make an Account Blocked (glossary).
const countsTowardBlocked = (kind: string): boolean => kind === "session" || kind === "weekly";
export type LimitRow = {
  key: string;
  label: string;
  kind: "session" | "weekly" | "other" | "extra";
  percent: number | null;
  resets_at: string | null;
  blocks: boolean;
  no_session: boolean;
  not_in_use: boolean;
  critical: boolean;
  used_credits?: number;
  monthly_limit?: number;
};
export type Availability = { percent: number | null; blocked: boolean; until: string | null };
export type ProductShare = { key: string; label: string; percent: number };
export type AccountCard = { limits: LimitRow[]; availability: Availability; session_resets_at: string | null; product_shares: ProductShare[] };
type ClaudeRow = {
  key: string; label: string; kind: string; percent: number | null; resets_at: string | null; facts: Record<string, unknown>;
  blocks: boolean; no_session: boolean; not_in_use: boolean; critical: boolean; card_only: boolean;
};
function claudeRows(usage: any): ClaudeRow[] {
  const out: ClaudeRow[] = [];
  if (!usage || typeof usage !== "object") return out;
  const seen = new Set<string>();
  const push = (key: string, label: string, kind: string, p: unknown, r: unknown, facts?: Record<string, unknown>, marks?: { not_in_use?: boolean; critical?: boolean }) => {
    if (seen.has(key) || !isNum(p)) return;
    seen.add(key);
    out.push({
      key, label, kind, percent: p, resets_at: typeof r === "string" ? r : null, facts: facts || {},
      blocks: countsTowardBlocked(kind), no_session: false,
      not_in_use: !!marks?.not_in_use, critical: !!marks?.critical, card_only: false,
    });
  };
  const limits = Array.isArray(usage.limits) ? usage.limits : [];
  const scopeName = (l: any) => {
    const s = l && l.scope && typeof l.scope === "object" ? l.scope : {};
    return String(s.model?.display_name || s.surface?.display_name || (typeof s.surface === "string" ? s.surface : "") || "");
  };
  // A Model limit that arrives both as an old-style seven_day_<model> field and in the limits list is kept once, as the one from the limits list.
  const scopedNames = new Set<string>();
  for (const l of limits) {
    if (!l || typeof l !== "object" || l.kind !== "weekly_scoped") continue;
    if (isNum(l.percent_precise) || isNum(l.percent)) scopedNames.add((scopeName(l) || "Scoped").toLowerCase());
  }
  for (const [k, v] of Object.entries(usage)) {
    // Only the documented limits: the response also carries unreleased fields under codenames (harbor_lantern, ...).
    if (!/^(five_hour|seven_day(_[a-z_]+)?)$/.test(k) || k === "seven_day_breakdown") continue;
    const m = v as any;
    if (!m || typeof m !== "object" || !isNum(m.utilization)) continue;
    if (k.startsWith("seven_day_")) {
      const model = k === "seven_day_oauth_apps" ? "apps" : k.slice(10).toLowerCase();
      if (scopedNames.has(model)) continue;
    }
    const label = k === "five_hour" ? "Session (5-hour)" : k === "seven_day" ? "Weekly / all models" : k.startsWith("seven_day_") ? "Weekly / " + humanize(k.slice(10)) : humanize(k);
    push(k, label, k === "five_hour" ? "session" : k === "seven_day" ? "weekly" : "other", isNum(m.utilization_precise) ? m.utilization_precise : m.utilization, m.resets_at);
  }
  for (const l of limits) {
    if (!l || typeof l !== "object") continue;
    const sl = scopeName(l);
    const p = isNum(l.percent_precise) ? l.percent_precise : l.percent;
    const marks = { not_in_use: l.is_active === false, critical: l.severity === "critical" };
    if (l.kind === "five_hour" || l.kind === "session") push("five_hour", "Session (5-hour)", "session", p, l.resets_at, undefined, marks);
    else if (l.kind === "weekly_all") push("seven_day", "Weekly / all models", "weekly", p, l.resets_at, undefined, marks);
    else if (l.kind === "weekly_scoped") push("scoped:" + (sl || "Scoped"), "Weekly / " + (sl || "Scoped"), "other", p, l.resets_at, undefined, marks);
    else push(`limit:${l.kind || ""}:${sl}`, humanize(String(l.kind || "limit")) + (sl ? " / " + sl : ""), "other", p, l.resets_at, undefined, marks);
  }
  // Weekly points used by each model that has its own cap: its % of that cap times the cap's share of the weekly limit.
  const weeklyReset = usage.seven_day?.resets_at;
  for (const sh of Array.isArray(usage.weekly_scoped_shares) ? usage.weekly_scoped_shares : []) {
    const l = sh && isNum(sh.limit_index) ? limits[sh.limit_index] : null;
    if (!l) continue;
    const sl = scopeName(l) || "Scoped";
    const lp = isNum(l.percent_precise) ? l.percent_precise : l.percent;
    const pts = isNum(lp) && isNum(sh.allowance_percent_of_weekly) ? lp * sh.allowance_percent_of_weekly / 100 : sh.used_percent_of_weekly;
    if (isNum(pts)) push("model:" + sl.toLowerCase(), sl, "model", Math.round(pts * 100) / 100, typeof weeklyReset === "string" ? weeklyReset : l.resets_at);
  }
  const bd = usage.seven_day_breakdown;
  for (const r of bd && Array.isArray(bd.rows) ? bd.rows : []) {
    // percent is the product's share of usage; percent_of_limit is the weekly points it used, which is what we count.
    if (r && isNum(r.percent_of_limit)) push("surface:" + String(r.key || r.display_name || "other"), String(r.display_name || humanize(String(r.key || "Other"))), "surface", r.percent_of_limit, weeklyReset, { of_limit: true });
  }
  const sp = usage.spend;
  if (sp && typeof sp === "object" && sp.used && isNum(sp.used.amount_minor)) {
    const usd = sp.used.amount_minor / Math.pow(10, isNum(sp.used.exponent) ? sp.used.exponent : 2);
    if (usd > 0 || sp.enabled === true) push("spend", "Usage credits ($)", "spend", isNum(sp.percent) ? sp.percent : 0, null, { used_usd: usd });
  }
  const x = usage.extra_usage;
  if (x && typeof x === "object" && x.is_enabled === true) {
    const facts = {
      ...(isNum(x.used_credits) ? { used_credits: x.used_credits } : {}), ...(isNum(x.monthly_limit) ? { monthly_limit: x.monthly_limit } : {}),
    };
    if (isNum(x.utilization)) push("extra_usage", "Extra usage", "extra", x.utilization, null, facts);
    else if (!seen.has("extra_usage")) {
      // Card only: Extra usage without a numeric percent is shown but never written to history.
      out.push({ key: "extra_usage", label: "Extra usage", kind: "extra", percent: null, resets_at: null, facts, blocks: false, no_session: false, not_in_use: false, critical: false, card_only: true });
    }
  }
  // Card only: with no Session limit the card still shows one, at 0% with the no_session marker (the page writes "No active session").
  if (!out.some((r) => r.key === "five_hour")) {
    out.push({ key: "five_hour", label: "Session (5-hour)", kind: "session", percent: 0, resets_at: null, facts: {}, blocks: true, no_session: true, not_in_use: false, critical: false, card_only: true });
  }
  return out;
}
type CodexRow = { key: string; label: string; kind: "session" | "weekly" | "other"; percent: number; resets_at: string | null; minutes: number | null };
// A Codex window: the main bucket (Codex) of 600 minutes or less is the Session limit, its 10080-minute window the Weekly limit;
// anything else, including every additional bucket, is other.
function codexRows(windows: unknown[]): CodexRow[] {
  const out: CodexRow[] = [];
  for (const w of windows as any[]) {
    if (!isNum(w?.percent)) continue;
    const main = w.bucket === "Codex";
    const kind = main && w.minutes === 10080 ? "weekly" : main && isNum(w.minutes) && w.minutes <= 600 ? "session" : "other";
    const dur = w.minutes === 10080 ? "Weekly" : isNum(w.minutes) && w.minutes % 60 === 0 ? `${w.minutes / 60}-hour` : w.minutes ? `${w.minutes}-minute` : humanize(String(w.slot || ""));
    out.push({ key: w.key, label: `${w.bucket} / ${dur}`, kind, percent: w.percent, resets_at: w.resets_at ?? null, minutes: w.minutes ?? null });
  }
  return out;
}
export function meterRows(usage: any): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  if (!usage || typeof usage !== "object") return out;
  if (Array.isArray(usage.codex_windows)) return codexRows(usage.codex_windows);
  return claudeRows(usage).filter((r) => !r.card_only).map((r) => ({ key: r.key, label: r.label, kind: r.kind, percent: r.percent, resets_at: r.resets_at, ...r.facts }));
}
// The Account's availability from its Limits: the highest percent among the rows that count toward Blocked,
// Blocked at 100%, available again at the latest reset among the full ones.
function availabilityOf(limits: LimitRow[]): Availability {
  const counting = limits.filter((r) => r.blocks && !r.no_session && isNum(r.percent));
  let availability: Availability = { percent: null, blocked: false, until: null };
  if (counting.length) {
    const percent = Math.max(...counting.map((r) => r.percent as number));
    let until: string | null = null, best = -Infinity;
    for (const r of counting) {
      if ((r.percent as number) < 100 || !r.resets_at) continue;
      const t = Date.parse(r.resets_at);
      if (!isNaN(t) && t > best) { best = t; until = r.resets_at; }
    }
    availability = { percent, blocked: percent >= 100, until };
  }
  return availability;
}
// What a Claude account card shows, drawn from the same rows. Blocked counts only the Session limit and the Weekly limit:
// a full Model limit or any other Limit never makes an Account Blocked.
export function claudeCard(usage: unknown, withCredits: boolean): AccountCard {
  const rank = (k: string) => k === "five_hour" ? 0 : k === "seven_day" ? 1 : k.startsWith("scoped:") ? 2 : k.startsWith("seven_day_") ? 3 : k.startsWith("limit:") ? 4 : k === "extra_usage" ? 5 : 4;
  const rows = claudeRows(usage)
    .filter((r) => ["session", "weekly", "other", "extra"].includes(r.kind))
    .map((r, i) => ({ r, i }))
    .sort((a, b) => rank(a.r.key) - rank(b.r.key) || a.i - b.i)
    .map((x) => x.r);
  const limits: LimitRow[] = rows.map((r) => {
    const row: LimitRow = {
      key: r.key, label: r.label, kind: r.kind as LimitRow["kind"], percent: r.percent, resets_at: r.resets_at,
      blocks: r.blocks, no_session: r.no_session, not_in_use: r.not_in_use, critical: r.critical,
    };
    if (r.kind === "extra" && withCredits) {
      if (isNum(r.facts.used_credits)) row.used_credits = r.facts.used_credits;
      if (isNum(r.facts.monthly_limit)) row.monthly_limit = r.facts.monthly_limit;
    }
    return row;
  });
  const availability = availabilityOf(limits);
  const five = limits.find((r) => r.key === "five_hour");
  const bd = (usage as any)?.seven_day_breakdown;
  const product_shares: ProductShare[] = (bd && Array.isArray(bd.rows) ? bd.rows : [])
    .filter((r: any) => r && typeof r === "object" && isNum(r.percent) && r.percent > 0)
    .map((r: any) => ({ key: String(r.key || ""), label: String(r.display_name || humanize(String(r.key || "Other"))), percent: r.percent as number }))
    .sort((a: ProductShare, b: ProductShare) => b.percent - a.percent);
  return { limits, availability, session_resets_at: five && !five.no_session ? five.resets_at : null, product_shares };
}
// What a Codex account card shows, drawn from the same rows as Codex history. Codex reports no Products and no markers.
export function codexCard(usage: unknown): AccountCard {
  const u = usage as any;
  const windows = u && typeof u === "object" && Array.isArray(u.codex_windows) ? u.codex_windows : [];
  const rank = (k: string) => k === "session" ? 0 : k === "weekly" ? 1 : 2;
  const limits: LimitRow[] = codexRows(windows)
    .map((r, i) => ({ r, i }))
    .sort((a, b) => rank(a.r.kind) - rank(b.r.kind) || a.i - b.i)
    .map(({ r }) => ({
      // History keeps whatever reset was stored (codexRows is unchanged on purpose); the card takes only a time string.
      key: r.key, label: r.label, kind: r.kind, percent: r.percent,
      resets_at: typeof r.resets_at === "string" ? r.resets_at : null,
      blocks: countsTowardBlocked(r.kind), no_session: false, not_in_use: false, critical: false,
    }));
  const session = limits.find((r) => r.kind === "session");
  return { limits, availability: availabilityOf(limits), session_resets_at: session ? session.resets_at : null, product_shares: [] };
}
export type SpendRow = { key: "spend"; label: string; kind: "spend"; percent: number; resets_at: null; used_usd: number };
// The spend row (usage credits in dollars), exactly as history stores it, or null when the response has none.
export function spendRow(usage: unknown): SpendRow | null {
  const r = claudeRows(usage).find((x) => x.kind === "spend");
  if (!r || !isNum(r.percent) || !isNum(r.facts.used_usd)) return null;
  return { key: "spend", label: r.label, kind: "spend", percent: r.percent, resets_at: null, used_usd: r.facts.used_usd };
}
async function maybeSnapshot(acc: any, usage: unknown, upd: Record<string, unknown>) {
  const last = acc.last_snapshot_at ? new Date(acc.last_snapshot_at).getTime() : 0;
  const since = Date.now() - last;
  if (since < SNAPSHOT_MS) return;
  const meters = meterRows(usage);
  if (!meters.length) return;
  const sig = JSON.stringify(meters.map((m) => [m.key, m.percent, m.resets_at, m.used_credits ?? null, m.used_usd ?? null]));
  if (sig === acc.last_snapshot_sig && since < IDLE_SNAPSHOT_MS) return;
  const rawDue = !acc.last_raw_at || Date.now() - new Date(acc.last_raw_at).getTime() >= RAW_EVERY_MS;
  const { error } = await db.from("claude_usage_history").insert({
    account_id: acc.id, provider: acc.provider || "claude", account_name: acc.name || "", account_email: acc.account_email || "",
    plan: publicView(acc).plan || "", meters, usage: rawDue ? usage : null,
    ...(acc.personal ? { personal: true } : {}),
  });
  if (error) { console.error("history insert failed", error.message); return; }
  const now = new Date().toISOString();
  upd.last_snapshot_at = now; upd.last_snapshot_sig = sig;
  if (rawDue) upd.last_raw_at = now;
}

async function refreshAccount(acc: any, force: boolean) {
  const age = acc.last_fetched_at ? Date.now() - new Date(acc.last_fetched_at).getTime() : Infinity;
  if (age < (force ? MIN_FORCE_MS : CACHE_MS)) return acc;
  // A dead sign-in only gets retried when someone clicks Refresh, not on every background check.
  if (acc.needs_reauth && !force) return acc;
  const upd: Record<string, unknown> = { last_fetched_at: new Date().toISOString() };
  try {
    if (acc.provider === "codex") {
      const u = await codexUsage(acc);
      upd.last_usage = { codex_windows: u.windows };
      upd.last_error = null; upd.needs_reauth = false;
      if (u.plan && u.plan !== acc.last_profile?.plan) upd.last_profile = { ...(acc.last_profile || {}), plan: u.plan };
    } else {
      const token = await accessTokenFor(acc);
      upd.last_usage = await getJson(USAGE_URL, token);
      upd.last_error = null; upd.needs_reauth = false;
      try {
        const p = await getJson(PROFILE_URL, token);
        upd.last_profile = p;
        const email = p?.account?.email_address ?? p?.account?.email;
        if (email && !acc.account_email) upd.account_email = email;
      } catch { /* optional */ }
    }
    await maybeSnapshot(acc, upd.last_usage, upd);
  } catch (e) {
    const s = (e as any).status;
    const reauth = (e as any).reauth === true || s === 401 || s === 403;
    if (reauth) upd.needs_reauth = true;
    upd.last_error = reauth
      ? "Sign-in expired. Click Reconnect and sign in again; the name and history are kept."
      : s === 429 ? (acc.provider === "codex" ? "OpenAI" : "Claude") + " is rate-limiting usage checks right now; showing the last numbers."
      : (e as Error).message;
  }
  const { error } = await db.from("claude_usage_accounts").update(upd).eq("id", acc.id);
  if (error) {
    // Database script not re-run yet: save the usage anyway, without the newer columns.
    const base: Record<string, unknown> = {};
    for (const k of ["last_fetched_at", "last_usage", "last_profile", "last_error", "account_email"]) if (k in upd) base[k] = upd[k];
    await db.from("claude_usage_accounts").update(base).eq("id", acc.id);
  }
  return { ...acc, ...upd };
}

export function publicView(a: any, role: Role = "admin") {
  const admin = canEdit(role);
  const p = a.last_profile || {};
  const org = p.organization || {};
  let plan = "";
  if (p.account?.has_claude_max || /max/i.test(org.organization_type || "")) plan = "Max";
  else if (p.account?.has_claude_pro || /pro/i.test(org.organization_type || "")) plan = "Pro";
  else if (org.organization_type) plan = String(org.organization_type).replace(/^claude_/, "");
  return {
    id: a.id, name: a.name, email: admin ? a.account_email : "", kind: a.kind, tail: admin ? a.token_tail : "",
    provider: a.provider || "claude", plan: a.provider === "codex" ? ["Codex", p.plan].filter(Boolean).join(" / ") : plan, tier: org.rate_limit_tier || "",
    fetched_at: a.last_fetched_at, error: a.last_error, needs_reauth: !!a.needs_reauth,
    team: a.team || "", monthly_cost: !admin || a.monthly_cost == null ? null : Number(a.monthly_cost),
    personal: !!a.personal,
    ...(a.provider === "codex" ? codexCard(a.last_usage) : claudeCard(a.last_usage, admin)),
    // Dollar figures go to the owner and admins only. The raw usage response goes to no one.
    ...(admin ? { spend: a.provider === "codex" ? null : spendRow(a.last_usage) } : {}),
  };
}

async function list(force: boolean, role: Role) {
  const { data, error } = await db.from("claude_usage_accounts").select("*").order("sort_order").order("created_at");
  if (error) throw new Error(error.message);
  // Every account is refreshed (the 5-minute check runs with the admin key and must cover personal ones too),
  // but only the owner gets personal accounts back.
  const out = await Promise.all((data || []).map((a) => refreshAccount(a, force).catch((e) => ({ ...a, last_error: String(e?.message || e) }))));
  const { data: c } = await db.from("claude_usage_config").select("prefs").eq("id", 1).single();
  return {
    accounts: out.filter((a) => canSee(role, a)).map((a) => publicView(a, role)), role, now: new Date().toISOString(),
    prefs: c?.prefs ?? {}, version: VERSION, setup: await setupState(),
  };
}

// What the database script has created, so the page can say exactly what is missing.
let setupCache: { v: Record<string, boolean>; at: number } | null = null;
async function setupState() {
  if (setupCache && Date.now() - setupCache.at < 60_000) return setupCache.v;
  const a = await db.from("claude_usage_accounts").select("needs_reauth, last_snapshot_sig, team, monthly_cost").limit(1);
  const h = await db.from("claude_usage_history").select("id").limit(1);
  const r = await db.rpc("claude_usage_report", { p_since: new Date().toISOString(), p_until: new Date().toISOString(), p_tz: "UTC", p_personal: false });
  const p = await db.from("claude_usage_history").select("personal").limit(1);
  const c = await db.from("claude_usage_conversations").select("conversation_id").limit(1);
  const mc = await db.from("claude_usage_machines").select("name").limit(1);
  const cr = await db.rpc("claude_usage_conversations_report", { p_since: new Date().toISOString(), p_until: new Date().toISOString(), p_tz: "UTC", p_personal: false });
  const ml = await db.rpc("claude_usage_machine_list", { p_personal: false });
  const nm = await db.rpc("claude_usage_conversation_names", { p_since: new Date().toISOString(), p_until: new Date().toISOString(), p_personal: false });
  const v = { reconnect: !a.error, history: !h.error, report: !r.error, personal: !p.error && !r.error, conversations: !c.error && !mc.error && !cr.error && (await cfg()).reporterCol, machines: !ml.error && !nm.error };
  setupCache = { v, at: Date.now() };
  return v;
}

// Insights: everything the History view needs for a time range, computed in the database
// (claude_usage_report), plus the same totals for the range just before it, for trends.
async function validTz(tz: unknown) {
  const t = String(tz || "UTC").slice(0, 64);
  try { new Intl.DateTimeFormat("en-US", { timeZone: t }); return t; } catch { return "UTC"; }
}
async function history(daysIn: unknown, tzIn: unknown, role: Role) {
  const days = Math.min(400, Math.max(1, Math.floor(Number(daysIn) || 30)));
  const tz = await validTz(tzIn);
  const now = Date.now();
  const iso = (t: number) => new Date(t).toISOString();
  const p_personal = role === "owner";
  const [cur, prev, conv] = await Promise.all([
    db.rpc("claude_usage_report", { p_since: iso(now - days * 86_400_000), p_until: iso(now), p_tz: tz, p_personal }),
    db.rpc("claude_usage_report", { p_since: iso(now - 2 * days * 86_400_000), p_until: iso(now - days * 86_400_000), p_tz: tz, p_summary: true, p_personal }),
    db.rpc("claude_usage_conversations_report", { p_since: iso(now - days * 86_400_000), p_until: iso(now), p_tz: tz, p_personal, p_opts: { top: 25 } }),
  ]);
  if (cur.error) throw new Error("History report is not set up yet: run the database script again. (" + cur.error.message + ")");
  const { data: all } = await db.from("claude_usage_accounts").select("*");
  const accs = (all || []).filter((a) => canSee(role, a));
  // Dollar figures (usage credits spent) are costs, which only admins and the owner see.
  if (!canEdit(role)) for (const r of [cur.data, prev.error ? null : prev.data]) {
    for (const k of ["totals", "daily"]) for (const x of (r && Array.isArray(r[k]) ? r[k] : [])) delete x.u;
  }
  // The Conversation part never fails Insights: a missing table or function gives null. Emails are for admins and the owner only.
  const conversations = conv.error || !conv.data ? null : conv.data;
  if (conversations && !canEdit(role)) for (const x of (Array.isArray(conversations.top) ? conversations.top : [])) delete x.e;
  // View-only callers get neutral Project and Machine labels when the hide names switch is on.
  if (conversations && role === "viewer" && await hideNamesOn()) await neutralize(conversations);
  return {
    days, tz, now: iso(now), version: VERSION, report: cur.data, previous: prev.error ? null : prev.data, conversations,
    accounts: accs.map((a) => ({ id: a.id, name: a.name, provider: a.provider, team: a.team || "", monthly_cost: !canEdit(role) || a.monthly_cost == null ? null : Number(a.monthly_cost), plan: publicView(a).plan, personal: !!a.personal })),
  };
}

// Conversation reports. A Reporter on a Machine sends one summary per Conversation per UTC day, model and agent kind.
// Nothing is stored unless the whole batch is valid; the first problem is reported as "<path>: <problem>".
const MAX_BODY = 1_000_000;
const MAX_CONVERSATIONS = 200, MAX_ROWS_PER_CONVERSATION = 500, MAX_ROWS_PER_BATCH = 2000;
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const NO_CTRL = /[\u0000-\u001f\u007f]/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+$/;
const STAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
function validateIngest(body: any): Record<string, unknown>[] {
  const bad = (path: string, problem: string): never => { throw new Error(`${path}: ${problem}`); };
  const only = (o: Record<string, unknown>, path: string, required: string[], optional: string[] = []) => {
    for (const k of Object.keys(o)) if (!required.includes(k) && !optional.includes(k)) bad(`${path}.${k}`, "unknown field");
    for (const k of required) if (!(k in o)) bad(`${path}.${k}`, "required");
  };
  const str = (v: unknown, path: string, min: number, max: number, re?: RegExp, what = "text"): string => {
    if (typeof v !== "string") return bad(path, "must be a string");
    if (v.length < min || v.length > max) return bad(path, `must be ${min} to ${max} characters`);
    if (re && !re.test(v)) return bad(path, `must be ${what}`);
    return v;
  };
  const int = (v: unknown, path: string, max: number, min = 0): number => {
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min || v > max) return bad(path, `must be a whole number from ${min} to ${max}`);
    return v;
  };
  const email = (v: unknown, path: string) => str(v, path, 3, 254, EMAIL_RE, "an email address");
  if (!isObj(body)) bad("body", "must be an object");
  only(body, "body", ["conversations"], ["action"]);
  const convs = body.conversations;
  if (!Array.isArray(convs)) bad("conversations", "must be an array");
  if (convs.length > MAX_CONVERSATIONS) bad("conversations", `at most ${MAX_CONVERSATIONS} Conversations per batch`);
  const now = Date.now();
  const tomorrow = new Date(now + 86_400_000).toISOString().slice(0, 10);
  const ids = new Set<string>();
  const out: Record<string, unknown>[] = [];
  convs.forEach((c: unknown, i: number) => {
    const cp = `conversations[${i}]`;
    if (!isObj(c)) return bad(cp, "must be an object");
    only(c, cp, ["id", "email", "project", "machine", "version", "rows"]);
    const id = str(c.id, `${cp}.id`, 1, 128, /^[A-Za-z0-9][A-Za-z0-9._:-]*$/, "a Conversation id of letters, digits and . _ : -");
    if (ids.has(id)) bad(`${cp}.id`, "this Conversation id is already in the batch");
    ids.add(id);
    const cemail = email(c.email, `${cp}.email`);
    const project = str(c.project, `${cp}.project`, 1, 200);
    if (NO_CTRL.test(project)) bad(`${cp}.project`, "must not contain control characters");
    if (/[\/\\]/.test(project)) bad(`${cp}.project`, "must be the Project folder name only, never a path");
    const machine = str(c.machine, `${cp}.machine`, 1, 200);
    if (NO_CTRL.test(machine)) bad(`${cp}.machine`, "must not contain control characters");
    const version = str(c.version, `${cp}.version`, 0, 40, /^[A-Za-z0-9._+-]*$/, "a version");
    const rows = c.rows;
    if (!Array.isArray(rows)) return bad(`${cp}.rows`, "must be an array");
    if (rows.length < 1 || rows.length > MAX_ROWS_PER_CONVERSATION) bad(`${cp}.rows`, `must hold 1 to ${MAX_ROWS_PER_CONVERSATION} rows`);
    if (out.length + rows.length > MAX_ROWS_PER_BATCH) bad("conversations", `at most ${MAX_ROWS_PER_BATCH} rows per batch`);
    const seen = new Set<string>();
    rows.forEach((r: unknown, j: number) => {
      const rp = `${cp}.rows[${j}]`;
      if (!isObj(r)) return bad(rp, "must be an object");
      only(r, rp, ["day", "model", "agent", "requests", "input", "cache_write", "cache_read", "output", "max_context", "tool_calls", "tool_errors", "first_at", "last_at"], ["email", "cache_write_1h"]);
      const day = str(r.day, `${rp}.day`, 10, 10, /^\d{4}-\d{2}-\d{2}$/, "a date (YYYY-MM-DD)");
      const t = new Date(day + "T00:00:00Z");
      if (isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== day) bad(`${rp}.day`, "is not a real calendar date");
      if (day < "2025-01-01" || day > tomorrow) bad(`${rp}.day`, `must be from 2025-01-01 to ${tomorrow}`);
      const model = str(r.model, `${rp}.model`, 1, 100, /^[\x21-\x7e]+$/, "a model name");
      if (r.agent !== "main" && r.agent !== "sub") bad(`${rp}.agent`, 'must be "main" or "sub"');
      const requests = int(r.requests, `${rp}.requests`, 10_000_000, 1);
      const input = int(r.input, `${rp}.input`, 1e12), cache_write = int(r.cache_write, `${rp}.cache_write`, 1e12);
      const cache_read = int(r.cache_read, `${rp}.cache_read`, 1e12), output = int(r.output, `${rp}.output`, 1e12);
      // The part of cache_write written to the 1-hour cache. Optional: an earlier Reporter does not send it.
      const cache_write_1h = "cache_write_1h" in r ? int(r.cache_write_1h, `${rp}.cache_write_1h`, 1e12) : 0;
      if (cache_write_1h > cache_write) bad(`${rp}.cache_write_1h`, "must not be more than cache_write");
      const max_context = int(r.max_context, `${rp}.max_context`, 1e12);
      const tool_calls = int(r.tool_calls, `${rp}.tool_calls`, 10_000_000), tool_errors = int(r.tool_errors, `${rp}.tool_errors`, 10_000_000);
      if (tool_errors > tool_calls) bad(`${rp}.tool_errors`, "must not be more than tool_calls");
      if (max_context > input + cache_write + cache_read) bad(`${rp}.max_context`, "must not be more than input + cache_write + cache_read");
      const stamp = (v: unknown, path: string) => {
        const s = str(v, path, 1, 40, STAMP_RE, "a timestamp ending in Z or an offset");
        const d = new Date(s);
        if (isNaN(d.getTime())) bad(path, "is not a real timestamp");
        return d;
      };
      const first = stamp(r.first_at, `${rp}.first_at`), last = stamp(r.last_at, `${rp}.last_at`);
      if (first.getTime() > last.getTime()) bad(`${rp}.first_at`, "must not be later than last_at");
      if (first.toISOString().slice(0, 10) !== day) bad(`${rp}.first_at`, "must fall on day (UTC)");
      if (last.toISOString().slice(0, 10) !== day) bad(`${rp}.last_at`, "must fall on day (UTC)");
      if (last.getTime() > now + 600_000) bad(`${rp}.last_at`, "must not be in the future");
      const rk = `${day}|${model}|${r.agent}`;
      if (seen.has(rk)) bad(rp, "another row of this Conversation has the same day, model and agent");
      seen.add(rk);
      out.push({
        conversation_id: id, day, model, agent: r.agent, account_email: "email" in r ? email(r.email, `${rp}.email`) : cemail,
        project, machine, client_version: version, requests, input_tokens: input, cache_write_tokens: cache_write, cache_write_1h_tokens: cache_write_1h,
        cache_read_tokens: cache_read, output_tokens: output, max_context, tool_calls, tool_errors,
        first_at: first.toISOString(), last_at: last.toISOString(),
      });
    });
  });
  return out;
}
// Stores a validated batch of Conversation reports with one database call; returns counts, never stored data.
async function ingest(body: any) {
  const rows = validateIngest(body);
  if (!rows.length) return { ok: true, conversations: 0, rows: 0, inserted: 0, updated: 0, unchanged: 0 };
  const { data, error } = await db.rpc("claude_usage_ingest", { p_rows: rows });
  if (error) throw new Error("Could not store the reports. Run the database script again if this persists. (" + error.message + ")");
  return { ok: true, conversations: body.conversations.length, rows: rows.length, ...data };
}

// Insights' Conversation part on its own, optionally narrowed to one Project, Machine or set of models.
// Filters are row level: only the matching rows count. Same privacy rules as history().
async function conversations(body: any, role: Role) {
  const days = Math.min(400, Math.max(1, Math.floor(Number(body.days) || 30)));
  const tz = await validTz(body.tz);
  const now = Date.now();
  const iso = (t: number) => new Date(t).toISOString();
  const p_since = iso(now - days * 86_400_000), p_until = iso(now);
  const opts: Record<string, unknown> = { top: 25 };
  const text = (v: unknown, name: string): string | null => {
    if (v == null || v === "") return null;
    if (typeof v !== "string" || v.length > 200) throw new Error(`${name} must be text of at most 200 characters.`);
    return v;
  };
  let pr = text(body.project, "project");
  let mc = text(body.machine, "machine");
  // With names hidden, a viewer narrows by neutral label: map it back to the real name. A real name,
  // an unknown label and an ambiguous label all give the same answer, so a guess cannot be confirmed.
  const hidden = role === "viewer" && await hideNamesOn();
  if (hidden && (pr || mc)) {
    const { data: nm, error: ne } = await db.rpc("claude_usage_conversation_names", { p_since, p_until, p_personal: false });
    if (ne || !nm) throw new Error("Conversation reports are not set up yet: run the database script again.");
    if (pr) pr = await unlabel("pr", pr, nm.pr);
    if (mc) mc = await unlabel("mc", mc, nm.mc);
  }
  if (pr) opts.pr = pr;
  if (mc) opts.mc = mc;
  if (body.models != null) {
    const m = body.models;
    if (!Array.isArray(m) || m.length < 1 || m.length > 50 || !m.every((x) => typeof x === "string" && x.length >= 1 && x.length <= 100))
      throw new Error("models must list 1 to 50 model names of at most 100 characters.");
    opts.models = m;
  }
  const { data, error } = await db.rpc("claude_usage_conversations_report", { p_since, p_until, p_tz: tz, p_personal: role === "owner", p_opts: opts });
  if (error || !data) throw new Error("Conversation reports are not set up yet: run the database script again." + (error ? " (" + error.message + ")" : ""));
  // Emails are for admins and the owner only.
  if (!canEdit(role)) for (const k of ["top", "big"]) for (const x of (Array.isArray(data[k]) ? data[k] : [])) delete x.e;
  if (hidden) await neutralize(data);
  return { days, tz, now: iso(now), version: VERSION, conversations: data };
}

// Reporter key, Machines and hide names.
// Read on every use so a replaced key stops (and a new one works) at once on every isolate.
async function reporterKeyNow(): Promise<string> {
  const { data, error } = await db.from("claude_usage_config").select("reporter_key").eq("id", 1).maybeSingle();
  return error || !data ? "" : String(data.reporter_key || "");
}
// Fresh read of the hide names switch. Fails closed: when it cannot be read, names stay hidden.
async function hideNamesOn(): Promise<boolean> {
  const { data, error } = await db.from("claude_usage_config").select("prefs").eq("id", 1).maybeSingle();
  if (error || !data) return true;
  return data.prefs?.hide_names === true;
}
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
let labelKey: CryptoKey | null = null;
// A stable neutral label for a Project ("pr") or Machine ("mc") name: 30 bits of a keyed hash, so the
// same name always gets the same label and nobody without the server secret can test a guessed name.
async function neutral(kind: "pr" | "mc", name: unknown): Promise<string> {
  if (typeof name !== "string" || name === "") return "";
  if (!labelKey) labelKey = await crypto.subtle.importKey("raw", await hmac((await cfg()).seal, "neutral-names:v1"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", labelKey, enc.encode(kind + "\u0000" + name)));
  const bits = ((h[0] << 24) | (h[1] << 16) | (h[2] << 8) | h[3]) >>> 2;
  let code = "";
  for (let i = 5; i >= 0; i--) code += B32[(bits >>> (i * 5)) & 31];
  return (kind === "pr" ? "Project " : "Machine ") + code;
}
// Replaces every Project and Machine name in a Conversation report with its neutral label (view-only callers).
async function neutralize(C: any): Promise<void> {
  const memo = new Map<string, string>();
  const lab = async (kind: "pr" | "mc", name: unknown) => {
    const key = kind + "\u0000" + String(name);
    let v = memo.get(key);
    if (v === undefined) { v = await neutral(kind, name); memo.set(key, v); }
    return v;
  };
  for (const list of [C.top, C.big]) {
    if (!Array.isArray(list)) continue;
    for (const x of list) {
      x.pr = await lab("pr", x.pr);
      x.mc = x.k = await lab("mc", typeof x.k === "string" ? x.k : x.mc);
    }
  }
  if (Array.isArray(C.projects)) for (const x of C.projects) x.pr = await lab("pr", x.pr);
  if (Array.isArray(C.machines)) for (const x of C.machines) x.k = x.mc = await lab("mc", x.k);
  // Neutral labels are not in the real order, so the order is rebuilt from the figures alone.
  const sortBy = (list: any[], f: string) => list.sort((a, b) =>
    (Number(b.wt) || 0) - (Number(a.wt) || 0) || (Number(b.tot) || 0) - (Number(a.tot) || 0) || (a[f] < b[f] ? -1 : a[f] > b[f] ? 1 : 0));
  if (Array.isArray(C.projects)) sortBy(C.projects, "pr");
  if (Array.isArray(C.machines)) sortBy(C.machines, "k");
  C.hidden_names = true;
}
// Turns a neutral label back into the one real name it stands for. Anything else, including a real
// name, a label nobody has and a label two names share, gives the same error.
async function unlabel(kind: "pr" | "mc", v: string, names: unknown): Promise<string> {
  const bad = new Error(kind === "pr" ? "Unknown Project." : "Unknown Machine.");
  if (!(kind === "pr" ? /^Project [A-Z2-7]{6}$/ : /^Machine [A-Z2-7]{6}$/).test(v) || !Array.isArray(names)) throw bad;
  const hits: string[] = [];
  for (const n of names) if (typeof n === "string" && await neutral(kind, n) === v) hits.push(n);
  if (hits.length !== 1) throw bad;
  return hits[0];
}
// The Machines this caller may see: the owner sees all, everyone else only Machines with shared reports.
async function machines(role: Role) {
  const { data, error } = await db.rpc("claude_usage_machine_list", { p_personal: role === "owner" });
  if (error || !data) throw new Error("Machines are not set up yet: run the database script again.");
  return { now: data.now, machines: Array.isArray(data.machines) ? data.machines : [] };
}
const BAD_NAME = /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff\ufff9-\ufffb\u{E0000}-\u{E007F}]/u;
// Sets (or, when empty, clears) a Machine's display name. A Machine the caller cannot list is "unknown".
async function renameMachine(body: any, role: Role) {
  const noMachine = "That Machine does not exist.";
  const badName = "A display name must be text of at most 60 characters, with no control or invisible characters.";
  const name = body.name;
  if (typeof name !== "string" || name.length < 1 || name.length > 200) throw new Error(noMachine);
  if (typeof body.display_name !== "string") throw new Error(badName);
  const d = body.display_name.trim();
  if (d.length > 60 || BAD_NAME.test(d)) throw new Error(badName);
  const list = (await machines(role)).machines;
  if (!list.some((m: any) => m.k === name)) throw new Error(noMachine);
  const { error } = await db.from("claude_usage_machines").update({ display_name: d }).eq("name", name);
  if (error) throw new Error(error.message);
  return { ok: true, k: name, d, mc: d || name };
}
// Switches hide names on or off. Stored in the preferences blob as hide_names: true, or removed.
async function setHideNames(body: any) {
  if (typeof body.on !== "boolean") throw new Error("on must be true or false.");
  const { data, error } = await db.from("claude_usage_config").select("prefs").eq("id", 1).maybeSingle();
  if (error) throw new Error(error.message);
  const p: Record<string, unknown> = { ...(data?.prefs || {}) };
  if (body.on) p.hide_names = true; else delete p.hide_names;
  const up = await db.from("claude_usage_config").update({ prefs: p }).eq("id", 1);
  if (up.error) throw new Error(up.error.message);
  return { ok: true, hide_names: body.on };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const key = req.headers.get("x-dashboard-key") || "";
    const { dash, view, owner, pub } = await cfg();
    let role: Role | null = safeEq(key, owner) ? "owner" : safeEq(key, dash) ? "admin" : safeEq(key, view) ? "viewer" : null;
    // The Reporter key is read fresh, so replacing it takes effect at once on every isolate. The read happens only for
    // a key of 32 to 200 letters, digits or . _ ~ - (generated keys are 48 hex characters), so random wrong keys cost nothing.
    if (!role && key.length >= 32 && key.length <= 200 && /^[A-Za-z0-9._~-]+$/.test(key) && safeEq(key, await reporterKeyNow())) role = "reporter";
    if (!role && !key && pub) role = "viewer";
    if (!role) return json({ error: "Wrong dashboard key." }, 401);
    const text = await req.text();
    if (text.length > MAX_BODY) return json({ error: "Request too large." }, 413);
    let body: any = {};
    try { body = JSON.parse(text); } catch { /* not JSON: treated as an empty request */ }
    if (!body || typeof body !== "object" || Array.isArray(body)) body = {};
    // The Reporter key only sends Conversation reports: nothing else runs for it (no list, no provider calls).
    if (role === "reporter") return body.action === "ingest" ? json(await ingest(body)) : json({ error: "This is a Reporter key. It can only send Conversation reports." }, 403);
    if (role === "viewer") {
      if (body.action === "ping") return json({ ok: true, role, version: VERSION });
      if (body.action === "list") return json(await list(!!body.force, role));
      if (body.action === "history") return json(await history(body.days, body.tz, role));
      if (body.action === "conversations") return json(await conversations(body, role));
      return json({ error: "This is a view-only link." }, 403);
    }
    switch (body.action) {
      case "ping": return json({ ok: true, role, version: VERSION });
      case "ingest": return json({ error: "Only the Reporter key can send Conversation reports." }, 403);
      case "get_view_key": return json({ view_key: view });
      case "rotate_view_key": {
        const nk = Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, "0")).join("");
        await db.from("claude_usage_config").update({ view_key: nk }).eq("id", 1);
        cfgCache = null;
        return json({ view_key: nk });
      }
      case "get_reporter_key": {
        const k = await reporterKeyNow();
        if (!k) return json({ error: "The Reporter key is not set up yet: run the database script again." }, 400);
        return json({ reporter_key: k });
      }
      case "rotate_reporter_key": {
        const nk = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, "0")).join("");
        const { error } = await db.from("claude_usage_config").update({ reporter_key: nk }).eq("id", 1);
        if (error) throw new Error(error.message);
        cfgCache = null;
        return json({ reporter_key: nk });
      }
      case "machines": return json(await machines(role));
      case "rename_machine": return json(await renameMachine(body, role));
      case "set_hide_names": return json(await setHideNames(body));
      case "codex_start": return json(await codexStart());
      case "codex_cancel": return json({ ok: true });
      case "codex_finish": return json(await finishCodex(body.id, body.name, body.account_id, role, body.personal === true));
      case "start": return json(await start());
      case "finish": return json(await finish(body.name, body.code, body.account_id, role, body.personal === true));
      case "list": return json(await list(!!body.force, role));
      case "history": return json(await history(body.days, body.tz, role));
      case "conversations": return json(await conversations(body, role));
      case "set_meta": {
        await assertVisible(body.id, role);
        const upd: Record<string, unknown> = {};
        if ("personal" in body) {
          if (role !== "owner") return json({ error: "Only the owner key can make an account personal." }, 403);
          upd.personal = body.personal === true;
        }
        if ("team" in body) upd.team = String(body.team || "").trim().slice(0, 60);
        if ("monthly_cost" in body) {
          const c = body.monthly_cost === "" || body.monthly_cost == null ? null : Number(body.monthly_cost);
          if (c != null && (!isFinite(c) || c < 0 || c > 100000)) return json({ error: "Monthly cost must be a number between 0 and 100000." }, 400);
          upd.monthly_cost = c;
        }
        const { error } = await db.from("claude_usage_accounts").update(upd).eq("id", String(body.id || ""));
        if (error) throw new Error(error.message);
        if ("personal" in upd) {
          // Keep the account's past history private (or shared) along with it.
          const h = await db.from("claude_usage_history").update({ personal: upd.personal }).eq("account_id", String(body.id || ""));
          if (h.error) throw new Error(h.error.message);
        }
        return json({ ok: true });
      }
      // Called every 5 minutes by pg_cron: keeps tokens fresh and records usage history.
      case "snapshot": { const r = await list(false, role); return json({ ok: true, accounts: r.accounts.length }); }
      case "rename": {
        await assertVisible(body.id, role);
        await db.from("claude_usage_accounts").update({ name: String(body.name || "").slice(0, 80) }).eq("id", body.id);
        return json({ ok: true });
      }
      case "reorder": {
        const ids: unknown = body.ids;
        if (!Array.isArray(ids) || ids.length > 200 || !ids.every((x) => typeof x === "string")) return json({ error: "ids must be a list" }, 400);
        if (role !== "owner") {
          const { data: priv } = await db.from("claude_usage_accounts").select("id").eq("personal", true);
          if ((priv || []).some((p) => ids.includes(p.id))) return json({ error: "That account no longer exists." }, 400);
        }
        await Promise.all(ids.map((id, i) => db.from("claude_usage_accounts").update({ sort_order: i }).eq("id", id)));
        return json({ ok: true });
      }
      case "set_prefs": {
        const p = body.prefs;
        if (!p || typeof p !== "object" || Array.isArray(p) || JSON.stringify(p).length > 4000) return json({ error: "bad prefs" }, 400);
        // hide_names is changed only by set_hide_names: the stored value is kept whatever the body says.
        const cur = await db.from("claude_usage_config").select("prefs").eq("id", 1).maybeSingle();
        if (cur.error) throw new Error(cur.error.message);
        const next: Record<string, unknown> = { ...p };
        delete next.hide_names;
        if (cur.data?.prefs?.hide_names === true) next.hide_names = true;
        const up = await db.from("claude_usage_config").update({ prefs: next }).eq("id", 1);
        if (up.error) throw new Error(up.error.message);
        return json({ ok: true });
      }
      case "delete": {
        await assertVisible(body.id, role);
        const { error } = await db.from("claude_usage_accounts").delete().eq("id", body.id);
        if (error) throw error;
        return json({ ok: true });
      }
      default: return json({ error: "unknown action" }, 400);
    }
  } catch (e) {
    return json({ error: (e as Error).message }, 400);
  }
});
