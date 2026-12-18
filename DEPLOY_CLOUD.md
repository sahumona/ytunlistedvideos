# CloakStream — Cloud Deployment Guide

This project is ready to deploy on any Cloud Server (Render, Railway, Fly.io, or Ubuntu VPS) with a Cloud PostgreSQL Database (Supabase, Neon, Render Postgres, or Railway Postgres).

## Option 1: Render.com (API + PostgreSQL Database)
1. Push this `unlisted-stream-portal/` folder to a GitHub repository.
2. On Render, click **New + → Blueprint** and connect the repository.
3. Render automatically reads `render.yaml`, creates:
   - A Cloud PostgreSQL database (`cloakstream-db`)
   - The Docker Web Service (`cloakstream-portal` with `Node.js` + `yt-dlp` + `ffmpeg`)
4. Check the generated `ADMIN_PASSWORD` in Render **Environment** tab, then visit:
   - Website: `https://your-app.onrender.com/`
   - Admin Panel: `https://your-app.onrender.com/admin.html`

## Option 2: Railway + Supabase / Neon PostgreSQL
1. Create a free PostgreSQL database on **Supabase** or **Neon.tech** and copy the `DATABASE_URL` connection string.
2. Deploy this repo on **Railway** (it automatically uses `Dockerfile` + `railway.json`).
3. Set Environment Variables in Railway:
   - `DATABASE_URL` = your Supabase/Neon PostgreSQL connection string
   - `DB_SSL` = `true`
   - `ADMIN_USERNAME` = `admin`
   - `ADMIN_PASSWORD` = your strong password
   - `AUTH_SECRET` = any 64-character random string

## Option 3: Cloud VPS (Ubuntu / Debian)
```bash
sudo apt update && sudo apt install -y nodejs npm python3 ffmpeg curl postgresql
sudo curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp
sudo chmod a+rx /usr/local/bin/yt-dlp

cd unlisted-stream-portal
cp .env.example .env
# Edit .env with your DATABASE_URL, ADMIN_PASSWORD, AUTH_SECRET
npm install
npm start
```

## IP Change / Outbound Proxy Setup
1. Log in to `/admin.html` → **IP & Proxy Routing**.
2. By default (`Cloud Server IP`), all YouTube lookups and video streams pass through your cloud server, hiding visitor IPs from YouTube.
3. To route/rotate through different IPs, choose **Single Custom Proxy** or **Rotating Proxy Pool** and add your `http://user:pass@ip:port` or `socks5://user:pass@ip:port` proxies, then click **Check Active Outbound IP**.
