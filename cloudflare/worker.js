/**
 * CloakStream — Cloudflare Workers API + Cloudflare D1 (SQLite)
 *
 * Bindings required in wrangler.toml:
 *   - DB (D1 Database)
 *   - ASSETS (Static assets from ../public, optional if hosted on Workers Assets / Pages)
 *   - Env vars: ADMIN_USERNAME, ADMIN_PASSWORD, AUTH_SECRET, YTDLP_RESOLVER_URL (optional)
 */

const ACTIVE_TTL_MS = 30 * 1000;
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

const DEFAULT_PUBLIC_SETTINGS = {
  brand: {
    siteName: 'CloakStream',
    logoText: 'CloakStream',
    logoUrl: '',
    badgeText: 'CLOUDFLARE EDGE',
    navLinks: [
      { label: 'Player', href: '#player-section' },
      { label: 'Featured', href: '#featured-section' },
      { label: 'Admin', href: '/admin.html' },
    ],
  },
  announcement: {
    enabled: true,
    badge: 'EDGE ROUTED',
    text: 'All unlisted video streams are proxied through our cloud node with custom cinema player controls.',
    link: '',
  },
  hero: {
    visible: true,
    badge: 'Unlisted Stream Engine • Cloudflare Edge + Custom Player',
    title: 'Watch Unlisted Videos Through a Custom Private Player',
    subtitle:
      'Paste any YouTube unlisted link or direct stream URL. Our cloud proxy routes the stream IP and unlocks Cinema Ambilight, 200% Audio Boost, A-B Loop, Filters & Frame Controls.',
  },
  theme: {
    primaryColor: '#6366f1',
    accentColor: '#06b6d4',
    bgColor: '#090b10',
    surfaceColor: '#121622',
    textColor: '#f8fafc',
    borderRadius: '16px',
    customCss: '',
  },
  form: {
    title: 'Load Unlisted Video',
    subtitle: 'Enter the video link and details below to launch the custom player.',
    urlLabel: 'Unlisted YouTube or Direct Video URL',
    urlPlaceholder: 'https://www.youtube.com/watch?v=... or https://youtu.be/...',
    submitButtonText: 'Play in Custom Player',
    showNameField: true,
    nameLabel: 'Your Name',
    namePlaceholder: 'Enter your name',
    nameRequired: false,
    showEmailField: true,
    emailLabel: 'Email / Contact (Optional)',
    emailPlaceholder: 'you@example.com',
    emailRequired: false,
    showNotesField: true,
    notesLabel: 'Notes / Description',
    notesPlaceholder: 'What is this video about?',
    notesRequired: false,
    allowDirectLinks: true,
  },
  player: {
    enableAmbilight: true,
    enableAudioBoost: true,
    enableFilters: true,
    enableABLoop: true,
    enableFrameStep: true,
    enableScreenshot: true,
    enablePiP: true,
    maxSpeed: 3.0,
    defaultVolume: 1.0,
    watermarkText: '',
    showIpRouteBadge: true,
    ipRouteBadgeLabel: 'Cloudflare Edge Routed',
  },
  featured: {
    enabled: true,
    title: 'Curated Unlisted Library',
    subtitle: 'Quick-play streams added by the administrator.',
    items: [],
  },
  footer: {
    text: '© 2026 CloakStream • Cloudflare Workers + D1',
    links: [{ label: 'Admin Panel', href: '/admin.html' }],
  },
};

const DEFAULT_PROXY_CONFIG = {
  mode: 'server',
  singleProxyUrl: '',
  proxyPool: [],
  ytCookies: '',
};

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      ...extraHeaders,
    },
  });
}

function deepMerge(target, source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return target;
  const out = { ...target };
  for (const key of Object.keys(source)) {
    if (
      source[key] &&
      typeof source[key] === 'object' &&
      !Array.isArray(source[key]) &&
      target[key] &&
      typeof target[key] === 'object' &&
      !Array.isArray(target[key])
    ) {
      out[key] = deepMerge(target[key], source[key]);
    } else {
      out[key] = source[key];
    }
  }
  return out;
}

// ---------- Web Crypto Helpers (Workers compatible) ----------

function toBase64Url(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function signHmacToken(payload, secret, ttlMs = TOKEN_TTL_MS) {
  const data = { ...payload, iat: Date.now(), exp: Date.now() + ttlMs };
  const encoded = toBase64Url(new TextEncoder().encode(JSON.stringify(data)));
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(encoded));
  return `${encoded}.${toBase64Url(sig)}`;
}

