// Hand-made Claude and Codex usage responses for tests. Every value is made up: no emails, names, tokens or keys.
// All values are plain JSON (no undefined, no functions) because endpoint tests store them in a jsonb column.

export const T = { S: "2030-01-06T15:00:00Z", S2: "2030-01-06T18:00:00Z", W: "2030-01-09T08:00:00Z" } as const;

export type SampleName =
  | "full"
  | "model_full"
  | "session_full"
  | "weekly_full"
  | "both_full"
  | "session_twice"
  | "codenames"
  | "model_dup"
  | "precise"
  | "no_session"
  | "not_in_use"
  | "extra_no_percent"
  | "codex";

export const SAMPLES: Record<SampleName, Record<string, unknown>> = {
  full: {
    five_hour: { utilization: 42, utilization_precise: 41.7, resets_at: T.S },
    seven_day: { utilization: 63, utilization_precise: 62.5, resets_at: T.W },
    seven_day_opus: { utilization: 10, resets_at: T.W },
    harbor_lantern: { utilization: 80, resets_at: T.W },
    limits: [
      {
        kind: "weekly_scoped",
        scope: { model: { display_name: "Fable" } },
        percent: 30,
        percent_precise: 29.8,
        resets_at: T.W,
        is_active: true,
        severity: "normal",
      },
    ],
    weekly_scoped_shares: [{ limit_index: 0, allowance_percent_of_weekly: 50 }],
    seven_day_breakdown: {
      rows: [
        { key: "claude_code", display_name: "Claude Code", percent: 70, percent_of_limit: 40 },
        { key: "chat", display_name: "Chat", percent: 30, percent_of_limit: 20 },
      ],
    },
    extra_usage: { is_enabled: true, utilization: 12.5, used_credits: 250, monthly_limit: 2000 },
    spend: { enabled: true, used: { amount_minor: 1234, exponent: 2 }, percent: 5 },
  },
  model_full: {
    five_hour: { utilization: 40, resets_at: T.S },
    seven_day: { utilization: 60, resets_at: T.W },
    limits: [
      {
        kind: "weekly_scoped",
        scope: { model: { display_name: "Fable" } },
        percent: 100,
        resets_at: T.W,
        is_active: true,
        severity: "critical",
      },
    ],
  },
  session_full: {
    five_hour: { utilization: 100, resets_at: T.S },
    seven_day: { utilization: 50, resets_at: T.W },
  },
  weekly_full: {
    five_hour: { utilization: 20, resets_at: T.S },
    seven_day: { utilization: 100, resets_at: T.W },
  },
  both_full: {
    five_hour: { utilization: 100, resets_at: T.S },
    seven_day: { utilization: 100, resets_at: T.W },
  },
  session_twice: {
    five_hour: { utilization: 30, resets_at: T.S },
    seven_day: { utilization: 40, resets_at: T.W },
    limits: [{ kind: "session", percent: 30, resets_at: T.S }],
  },
  codenames: {
    five_hour: { utilization: 10, resets_at: T.S },
    seven_day: { utilization: 20, resets_at: T.W },
    harbor_lantern: { utilization: 55, resets_at: T.W },
    quiet_meadow: { utilization: 5 },
  },
  model_dup: {
    five_hour: { utilization: 10, resets_at: T.S },
    seven_day: { utilization: 50, resets_at: T.W },
    seven_day_fable: { utilization: 45, resets_at: T.W },
    limits: [
      { kind: "weekly_scoped", scope: { model: { display_name: "Fable" } }, percent: 45, resets_at: T.W },
    ],
  },
  precise: {
    five_hour: { utilization: 100, utilization_precise: 99.6, resets_at: T.S },
    seven_day: { utilization: 40, resets_at: T.W },
  },
  no_session: {
    seven_day: { utilization: 30, resets_at: T.W },
  },
  not_in_use: {
    five_hour: { utilization: 10, resets_at: T.S },
    seven_day: { utilization: 20, resets_at: T.W },
    limits: [
      {
        kind: "weekly_scoped",
        scope: { model: { display_name: "Fable" } },
        percent: 0,
        resets_at: T.W,
        is_active: false,
      },
      {
        kind: "daily_app",
        scope: { surface: "Cowork" },
        percent: 100,
        resets_at: T.S2,
        is_active: true,
        severity: "critical",
      },
    ],
  },
  extra_no_percent: {
    five_hour: { utilization: 5, resets_at: T.S },
    seven_day: { utilization: 6, resets_at: T.W },
    extra_usage: { is_enabled: true, utilization: null, used_credits: 0, monthly_limit: 500 },
  },
  // History only: proves the Codex branch of meterRows is unchanged.
  codex: {
    codex_windows: [
      { key: "codex:codex:primary", bucket: "Codex", slot: "primary", minutes: 300, percent: 25, resets_at: T.S },
      { key: "codex:codex:secondary", bucket: "Codex", slot: "secondary", minutes: 10080, percent: 40, resets_at: T.W },
      {
        key: "codex:extra_model:primary",
        bucket: "extra_model",
        slot: "primary",
        minutes: 300,
        percent: 100,
        resets_at: T.S,
      },
    ],
  },
};

// Keys the new function stops writing to history for a sample (the old-style key whose scoped Limit also arrives).
export const DROPPED_FROM_HISTORY: Partial<Record<SampleName, string[]>> = { model_dup: ["seven_day_fable"] };
