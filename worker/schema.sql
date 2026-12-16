-- ZeroLeak Zero-PII Quarterly Calendar Reminder Schema (Cloudflare D1 / SQLite)
-- HARD PRIVACY INVARIANT:
--   Stores ONLY {merchant_hash, renewal_month, user_email} (+ operational unsubscribe/idempotency metadata).
--   ZERO bank names, ZERO statement rows, ZERO merchant names, ZERO amounts, ZERO account numbers.

CREATE TABLE IF NOT EXISTS renewal_reminders (
  id TEXT PRIMARY KEY,
  merchant_hash TEXT NOT NULL CHECK (length(merchant_hash) = 64),
  renewal_month INTEGER NOT NULL CHECK (renewal_month BETWEEN 1 AND 12),
  user_email TEXT NOT NULL,
  unsubscribe_token TEXT NOT NULL UNIQUE,
  last_notified_ym TEXT DEFAULT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  unsubscribed_at TEXT DEFAULT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_reminder
  ON renewal_reminders (merchant_hash, renewal_month, user_email)
  WHERE unsubscribed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_renewal_month_active
  ON renewal_reminders (renewal_month, last_notified_ym)
  WHERE unsubscribed_at IS NULL;
