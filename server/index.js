require('dotenv').config();
const path = require('path');
const express = require('express');
const cors = require('cors');
const { Database } = require('./db');
const { LiveTracker } = require('./tracker');
const { StreamService } = require('./streamService');
const { hashPassword, verifyPassword, signToken, requireAdmin } = require('./auth');

const app = express();
const PORT = Number(process.env.PORT) || 3000;

if (process.env.TRUST_PROXY !== 'false') {
  app.set('trust proxy', true);
}

app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

const db = new Database();
const tracker = new LiveTracker();
const streamService = new StreamService();

function getClientMeta(req) {
  const forwarded = req.headers['x-forwarded-for'];
  const ip =
    (typeof forwarded === 'string' && forwarded.split(',')[0].trim()) ||
    req.headers['cf-connecting-ip'] ||
    req.ip ||
    req.socket?.remoteAddress ||
    'unknown';

  const country =
    req.headers['cf-ipcountry'] ||
    req.headers['x-vercel-ip-country'] ||
    req.headers['x-country-code'] ||
    'Unknown';

  return {
    ip: String(ip).replace(/^::ffff:/, ''),
    country: String(country),
    userAgent: req.headers['user-agent'] || '',
    referrer: req.headers.referer || req.body?.referrer || '',
  };
}

// Health check for Cloud Render / Railway / Fly
app.get('/api/health', (req, res) => {
  res.json({ ok: true, dbMode: db.mode, uptime: process.uptime() });
});

// ---------------- PUBLIC WEBSITE ROUTES ----------------

