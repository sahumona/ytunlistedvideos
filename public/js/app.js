(function () {
  function getOrCreateId(storage, key) {
    let val = storage.getItem(key);
    if (!val) {
      val = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
      storage.setItem(key, val);
    }
    return val;
  }

  const visitorId = getOrCreateId(localStorage, 'cs_visitor_id');
  const sessionId = getOrCreateId(sessionStorage, 'cs_session_id');
  let currentVideoTitle = null;
  let currentVideoUrl = null;
  let firstHeartbeatSent = false;

  const workspaceEl = document.getElementById('player-section');
  const player = new window.CustomStreamPlayer(document.getElementById('custom-player-mount'), {
    onToggleTheater: () => {
      workspaceEl.classList.toggle('theater-mode');
    },
  });

  function sendHeartbeat() {
    const payload = {
      visitorId,
      sessionId,
      page: window.location.pathname,
      videoTitle: currentVideoTitle,
      videoUrl: currentVideoUrl,
      isNewVisit: !firstHeartbeatSent,
      referrer: document.referrer || '',
    };
    firstHeartbeatSent = true;
    fetch('https://ytunlistedvideos.sahumona344.workers.dev/api/analytics/heartbeat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  }

  sendHeartbeat();
  setInterval(sendHeartbeat, 10000);

  window.addEventListener('beforeunload', () => {
    const blob = new Blob([JSON.stringify({ sessionId })], { type: 'application/json' });
    navigator.sendBeacon('https://ytunlistedvideos.sahumona344.workers.dev/api/analytics/leave', blob);
  });

  function applySettings(s) {
    if (!s) return;

    // Theme
    if (s.theme) {
      const root = document.documentElement.style;
      if (s.theme.primaryColor) root.setProperty('--primary', s.theme.primaryColor);
      if (s.theme.accentColor) root.setProperty('--accent', s.theme.accentColor);
      if (s.theme.bgColor) root.setProperty('--bg', s.theme.bgColor);
      if (s.theme.surfaceColor) root.setProperty('--surface', s.theme.surfaceColor);
      if (s.theme.textColor) root.setProperty('--text', s.theme.textColor);
      if (s.theme.borderRadius) root.setProperty('--radius', s.theme.borderRadius);
      document.getElementById('cms-custom-css').textContent = s.theme.customCss || '';
    }

    // Brand
    if (s.brand) {
      document.title = s.brand.siteName || 'CloakStream';
      document.getElementById('brand-logo-text').textContent = s.brand.logoText || s.brand.siteName || 'CloakStream';
      const badgeEl = document.getElementById('brand-badge');
      badgeEl.textContent = s.brand.badgeText || '';
      badgeEl.style.display = s.brand.badgeText ? 'inline-block' : 'none';

      const logoImg = document.getElementById('brand-logo-img');
      const logoIcon = document.getElementById('brand-icon');
      if (s.brand.logoUrl) {
        logoImg.src = s.brand.logoUrl;
        logoImg.style.display = 'block';
        logoIcon.style.display = 'none';
      } else {
        logoImg.style.display = 'none';
        logoIcon.style.display = 'grid';
      }

      const nav = document.getElementById('nav-links');
      nav.innerHTML = '';
      (s.brand.navLinks || []).forEach((link) => {
        const a = document.createElement('a');
        a.textContent = link.label;
        a.href = link.href || '#';
        nav.appendChild(a);
      });
    }

    // Announcement
    const annBar = document.getElementById('announcement-bar');
    if (s.announcement && s.announcement.enabled) {
      annBar.style.display = 'flex';
      document.getElementById('announcement-badge').textContent = s.announcement.badge || 'INFO';
      document.getElementById('announcement-text').textContent = s.announcement.text || '';
      const annLink = document.getElementById('announcement-link');
      if (s.announcement.link) {
        annLink.href = s.announcement.link;
        annLink.style.display = 'inline';
      } else {
        annLink.style.display = 'none';
      }
    } else {
      annBar.style.display = 'none';
    }

    // Hero
    const heroEl = document.getElementById('hero-section');
    if (s.hero && s.hero.visible !== false) {
      heroEl.style.display = 'block';
      document.getElementById('hero-badge').textContent = s.hero.badge || '';
      document.getElementById('hero-title').textContent = s.hero.title || '';
      document.getElementById('hero-subtitle').textContent = s.hero.subtitle || '';
    } else {
      heroEl.style.display = 'none';
    }

    // Form
    if (s.form) {
      document.getElementById('form-title').textContent = s.form.title || 'Load Video';
      document.getElementById('form-subtitle').textContent = s.form.subtitle || '';
      document.getElementById('label-url').textContent = s.form.urlLabel || 'Video URL';
      document.getElementById('input-url').placeholder = s.form.urlPlaceholder || 'https://...';
      document.getElementById('btn-submit').textContent = s.form.submitButtonText || 'Play Video';

      const wrapName = document.getElementById('wrap-name');
      wrapName.style.display = s.form.showNameField === false ? 'none' : 'block';
      document.getElementById('label-name').textContent = s.form.nameLabel || 'Your Name';
      const inName = document.getElementById('input-name');
      inName.placeholder = s.form.namePlaceholder || '';
      inName.required = Boolean(s.form.nameRequired && s.form.showNameField !== false);

      const wrapEmail = document.getElementById('wrap-email');
      wrapEmail.style.display = s.form.showEmailField === false ? 'none' : 'block';
      document.getElementById('label-email').textContent = s.form.emailLabel || 'Email';
      const inEmail = document.getElementById('input-email');
      inEmail.placeholder = s.form.emailPlaceholder || '';
      inEmail.required = Boolean(s.form.emailRequired && s.form.showEmailField !== false);

      const wrapNotes = document.getElementById('wrap-notes');
      wrapNotes.style.display = s.form.showNotesField === false ? 'none' : 'block';
      document.getElementById('label-notes').textContent = s.form.notesLabel || 'Notes';
      const inNotes = document.getElementById('input-notes');
      inNotes.placeholder = s.form.notesPlaceholder || '';
      inNotes.required = Boolean(s.form.notesRequired && s.form.showNotesField !== false);
    }

    // Player settings
    if (s.player) {
      player.applyPlayerSettings(s.player);
    }

    // Featured videos
    const featSec = document.getElementById('featured-section');
    const featGrid = document.getElementById('featured-grid');
    if (s.featured && s.featured.enabled && Array.isArray(s.featured.items) && s.featured.items.length > 0) {
      featSec.style.display = 'block';
      document.getElementById('featured-title').textContent = s.featured.title || 'Featured Videos';
      document.getElementById('featured-subtitle').textContent = s.featured.subtitle || '';
      featGrid.innerHTML = '';
      s.featured.items.forEach((item) => {
        const card = document.createElement('div');
        card.className = 'featured-card';
        card.innerHTML = `
          <span class="featured-tag">${escapeHtml(item.tag || 'UNLISTED')}</span>
          <h3>${escapeHtml(item.title || 'Featured Video')}</h3>
          <p>${escapeHtml(item.description || '')}</p>
        `;
        card.addEventListener('click', () => {
          document.getElementById('input-url').value = item.url || '';
          loadAndPlay(item.url);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        });
        featGrid.appendChild(card);
      });
    } else {
      featSec.style.display = 'none';
    }

    // Footer
    if (s.footer) {
      document.getElementById('footer-text').textContent = s.footer.text || '';
      const fLinks = document.getElementById('footer-links');
      fLinks.innerHTML = '';
      (s.footer.links || []).forEach((l) => {
        const a = document.createElement('a');
        a.textContent = l.label;
        a.href = l.href || '#';
        fLinks.appendChild(a);
      });
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function loadPublicSettings() {
    try {
      const res = await fetch('https://ytunlistedvideos.sahumona344.workers.dev/api/settings/public');
      const data = await res.json();
      if (data.ok) applySettings(data.settings);
    } catch {}
  }

  async function loadAndPlay(overrideUrl) {
    const statusEl = document.getElementById('form-status');
    const btn = document.getElementById('btn-submit');
    const url = overrideUrl || document.getElementById('input-url').value.trim();
    if (!url) return;

    statusEl.className = 'status-msg';
    statusEl.textContent = '';
    btn.disabled = true;
    player.setLoading(true, 'Resolving stream & routing IP via cloud server...');

    try {
      const res = await fetch('https://ytunlistedvideos.sahumona344.workers.dev/api/videos/play', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoUrl: url,
          visitorId,
          sessionId,
          name: document.getElementById('input-name').value.trim(),
          email: document.getElementById('input-email').value.trim(),
          notes: document.getElementById('input-notes').value.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Could not resolve video stream.');
      }

      currentVideoTitle = data.video.title;
      currentVideoUrl = url;
      sendHeartbeat();

      player.loadVideo(data.video);
      statusEl.className = 'status-msg success';
      statusEl.textContent = `Loaded "${data.video.title}" via ${data.video.proxyUsed}`;
    } catch (err) {
      player.setLoading(false);
      statusEl.className = 'status-msg error';
      statusEl.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  }

  document.getElementById('video-form').addEventListener('submit', (e) => {
    e.preventDefault();
    loadAndPlay();
  });

  loadPublicSettings();
})();
