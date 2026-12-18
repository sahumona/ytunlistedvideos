-- ============================================================================
-- CloakStream — Cloudflare D1 (SQLite) Database Schema & Useful Queries
-- Run with:
--   npx wrangler d1 execute cloakstream-db --remote --file=cloudflare/schema.sql
-- ============================================================================

-- 1. Site CMS Settings, Proxy Config & Admin Credentials
CREATE TABLE IF NOT EXISTS app_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT DEFAULT (datetime('now'))
);

-- 2. Lifetime Visitors Directory
CREATE TABLE IF NOT EXISTS visitors (
  visitor_id TEXT PRIMARY KEY,
  first_ip TEXT,
  last_ip TEXT,
  country TEXT,
  user_agent TEXT,
  referrer TEXT,
  first_seen TEXT DEFAULT (datetime('now')),
  last_seen TEXT DEFAULT (datetime('now')),
  visit_count INTEGER DEFAULT 1,
  play_count INTEGER DEFAULT 0,
  last_video_url TEXT
);

-- 3. Live Active Sessions (Heartbeat-based real-time tracking in D1)
CREATE TABLE IF NOT EXISTS active_sessions (
  session_id TEXT PRIMARY KEY,
  visitor_id TEXT,
  ip TEXT,
  country TEXT,
  user_agent TEXT,
  page TEXT DEFAULT '/',
  video_title TEXT,
  video_url TEXT,
  connected_at INTEGER NOT NULL,
  last_ping INTEGER NOT NULL
);

-- 4. User Submitted Video Links & Form Data
CREATE TABLE IF NOT EXISTS submissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  visitor_id TEXT,
  session_id TEXT,
  ip TEXT,
  country TEXT,
  user_agent TEXT,
  video_url TEXT NOT NULL,
  video_id TEXT,
  video_title TEXT,
  video_source TEXT,
  name TEXT,
  email TEXT,
  notes TEXT,
  extra_data TEXT DEFAULT '{}',
  proxy_used TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_submissions_created_at ON submissions (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_visitors_last_seen ON visitors (last_seen DESC);
CREATE INDEX IF NOT EXISTS idx_active_sessions_last_ping ON active_sessions (last_ping DESC);

-- ============================================================================
-- REFERENCE QUERIES (Copy-paste for Cloudflare D1 Console or Wrangler)
-- ============================================================================

-- [A] Live Active Users Count (last 30 seconds):
-- SELECT COUNT(*) AS live_active_users FROM active_sessions WHERE last_ping >= (unixepoch('now') * 1000 - 30000);

-- [B] List Currently Active Users & What Video They Are Watching:
-- SELECT session_id, visitor_id, ip, country, page, video_title, video_url, last_ping
-- FROM active_sessions
-- WHERE last_ping >= (unixepoch('now') * 1000 - 30000)
-- ORDER BY last_ping DESC;

-- [C] Lifetime Visitors Count & Total Plays:
-- SELECT COUNT(*) AS lifetime_visitors, COALESCE(SUM(play_count), 0) AS total_plays FROM visitors;

-- [D] All Lifetime Visitors (Latest First):
-- SELECT visitor_id, first_ip, last_ip, country, visit_count, play_count, first_seen, last_seen, last_video_url
-- FROM visitors
-- ORDER BY last_seen DESC
-- LIMIT 200;

-- [E] All Submitted Video Links & Form Data:
-- SELECT id, created_at, ip, country, name, email, notes, video_title, video_url, proxy_used
-- FROM submissions
-- ORDER BY created_at DESC
-- LIMIT 200;

-- [F] Search Submissions by URL, Name, Email, or IP:
-- SELECT * FROM submissions
-- WHERE video_url LIKE '%query%' OR name LIKE '%query%' OR email LIKE '%query%' OR ip LIKE '%query%'
-- ORDER BY created_at DESC;

-- [G] View Saved Website CMS Settings:
-- SELECT key, value, updated_at FROM app_config;