async function verifyHmacToken(token, secret) {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify']
  );
  const ok = await crypto.subtle.verify('HMAC', key, fromBase64Url(sig), new TextEncoder().encode(encoded));
  if (!ok) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(encoded)));
    if (!payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

async function requireAdmin(request, env) {
  const url = new URL(request.url);
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : url.searchParams.get('token');
  const secret = env.AUTH_SECRET || env.ADMIN_PASSWORD || 'change-this-secret';
  const payload = await verifyHmacToken(token, secret);
  if (!payload || payload.role !== 'admin') return null;
  return payload;
}

// ---------- D1 Database Helpers ----------

async function getConfig(db, key, fallback) {
  const row = await db.prepare('SELECT value FROM app_config WHERE key = ?').bind(key).first();
  if (!row) return fallback;
  try {
    const parsed = JSON.parse(row.value);
    return key === 'public_settings' ? deepMerge(DEFAULT_PUBLIC_SETTINGS, parsed) : parsed;
  } catch {
    return fallback;
  }
}

async function setConfig(db, key, value) {
  await db
    .prepare(
      `INSERT INTO app_config (key, value, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
    )
    .bind(key, JSON.stringify(value))
    .run();
  return value;
}

function getClientMeta(request) {
  return {
    ip:
      request.headers.get('CF-Connecting-IP') ||
      (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim() ||
      'unknown',
    country: request.headers.get('CF-IPCountry') || 'Unknown',
    userAgent: request.headers.get('User-Agent') || '',
    referrer: request.headers.get('Referer') || '',
  };
}

function extractYouTubeId(inputUrl) {
  try {
    const u = new URL(inputUrl.trim());
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') return u.pathname.split('/').filter(Boolean)[0] || null;
    if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
      if (u.searchParams.get('v')) return u.searchParams.get('v');
      const parts = u.pathname.split('/').filter(Boolean);
      if (['shorts', 'embed', 'live', 'v'].includes(parts[0]) && parts[1]) return parts[1];
    }
    return null;
  } catch {
    return null;
  }
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return json({ ok: true });

    const url = new URL(request.url);
    const path = url.pathname;
    const db = env.DB;
    const secret = env.AUTH_SECRET || env.ADMIN_PASSWORD || 'change-this-secret';

    try {
      // 1. Health Check
      if (path === '/api/health') {
        await db.prepare('SELECT 1').first();
        return json({ ok: true, runtime: 'cloudflare-workers', db: 'cloudflare-d1' });
      }

      // 2. Public CMS Settings
      if (path === '/api/settings/public' && request.method === 'GET') {
        const settings = await getConfig(db, 'public_settings', DEFAULT_PUBLIC_SETTINGS);
        return json({ ok: true, settings });
      }

      // 3. Analytics Heartbeat & Active Session Tracking
      if (path === '/api/analytics/heartbeat' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const meta = getClientMeta(request);
        const now = Date.now();

        if (body.visitorId) {
          await db
            .prepare(
              `INSERT INTO visitors (visitor_id, first_ip, last_ip, country, user_agent, referrer, first_seen, last_seen, visit_count)
               VALUES (?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'), 1)
               ON CONFLICT(visitor_id) DO UPDATE SET
                 last_ip = excluded.last_ip,
                 country = excluded.country,
                 user_agent = excluded.user_agent,
                 last_seen = datetime('now'),
                 visit_count = visitors.visit_count + ?`
            )
            .bind(
              String(body.visitorId).slice(0, 80),
              meta.ip,
              meta.ip,
              meta.country,
              meta.userAgent,
              body.referrer || meta.referrer,
              body.isNewVisit ? 1 : 0
            )
            .run();
        }

        if (body.sessionId) {
          await db
            .prepare(
              `INSERT INTO active_sessions (session_id, visitor_id, ip, country, user_agent, page, video_title, video_url, connected_at, last_ping)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(session_id) DO UPDATE SET
                 ip = excluded.ip,
                 country = excluded.country,
                 page = excluded.page,
                 video_title = COALESCE(excluded.video_title, active_sessions.video_title),
                 video_url = COALESCE(excluded.video_url, active_sessions.video_url),
                 last_ping = excluded.last_ping`
            )
            .bind(
              String(body.sessionId).slice(0, 80),
              body.visitorId ? String(body.visitorId).slice(0, 80) : 'anon',
              meta.ip,
              meta.country,
              meta.userAgent,
              body.page || '/',
              body.videoTitle ?? null,
              body.videoUrl ?? null,
              now,
              now
            )
            .run();
        }

        // Prune stale sessions older than 2 minutes
        await db.prepare('DELETE FROM active_sessions WHERE last_ping < ?').bind(now - 120000).run();
        return json({ ok: true });
      }

      if (path === '/api/analytics/leave' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const sid = body.sessionId || url.searchParams.get('sessionId');
        if (sid) {
          await db.prepare('DELETE FROM active_sessions WHERE session_id = ?').bind(String(sid)).run();
        }
        return new Response(null, { status: 204 });
      }

      // 4. Play / Resolve Video + Log Submission in D1
      if (path === '/api/videos/play' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const videoUrl = String(body.videoUrl || '').trim();
        if (!videoUrl) return json({ error: 'Video URL is required.' }, 400);

        const meta = getClientMeta(request);
        const ytId = extractYouTubeId(videoUrl);
        let resolvedVideo = null;

        if (!ytId) {
          // Direct MP4 / WebM / HLS stream proxied natively through Cloudflare Edge
          const token = await signHmacToken({ targetUrl: videoUrl }, secret, 6 * 60 * 60 * 1000);
          const lower = new URL(videoUrl).pathname.toLowerCase();
          const isHls = lower.endsWith('.m3u8');
          const mimeType = lower.endsWith('.webm')
            ? 'video/webm'
            : isHls
              ? 'application/vnd.apple.mpegurl'
              : 'video/mp4';
          resolvedVideo = {
            source: 'direct',
            videoId: null,
            title: decodeURIComponent(lower.split('/').pop() || 'Direct Video Stream'),
            uploader: 'Direct URL',
            proxyUsed: 'cloudflare-edge',
            isHls,
            qualities: [{ label: 'Original', streamUrl: `/api/stream/${token}`, mimeType, isHls }],
            defaultStreamUrl: `/api/stream/${token}`,
          };
        } else if (env.YTDLP_RESOLVER_URL) {
          // Forward YouTube unlisted URL to your external Node/Docker yt-dlp resolver API
          const upstream = await fetch(`${env.YTDLP_RESOLVER_URL.replace(/\/$/, '')}/api/videos/play`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          });
          const data = await upstream.json();
          if (!upstream.ok || !data.ok) {
            return json({ error: data.error || 'Upstream resolver failed' }, upstream.status);
          }
          resolvedVideo = data.video;
          // Rewrite streamUrl to proxy through Cloudflare Worker edge if relative
          if (resolvedVideo.defaultStreamUrl?.startsWith('/api/stream/')) {
            const base = env.YTDLP_RESOLVER_URL.replace(/\/$/, '');
            resolvedVideo.defaultStreamUrl = `${base}${resolvedVideo.defaultStreamUrl}`;
            resolvedVideo.qualities = (resolvedVideo.qualities || []).map((q) => ({
              ...q,
              streamUrl: q.streamUrl.startsWith('/api/stream/') ? `${base}${q.streamUrl}` : q.streamUrl,
            }));
          }
        } else {
          return json(
            {
              error:
                'YouTube unlisted extraction requires yt-dlp, which cannot run inside a pure Cloudflare Worker isolate. Set YTDLP_RESOLVER_URL in wrangler.toml pointing to your Docker/Node API (server/index.js) or Cloudflare Container.',
            },
            501
          );
        }

        if (body.visitorId) {
          await db
            .prepare(
              `UPDATE visitors
               SET play_count = play_count + 1, last_video_url = ?, last_seen = datetime('now')
               WHERE visitor_id = ?`
            )
            .bind(videoUrl, String(body.visitorId).slice(0, 80))
            .run();
        }

        await db
          .prepare(
            `INSERT INTO submissions
              (visitor_id, session_id, ip, country, user_agent, video_url, video_id, video_title, video_source, name, email, notes, extra_data, proxy_used)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            body.visitorId || null,
            body.sessionId || null,
            meta.ip,
            meta.country,
            meta.userAgent,
            videoUrl,
            resolvedVideo.videoId || null,
            resolvedVideo.title || null,
            resolvedVideo.source || 'direct',
            body.name || '',
            body.email || '',
            body.notes || '',
            JSON.stringify(body.extraData || {}),
            resolvedVideo.proxyUsed || 'cloudflare-edge'
          )
          .run();

        return json({ ok: true, video: resolvedVideo });
      }

      // 5. Edge Stream Proxy for Direct URLs (Range Seeking Supported)
      if (path.startsWith('/api/stream/') && request.method === 'GET') {
        const token = path.slice('/api/stream/'.length);
        const payload = await verifyHmacToken(token, secret);
        if (!payload || !payload.targetUrl) return json({ error: 'Invalid or expired stream token' }, 404);

        const headers = new Headers();
        const range = request.headers.get('Range');
        if (range) headers.set('Range', range);

        const upstreamRes = await fetch(payload.targetUrl, { headers });
        const outHeaders = new Headers(upstreamRes.headers);
        outHeaders.set('Cache-Control', 'no-store');
        return new Response(upstreamRes.body, { status: upstreamRes.status, headers: outHeaders });
      }

      // 6. Admin Login & Password Update
      if (path === '/api/admin/login' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const storedCreds = await getConfig(db, 'admin_credentials', null);
        const expectedUser = storedCreds?.username || env.ADMIN_USERNAME || 'admin';
        const expectedHash =
          storedCreds?.passwordSha256 || (await sha256Hex(env.ADMIN_PASSWORD || 'admin123'));
        const providedHash = await sha256Hex(body.password || '');

        if (body.username !== expectedUser || providedHash !== expectedHash) {
          return json({ error: 'Invalid username or password' }, 401);
        }
        const token = await signHmacToken({ username: expectedUser, role: 'admin' }, secret);
        return json({ ok: true, token, username: expectedUser });
      }

      if (path === '/api/admin/change-password' && request.method === 'POST') {
        const admin = await requireAdmin(request, env);
        if (!admin) return json({ error: 'Unauthorized' }, 401);
        const body = await request.json().catch(() => ({}));
        if (!body.newPassword || String(body.newPassword).length < 6) {
          return json({ error: 'New password must be at least 6 characters' }, 400);
        }
        const newUsername = String(body.newUsername || admin.username).trim();
        await setConfig(db, 'admin_credentials', {
          username: newUsername,
          passwordSha256: await sha256Hex(body.newPassword),
        });
        const token = await signHmacToken({ username: newUsername, role: 'admin' }, secret);
        return json({ ok: true, token, username: newUsername });
      }

      // 7. Admin Analytics Overview + Live Users (Polling / SSE compatible)
      if (path === '/api/admin/overview' && request.method === 'GET') {
        if (!(await requireAdmin(request, env))) return json({ error: 'Unauthorized' }, 401);
        const cutoff = Date.now() - ACTIVE_TTL_MS;

        const [vStats, sStats, activeRows, proxyCfg] = await Promise.all([
          db.prepare('SELECT COUNT(*) AS lifetime_visitors, COALESCE(SUM(play_count), 0) AS total_plays FROM visitors').first(),
          db.prepare('SELECT COUNT(*) AS total_submissions FROM submissions').first(),
          db.prepare('SELECT * FROM active_sessions WHERE last_ping >= ? ORDER BY last_ping DESC').bind(cutoff).all(),
          getConfig(db, 'proxy_config', DEFAULT_PROXY_CONFIG),
        ]);

        const sessions = (activeRows.results || []).map((r) => ({
          sessionId: r.session_id,
          visitorId: r.visitor_id,
          ip: r.ip,
          country: r.country,
          userAgent: r.user_agent,
          page: r.page,
          videoTitle: r.video_title,
          videoUrl: r.video_url,
          connectedAt: r.connected_at,
          lastPing: r.last_ping,
        }));

        return json({
          ok: true,
          summary: {
            lifetimeVisitors: vStats?.lifetime_visitors || 0,
            totalPlays: vStats?.total_plays || 0,
            totalSubmissions: sStats?.total_submissions || 0,
            dbMode: 'Cloudflare D1',
          },
          live: { activeCount: sessions.length, sessions, timestamp: Date.now() },
          proxyMode: proxyCfg.mode,
        });
      }

      if (path === '/api/admin/live-stream' && request.method === 'GET') {
        if (!(await requireAdmin(request, env))) return json({ error: 'Unauthorized' }, 401);
        const cutoff = Date.now() - ACTIVE_TTL_MS;
        const activeRows = await db
          .prepare('SELECT * FROM active_sessions WHERE last_ping >= ? ORDER BY last_ping DESC')
          .bind(cutoff)
          .all();
        const sessions = (activeRows.results || []).map((r) => ({
          sessionId: r.session_id,
          visitorId: r.visitor_id,
          ip: r.ip,
          country: r.country,
          userAgent: r.user_agent,
          page: r.page,
          videoTitle: r.video_title,
          videoUrl: r.video_url,
          connectedAt: r.connected_at,
          lastPing: r.last_ping,
        }));
        const sseBody = `retry: 5000\ndata: ${JSON.stringify({ activeCount: sessions.length, sessions, timestamp: Date.now() })}\n\n`;
        return new Response(sseBody, {
          headers: {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
          },
        });
      }

      // 8. Admin Settings CRUD
      if (path === '/api/admin/settings' && request.method === 'GET') {
        if (!(await requireAdmin(request, env))) return json({ error: 'Unauthorized' }, 401);
        const settings = await getConfig(db, 'public_settings', DEFAULT_PUBLIC_SETTINGS);
        return json({ ok: true, settings });
      }

      if (path === '/api/admin/settings' && request.method === 'PUT') {
        if (!(await requireAdmin(request, env))) return json({ error: 'Unauthorized' }, 401);
        const patch = await request.json().catch(() => ({}));
        const current = await getConfig(db, 'public_settings', DEFAULT_PUBLIC_SETTINGS);
        const updated = await setConfig(db, 'public_settings', deepMerge(current, patch));
        return json({ ok: true, settings: updated });
      }

      if (path === '/api/admin/settings/reset' && request.method === 'POST') {
        if (!(await requireAdmin(request, env))) return json({ error: 'Unauthorized' }, 401);
        const settings = await setConfig(db, 'public_settings', DEFAULT_PUBLIC_SETTINGS);
        return json({ ok: true, settings });
      }

      // 9. Admin Proxy Settings & IP Check
      if (path === '/api/admin/proxy' && request.method === 'GET') {
        if (!(await requireAdmin(request, env))) return json({ error: 'Unauthorized' }, 401);
        const proxyConfig = await getConfig(db, 'proxy_config', DEFAULT_PROXY_CONFIG);
        return json({ ok: true, proxyConfig });
      }

      if (path === '/api/admin/proxy' && request.method === 'PUT') {
        if (!(await requireAdmin(request, env))) return json({ error: 'Unauthorized' }, 401);
        const patch = await request.json().catch(() => ({}));
        const current = await getConfig(db, 'proxy_config', DEFAULT_PROXY_CONFIG);
        const proxyConfig = await setConfig(db, 'proxy_config', { ...current, ...patch });
        return json({ ok: true, proxyConfig });
      }

      if (path === '/api/admin/check-ip' && request.method === 'POST') {
        if (!(await requireAdmin(request, env))) return json({ error: 'Unauthorized' }, 401);
        const r = await fetch('https://api.ipify.org?format=json');
        const d = await r.json();
        return json({ ok: true, ip: d.ip, via: 'cloudflare-worker-egress' });
      }

      // 10. Admin Visitors & Submissions Queries
      if (path === '/api/admin/visitors' && request.method === 'GET') {
        if (!(await requireAdmin(request, env))) return json({ error: 'Unauthorized' }, 401);
        const limit = Math.min(Number(url.searchParams.get('limit')) || 200, 1000);
        const res = await db.prepare('SELECT * FROM visitors ORDER BY last_seen DESC LIMIT ?').bind(limit).all();
        return json({ ok: true, visitors: res.results || [] });
      }

      if (path === '/api/admin/submissions' && request.method === 'GET') {
        if (!(await requireAdmin(request, env))) return json({ error: 'Unauthorized' }, 401);
        const limit = Math.min(Number(url.searchParams.get('limit')) || 200, 1000);
        const search = (url.searchParams.get('search') || '').trim();
        let res;
        if (search) {
          const q = `%${search}%`;
          res = await db
            .prepare(
              `SELECT * FROM submissions
               WHERE video_url LIKE ? OR video_title LIKE ? OR name LIKE ? OR email LIKE ? OR notes LIKE ? OR ip LIKE ?
               ORDER BY created_at DESC LIMIT ?`
            )
            .bind(q, q, q, q, q, q, limit)
            .all();
        } else {
          res = await db.prepare('SELECT * FROM submissions ORDER BY created_at DESC LIMIT ?').bind(limit).all();
        }
        return json({ ok: true, submissions: res.results || [] });
      }

      if (path.startsWith('/api/admin/submissions/') && request.method === 'DELETE') {
        if (!(await requireAdmin(request, env))) return json({ error: 'Unauthorized' }, 401);
        const id = path.slice('/api/admin/submissions/'.length);
        await db.prepare('DELETE FROM submissions WHERE id = ?').bind(id).run();
        return json({ ok: true });
      }

      // Serve static frontend assets via Workers Assets binding if configured
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }

      return json({ error: 'Not found' }, 404);
    } catch (err) {
      return json({ error: err.message || 'Internal Server Error' }, 500);
    }
  },
};
