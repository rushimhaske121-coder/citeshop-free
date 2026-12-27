-- Free Cloudflare D1 SQLite schema for saving audit reports & leads
CREATE TABLE IF NOT EXISTS audits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  domain TEXT NOT NULL,
  url TEXT NOT NULL,
  score INTEGER NOT NULL,
  is_shopify INTEGER NOT NULL DEFAULT 0,
  has_llms_txt INTEGER NOT NULL DEFAULT 0,
  product_schema_ok INTEGER NOT NULL DEFAULT 0,
  faq_schema_ok INTEGER NOT NULL DEFAULT 0,
  price_visible INTEGER NOT NULL DEFAULT 0,
  issues_count INTEGER NOT NULL DEFAULT 0,
  summary_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_audits_domain ON audits(domain);
CREATE INDEX IF NOT EXISTS idx_audits_created ON audits(created_at DESC);

CREATE TABLE IF NOT EXISTS waitlist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  store_url TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
