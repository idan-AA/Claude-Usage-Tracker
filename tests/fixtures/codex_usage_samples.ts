// Hand-made Codex usage windows for tests, stored the way the function stores them. Every value is made up: no emails, names or keys. Plain JSON only, because endpoint tests store them in a jsonb column.

export const CT = { S: "2030-02-03T15:00:00Z", S2: "2030-02-03T16:30:00Z", D: "2030-02-04T10:00:00Z", W: "2030-02-08T08:00:00Z" } as const;

export type CodexSampleName = "normal" | "session_full" | "weekly_full" | "both_full" | "extra_full" | "swapped" | "two_short" | "day_window" | "no_reset_full" | "odd" | "empty";

export const CODEX_SAMPLES: Record<CodexSampleName, { codex_windows: unknown[] }> = {
  normal: {
    codex_windows: [
      { key: "codex:codex:primary", bucket: "Codex", slot: "primary", minutes: 300, percent: 25, resets_at: CT.S },
      { key: "codex:codex:secondary", bucket: "Codex", slot: "secondary", minutes: 10080, percent: 40, resets_at: CT.W },
      { key: "codex:fast_model:primary", bucket: "fast_model", slot: "primary", minutes: 300, percent: 60, resets_at: CT.S2 },
    ],
  },
  session_full: {
    codex_windows: [
      { key: "codex:codex:primary", bucket: "Codex", slot: "primary", minutes: 300, percent: 100, resets_at: CT.S },
      { key: "codex:codex:secondary", bucket: "Codex", slot: "secondary", minutes: 10080, percent: 50, resets_at: CT.W },
    ],
  },
  weekly_full: {
    codex_windows: [
      { key: "codex:codex:primary", bucket: "Codex", slot: "primary", minutes: 300, percent: 20, resets_at: CT.S },
      { key: "codex:codex:secondary", bucket: "Codex", slot: "secondary", minutes: 10080, percent: 100, resets_at: CT.W },
    ],
  },
  both_full: {
    codex_windows: [
      { key: "codex:codex:primary", bucket: "Codex", slot: "primary", minutes: 300, percent: 100, resets_at: CT.S },
      { key: "codex:codex:secondary", bucket: "Codex", slot: "secondary", minutes: 10080, percent: 100, resets_at: CT.W },
    ],
  },
  extra_full: {
    codex_windows: [
      { key: "codex:codex:primary", bucket: "Codex", slot: "primary", minutes: 300, percent: 30, resets_at: CT.S },
      { key: "codex:codex:secondary", bucket: "Codex", slot: "secondary", minutes: 10080, percent: 45, resets_at: CT.W },
      { key: "codex:fast_model:primary", bucket: "fast_model", slot: "primary", minutes: 300, percent: 100, resets_at: CT.S2 },
      { key: "codex:fast_model:secondary", bucket: "fast_model", slot: "secondary", minutes: 10080, percent: 100, resets_at: CT.W },
    ],
  },
  swapped: {
    codex_windows: [
      { key: "codex:codex:primary", bucket: "Codex", slot: "primary", minutes: 10080, percent: 35, resets_at: CT.W },
      { key: "codex:codex:secondary", bucket: "Codex", slot: "secondary", minutes: 300, percent: 55, resets_at: CT.S },
    ],
  },
  two_short: {
    codex_windows: [
      { key: "codex:codex:primary", bucket: "Codex", slot: "primary", minutes: 300, percent: 10, resets_at: CT.S },
      { key: "codex:codex:secondary", bucket: "Codex", slot: "secondary", minutes: 90, percent: 100, resets_at: CT.S2 },
    ],
  },
  day_window: {
    codex_windows: [
      { key: "codex:codex:primary", bucket: "Codex", slot: "primary", minutes: 1440, percent: 100, resets_at: CT.D },
      { key: "codex:codex:secondary", bucket: "Codex", slot: "secondary", minutes: 10080, percent: 30, resets_at: CT.W },
    ],
  },
  no_reset_full: {
    codex_windows: [
      { key: "codex:codex:primary", bucket: "Codex", slot: "primary", minutes: 300, percent: 100, resets_at: null },
      { key: "codex:codex:secondary", bucket: "Codex", slot: "secondary", minutes: 10080, percent: 20, resets_at: CT.W },
    ],
  },
  odd: {
    codex_windows: [
      null,
      { key: "codex:codex:primary", bucket: "Codex", slot: "primary", minutes: null, percent: 50, resets_at: CT.S },
      { key: "codex:codex:secondary", bucket: "Codex", slot: "secondary", minutes: 10080, percent: "70", resets_at: CT.W },
    ],
  },
  empty: { codex_windows: [] },
};
