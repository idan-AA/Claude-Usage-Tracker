// Shared helpers for the endpoint tests. The tests call the served function over HTTP,
// the way the page does, against a LOCAL Supabase (supabase start).
//
// Safety: every function that touches the database or the network calls assertLocal()
// first, and it throws unless both URLs point at this machine. Nothing here deletes or
// truncates anything; every run uses fresh ids and emails instead.
// This file imports nothing from supabase/functions/: tests assert on the HTTP seam only.
import postgres from "npm:postgres@3.4.5";

export const FUNCTION_URL: string = Deno.env.get("TEST_FUNCTION_URL") ?? "http://127.0.0.1:54321/functions/v1/claude-usage";
export const DB_URL: string = Deno.env.get("TEST_DB_URL") ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

export type Keys = { owner: string; admin: string; viewer: string; reporter: string };
export type TestAccount = { id: string; email: string; name: string };
export type Env = {
  keys: Keys;
  run: string; // 8 random hex chars, unique per process
  shared: TestAccount; // Claude, team "Team A", not personal
  personal: TestAccount; // Claude, personal
  codex: TestAccount; // provider codex; reports for its email must count as unmatched
  removed: TestAccount; // only a claude_usage_history row exists (account id not in accounts)
  unmatchedEmail: string;
};

const SCHEMA_URL = new URL("../../supabase/migrations/202612030001_schema.sql", import.meta.url);
const DEAD_CRON_URL = "http://127.0.0.1:9/disabled";
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "::1", "[::1]"];

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return ""; // unparseable: fails the check below
  }
}

/** Throws unless the database and function URLs both point at this machine. */
export function assertLocal(): void {
  for (const [name, url] of [["TEST_DB_URL", DB_URL], ["TEST_FUNCTION_URL", FUNCTION_URL]]) {
    const host = hostOf(url);
    if (!LOCAL_HOSTS.includes(host)) {
      throw new Error(`Refusing to run: ${name} host "${host}" is not local (127.0.0.1, localhost or ::1).`);
    }
  }
}

/** Opens a connection, runs one statement, always closes. */
export async function dbQuery<T>(text: string, params: unknown[] = []): Promise<T[]> {
  assertLocal();
  const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
  try {
    return (await sql.unsafe(text, params as never[])) as unknown as T[];
  } finally {
    await sql.end();
  }
}

/**
 * Runs the database script on the local database. The script's scheduled job would call the
 * hosted function, so its URL is replaced by a dead local address first, and the job is
 * removed afterwards. Fails closed: wrong number of URL matches, or any job still pointing
 * at supabase.co, throws.
 */
export async function applySchema(): Promise<void> {
  assertLocal();
  const original = await Deno.readTextFile(SCHEMA_URL);
  const pattern = /url := '[^']*'/g;
  const matches = original.match(pattern) ?? [];
  if (matches.length !== 1) {
    throw new Error(`Refusing to run the database script: expected exactly 1 cron "url := '...'" but found ${matches.length}.`);
  }
  const text = original.replace(pattern, `url := '${DEAD_CRON_URL}'`);
  const sql = postgres(DB_URL, { max: 1, onnotice: () => {} });
  try {
    await sql.unsafe(text); // one multi-statement simple query
    await sql`select cron.unschedule(jobid) from cron.job where jobname = 'claude-usage-snapshot'`;
    const [left] = await sql`select count(*) as n from cron.job where command ilike '%supabase.co%'`;
    if (Number(left.n) !== 0) throw new Error("A scheduled job still points at supabase.co after the database script ran.");
  } finally {
    await sql.end();
  }
}

const RUN = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
let envPromise: Promise<Env> | null = null;

/** Once per process: applies the script twice, reads the keys, adds the test Accounts. */
export function setup(): Promise<Env> {
  envPromise ??= (async () => {
    assertLocal();
    await applySchema();
    await applySchema(); // the script must be safe to run twice in a row
    const [k] = await dbQuery<{ dashboard_key: string; view_key: string; owner_key: string; reporter_key: string }>(
      "select dashboard_key, view_key, owner_key, reporter_key from claude_usage_config where id = 1",
    );
    if (!k || !k.owner_key || !k.reporter_key) throw new Error("Keys are missing from claude_usage_config.");
    const keys: Keys = { owner: k.owner_key, admin: k.dashboard_key, viewer: k.view_key, reporter: k.reporter_key };

    // last_fetched_at far in the future: the function treats the Account as freshly fetched
    // and never calls a provider for it.
    const addAccount = async (label: string, provider: string, team: string, personal: boolean): Promise<TestAccount> => {
      const email = `${label}-${RUN}@example.test`;
      const name = `${label[0].toUpperCase()}${label.slice(1)} ${RUN}`;
      const [row] = await dbQuery<{ id: string }>(
        `insert into claude_usage_accounts (provider, kind, name, account_email, sealed_access, team, personal, last_fetched_at)
         values ($1, 'setup_token', $2, $3, 'test', $4, $5, '2999-01-01') returning id`,
        [provider, name, email, team, personal],
      );
      return { id: row.id, email, name };
    };
    const shared = await addAccount("shared", "claude", "Team A", false);
    const personal = await addAccount("personal", "claude", "", true);
    const codex = await addAccount("codex", "codex", "", false);

    // A removed Account: history only, no account row.
    const removed: TestAccount = { id: crypto.randomUUID(), email: `removed-${RUN}@example.test`, name: `Removed ${RUN}` };
    await dbQuery(
      `insert into claude_usage_history (account_id, provider, account_name, account_email, taken_at, meters, personal)
       values ($1, 'claude', $2, $3, now() - interval '1 day', '[]'::jsonb, false)`,
      [removed.id, removed.name, removed.email],
    );

    // PostgREST reloads its schema cache on its own after the script runs, but not instantly.
    // Ask it to reload, then wait until Insights answers with the Conversation part.
    await dbQuery("notify pgrst, 'reload schema'");
    for (let i = 0; ; i++) {
      const r = await post("history", { days: 1, tz: "UTC" }, keys.admin);
      if (r.status === 200 && r.json?.conversations) break;
      if (i >= 40) throw new Error(`The served function never returned the Conversation part of Insights (last status ${r.status}). Is supabase functions serve running?`);
      await new Promise((res) => setTimeout(res, 250));
    }

    return { keys, run: RUN, shared, personal, codex, removed, unmatchedEmail: `nobody-${RUN}@example.test` };
  })();
  return envPromise;
}

