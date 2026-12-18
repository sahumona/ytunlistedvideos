const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const { HttpsProxyAgent } = require('https-proxy-agent');
const { SocksProxyAgent } = require('socks-proxy-agent');

const YTDLP_BIN = process.env.YTDLP_PATH || 'yt-dlp';
const STREAM_TOKEN_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

class StreamService {
  constructor() {
    this.tokens = new Map();
    this.rotateIndex = 0;

    setInterval(() => {
      const now = Date.now();
      for (const [k, v] of this.tokens.entries()) {
        if (now > v.expiresAt) this.tokens.delete(k);
      }
    }, 15 * 60 * 1000).unref();
  }

  extractYouTubeId(inputUrl) {
    try {
      const u = new URL(inputUrl.trim());
      const host = u.hostname.replace(/^www\./, '').toLowerCase();
      if (host === 'youtu.be') {
        return u.pathname.split('/').filter(Boolean)[0] || null;
      }
      if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
        if (u.searchParams.get('v')) return u.searchParams.get('v');
        const parts = u.pathname.split('/').filter(Boolean);
        if (['shorts', 'embed', 'live', 'v'].includes(parts[0]) && parts[1]) {
          return parts[1];
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  isValidHttpUrl(inputUrl) {
    try {
      const u = new URL(inputUrl.trim());
      return u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      return false;
    }
  }

  pickProxy(proxyConfig) {
    if (!proxyConfig || proxyConfig.mode === 'server') {
      return { proxyUrl: '', label: 'server-direct' };
    }
    if (proxyConfig.mode === 'single') {
      const url = (proxyConfig.singleProxyUrl || '').trim();
      return { proxyUrl: url, label: url ? this.maskProxyUrl(url) : 'server-direct' };
    }
    if (proxyConfig.mode === 'rotate') {
      const pool = Array.isArray(proxyConfig.proxyPool)
        ? proxyConfig.proxyPool.map((p) => String(p).trim()).filter(Boolean)
        : [];
      if (pool.length === 0) return { proxyUrl: '', label: 'server-direct' };
      const chosen = pool[this.rotateIndex % pool.length];
      this.rotateIndex = (this.rotateIndex + 1) % pool.length;
      return { proxyUrl: chosen, label: this.maskProxyUrl(chosen) };
    }
    return { proxyUrl: '', label: 'server-direct' };
  }

  maskProxyUrl(proxyUrl) {
    try {
      const u = new URL(proxyUrl);
      const auth = u.username ? '***@' : '';
      return `${u.protocol}//${auth}${u.host}`;
    } catch {
      return 'configured-proxy';
    }
  }

  createProxyAgent(proxyUrl) {
    if (!proxyUrl) return undefined;
    const lower = proxyUrl.toLowerCase();
    if (lower.startsWith('socks')) {
      return new SocksProxyAgent(proxyUrl);
    }
    return new HttpsProxyAgent(proxyUrl);
  }

  async checkOutboundIp(proxyUrl = '') {
    return new Promise((resolve) => {
      const agent = this.createProxyAgent(proxyUrl);
      const req = https.get(
        'https://api.ipify.org?format=json',
        { agent, timeout: 10000 },
        (res) => {
          let body = '';
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () => {
            try {
              const parsed = JSON.parse(body);
              resolve({ ok: true, ip: parsed.ip, via: proxyUrl ? this.maskProxyUrl(proxyUrl) : 'server-direct' });
            } catch {
              resolve({ ok: false, error: 'Invalid response from IP check service' });
            }
          });
        }
      );
      req.on('error', (err) => {
        resolve({ ok: false, error: err.message });
      });
      req.on('timeout', () => {
        req.destroy();
        resolve({ ok: false, error: 'IP check timed out' });
      });
    });
  }

  createStreamToken({ targetUrl, proxyUrl, mimeType, title, headers }) {
    const token = crypto.randomBytes(24).toString('base64url');
    this.tokens.set(token, {
      targetUrl,
      proxyUrl: proxyUrl || '',
      mimeType: mimeType || 'video/mp4',
      title: title || 'Unlisted Video',
      headers: headers || {},
      expiresAt: Date.now() + STREAM_TOKEN_TTL_MS,
    });
    return token;
  }

  getTokenData(token) {
    const entry = this.tokens.get(token);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.tokens.delete(token);
      return null;
    }
    return entry;
  }

  async resolveVideo(rawUrl, proxyConfig) {
    const cleanUrl = String(rawUrl || '').trim();
    if (!this.isValidHttpUrl(cleanUrl)) {
      throw new Error('Please enter a valid http:// or https:// video URL.');
    }

    const ytId = this.extractYouTubeId(cleanUrl);
    const { proxyUrl, label: proxyLabel } = this.pickProxy(proxyConfig);

    // Direct video URL (MP4, WebM, MOV, OGG, M3U8)
    if (!ytId) {
      const lowerPath = new URL(cleanUrl).pathname.toLowerCase();
      const isHls = lowerPath.endsWith('.m3u8');
      const mimeType = lowerPath.endsWith('.webm')
        ? 'video/webm'
        : isHls
          ? 'application/vnd.apple.mpegurl'
          : 'video/mp4';

      const token = this.createStreamToken({
        targetUrl: cleanUrl,
        proxyUrl,
        mimeType,
        title: decodeURIComponent(path.basename(lowerPath) || 'Direct Video Stream'),
      });

      return {
        source: 'direct',
        videoId: null,
        title: decodeURIComponent(path.basename(lowerPath) || 'Direct Video Stream'),
        duration: null,
        thumbnail: null,
        uploader: 'Direct URL',
        proxyUsed: proxyLabel,
        isHls,
        qualities: [
          {
            label: 'Original',
            streamUrl: `/api/stream/${token}`,
            mimeType,
            isHls,
          },
        ],
        defaultStreamUrl: `/api/stream/${token}`,
      };
    }

    // YouTube / Unlisted YouTube resolution via yt-dlp on cloud server
    const info = await this._runYtDlp(cleanUrl, proxyUrl, proxyConfig?.ytCookies || '');

    const formats = Array.isArray(info.formats) ? info.formats : [];
    // Filter progressive formats (both audio + video) playable natively in HTML5 <video>
    const progressive = formats
      .filter(
        (f) =>
          f.url &&
          f.vcodec &&
          f.vcodec !== 'none' &&
          f.acodec &&
          f.acodec !== 'none' &&
          ['mp4', 'webm'].includes(String(f.ext || '').toLowerCase())
      )
      .sort((a, b) => (b.height || 0) - (a.height || 0));

    // Also inspect HLS manifest formats if no progressive or for high-res
    const hlsFormats = formats
      .filter((f) => f.url && String(f.protocol || '').includes('m3u8') && f.vcodec !== 'none')
      .sort((a, b) => (b.height || 0) - (a.height || 0));

    const qualities = [];
    const seenLabels = new Set();

    for (const f of progressive) {
      const height = f.height ? `${f.height}p` : f.format_note || 'SD';
      const label = `${height} (${f.ext})`;
      if (seenLabels.has(label)) continue;
      seenLabels.add(label);

      const token = this.createStreamToken({
        targetUrl: f.url,
        proxyUrl,
        mimeType: f.ext === 'webm' ? 'video/webm' : 'video/mp4',
        title: info.title || 'YouTube Unlisted Video',
        headers: f.http_headers || {},
      });

      qualities.push({
        label,
        height: f.height || 0,
        streamUrl: `/api/stream/${token}`,
        mimeType: f.ext === 'webm' ? 'video/webm' : 'video/mp4',
        isHls: false,
      });
    }

    if (qualities.length === 0 && info.url) {
      const token = this.createStreamToken({
        targetUrl: info.url,
        proxyUrl,
        mimeType: 'video/mp4',
        title: info.title || 'YouTube Unlisted Video',
        headers: info.http_headers || {},
      });
      qualities.push({
        label: 'Auto',
        height: 0,
        streamUrl: `/api/stream/${token}`,
        mimeType: 'video/mp4',
        isHls: false,
      });
    }

    if (qualities.length === 0 && hlsFormats.length > 0) {
      const topHls = hlsFormats[0];
      const token = this.createStreamToken({
        targetUrl: topHls.url,
        proxyUrl,
        mimeType: 'application/vnd.apple.mpegurl',
        title: info.title || 'YouTube Unlisted Video',
        headers: topHls.http_headers || {},
      });
      qualities.push({
        label: `${topHls.height || 'Auto'}p HLS`,
        height: topHls.height || 0,
        streamUrl: `/api/stream/${token}`,
        mimeType: 'application/vnd.apple.mpegurl',
        isHls: true,
      });
    }

    if (qualities.length === 0) {
      throw new Error(
        'No playable progressive stream found for this video. Try adding cookies or checking if the video is private (not unlisted).'
      );
    }

    return {
      source: 'youtube',
      videoId: ytId,
      title: info.title || 'Unlisted YouTube Video',
      duration: info.duration || null,
      thumbnail: info.thumbnail || null,
      uploader: info.uploader || info.channel || 'YouTube',
      availability: info.availability || 'unlisted',
      proxyUsed: proxyLabel,
      isHls: qualities[0].isHls,
      qualities,
      defaultStreamUrl: qualities[0].streamUrl,
    };
  }

  _runYtDlp(videoUrl, proxyUrl, ytCookies) {
    return new Promise((resolve, reject) => {
      const args = [
        '--dump-single-json',
        '--no-playlist',
        '--no-warnings',
        '--skip-download',
        '--no-check-certificates',
      ];

      if (proxyUrl) {
        args.push('--proxy', proxyUrl);
      }

      let cookieFile = null;
      if (ytCookies && ytCookies.trim()) {
        cookieFile = path.join(os.tmpdir(), `yt_cookies_${crypto.randomBytes(8).toString('hex')}.txt`);
        fs.writeFileSync(cookieFile, ytCookies, 'utf8');
        args.push('--cookies', cookieFile);
      }

      args.push(videoUrl);

      execFile(
        YTDLP_BIN,
        args,
        { maxBuffer: 25 * 1024 * 1024, timeout: 45000 },
        (err, stdout, stderr) => {
          if (cookieFile) {
            fs.unlink(cookieFile, () => {});
          }
          if (err) {
            if (err.code === 'ENOENT') {
              return reject(
                new Error(
                  `yt-dlp binary not found on server (${YTDLP_BIN}). Deploy using the included Dockerfile or install yt-dlp on your cloud server.`
                )
              );
            }
            const cleanErr = (stderr || err.message || 'Failed to resolve video').split('\n').slice(-3).join(' ');
            return reject(new Error(`Video extraction failed: ${cleanErr}`));
          }

          try {
            const data = JSON.parse(stdout);
            resolve(data);
          } catch {
            reject(new Error('Failed to parse metadata from yt-dlp'));
          }
        }
      );
    });
  }

  proxyStreamRequest(req, res, token) {
    const data = this.getTokenData(token);
    if (!data) {
      return res.status(404).json({ error: 'Stream token expired or invalid. Please reload the video.' });
    }

    this._pipeUpstream(data.targetUrl, data, req, res, 0);
  }

  _pipeUpstream(targetUrl, data, clientReq, clientRes, redirectDepth) {
    if (redirectDepth > 5) {
      if (!clientRes.headersSent) clientRes.status(502).json({ error: 'Too many upstream redirects' });
      return;
    }

    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch {
      if (!clientRes.headersSent) clientRes.status(400).json({ error: 'Invalid stream URL' });
      return;
    }

    const transport = parsed.protocol === 'http:' ? http : https;
    const agent = this.createProxyAgent(data.proxyUrl);

    const reqHeaders = {
      'User-Agent':
        (data.headers && (data.headers['User-Agent'] || data.headers['user-agent'])) ||
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: '*/*',
    };

    if (clientReq.headers.range) {
      reqHeaders.Range = clientReq.headers.range;
    }

    const upstreamReq = transport.request(
      parsed,
      {
        method: 'GET',
        headers: reqHeaders,
        agent,
      },
      (upstreamRes) => {
        if ([301, 302, 303, 307, 308].includes(upstreamRes.statusCode) && upstreamRes.headers.location) {
          upstreamRes.resume();
          const nextUrl = new URL(upstreamRes.headers.location, parsed).toString();
          return this._pipeUpstream(nextUrl, data, clientReq, clientRes, redirectDepth + 1);
        }

        const forwardHeaders = {
          'Content-Type': upstreamRes.headers['content-type'] || data.mimeType || 'video/mp4',
          'Accept-Ranges': upstreamRes.headers['accept-ranges'] || 'bytes',
          'Cache-Control': 'no-store',
        };
        if (upstreamRes.headers['content-length']) {
          forwardHeaders['Content-Length'] = upstreamRes.headers['content-length'];
        }
        if (upstreamRes.headers['content-range']) {
          forwardHeaders['Content-Range'] = upstreamRes.headers['content-range'];
        }

        clientRes.writeHead(upstreamRes.statusCode || 200, forwardHeaders);
        upstreamRes.pipe(clientRes);
      }
    );

    upstreamReq.on('error', (err) => {
      if (!clientRes.headersSent) {
        clientRes.status(502).json({ error: `Upstream proxy stream error: ${err.message}` });
      } else {
        clientRes.end();
      }
    });

    clientReq.on('close', () => {
      upstreamReq.destroy();
    });

    upstreamReq.end();
  }
}

module.exports = { StreamService };
