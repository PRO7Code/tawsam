-- tawsam-core: TAWSAM's own data (scans, opportunities, pricing). No subscriber data lives here.

CREATE TABLE IF NOT EXISTS scans (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,            -- ISO, UTC
  ip_hash TEXT NOT NULL,               -- salted SHA-256, never the raw IP
  input TEXT NOT NULL,
  sector_query TEXT,
  host TEXT,
  status TEXT NOT NULL,                -- done | failed
  cached INTEGER NOT NULL DEFAULT 0,   -- 1 = replay of a scan from the last 24 h
  ms INTEGER,
  events_json TEXT NOT NULL,           -- every finding with source, observed_at, label
  top_opportunity TEXT
);
CREATE INDEX IF NOT EXISTS idx_scans_ip ON scans(ip_hash, created_at);
CREATE INDEX IF NOT EXISTS idx_scans_host ON scans(host, created_at);

-- Created only when a visitor saves or shares a reading with explicit consent.
CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL,
  scan_id TEXT NOT NULL REFERENCES scans(id),
  email TEXT NOT NULL,
  name TEXT, company TEXT, role TEXT,
  share_with TEXT,
  consent_followup INTEGER NOT NULL DEFAULT 0,
  scope_json TEXT NOT NULL,            -- work scope signals (NOT budget)
  intent_json TEXT NOT NULL,           -- behaviour signals
  fit_json TEXT NOT NULL,              -- fit with built TAWSAM modules
  recommended_product TEXT NOT NULL,   -- report | setup | enterprise
  priority TEXT NOT NULL,              -- high | medium | low
  status TEXT NOT NULL DEFAULT 'new',  -- new | contacted | won | lost
  notes TEXT
);
CREATE INDEX IF NOT EXISTS idx_leads_priority ON leads(priority, created_at);

-- Pricing engine (Phase 0c): structure only, no prices are seeded.
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,                 -- report | setup | sub_watch | sub_growth | sub_lead | enterprise
  name_ar TEXT NOT NULL,
  kind TEXT NOT NULL,                  -- one_time | monthly | custom
  display TEXT NOT NULL DEFAULT 'by_scope', -- price | from | by_scope
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS plan_limits (
  product_id TEXT NOT NULL REFERENCES products(id),
  limit_key TEXT NOT NULL,             -- competitors | brands | branches | channels | frequency | users | support
  limit_value TEXT NOT NULL,
  PRIMARY KEY (product_id, limit_key)
);
CREATE TABLE IF NOT EXISTS addons (
  id TEXT PRIMARY KEY,
  name_ar TEXT NOT NULL,
  unit TEXT NOT NULL                   -- per_competitor | per_brand | per_branch | per_integration | per_hour
);
CREATE TABLE IF NOT EXISTS price_versions (
  id TEXT PRIMARY KEY,
  item_type TEXT NOT NULL,             -- product | addon
  item_id TEXT NOT NULL,
  amount_sar_halalas INTEGER NOT NULL,
  valid_from TEXT NOT NULL,
  valid_to TEXT,                       -- NULL = current; existing customers keep their version
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO products (id, name_ar, kind) VALUES
  ('report', 'التقرير الاستخباراتي', 'one_time'),
  ('setup', 'باقة التأسيس', 'one_time'),
  ('sub_watch', 'رصد', 'monthly'),
  ('sub_growth', 'نمو', 'monthly'),
  ('sub_lead', 'قيادة', 'monthly'),
  ('enterprise', 'توسام للمؤسسات', 'custom');
