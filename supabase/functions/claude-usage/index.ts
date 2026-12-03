// Claude + Codex usage dashboard backend.
// One POST endpoint, body { action, ... }, header x-dashboard-key (admin key, view-only key, or empty for public view).
import { createClient } from "npm:@supabase/supabase-js@2";

const CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
const AUTHORIZE_URL = "https://claude.ai/oauth/authorize";
const TOKEN_URL = "https://platform.claude.com/v1/oauth/token";
const REDIRECT_URI = "https://platform.claude.com/oauth/code/callback";
const SCOPE = "user:inference user:profile user:sessions:claude_code user:mcp_servers";
const USAGE_URL = "https://api.anthropic.com/api/oauth/usage";
const PROFILE_URL = "https://api.anthropic.com/api/oauth/profile";
const CACHE_MS = 90_000;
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

let cfgCache: { seal: Uint8Array; dash: string; view: string; pub: boolean; at: number } | null = null;
async function cfg() {
  if (cfgCache && Date.now() - cfgCache.at < 60_000) return cfgCache;
  const { data, error } = await db.from("claude_usage_config").select("seal_key, dashboard_key, view_key, public_view").eq("id", 1).single();
  if (error || !data) throw new Error("config missing");
  cfgCache = { seal: unb64(data.seal_key), dash: data.dashboard_key, view: data.view_key, pub: !!data.public_view, at: Date.now() };
  return cfgCache;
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
    if (!res.ok) throw new Error(`token endpoint ${res.status}: ${text.slice(0, 200)}`);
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

async function finish(name: string, pasted: string) {
  pasted = (pasted || "").trim();
  if (!pasted) throw new Error("Paste the code from Claude's page first.");
  const id = crypto.randomUUID();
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
  const { count } = await db.from("claude_usage_accounts").select("id", { count: "exact", head: true });
  const finalName = (name || "").trim() || (row.account_email as string) || "Claude account";
  const { error } = await db.from("claude_usage_accounts").insert({
    id, name: finalName, token_tail: pasted.slice(-4), sort_order: count ?? 0, ...row,
  });
  if (error) throw new Error(error.message);
  return { id };
}

async function accessTokenFor(acc: any): Promise<string> {
  if (acc.kind === "oauth" && acc.sealed_refresh && acc.expires_at && Date.now() >= acc.expires_at - 10 * 60_000) {
    const rt = await unseal(acc.sealed_refresh, acc.id + ":r");
    const j = await tokenPost({ grant_type: "refresh_token", refresh_token: rt, client_id: CLIENT_ID });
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

async function finishCodex(attempt: string, name: string) {
  let p: { d: string; u: string; t: number };
  try { p = JSON.parse(await unseal(String(attempt || ""), CODEX_PENDING_AAD)); }
  catch { throw new Error("Start Codex sign-in again."); }
  if (Date.now() - p.t > CODEX_PENDING_MS) throw new Error("That device code expired. Start Codex sign-in again.");
  const poll = await codexFetch(`${CODEX_ISSUER}/api/accounts/deviceauth/token`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ device_auth_id: p.d, user_code: p.u }),
  });
  if (poll.status === 403 || poll.status === 404) throw new Error("Not approved yet. Enter the code on OpenAI's page and approve, then click Save.");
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
  const id = crypto.randomUUID();
  const { count } = await db.from("claude_usage_accounts").select("id", { count: "exact", head: true });
  const { error } = await db.from("claude_usage_accounts").insert({
    id, provider: "codex", kind: "oauth", name: String(name || "").trim().slice(0, 80) || email || "Codex account",
    account_email: email, last_profile: { plan: auth.chatgpt_plan_type || "", account_id: auth.chatgpt_account_id || "" },
    token_tail: "", sealed_access: await seal(ex.data.access_token, id),
    sealed_refresh: ex.data.refresh_token ? await seal(ex.data.refresh_token, id + ":r") : null,
    expires_at: jwtExpiry(ex.data.access_token), sort_order: count ?? 0,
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
    const err = new Error(`token refresh ${r.status}`) as Error & { status?: number };
    err.status = r.status === 400 ? 401 : r.status; throw err;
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

async function refreshAccount(acc: any, force: boolean) {
  const age = acc.last_fetched_at ? Date.now() - new Date(acc.last_fetched_at).getTime() : Infinity;
  if (age < (force ? MIN_FORCE_MS : CACHE_MS)) return acc;
  const upd: Record<string, unknown> = { last_fetched_at: new Date().toISOString() };
  try {
    if (acc.provider === "codex") {
      const u = await codexUsage(acc);
      upd.last_usage = { codex_windows: u.windows };
      upd.last_error = null;
      if (u.plan && u.plan !== acc.last_profile?.plan) upd.last_profile = { ...(acc.last_profile || {}), plan: u.plan };
    } else {
      const token = await accessTokenFor(acc);
      upd.last_usage = await getJson(USAGE_URL, token);
      upd.last_error = null;
      try {
        const p = await getJson(PROFILE_URL, token);
        upd.last_profile = p;
        const email = p?.account?.email_address ?? p?.account?.email;
        if (email && !acc.account_email) upd.account_email = email;
      } catch { /* optional */ }
    }
  } catch (e) {
    const s = (e as any).status;
    upd.last_error = s === 401 || s === 403
      ? "Sign-in expired or revoked. Remove and add this account again."
      : s === 429 ? (acc.provider === "codex" ? "OpenAI" : "Claude") + " is rate-limiting usage checks right now; showing the last numbers."
      : (e as Error).message;
  }
  await db.from("claude_usage_accounts").update(upd).eq("id", acc.id);
  return { ...acc, ...upd };
}

function publicView(a: any, role = "admin") {
  const p = a.last_profile || {};
  const org = p.organization || {};
  let plan = "";
  if (p.account?.has_claude_max || /max/i.test(org.organization_type || "")) plan = "Max";
  else if (p.account?.has_claude_pro || /pro/i.test(org.organization_type || "")) plan = "Pro";
  else if (org.organization_type) plan = String(org.organization_type).replace(/^claude_/, "");
  return {
    id: a.id, name: a.name, email: role === "admin" ? a.account_email : "", kind: a.kind, tail: role === "admin" ? a.token_tail : "",
    provider: a.provider || "claude", plan: a.provider === "codex" ? ["Codex", p.plan].filter(Boolean).join(" / ") : plan, tier: org.rate_limit_tier || "",
    usage: a.last_usage, fetched_at: a.last_fetched_at, error: a.last_error,
  };
}

async function list(force: boolean, role = "admin") {
  const { data, error } = await db.from("claude_usage_accounts").select("*").order("sort_order").order("created_at");
  if (error) throw new Error(error.message);
  const out = await Promise.all((data || []).map((a) => refreshAccount(a, force).catch((e) => ({ ...a, last_error: String(e?.message || e) }))));
  const { data: c } = await db.from("claude_usage_config").select("prefs").eq("id", 1).single();
  return { accounts: out.map((a) => publicView(a, role)), role, now: new Date().toISOString(), prefs: c?.prefs ?? {} };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  try {
    const key = req.headers.get("x-dashboard-key") || "";
    const { dash, view, pub } = await cfg();
    const role = safeEq(key, dash) ? "admin" : safeEq(key, view) ? "viewer" : (!key && pub) ? "viewer" : null;
    if (!role) return json({ error: "Wrong dashboard key." }, 401);
    const body = await req.json().catch(() => ({}));
    if (role === "viewer") {
      if (body.action === "ping") return json({ ok: true, role });
      if (body.action === "list") return json(await list(!!body.force, role));
      return json({ error: "This is a view-only link." }, 403);
    }
    switch (body.action) {
      case "ping": return json({ ok: true, role });
      case "get_view_key": return json({ view_key: view });
      case "rotate_view_key": {
        const nk = Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, "0")).join("");
        await db.from("claude_usage_config").update({ view_key: nk }).eq("id", 1);
        cfgCache = null;
        return json({ view_key: nk });
      }
      case "codex_start": return json(await codexStart());
      case "codex_cancel": return json({ ok: true });
      case "codex_finish": return json(await finishCodex(body.id, body.name));
      case "start": return json(await start());
      case "finish": return json(await finish(body.name, body.code));
      case "list": return json(await list(!!body.force, role));
      case "rename": {
        await db.from("claude_usage_accounts").update({ name: String(body.name || "").slice(0, 80) }).eq("id", body.id);
        return json({ ok: true });
      }
      case "reorder": {
        const ids: unknown = body.ids;
        if (!Array.isArray(ids) || ids.length > 200 || !ids.every((x) => typeof x === "string")) return json({ error: "ids must be a list" }, 400);
        await Promise.all(ids.map((id, i) => db.from("claude_usage_accounts").update({ sort_order: i }).eq("id", id)));
        return json({ ok: true });
      }
      case "set_prefs": {
        const p = body.prefs;
        if (!p || typeof p !== "object" || Array.isArray(p) || JSON.stringify(p).length > 4000) return json({ error: "bad prefs" }, 400);
        await db.from("claude_usage_config").update({ prefs: p }).eq("id", 1);
        return json({ ok: true });
      }
      case "delete": {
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
