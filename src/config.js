// App-wide settings in one place (PLAN P2-10..P2-15, user decisions in PLAN §7.1a).
// Plain data only: no DOM, no storage, no clock.

// U2 (user decision 2026-12-08): pass thresholds. Below the threshold a lesson attempt
// is NOT completed: no unlock, no badge, no lesson-completion XP (CA-B1).
export const PASS_THRESHOLDS = Object.freeze({
  boss: 0.80,
  standard: 0.60,
});

// Persistence (CA-B3, PLAN §3.5 / D10). The v1 key is only ever read (one-release
// rollback path); the app writes the v2 key.
export const STORAGE_KEY = 'ictlingo:v2:state';
export const LEGACY_STORAGE_KEY = 'ict_lingo_v1';
// A save that cannot be validated at boot is copied here before falling back to defaults.
export const BACKUP_STORAGE_KEY = 'ictlingo:v2:unreadable-backup';
export const STATE_SCHEMA_VERSION = 2;

// Save files: real saves are a few KB. Anything bigger is rejected before it is read
// (code_audit.md §2 "Save import validation" suggests 256 KB).
export const MAX_SAVE_BYTES = 256 * 1024;
// How many lesson attempts (with their passed flag) the save keeps.
export const ATTEMPT_LOG_LIMIT = 50;

// Hearts and the heart-refill drill (CA-M1).
export const MAX_HEARTS = 5;
export const REFILL_DRILL = Object.freeze({
  sessionHearts: 3,
  xpReward: 15,       // paid only when every answer is correct AND a heart was missing
  heartsRestored: 1,
});

// Chart Detective "Quiz Me" (CA-M2): paid at most once per (dataset, bar).
export const DETECTIVE_QUIZ_XP = 15;

// Market feed (CA-B5, user decision D11/Q16): public market-data host first.
export const MARKET_FEED = Object.freeze({
  hosts: Object.freeze(['https://data-api.binance.vision', 'https://api.binance.com']),
  timeoutMs: 8000,
  // One extra kline so that dropping the still-forming candle leaves 32 complete ones.
  limit: 33,
  minBars: 3,
});

// Display time zone for market data (PLAN §3.1 "Time", CU #2).
export const DISPLAY_TIME_ZONE = 'America/New_York';
export const DISPLAY_TIME_ZONE_LABEL = 'ET (New York)';

// Feedback channel for the beta (PLAN D9). GitHub Issues on the project repo; enable Issues
// in the repository settings. Opening it from the app sends no data by itself.
export const FEEDBACK_URL = 'https://github.com/sachin0bala1/ict-lingo-academy-/issues/new';

// The label for hand-made charts (P2-16, CA-M9, CU-25) is content, not config: its single
// source is content/legacy/notices.json notices.illustrative_chart_label.text.

// First-run honesty notice (P2-19, content/legacy/notices.json onboarding_honesty). The
// acknowledgement is not learning progress, so it lives under its own key (Reset Progress
// and save import/export do not touch it). Raise the version when the notice text changes
// materially, so every learner sees the new text once.
export const HONESTY_NOTICE = Object.freeze({
  storageKey: 'ictlingo:v2:honesty-ack',
  version: 1,
});
