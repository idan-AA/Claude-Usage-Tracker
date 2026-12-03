import http from 'node:http';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { mkdir, mkdtemp, rename, rm, stat, readdir } from 'node:fs/promises';
import path from 'node:path';

const token = process.env.CODEX_WORKER_SECRET;
if (!token || token.length < 32 || !process.env.CODEX_PROFILE_DIR) {
  throw new Error('Set CODEX_PROFILE_DIR and a random CODEX_WORKER_SECRET of at least 32 characters.');
}
const root = path.resolve(process.env.CODEX_PROFILE_DIR);
const pendingDir = path.join(root, 'pending');
await mkdir(pendingDir, { recursive: true, mode: 0o700 });
// Pending authorizations belong to this single worker instance.
for (const name of await readdir(pendingDir)) {
  if (name.startsWith('login-')) await rm(path.join(pendingDir, name), { recursive: true, force: true });
}
const pending = new Map();
const queues = new Map();
async function serial(id, task) {
  const next = (queues.get(id) || Promise.resolve()).catch(() => {}).then(task);
  queues.set(id, next);
  try { return await next; } finally { if (queues.get(id) === next) queues.delete(id); }
}
function session(dir) {
  const proc = spawn(process.env.CODEX_BINARY || 'codex', ['app-server', '-c', 'cli_auth_credentials_store="file"'], {
    env: { ...process.env, CODEX_HOME: dir }, stdio: ['pipe','pipe','ignore'], windowsHide: true
  });
  const stopped = new Promise(resolve => proc.once('close', resolve));
  const calls = new Map();
  let seq = 0;
  function failed() {
    for (const call of calls.values()) call.reject(new Error('Codex stopped responding.'));
    calls.clear();
  }
  proc.on('error', failed);
  proc.on('exit', failed);
  proc.stdin.on('error', failed);
  const client = { login: null, close: () => { proc.kill(); return stopped; }, rpc, init: async () => {
    await rpc('initialize', { clientInfo: { name: 'usage_dashboard', title: 'Usage dashboard', version: '1.0' }, capabilities: {} });
    proc.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n');
  }};
  createInterface({ input: proc.stdout }).on('line', line => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg.method === 'account/login/completed') client.login = msg.params;
    const call = calls.get(msg.id);
    if (!call) return;
    calls.delete(msg.id);
    if (msg.error) call.reject(new Error('Codex could not complete ' + call.method + '.'));
    else call.resolve(msg.result);
  });
  function rpc(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => { calls.delete(id); reject(new Error('Codex request timed out.')); }, 18000);
      calls.set(id, { method, resolve: x => { clearTimeout(timer); resolve(x); }, reject: e => { clearTimeout(timer); reject(e); } });
      proc.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    });
  }
  return client;
}
async function discard(id) {
  const p = pending.get(id);
  if (!p) return;
  pending.delete(id);
  clearTimeout(p.timer);
  await p.client.close();
  await rm(p.dir, { recursive: true, force: true, maxRetries: 3 });
}
async function start() {
  const id = randomUUID();
  const dir = await mkdtemp(path.join(pendingDir, 'login-'));
  const client = session(dir);
  const timer = setTimeout(() => serial(id, () => discard(id)).catch(() => {}), 15 * 60000);
  pending.set(id, { client, dir, timer });
  try {
    await client.init();
    const { verificationUrl, userCode } = await client.rpc('account/login/start', { type: 'chatgptDeviceCode' });
    if (new URL(verificationUrl).origin !== 'https://auth.openai.com' || !userCode) throw new Error('Invalid Codex sign-in response.');
    return { id, url: verificationUrl, code: userCode };
  } catch (e) { await discard(id); throw e; }
}
async function action(type, id) {
  if (type === 'start') return start();
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) throw new Error('Invalid account ID.');
  return serial(id, async () => {
    const dir = path.join(root, id);
    const p = pending.get(id);
    if (type === 'cancel') { await discard(id); return {}; }
    if (type === 'delete') { await discard(id); await rm(dir, { force: true, recursive: true, maxRetries: 3 }); return {}; }
    if (!['finish','usage'].includes(type)) throw new Error('Unknown worker action.');
    if (type === 'finish' && p) {
      if (!p.client.login) throw new Error('Complete device sign-in on OpenAI, then click Save.');
      if (!p.client.login.success) { await discard(id); throw new Error('Sign-in failed or expired. Start sign-in again.'); }
      await p.client.close();
      await rename(p.dir, dir);
      clearTimeout(p.timer);
      pending.delete(id);
    }
    if (!(await stat(dir).catch(() => null))?.isDirectory()) throw new Error('Codex session unavailable. Start sign-in again.');
    const client = session(dir);
    try {
      await client.init();
      if (type === 'finish') {
        const { account } = await client.rpc('account/read');
        if (account?.type !== 'chatgpt') throw new Error('Sign in with your ChatGPT account.');
        return { email: account.email, plan: account.planType };
      }
      const { rateLimits, rateLimitsByLimitId } = await client.rpc('account/rateLimits/read');
      const buckets = Object.keys(rateLimitsByLimitId || {}).length ? rateLimitsByLimitId : { codex: rateLimits };
      const windows = [];
      for (const [key,bucket] of Object.entries(buckets)) {
        for (const slot of ['primary','secondary']) {
          const w = bucket?.[slot];
          if (!Number.isFinite(w?.usedPercent)) continue;
          windows.push({ key: 'codex:' + key + ':' + slot, bucket: bucket.limitName || key, slot,
            minutes: w.windowDurationMins, percent: w.usedPercent, resets_at: w.resetsAt ? new Date(w.resetsAt*1000).toISOString() : null });
        }
      }
      return { windows };
    } finally { await client.close(); }
  });
}
http.createServer(async (req, res) => {
  const auth = Buffer.from(req.headers.authorization || '');
  const expected = Buffer.from('Bearer ' + token);
  res.setHeader('content-type','application/json');
  res.setHeader('cache-control','no-store');
  if (req.method !== 'POST' || auth.length !== expected.length || !timingSafeEqual(auth,expected)) {
    res.writeHead(403).end('{}'); return;
  }
  try {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 2048) throw new Error('Invalid request.');
    }
    const { type, id } = JSON.parse(body);
    res.end(JSON.stringify(await action(type,id)));
  } catch (e) {
    res.writeHead(400).end(JSON.stringify({ error: e.code ? 'Codex worker storage or executable unavailable.' : e.message }));
  }
}).listen(Number(process.env.PORT || 8787), process.env.BIND_ADDRESS || '127.0.0.1');

