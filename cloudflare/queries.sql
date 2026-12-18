-- CloakStream — Ready-to-Run Cloudflare D1 Analytics & Management Queries

-- 1. Live Active Users Count (last 30 seconds)
SELECT COUNT(*) AS live_active_users
FROM active_sessions
WHERE last_ping >= (unixepoch('now') * 1000 - 30000);

-- 2. Currently Active Users & Video They Are Watching
SELECT session_id, visitor_id, ip, country, page, video_title, video_url, last_ping
FROM active_sessions
WHERE last_ping >= (unixepoch('now') * 1000 - 30000)
ORDER BY last_ping DESC;

-- 3. Lifetime Unique Visitors & Total Video Plays
SELECT COUNT(*) AS lifetime_visitors, COALESCE(SUM(play_count), 0) AS total_plays
FROM visitors;

-- 4. All Lifetime Visitors (Newest First)
SELECT visitor_id, first_ip, last_ip, country, visit_count, play_count, first_seen, last_seen, last_video_url
FROM visitors
ORDER BY last_seen DESC
LIMIT 200;

-- 5. User Submitted Video Links & Form Data
SELECT id, created_at, ip, country, name, email, notes, video_title, video_url, proxy_used
FROM submissions
ORDER BY created_at DESC
LIMIT 200;

-- 6. Saved Website CMS Settings, Proxy Config & Admin Credentials
SELECT key, value, updated_at
FROM app_config;
