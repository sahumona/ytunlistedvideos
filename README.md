# CloakStream — Unlisted Video & Proxy Custom Player

Full-stack web application for playing unlisted YouTube & direct video streams through a custom HTML5 video player (without the YouTube iframe UI), featuring cloud proxy IP routing, real-time active user tracking, lifetime visitor history, form/link logging, and a full Admin CMS panel.

## Folder Structure
- `server/index.js` — Express API server, live SSE analytics, static frontend
- `server/db.js` — Cloud PostgreSQL (`pg`) + local JSON fallback store
- `server/streamService.js` — `yt-dlp` resolver, proxy/IP rotator, HTTP Range stream proxy
- `server/tracker.js` — Real-time active user tracker
- `server/auth.js` — Admin password hashing (`scrypt`) and HMAC token authentication
- `public/index.html` & `public/js/player.js` — CMS-driven website & custom HTML5 player
- `public/admin.html` & `public/js/admin.js` — Admin control panel
- `Dockerfile`, `render.yaml`, `railway.json` — Cloud deployment configs
