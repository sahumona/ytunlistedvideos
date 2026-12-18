const ACTIVE_TTL_MS = 30 * 1000; // Consider user offline if no heartbeat for 30s

class LiveTracker {
  constructor() {
    this.sessions = new Map();
    this.sseClients = new Set();

    // Cleanup stale sessions periodically
    setInterval(() => {
      const changed = this.pruneStale();
      if (changed) this.broadcast();
    }, 10 * 1000).unref();
  }

  pruneStale() {
    const now = Date.now();
    let changed = false;
    for (const [sid, session] of this.sessions.entries()) {
      if (now - session.lastPing > ACTIVE_TTL_MS) {
        this.sessions.delete(sid);
        changed = true;
      }
    }
    return changed;
  }

  heartbeat({ sessionId, visitorId, ip, country, userAgent, page, videoTitle, videoUrl }) {
    if (!sessionId) return;
    const now = Date.now();
    const existing = this.sessions.get(sessionId);

    this.sessions.set(sessionId, {
      sessionId,
      visitorId: visitorId || existing?.visitorId || 'anon',
      ip: ip || existing?.ip || 'unknown',
      country: country || existing?.country || 'Unknown',
      userAgent: userAgent || existing?.userAgent || '',
      page: page || existing?.page || '/',
      videoTitle: videoTitle !== undefined ? videoTitle : existing?.videoTitle || null,
      videoUrl: videoUrl !== undefined ? videoUrl : existing?.videoUrl || null,
      connectedAt: existing?.connectedAt || now,
      lastPing: now,
    });

    this.broadcast();
  }

  leave(sessionId) {
    if (sessionId && this.sessions.delete(sessionId)) {
      this.broadcast();
    }
  }

  getSnapshot() {
    this.pruneStale();
    const list = Array.from(this.sessions.values()).sort((a, b) => b.lastPing - a.lastPing);
    return {
      activeCount: list.length,
      sessions: list,
      timestamp: Date.now(),
    };
  }

  addSseClient(res) {
    this.sseClients.add(res);
    res.write(`data: ${JSON.stringify(this.getSnapshot())}\n\n`);
    res.on('close', () => {
      this.sseClients.delete(res);
    });
  }

  broadcast() {
    if (this.sseClients.size === 0) return;
    const payload = `data: ${JSON.stringify(this.getSnapshot())}\n\n`;
    for (const res of this.sseClients) {
      try {
        res.write(payload);
      } catch {
        this.sseClients.delete(res);
      }
    }
  }
}

module.exports = { LiveTracker };
