const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const { hashPassword } = require('./auth');

const DEFAULT_PUBLIC_SETTINGS = {
  brand: {
    siteName: 'CloakStream',
    logoText: 'CloakStream',
    logoUrl: '',
    badgeText: 'PRO PLAYER',
    navLinks: [
      { label: 'Player', href: '#player-section' },
      { label: 'Featured', href: '#featured-section' },
      { label: 'Admin', href: '/admin.html' },
    ],
  },
  announcement: {
    enabled: true,
    badge: 'PRIVACY ROUTED',
    text: 'All unlisted video streams are proxied through our cloud node with custom cinema player controls.',
    link: '',
  },
  hero: {
    visible: true,
    badge: 'Unlisted Stream Engine • Custom HTML5 Player',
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
    ipRouteBadgeLabel: 'Cloud Proxy Routed',
  },
  featured: {
    enabled: true,
    title: 'Curated Unlisted Library',
    subtitle: 'Quick-play streams added by the administrator.',
    items: [],
  },
  footer: {
    text: '© 2026 CloakStream • Private Cloud Stream Player',
    links: [
      { label: 'Admin Panel', href: '/admin.html' },
    ],
  },
};

const DEFAULT_PROXY_CONFIG = {
  mode: process.env.DEFAULT_PROXY_URL ? 'single' : 'server', // 'server' | 'single' | 'rotate'
  singleProxyUrl: process.env.DEFAULT_PROXY_URL || '',
  proxyPool: [],
  ytCookies: '',
  preferProgressiveMp4: true,
};

function deepMerge(target, source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return target;
  const output = { ...target };
  for (const key of Object.keys(source)) {
    if (
      source[key] &&
      typeof source[key] === 'object' &&
      !Array.isArray(source[key]) &&
      target[key] &&
      typeof target[key] === 'object' &&
      !Array.isArray(target[key])
    ) {
      output[key] = deepMerge(target[key], source[key]);
    } else {
      output[key] = source[key];
    }
  }
  return output;
}

class Database {
  constructor() {
    this.mode = process.env.DATABASE_URL ? 'postgres' : 'json';
    this.pool = null;
    this.jsonPath = path.join(__dirname, '..', 'data', 'db.json');
    this.jsonState = null;
  }

  async init() {
    const defaultAdminUser = process.env.ADMIN_USERNAME || 'admin';
    const defaultAdminPass = process.env.ADMIN_PASSWORD || 'admin123';

    if (this.mode === 'postgres') {
      const useSsl = process.env.DB_SSL !== 'false';
      this.pool = new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: useSsl ? { rejectUnauthorized: false } : false,
      });

      await this.pool.query(`
        CREATE TABLE IF NOT EXISTS app_config (
          key TEXT PRIMARY KEY,
          value JSONB NOT NULL,
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS visitors (
          visitor_id TEXT PRIMARY KEY,
          first_ip TEXT,
          last_ip TEXT,
          country TEXT,
          user_agent TEXT,
          referrer TEXT,
          first_seen TIMESTAMPTZ DEFAULT NOW(),
          last_seen TIMESTAMPTZ DEFAULT NOW(),
          visit_count INTEGER DEFAULT 1,
          play_count INTEGER DEFAULT 0,
          last_video_url TEXT
        );

        CREATE TABLE IF NOT EXISTS submissions (
          id SERIAL PRIMARY KEY,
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
          extra_data JSONB DEFAULT '{}'::jsonb,
          proxy_used TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        );

        CREATE INDEX IF NOT EXISTS idx_submissions_created_at ON submissions (created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_visitors_last_seen ON visitors (last_seen DESC);
      `);

      await this._ensureConfigKeyPg('public_settings', DEFAULT_PUBLIC_SETTINGS);
      await this._ensureConfigKeyPg('proxy_config', DEFAULT_PROXY_CONFIG);
      await this._ensureConfigKeyPg('admin_credentials', {
        username: defaultAdminUser,
        passwordHash: hashPassword(defaultAdminPass),
      });

