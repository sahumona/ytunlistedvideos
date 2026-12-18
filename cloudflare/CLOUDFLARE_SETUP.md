# Cloudflare Setup Guide (Workers API + D1 SQLite Database)

## 1. Create the Cloudflare D1 Database
```bash
cd unlisted-stream-portal
npx wrangler d1 create cloakstream-db
```
Copy the `database_id` printed in the terminal and paste it into `cloudflare/wrangler.toml`.

## 2. Run the Schema & Create Tables in Cloudflare D1
```bash
npx wrangler d1 execute cloakstream-db --remote --file=cloudflare/schema.sql
```

## 3. Set Admin Secrets
```bash
npx wrangler secret put ADMIN_PASSWORD -c cloudflare/wrangler.toml
npx wrangler secret put AUTH_SECRET -c cloudflare/wrangler.toml
```

## 4. Deploy Website + API to Cloudflare Workers
```bash
npx wrangler deploy -c cloudflare/wrangler.toml
```

## Important Note About YouTube Unlisted Videos on Cloudflare
- Direct video links (`.mp4`, `.webm`, `.m3u8`) stream **100% inside Cloudflare Workers** via `/api/stream/:token`.
- All CMS settings, live active users, lifetime visitors, and submitted form/link data are stored directly in **Cloudflare D1**.
- **YouTube extraction (`yt-dlp`)** cannot run inside a pure V8 Cloudflare Worker isolate. To play YouTube unlisted links through the custom player on Cloudflare, deploy the root `Dockerfile` (`server/index.js`) on Render/Railway/VPS/Cloudflare Containers and set `YTDLP_RESOLVER_URL` in `cloudflare/wrangler.toml`.

## Quick D1 Query Commands
```bash
# Check live active users (last 30s)
npx wrangler d1 execute cloakstream-db --remote --command "SELECT COUNT(*) AS live_users FROM active_sessions WHERE last_ping >= (unixepoch('now') * 1000 - 30000);"

# View latest submitted links & form data
npx wrangler d1 execute cloakstream-db --remote --command "SELECT id, created_at, ip, name, email, video_url FROM submissions ORDER BY created_at DESC LIMIT 20;"

# View lifetime visitors
npx wrangler d1 execute cloakstream-db --remote --command "SELECT visitor_id, last_ip, country, visit_count, play_count, last_seen FROM visitors ORDER BY last_seen DESC LIMIT 20;"
```