/** POSTs one action to the function, as the page does. A null key sends no key header. */
export async function post(
  action: string,
  body: Record<string, unknown>,
  key: string | null,
  // deno-lint-ignore no-explicit-any
): Promise<{ status: number; json: any }> {
  assertLocal();
  const res = await fetch(FUNCTION_URL, {
    method: "POST",
    headers: { "content-type": "application/json", ...(key == null ? {} : { "x-dashboard-key": key }) },
    body: JSON.stringify({ action, ...body }),
    signal: AbortSignal.timeout(15_000), // a hung function fails the test instead of hanging the run
  });
  const text = await res.text(); // always consume the body
  // deno-lint-ignore no-explicit-any
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch { /* not JSON */ }
  return { status: res.status, json };
}

/** "YYYY-MM-DD" in UTC. */
export function utcDay(t: Date): string {
  return t.toISOString().slice(0, 10);
}

export type RowIn = {
  day: string;
  model: string;
  agent: "main" | "sub";
  requests: number;
  input: number;
  cache_write: number;
  cache_write_1h?: number;
  cache_read: number;
  output: number;
  max_context: number;
  tool_calls: number;
  tool_errors: number;
  first_at: string;
  last_at: string;
  email?: string;
};
export type ConversationIn = { id: string; email: string; project: string; machine: string; version: string; rows: RowIn[] };

/** A valid row starting at `at`; last_at is 30 minutes later but never past the end of that UTC day. */
export function makeRow(at: Date, over: Partial<RowIn> = {}): RowIn {
  const endOfDay = Date.parse(`${utcDay(at)}T23:59:59.000Z`);
  const last = new Date(Math.max(at.getTime(), Math.min(at.getTime() + 30 * 60000, endOfDay)));
  return {
    day: utcDay(at),
    model: "claude-opus-4-5-20251101",
    agent: "main",
    requests: 10,
    input: 100,
    cache_write: 1000,
    cache_read: 5000,
    output: 200,
    max_context: 4000,
    tool_calls: 5,
    tool_errors: 0,
    first_at: at.toISOString(),
    last_at: last.toISOString(),
    ...over,
  };
}

let counter = 0;

/** A valid Conversation with a unique id (`t-<run>-<n>`), Project and Machine names made up per run. */
export function makeConversation(email: string, rows: RowIn[], over: Partial<ConversationIn> = {}): ConversationIn {
  counter += 1;
  return { id: `t-${RUN}-${counter}`, email, project: `proj-${RUN}`, machine: `pc-${RUN}`, version: "2.1.0", rows, ...over };
}

export type SnapIn = { at: Date; percent: number };

/**
 * For seeding only. Inserts Limit snapshots for one Account (one Weekly meter each) in one statement.
 * percent >= 100 means Blocked. Goes through dbQuery, so it only ever runs against the local database.
 */
export async function seedSnapshots(
  accountId: string,
  snaps: SnapIn[],
  opts: { name: string; email: string; resetsAt: Date },
): Promise<void> {
  if (snaps.length === 0) return;
  await dbQuery(
    `insert into claude_usage_history (account_id, provider, account_name, account_email, taken_at, meters, personal)
     select $1::uuid, 'claude', $2, $3, x.at,
            jsonb_build_array(jsonb_build_object('key', 'seven_day', 'label', 'Weekly', 'kind', 'weekly',
                                                 'percent', x.percent, 'resets_at', $4::text)),
            false
       from jsonb_to_recordset($5::text::jsonb) as x(at timestamptz, percent numeric)`,
    [
      accountId,
      opts.name,
      opts.email,
      opts.resetsAt.toISOString(),
      JSON.stringify(snaps.map((s) => ({ at: s.at.toISOString(), percent: s.percent }))),
    ],
  );
}