app.get('/api/settings/public', async (req, res) => {
  try {
    const settings = await db.getPublicSettings();
    res.json({ ok: true, settings });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/analytics/heartbeat', async (req, res) => {
  try {
    const { visitorId, sessionId, page, videoTitle, videoUrl, isNewVisit } = req.body || {};
    const meta = getClientMeta(req);

    if (visitorId) {
      await db.upsertVisitor({
        visitorId: String(visitorId).slice(0, 80),
        ip: meta.ip,
        country: meta.country,
        userAgent: meta.userAgent,
        referrer: meta.referrer,
        incrementVisit: Boolean(isNewVisit),
      });
    }

    if (sessionId) {
      tracker.heartbeat({
        sessionId: String(sessionId).slice(0, 80),
        visitorId: visitorId ? String(visitorId).slice(0, 80) : 'anon',
        ip: meta.ip,
        country: meta.country,
        userAgent: meta.userAgent,
        page: page || '/',
        videoTitle,
        videoUrl,
      });
    }

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/analytics/leave', (req, res) => {
  const sessionId = req.body?.sessionId || req.query?.sessionId;
  if (sessionId) tracker.leave(String(sessionId));
  res.status(204).end();
});

app.post('/api/videos/play', async (req, res) => {
  try {
    const {
      videoUrl,
      visitorId,
      sessionId,
      name,
      email,
      notes,
      extraData,
    } = req.body || {};

    if (!videoUrl || !String(videoUrl).trim()) {
      return res.status(400).json({ error: 'Video URL is required.' });
    }

    const publicSettings = await db.getPublicSettings();
    const formCfg = publicSettings.form || {};
    const ytId = streamService.extractYouTubeId(videoUrl);

    if (!ytId && formCfg.allowDirectLinks === false) {
      return res.status(400).json({ error: 'Only YouTube links are allowed by the administrator.' });
    }

    const meta = getClientMeta(req);
    const proxyConfig = await db.getProxyConfig();

    let resolved;
    try {
      resolved = await streamService.resolveVideo(videoUrl, proxyConfig);
    } catch (resolveErr) {
      // Log failed attempt too so admin sees what link user tried to fill
      await db.logSubmission({
        visitorId,
        sessionId,
        ip: meta.ip,
        country: meta.country,
        userAgent: meta.userAgent,
        videoUrl: String(videoUrl).trim(),
        videoId: ytId,
        videoTitle: `[Failed] ${resolveErr.message.slice(0, 80)}`,
        videoSource: ytId ? 'youtube' : 'direct',
        name,
        email,
        notes,
        extraData: { ...(extraData || {}), error: resolveErr.message },
        proxyUsed: 'error',
      });
      return res.status(422).json({ error: resolveErr.message });
    }

    // Save visitor + submission to DB
    if (visitorId) {
      await db.upsertVisitor({
        visitorId: String(visitorId).slice(0, 80),
        ip: meta.ip,
        country: meta.country,
        userAgent: meta.userAgent,
        referrer: meta.referrer,
        incrementPlay: true,
        lastVideoUrl: String(videoUrl).trim(),
      });
    }

    await db.logSubmission({
      visitorId,
      sessionId,
      ip: meta.ip,
      country: meta.country,
      userAgent: meta.userAgent,
      videoUrl: String(videoUrl).trim(),
      videoId: resolved.videoId,
      videoTitle: resolved.title,
      videoSource: resolved.source,
      name,
      email,
      notes,
      extraData: extraData || {},
      proxyUsed: resolved.proxyUsed,
    });

    if (sessionId) {
      tracker.heartbeat({
        sessionId: String(sessionId).slice(0, 80),
        visitorId,
        ip: meta.ip,
        country: meta.country,
        userAgent: meta.userAgent,
        page: '/',
        videoTitle: resolved.title,
        videoUrl: String(videoUrl).trim(),
      });
    }

    res.json({ ok: true, video: resolved });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Proxied video stream endpoint (supports HTTP Range seeking + outbound proxy IP routing)
app.get('/api/stream/:token', (req, res) => {
  streamService.proxyStreamRequest(req, res, req.params.token);
});

// ---------------- ADMIN AUTH & MANAGEMENT ROUTES ----------------

app.post('/api/admin/login', async (req, res) => {
  try {
    const { username, password } = req.body || {};
    const creds = await db.getAdminCredentials();
    if (!creds || username !== creds.username || !verifyPassword(password || '', creds.passwordHash)) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }
    const token = signToken({ username: creds.username, role: 'admin' });
    res.json({ ok: true, token, username: creds.username });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/change-password', requireAdmin, async (req, res) => {
  try {
    const { currentPassword, newUsername, newPassword } = req.body || {};
    const creds = await db.getAdminCredentials();
    if (!verifyPassword(currentPassword || '', creds.passwordHash)) {
      return res.status(400).json({ error: 'Current password is incorrect' });
    }
    if (!newPassword || String(newPassword).length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters' });
    }
    const updated = {
      username: (newUsername && String(newUsername).trim()) || creds.username,
      passwordHash: hashPassword(newPassword),
    };
    await db.updateAdminCredentials(updated);
    const token = signToken({ username: updated.username, role: 'admin' });
    res.json({ ok: true, token, username: updated.username });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/overview', requireAdmin, async (req, res) => {
  try {
    const [summary, live, proxyConfig] = await Promise.all([
      db.getSummaryStats(),
      Promise.resolve(tracker.getSnapshot()),
      db.getProxyConfig(),
    ]);
    res.json({
      ok: true,
      summary,
      live,
      proxyMode: proxyConfig.mode,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Real-time SSE stream for live active users in Admin Panel
app.get('/api/admin/live-stream', requireAdmin, (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();
  tracker.addSseClient(res);
});

app.get('/api/admin/settings', requireAdmin, async (req, res) => {
  try {
    const settings = await db.getPublicSettings();
    res.json({ ok: true, settings });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/admin/settings', requireAdmin, async (req, res) => {
  try {
    const updated = await db.updatePublicSettings(req.body || {});
    res.json({ ok: true, settings: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/settings/reset', requireAdmin, async (req, res) => {
  try {
    const settings = await db.resetPublicSettings();
    res.json({ ok: true, settings });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/proxy', requireAdmin, async (req, res) => {
  try {
    const proxyConfig = await db.getProxyConfig();
    res.json({ ok: true, proxyConfig });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/admin/proxy', requireAdmin, async (req, res) => {
  try {
    const updated = await db.updateProxyConfig(req.body || {});
    res.json({ ok: true, proxyConfig: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/admin/check-ip', requireAdmin, async (req, res) => {
  try {
    const { proxyUrl } = req.body || {};
    let targetProxy = proxyUrl;
    if (targetProxy === undefined) {
      const cfg = await db.getProxyConfig();
      targetProxy = streamService.pickProxy(cfg).proxyUrl;
    }
    const result = await streamService.checkOutboundIp(targetProxy);
    res.json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

app.get('/api/admin/visitors', requireAdmin, async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 200, 1000);
    const visitors = await db.getVisitors(limit);
    res.json({ ok: true, visitors });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/admin/submissions', requireAdmin, async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 200, 1000);
    const search = String(req.query.search || '').trim();
    const submissions = await db.getSubmissions(limit, search);
    res.json({ ok: true, submissions });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/admin/submissions/:id', requireAdmin, async (req, res) => {
  try {
    await db.deleteSubmission(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Static frontend files
app.use(express.static(path.join(__dirname, '..', 'public')));

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API route not found' });
  }
  res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
});

db.init()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Unlisted Stream Portal running on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize database:', err);
    process.exit(1);
  });