      console.log('[DB] Connected to Cloud PostgreSQL');
    } else {
      const dir = path.dirname(this.jsonPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

      if (fs.existsSync(this.jsonPath)) {
        try {
          this.jsonState = JSON.parse(fs.readFileSync(this.jsonPath, 'utf8'));
        } catch {
          this.jsonState = null;
        }
      }

      if (!this.jsonState) {
        this.jsonState = {
          app_config: {
            public_settings: DEFAULT_PUBLIC_SETTINGS,
            proxy_config: DEFAULT_PROXY_CONFIG,
            admin_credentials: {
              username: defaultAdminUser,
              passwordHash: hashPassword(defaultAdminPass),
            },
          },
          visitors: {},
          submissions: [],
          nextSubmissionId: 1,
        };
        this._saveJson();
      }
      console.log('[DB] Using local JSON store fallback at', this.jsonPath);
    }
  }

  async _ensureConfigKeyPg(key, defaultValue) {
    const res = await this.pool.query('SELECT value FROM app_config WHERE key = $1', [key]);
    if (res.rowCount === 0) {
      await this.pool.query('INSERT INTO app_config (key, value) VALUES ($1, $2::jsonb)', [
        key,
        JSON.stringify(defaultValue),
      ]);
    }
  }

  _saveJson() {
    fs.writeFileSync(this.jsonPath, JSON.stringify(this.jsonState, null, 2), 'utf8');
  }

  async getConfig(key, fallback = {}) {
    if (this.mode === 'postgres') {
      const res = await this.pool.query('SELECT value FROM app_config WHERE key = $1', [key]);
      if (res.rowCount === 0) return fallback;
      return key === 'public_settings'
        ? deepMerge(DEFAULT_PUBLIC_SETTINGS, res.rows[0].value)
        : res.rows[0].value;
    }
    const val = this.jsonState.app_config[key];
    if (!val) return fallback;
    return key === 'public_settings' ? deepMerge(DEFAULT_PUBLIC_SETTINGS, val) : val;
  }

  async setConfig(key, value) {
    if (this.mode === 'postgres') {
      await this.pool.query(
        `INSERT INTO app_config (key, value, updated_at)
         VALUES ($1, $2::jsonb, NOW())
         ON CONFLICT (key) DO UPDATE SET value = $2::jsonb, updated_at = NOW()`,
        [key, JSON.stringify(value)]
      );
      return value;
    }
    this.jsonState.app_config[key] = value;
    this._saveJson();
    return value;
  }

  async getPublicSettings() {
    return this.getConfig('public_settings', DEFAULT_PUBLIC_SETTINGS);
  }

  async updatePublicSettings(patch) {
    const current = await this.getPublicSettings();
    const merged = deepMerge(current, patch);
    return this.setConfig('public_settings', merged);
  }

  async resetPublicSettings() {
    return this.setConfig('public_settings', DEFAULT_PUBLIC_SETTINGS);
  }

  async getProxyConfig() {
    return this.getConfig('proxy_config', DEFAULT_PROXY_CONFIG);
  }

  async updateProxyConfig(patch) {
    const current = await this.getProxyConfig();
    const merged = { ...current, ...patch };
    return this.setConfig('proxy_config', merged);
  }

  async getAdminCredentials() {
    return this.getConfig('admin_credentials', null);
  }

  async updateAdminCredentials(creds) {
    return this.setConfig('admin_credentials', creds);
  }

  async upsertVisitor({ visitorId, ip, country, userAgent, referrer, incrementVisit = false, incrementPlay = false, lastVideoUrl = null }) {
    if (!visitorId) return;
    const now = new Date().toISOString();

    if (this.mode === 'postgres') {
      await this.pool.query(
        `INSERT INTO visitors (visitor_id, first_ip, last_ip, country, user_agent, referrer, first_seen, last_seen, visit_count, play_count, last_video_url)
         VALUES ($1, $2, $2, $3, $4, $5, NOW(), NOW(), 1, $6, $7)
         ON CONFLICT (visitor_id) DO UPDATE SET
           last_ip = EXCLUDED.last_ip,
           country = COALESCE(NULLIF(EXCLUDED.country, ''), visitors.country),
           user_agent = EXCLUDED.user_agent,
           last_seen = NOW(),
           visit_count = visitors.visit_count + $8,
           play_count = visitors.play_count + $6,
           last_video_url = COALESCE($7, visitors.last_video_url)`,
        [
          visitorId,
          ip || 'unknown',
          country || 'Unknown',
          userAgent || '',
          referrer || '',
          incrementPlay ? 1 : 0,
          lastVideoUrl,
          incrementVisit ? 1 : 0,
        ]
      );
      return;
    }

    const existing = this.jsonState.visitors[visitorId];
    if (!existing) {
      this.jsonState.visitors[visitorId] = {
        visitor_id: visitorId,
        first_ip: ip || 'unknown',
        last_ip: ip || 'unknown',
        country: country || 'Unknown',
        user_agent: userAgent || '',
        referrer: referrer || '',
        first_seen: now,
        last_seen: now,
        visit_count: 1,
        play_count: incrementPlay ? 1 : 0,
        last_video_url: lastVideoUrl || null,
      };
    } else {
      existing.last_ip = ip || existing.last_ip;
      if (country) existing.country = country;
      existing.user_agent = userAgent || existing.user_agent;
      existing.last_seen = now;
      if (incrementVisit) existing.visit_count += 1;
      if (incrementPlay) existing.play_count += 1;
      if (lastVideoUrl) existing.last_video_url = lastVideoUrl;
    }
    this._saveJson();
  }

  async logSubmission(entry) {
    const now = new Date().toISOString();
    if (this.mode === 'postgres') {
      const res = await this.pool.query(
        `INSERT INTO submissions
          (visitor_id, session_id, ip, country, user_agent, video_url, video_id, video_title, video_source, name, email, notes, extra_data, proxy_used)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14)
         RETURNING *`,
        [
          entry.visitorId || null,
          entry.sessionId || null,
          entry.ip || 'unknown',
          entry.country || 'Unknown',
          entry.userAgent || '',
          entry.videoUrl,
          entry.videoId || null,
          entry.videoTitle || null,
          entry.videoSource || 'unknown',
          entry.name || '',
          entry.email || '',
          entry.notes || '',
          JSON.stringify(entry.extraData || {}),
          entry.proxyUsed || 'server-direct',
        ]
      );
      return res.rows[0];
    }

    const row = {
      id: this.jsonState.nextSubmissionId++,
      visitor_id: entry.visitorId || null,
      session_id: entry.sessionId || null,
      ip: entry.ip || 'unknown',
      country: entry.country || 'Unknown',
      user_agent: entry.userAgent || '',
      video_url: entry.videoUrl,
      video_id: entry.videoId || null,
      video_title: entry.videoTitle || null,
      video_source: entry.videoSource || 'unknown',
      name: entry.name || '',
      email: entry.email || '',
      notes: entry.notes || '',
      extra_data: entry.extraData || {},
      proxy_used: entry.proxyUsed || 'server-direct',
      created_at: now,
    };
    this.jsonState.submissions.unshift(row);
    this._saveJson();
    return row;
  }

  async getVisitors(limit = 200) {
    if (this.mode === 'postgres') {
      const res = await this.pool.query(
        'SELECT * FROM visitors ORDER BY last_seen DESC LIMIT $1',
        [limit]
      );
      return res.rows;
    }
    return Object.values(this.jsonState.visitors)
      .sort((a, b) => new Date(b.last_seen) - new Date(a.last_seen))
      .slice(0, limit);
  }

  async getSubmissions(limit = 200, search = '') {
    if (this.mode === 'postgres') {
      if (search) {
        const q = `%${search}%`;
        const res = await this.pool.query(
          `SELECT * FROM submissions
           WHERE video_url ILIKE $1 OR video_title ILIKE $1 OR name ILIKE $1 OR email ILIKE $1 OR notes ILIKE $1 OR ip ILIKE $1
           ORDER BY created_at DESC LIMIT $2`,
          [q, limit]
        );
        return res.rows;
      }
      const res = await this.pool.query(
        'SELECT * FROM submissions ORDER BY created_at DESC LIMIT $1',
        [limit]
      );
      return res.rows;
    }

    let list = this.jsonState.submissions;
    if (search) {
      const q = search.toLowerCase();
      list = list.filter((s) =>
        [s.video_url, s.video_title, s.name, s.email, s.notes, s.ip]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q))
      );
    }
    return list.slice(0, limit);
  }

  async deleteSubmission(id) {
    if (this.mode === 'postgres') {
      await this.pool.query('DELETE FROM submissions WHERE id = $1', [id]);
      return true;
    }
    this.jsonState.submissions = this.jsonState.submissions.filter((s) => String(s.id) !== String(id));
    this._saveJson();
    return true;
  }

  async getSummaryStats() {
    if (this.mode === 'postgres') {
      const [vRes, sRes, pRes] = await Promise.all([
        this.pool.query('SELECT COUNT(*)::int AS total FROM visitors'),
        this.pool.query('SELECT COUNT(*)::int AS total FROM submissions'),
        this.pool.query('SELECT COALESCE(SUM(play_count), 0)::int AS total FROM visitors'),
      ]);
      return {
        lifetimeVisitors: vRes.rows[0].total,
        totalSubmissions: sRes.rows[0].total,
        totalPlays: pRes.rows[0].total,
        dbMode: 'Cloud PostgreSQL',
      };
    }

    const visitors = Object.values(this.jsonState.visitors);
    return {
      lifetimeVisitors: visitors.length,
      totalSubmissions: this.jsonState.submissions.length,
      totalPlays: visitors.reduce((acc, v) => acc + (v.play_count || 0), 0),
      dbMode: 'Local JSON Fallback',
    };
  }
}

module.exports = {
  Database,
  DEFAULT_PUBLIC_SETTINGS,
  DEFAULT_PROXY_CONFIG,
};
