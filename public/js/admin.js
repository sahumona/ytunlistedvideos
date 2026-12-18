(function () {
  const TOKEN_KEY = 'cs_admin_token';
  let token = localStorage.getItem(TOKEN_KEY) || '';
  let sse = null;
  let currentSettings = null;
  let lastSubmissions = [];

  const authScreen = document.getElementById('auth-screen');
  const adminLayout = document.getElementById('admin-layout');

  function toast(msg, isError = false) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.style.borderColor = isError ? '#ef4444' : '#06b6d4';
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 3000);
  }

  async function api(url, options = {}) {
    const res = await fetch('https://ytunlistedvideos.sahumona344.workers.dev' + url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(options.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      logout();
      throw new Error('Session expired. Please sign in again.');
    }
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  function logout() {
    localStorage.removeItem(TOKEN_KEY);
    token = '';
    if (sse) { sse.close(); sse = null; }
    adminLayout.classList.remove('active');
    authScreen.style.display = 'grid';
  }

  function esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtTime(iso) {
    if (!iso) return '-';
    return new Date(iso).toLocaleString();
  }

  // Tab navigation
  document.querySelectorAll('.nav-item[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-item[data-tab]').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-section').forEach((s) => s.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');

      if (btn.dataset.tab === 'submissions') loadSubmissions();
      if (btn.dataset.tab === 'visitors') loadVisitors();
      if (btn.dataset.tab === 'overview') loadOverview();
    });
  });

  // Login form
  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('login-error');
    errEl.style.display = 'none';
    try {
      const res = await fetch('https://ytunlistedvideos.sahumona344.workers.dev/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: document.getElementById('login-user').value.trim(),
          password: document.getElementById('login-pass').value,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Login failed');
      token = data.token;
      localStorage.setItem(TOKEN_KEY, token);
      enterDashboard();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.style.display = 'block';
    }
  });

  document.getElementById('btn-logout').addEventListener('click', logout);

  async function enterDashboard() {
    authScreen.style.display = 'none';
    adminLayout.classList.add('active');
    await Promise.all([loadOverview(), loadCmsSettings(), loadProxyConfig(), loadSubmissions(), loadVisitors()]);
    connectLiveSse();
  }

  function renderLiveSessions(live) {
    document.getElementById('stat-live').textContent = live.activeCount ?? 0;
    const tbody = document.getElementById('live-sessions-body');
    const sessions = live.sessions || [];
    if (sessions.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="color:var(--muted);">No active viewers right now.</td></tr>';
      return;
    }
    tbody.innerHTML = sessions
      .map((s) => {
        const watching = s.videoTitle
          ? `<strong>${esc(s.videoTitle)}</strong><br><span class="mono" style="color:var(--muted);">${esc(s.videoUrl || '')}</span>`
          : `Browsing <span class="mono">${esc(s.page || '/')}</span>`;
        return `
          <tr>
            <td class="mono">${esc(String(s.visitorId).slice(0, 12))}...</td>
            <td class="mono">${esc(s.ip)}</td>
            <td>${esc(s.country)}</td>
            <td>${watching}</td>
            <td>${new Date(s.connectedAt).toLocaleTimeString()}</td>
            <td class="truncate" title="${esc(s.userAgent)}">${esc(s.userAgent)}</td>
          </tr>
        `;
      })
      .join('');
  }

  function connectLiveSse() {
    if (sse) sse.close();
    sse = new EventSource(`https://ytunlistedvideos.sahumona344.workers.dev/api/admin/live-stream?token=${encodeURIComponent(token)}`);
    sse.onmessage = (evt) => {
      try {
        const live = JSON.parse(evt.data);
        renderLiveSessions(live);
        document.getElementById('live-updated-at').textContent = `Live • ${new Date().toLocaleTimeString()}`;
      } catch {}
    };
    sse.onerror = () => {
      document.getElementById('live-updated-at').textContent = 'Reconnecting...';
    };
  }

  async function loadOverview() {
    const data = await api('/api/admin/overview');
    document.getElementById('db-mode-pill').textContent = data.summary.dbMode.includes('Postgres') ? 'Cloud PG' : 'JSON DB';
    document.getElementById('stat-lifetime').textContent = data.summary.lifetimeVisitors;
    document.getElementById('stat-plays').textContent = data.summary.totalPlays;
    document.getElementById('stat-submissions').textContent = data.summary.totalSubmissions;
    renderLiveSessions(data.live);
  }

  document.getElementById('btn-refresh-overview').addEventListener('click', loadOverview);

  // Submissions
  async function loadSubmissions() {
    const search = document.getElementById('sub-search').value.trim();
    const data = await api(`/api/admin/submissions?search=${encodeURIComponent(search)}`);
    lastSubmissions = data.submissions || [];
    const tbody = document.getElementById('submissions-body');
    if (lastSubmissions.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="color:var(--muted);">No submissions recorded yet.</td></tr>';
      return;
    }
    tbody.innerHTML = lastSubmissions
      .map((s) => `
        <tr>
          <td>${fmtTime(s.created_at)}</td>
          <td>
            <div><strong>${esc(s.video_title || 'Untitled')}</strong></div>
            <a href="${esc(s.video_url)}" target="_blank" class="mono" style="color:var(--accent);word-break:break-all;">${esc(s.video_url)}</a>
          </td>
          <td>
            ${s.name ? `<div><strong>Name:</strong> ${esc(s.name)}</div>` : ''}
            ${s.email ? `<div><strong>Email:</strong> ${esc(s.email)}</div>` : ''}
            ${s.notes ? `<div><strong>Notes:</strong> ${esc(s.notes)}</div>` : ''}
            ${!s.name && !s.email && !s.notes ? '<span style="color:var(--muted);">No extra form fields</span>' : ''}
          </td>
          <td class="mono">${esc(s.ip)}<br><span style="color:var(--muted);">${esc(s.country)}</span></td>
          <td><span class="badge-pill">${esc(s.proxy_used || 'server')}</span></td>
          <td><button class="btn btn-danger" onclick="window._delSub('${esc(s.id)}')">Delete</button></td>
        </tr>
      `)
      .join('');
  }

  window._delSub = async (id) => {
    if (!confirm('Delete this submission log?')) return;
    await api(`/api/admin/submissions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    toast('Submission deleted');
    loadSubmissions();
    loadOverview();
  };

  document.getElementById('btn-search-sub').addEventListener('click', loadSubmissions);
  document.getElementById('sub-search').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') loadSubmissions();
  });

  document.getElementById('btn-export-csv').addEventListener('click', () => {
    if (!lastSubmissions.length) return toast('No submissions to export', true);
    const headers = ['id', 'created_at', 'ip', 'country', 'name', 'email', 'notes', 'video_title', 'video_url', 'proxy_used'];
    const rows = [headers.join(',')].concat(
      lastSubmissions.map((r) =>
        headers.map((h) => `"${String(r[h] ?? '').replace(/"/g, '""')}"`).join(',')
      )
    );
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `submissions-${Date.now()}.csv`;
    a.click();
  });

  // Visitors
  async function loadVisitors() {
    const data = await api('/api/admin/visitors');
    const visitors = data.visitors || [];
    const tbody = document.getElementById('visitors-body');
    if (!visitors.length) {
      tbody.innerHTML = '<tr><td colspan="8" style="color:var(--muted);">No lifetime visitors recorded yet.</td></tr>';
      return;
    }
    tbody.innerHTML = visitors
      .map((v) => `
        <tr>
          <td class="mono">${esc(String(v.visitor_id).slice(0, 14))}...</td>
          <td class="mono">${esc(v.first_ip)} → ${esc(v.last_ip)}</td>
          <td>${esc(v.country)}</td>
          <td>${v.visit_count}</td>
          <td>${v.play_count}</td>
          <td>${fmtTime(v.first_seen)}</td>
          <td>${fmtTime(v.last_seen)}</td>
          <td class="truncate" title="${esc(v.last_video_url || '')}">${esc(v.last_video_url || '-')}</td>
        </tr>
      `)
      .join('');
  }
  document.getElementById('btn-refresh-visitors').addEventListener('click', loadVisitors);

  // CMS Settings
  async function loadCmsSettings() {
    const data = await api('/api/admin/settings');
    currentSettings = data.settings;
    const s = currentSettings;

    document.getElementById('cms-siteName').value = s.brand?.siteName || '';
    document.getElementById('cms-logoText').value = s.brand?.logoText || '';
    document.getElementById('cms-logoUrl').value = s.brand?.logoUrl || '';
    document.getElementById('cms-badgeText').value = s.brand?.badgeText || '';
    document.getElementById('cms-navLinks').value = JSON.stringify(s.brand?.navLinks || [], null, 2);

    document.getElementById('cms-ann-enabled').checked = Boolean(s.announcement?.enabled);
    document.getElementById('cms-ann-badge').value = s.announcement?.badge || '';
    document.getElementById('cms-ann-text').value = s.announcement?.text || '';
    document.getElementById('cms-ann-link').value = s.announcement?.link || '';

    document.getElementById('cms-hero-visible').checked = s.hero?.visible !== false;
    document.getElementById('cms-hero-badge').value = s.hero?.badge || '';
    document.getElementById('cms-hero-title').value = s.hero?.title || '';
    document.getElementById('cms-hero-subtitle').value = s.hero?.subtitle || '';

    document.getElementById('cms-primaryColor').value = s.theme?.primaryColor || '#6366f1';
    document.getElementById('cms-accentColor').value = s.theme?.accentColor || '#06b6d4';
    document.getElementById('cms-bgColor').value = s.theme?.bgColor || '#090b10';
    document.getElementById('cms-surfaceColor').value = s.theme?.surfaceColor || '#121622';
    document.getElementById('cms-textColor').value = s.theme?.textColor || '#f8fafc';
    document.getElementById('cms-borderRadius').value = s.theme?.borderRadius || '16px';
    document.getElementById('cms-customCss').value = s.theme?.customCss || '';

    document.getElementById('cms-form-title').value = s.form?.title || '';
    document.getElementById('cms-form-subtitle').value = s.form?.subtitle || '';
    document.getElementById('cms-form-urlLabel').value = s.form?.urlLabel || '';
    document.getElementById('cms-form-urlPlaceholder').value = s.form?.urlPlaceholder || '';
    document.getElementById('cms-form-submitText').value = s.form?.submitButtonText || '';
    document.getElementById('cms-form-showName').checked = s.form?.showNameField !== false;
    document.getElementById('cms-form-reqName').checked = Boolean(s.form?.nameRequired);
    document.getElementById('cms-form-nameLabel').value = s.form?.nameLabel || '';
    document.getElementById('cms-form-showEmail').checked = s.form?.showEmailField !== false;
    document.getElementById('cms-form-reqEmail').checked = Boolean(s.form?.emailRequired);
    document.getElementById('cms-form-emailLabel').value = s.form?.emailLabel || '';
    document.getElementById('cms-form-showNotes').checked = s.form?.showNotesField !== false;
    document.getElementById('cms-form-reqNotes').checked = Boolean(s.form?.notesRequired);
    document.getElementById('cms-form-notesLabel').value = s.form?.notesLabel || '';
    document.getElementById('cms-form-allowDirect').checked = s.form?.allowDirectLinks !== false;

    document.getElementById('cms-pl-ambilight').checked = s.player?.enableAmbilight !== false;
    document.getElementById('cms-pl-audioBoost').checked = s.player?.enableAudioBoost !== false;
    document.getElementById('cms-pl-filters').checked = s.player?.enableFilters !== false;
    document.getElementById('cms-pl-abLoop').checked = s.player?.enableABLoop !== false;
    document.getElementById('cms-pl-frameStep').checked = s.player?.enableFrameStep !== false;
    document.getElementById('cms-pl-screenshot').checked = s.player?.enableScreenshot !== false;
    document.getElementById('cms-pl-pip').checked = s.player?.enablePiP !== false;
    document.getElementById('cms-pl-routeBadge').checked = s.player?.showIpRouteBadge !== false;
    document.getElementById('cms-pl-maxSpeed').value = s.player?.maxSpeed || 3;
    document.getElementById('cms-pl-watermark').value = s.player?.watermarkText || '';
    document.getElementById('cms-pl-routeLabel').value = s.player?.ipRouteBadgeLabel || 'Cloud Proxy Routed';

    document.getElementById('cms-footer-text').value = s.footer?.text || '';
    document.getElementById('cms-footer-links').value = JSON.stringify(s.footer?.links || [], null, 2);

    // Featured
    document.getElementById('feat-enabled').checked = s.featured?.enabled !== false;
    document.getElementById('feat-title').value = s.featured?.title || '';
    document.getElementById('feat-subtitle').value = s.featured?.subtitle || '';
    renderFeaturedList();
  }

  function renderFeaturedList() {
    const items = currentSettings?.featured?.items || [];
    const listEl = document.getElementById('feat-items-list');
    if (!items.length) {
      listEl.innerHTML = '<p style="color:var(--muted);font-size:0.86rem;">No curated videos added yet.</p>';
      return;
    }
    listEl.innerHTML = items
      .map((item, idx) => `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--border);">
          <div>
            <strong>${esc(item.title)}</strong> <span class="badge-pill">${esc(item.tag || 'UNLISTED')}</span>
            <div class="mono" style="color:var(--muted);">${esc(item.url)}</div>
          </div>
          <button class="btn btn-danger" onclick="window._removeFeat(${idx})">Remove</button>
        </div>
      `)
      .join('');
  }

  window._removeFeat = (idx) => {
    currentSettings.featured.items.splice(idx, 1);
    renderFeaturedList();
  };

  document.getElementById('btn-add-feat').addEventListener('click', () => {
    const title = document.getElementById('new-feat-title').value.trim();
    const tag = document.getElementById('new-feat-tag').value.trim() || 'UNLISTED';
    const url = document.getElementById('new-feat-url').value.trim();
    const description = document.getElementById('new-feat-desc').value.trim();
    if (!title || !url) return toast('Title and Video URL are required', true);

    currentSettings.featured.items = currentSettings.featured.items || [];
    currentSettings.featured.items.push({ title, tag, url, description });
    document.getElementById('new-feat-title').value = '';
    document.getElementById('new-feat-url').value = '';
    document.getElementById('new-feat-desc').value = '';
    renderFeaturedList();
  });

  document.getElementById('btn-save-featured').addEventListener('click', async () => {
    try {
      const payload = {
        featured: {
          enabled: document.getElementById('feat-enabled').checked,
          title: document.getElementById('feat-title').value,
          subtitle: document.getElementById('feat-subtitle').value,
          items: currentSettings.featured.items || [],
        },
      };
      const res = await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify(payload) });
      currentSettings = res.settings;
      toast('Curated library saved!');
    } catch (err) {
      toast(err.message, true);
    }
  });

  document.getElementById('btn-save-cms').addEventListener('click', async () => {
    try {
      let navLinks = [];
      let footerLinks = [];
      try { navLinks = JSON.parse(document.getElementById('cms-navLinks').value || '[]'); } catch { return toast('Invalid Navigation Links JSON', true); }
      try { footerLinks = JSON.parse(document.getElementById('cms-footer-links').value || '[]'); } catch { return toast('Invalid Footer Links JSON', true); }

      const payload = {
        brand: {
          siteName: document.getElementById('cms-siteName').value,
          logoText: document.getElementById('cms-logoText').value,
          logoUrl: document.getElementById('cms-logoUrl').value,
          badgeText: document.getElementById('cms-badgeText').value,
          navLinks,
        },
        announcement: {
          enabled: document.getElementById('cms-ann-enabled').checked,
          badge: document.getElementById('cms-ann-badge').value,
          text: document.getElementById('cms-ann-text').value,
          link: document.getElementById('cms-ann-link').value,
        },
        hero: {
          visible: document.getElementById('cms-hero-visible').checked,
          badge: document.getElementById('cms-hero-badge').value,
          title: document.getElementById('cms-hero-title').value,
          subtitle: document.getElementById('cms-hero-subtitle').value,
        },
        theme: {
          primaryColor: document.getElementById('cms-primaryColor').value,
          accentColor: document.getElementById('cms-accentColor').value,
          bgColor: document.getElementById('cms-bgColor').value,
          surfaceColor: document.getElementById('cms-surfaceColor').value,
          textColor: document.getElementById('cms-textColor').value,
          borderRadius: document.getElementById('cms-borderRadius').value,
          customCss: document.getElementById('cms-customCss').value,
        },
        form: {
          title: document.getElementById('cms-form-title').value,
          subtitle: document.getElementById('cms-form-subtitle').value,
          urlLabel: document.getElementById('cms-form-urlLabel').value,
          urlPlaceholder: document.getElementById('cms-form-urlPlaceholder').value,
          submitButtonText: document.getElementById('cms-form-submitText').value,
          showNameField: document.getElementById('cms-form-showName').checked,
          nameRequired: document.getElementById('cms-form-reqName').checked,
          nameLabel: document.getElementById('cms-form-nameLabel').value,
          showEmailField: document.getElementById('cms-form-showEmail').checked,
          emailRequired: document.getElementById('cms-form-reqEmail').checked,
          emailLabel: document.getElementById('cms-form-emailLabel').value,
          showNotesField: document.getElementById('cms-form-showNotes').checked,
          notesRequired: document.getElementById('cms-form-reqNotes').checked,
          notesLabel: document.getElementById('cms-form-notesLabel').value,
          allowDirectLinks: document.getElementById('cms-form-allowDirect').checked,
        },
        player: {
          enableAmbilight: document.getElementById('cms-pl-ambilight').checked,
          enableAudioBoost: document.getElementById('cms-pl-audioBoost').checked,
          enableFilters: document.getElementById('cms-pl-filters').checked,
          enableABLoop: document.getElementById('cms-pl-abLoop').checked,
          enableFrameStep: document.getElementById('cms-pl-frameStep').checked,
          enableScreenshot: document.getElementById('cms-pl-screenshot').checked,
          enablePiP: document.getElementById('cms-pl-pip').checked,
          showIpRouteBadge: document.getElementById('cms-pl-routeBadge').checked,
          maxSpeed: Number(document.getElementById('cms-pl-maxSpeed').value) || 3,
          watermarkText: document.getElementById('cms-pl-watermark').value,
          ipRouteBadgeLabel: document.getElementById('cms-pl-routeLabel').value,
        },
        footer: {
          text: document.getElementById('cms-footer-text').value,
          links: footerLinks,
        },
      };

      const res = await api('/api/admin/settings', { method: 'PUT', body: JSON.stringify(payload) });
      currentSettings = res.settings;
      toast('Website settings saved & published!');
    } catch (err) {
      toast(err.message, true);
    }
  });

  document.getElementById('btn-reset-cms').addEventListener('click', async () => {
    if (!confirm('Reset all website text, colors, and settings to defaults?')) return;
    await api('/api/admin/settings/reset', { method: 'POST' });
    await loadCmsSettings();
    toast('Reset to default settings');
  });

  // Proxy settings
  async function loadProxyConfig() {
    const data = await api('/api/admin/proxy');
    const p = data.proxyConfig || {};
    document.getElementById('proxy-mode').value = p.mode || 'server';
    document.getElementById('proxy-single').value = p.singleProxyUrl || '';
    document.getElementById('proxy-pool').value = (p.proxyPool || []).join('\n');
    document.getElementById('proxy-cookies').value = p.ytCookies || '';
  }

  document.getElementById('btn-save-proxy').addEventListener('click', async () => {
    try {
      const pool = document
        .getElementById('proxy-pool')
        .value.split('\n')
        .map((s) => s.trim())
        .filter(Boolean);

      await api('/api/admin/proxy', {
        method: 'PUT',
        body: JSON.stringify({
          mode: document.getElementById('proxy-mode').value,
          singleProxyUrl: document.getElementById('proxy-single').value.trim(),
          proxyPool: pool,
          ytCookies: document.getElementById('proxy-cookies').value,
        }),
      });
      toast('Proxy & IP routing settings saved!');
    } catch (err) {
      toast(err.message, true);
    }
  });

  document.getElementById('btn-check-ip').addEventListener('click', async () => {
    const out = document.getElementById('ip-check-result');
    out.textContent = 'Checking outbound IP...';
    try {
      const res = await api('/api/admin/check-ip', { method: 'POST', body: JSON.stringify({}) });
      if (res.ok) {
        out.innerHTML = `<span class="badge-pill">Active Outbound IP: ${esc(res.ip)} (via ${esc(res.via)})</span>`;
      } else {
        out.innerHTML = `<span style="color:#fca5a5;">IP Check Error: ${esc(res.error)}</span>`;
      }
    } catch (err) {
      out.innerHTML = `<span style="color:#fca5a5;">${esc(err.message)}</span>`;
    }
  });

  // Security
  document.getElementById('change-pass-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const res = await api('/api/admin/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: document.getElementById('sec-cur-pass').value,
          newUsername: document.getElementById('sec-new-user').value.trim(),
          newPassword: document.getElementById('sec-new-pass').value,
        }),
      });
      token = res.token;
      localStorage.setItem(TOKEN_KEY, token);
      document.getElementById('change-pass-form').reset();
      toast('Admin credentials updated!');
    } catch (err) {
      toast(err.message, true);
    }
  });

  if (token) {
    enterDashboard().catch(() => logout());
  }
})();
