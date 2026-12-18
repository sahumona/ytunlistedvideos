class CustomStreamPlayer {
  constructor(rootEl, options = {}) {
    this.root = rootEl;
    this.options = options;
    this.hls = null;
    this.audioCtx = null;
    this.gainNode = null;
    this.sourceNode = null;
    this.ambilightTimer = null;
    this.ambilightEnabled = true;
    this.abStart = null;
    this.abEnd = null;
    this.bookmarks = [];
    this.filters = { brightness: 100, contrast: 100, saturate: 100 };
    this.qualities = [];

    this._render();
    this._bindEvents();
  }

  _render() {
    this.root.innerHTML = `
      <div class="player-wrapper">
        <div class="ambilight-glow" id="cp-ambilight"></div>
        <div class="player-shell" id="cp-shell">
          <div class="video-stage" id="cp-stage">
            <video id="cp-video" playsinline preload="metadata" crossorigin="anonymous"></video>
            <div class="player-route-badge" id="cp-route-badge" style="display:none;">
              <span class="route-dot"></span>
              <span id="cp-route-text">Cloud Proxy Routed</span>
            </div>
            <div class="player-watermark" id="cp-watermark" style="display:none;"></div>
            <div class="player-placeholder" id="cp-placeholder">
              <div class="placeholder-icon">▶</div>
              <h3>Custom Private Video Player Ready</h3>
              <p style="color: var(--muted); font-size: 0.9rem; max-width: 420px;">
                Paste any YouTube unlisted link or direct video URL on the right to stream via our cloud proxy with Cinema Ambilight, Audio Boost &amp; Studio Controls.
              </p>
            </div>
            <div class="player-loading" id="cp-loading">
              <div class="spinner"></div>
              <span id="cp-loading-text" style="font-size:0.88rem;color:#cbd5e1;">Resolving stream via cloud proxy...</span>
            </div>
          </div>

          <div class="player-controls">
            <div class="seek-row">
              <div class="seek-bar-wrap" id="cp-seek-wrap">
                <div class="seek-track">
                  <div class="seek-buffered" id="cp-buffered"></div>
                  <div class="seek-progress" id="cp-progress"></div>
                  <div class="seek-ab-range" id="cp-ab-range"></div>
                </div>
              </div>
              <div class="time-label" id="cp-time">00:00 / 00:00</div>
            </div>

            <div class="ctrl-row">
              <div class="ctrl-group">
                <button class="ctrl-btn ctrl-btn-primary" id="cp-play-btn" title="Play/Pause (Space)">▶ Play</button>
                <button class="ctrl-btn" id="cp-back10" title="Back 10s (J)">-10s</button>
                <button class="ctrl-btn" id="cp-fwd10" title="Forward 10s (L)">+10s</button>
                <button class="ctrl-btn" id="cp-frame-prev" title="Previous Frame">-1f</button>
                <button class="ctrl-btn" id="cp-frame-next" title="Next Frame">+1f</button>
                <button class="ctrl-btn" id="cp-mute-btn" title="Mute (M)">🔊</button>
                <input type="range" min="0" max="1" step="0.05" value="1" class="vol-slider" id="cp-vol" title="Volume" />
              </div>

              <div class="ctrl-group">
                <select class="ctrl-select" id="cp-quality" title="Stream Quality" style="display:none;"></select>
                <select class="ctrl-select" id="cp-speed" title="Playback Speed">
                  <option value="0.5">0.5x</option>
                  <option value="0.75">0.75x</option>
                  <option value="1" selected>1.0x</option>
                  <option value="1.25">1.25x</option>
                  <option value="1.5">1.5x</option>
                  <option value="2">2.0x</option>
                  <option value="2.5">2.5x</option>
                  <option value="3">3.0x</option>
                </select>
                <button class="ctrl-btn" id="cp-studio-btn" title="Unique Player Features">✨ Studio</button>
                <button class="ctrl-btn" id="cp-snap-btn" title="Capture Frame PNG">📸</button>
                <button class="ctrl-btn" id="cp-pip-btn" title="Picture in Picture">🗗 PiP</button>
                <button class="ctrl-btn" id="cp-theater-btn" title="Theater Mode (T)">🎭</button>
                <button class="ctrl-btn" id="cp-fs-btn" title="Fullscreen (F)">⛶</button>
              </div>
            </div>
          </div>

          <div class="studio-panel" id="cp-studio-panel">
            <div class="studio-box" id="cp-box-visuals">
              <h4>Cinema Filters &amp; Ambilight</h4>
              <div class="studio-slider-row">
                <span>Ambilight Glow</span>
                <input type="checkbox" id="cp-toggle-ambilight" checked />
              </div>
              <div class="studio-slider-row">
                <span>Brightness</span>
                <input type="range" min="50" max="160" value="100" id="cp-f-bright" />
              </div>
              <div class="studio-slider-row">
                <span>Contrast</span>
                <input type="range" min="50" max="170" value="100" id="cp-f-contrast" />
              </div>
              <div class="studio-slider-row">
                <span>Saturation</span>
                <input type="range" min="0" max="200" value="100" id="cp-f-sat" />
              </div>
              <div class="preset-chips">
                <button class="chip-btn active" data-preset="normal">Normal</button>
                <button class="chip-btn" data-preset="cinema">Cinema</button>
                <button class="chip-btn" data-preset="vivid">Vivid HDR</button>
                <button class="chip-btn" data-preset="night">Night</button>
              </div>
            </div>

            <div class="studio-box" id="cp-box-audio">
              <h4>Audio Booster &amp; Fine Speed</h4>
              <div class="studio-slider-row">
                <span>Gain Boost (<span id="cp-gain-val">100%</span>)</span>
                <input type="range" min="100" max="200" value="100" id="cp-gain-slider" />
              </div>
              <div class="studio-slider-row">
                <span>Fine Speed (<span id="cp-speed-val">1.00x</span>)</span>
                <input type="range" min="0.25" max="3" step="0.05" value="1" id="cp-fine-speed" />
              </div>
            </div>

            <div class="studio-box" id="cp-box-ab">
              <h4>A-B Loop &amp; Bookmarks</h4>
              <div class="ctrl-group" style="margin-bottom:8px;">
                <button class="chip-btn" id="cp-set-a">Set A</button>
                <button class="chip-btn" id="cp-set-b">Set B</button>
                <button class="chip-btn" id="cp-clear-ab">Clear Loop</button>
                <button class="chip-btn" id="cp-add-bm">+ Bookmark</button>
              </div>
              <div style="font-size:0.75rem;color:var(--muted);" id="cp-ab-status">No A-B loop active</div>
              <div class="bookmarks-list" id="cp-bookmarks"></div>
            </div>
          </div>
        </div>
      </div>

      <div class="video-meta-bar" id="cp-meta-bar" style="display:none;">
        <div>
          <div class="video-meta-title" id="cp-meta-title">-</div>
          <div class="video-meta-sub" id="cp-meta-sub">-</div>
        </div>
        <div class="ctrl-group">
          <span class="brand-pill" id="cp-proxy-pill">Proxy: Server</span>
        </div>
      </div>
    `;

    this.el = {
      video: this.root.querySelector('#cp-video'),
      shell: this.root.querySelector('#cp-shell'),
      ambilight: this.root.querySelector('#cp-ambilight'),
      placeholder: this.root.querySelector('#cp-placeholder'),
      loading: this.root.querySelector('#cp-loading'),
      loadingText: this.root.querySelector('#cp-loading-text'),
      routeBadge: this.root.querySelector('#cp-route-badge'),
      routeText: this.root.querySelector('#cp-route-text'),
      watermark: this.root.querySelector('#cp-watermark'),
      seekWrap: this.root.querySelector('#cp-seek-wrap'),
      buffered: this.root.querySelector('#cp-buffered'),
      progress: this.root.querySelector('#cp-progress'),
      abRange: this.root.querySelector('#cp-ab-range'),
      time: this.root.querySelector('#cp-time'),
      playBtn: this.root.querySelector('#cp-play-btn'),
      back10: this.root.querySelector('#cp-back10'),
      fwd10: this.root.querySelector('#cp-fwd10'),
      framePrev: this.root.querySelector('#cp-frame-prev'),
      frameNext: this.root.querySelector('#cp-frame-next'),
      muteBtn: this.root.querySelector('#cp-mute-btn'),
      vol: this.root.querySelector('#cp-vol'),
      quality: this.root.querySelector('#cp-quality'),
      speed: this.root.querySelector('#cp-speed'),
      studioBtn: this.root.querySelector('#cp-studio-btn'),
      studioPanel: this.root.querySelector('#cp-studio-panel'),
      snapBtn: this.root.querySelector('#cp-snap-btn'),
      pipBtn: this.root.querySelector('#cp-pip-btn'),
      theaterBtn: this.root.querySelector('#cp-theater-btn'),
      fsBtn: this.root.querySelector('#cp-fs-btn'),
      toggleAmbilight: this.root.querySelector('#cp-toggle-ambilight'),
      fBright: this.root.querySelector('#cp-f-bright'),
      fContrast: this.root.querySelector('#cp-f-contrast'),
      fSat: this.root.querySelector('#cp-f-sat'),
      gainSlider: this.root.querySelector('#cp-gain-slider'),
      gainVal: this.root.querySelector('#cp-gain-val'),
      fineSpeed: this.root.querySelector('#cp-fine-speed'),
      speedVal: this.root.querySelector('#cp-speed-val'),
      setA: this.root.querySelector('#cp-set-a'),
      setB: this.root.querySelector('#cp-set-b'),
      clearAB: this.root.querySelector('#cp-clear-ab'),
      addBm: this.root.querySelector('#cp-add-bm'),
      abStatus: this.root.querySelector('#cp-ab-status'),
      bookmarks: this.root.querySelector('#cp-bookmarks'),
      metaBar: this.root.querySelector('#cp-meta-bar'),
      metaTitle: this.root.querySelector('#cp-meta-title'),
      metaSub: this.root.querySelector('#cp-meta-sub'),
      proxyPill: this.root.querySelector('#cp-proxy-pill'),
      boxVisuals: this.root.querySelector('#cp-box-visuals'),
      boxAudio: this.root.querySelector('#cp-box-audio'),
      boxAB: this.root.querySelector('#cp-box-ab'),
    };
  }

  _bindEvents() {
    const v = this.el.video;

    this.el.playBtn.addEventListener('click', () => this.togglePlay());
    v.addEventListener('click', () => this.togglePlay());

    v.addEventListener('play', () => {
      this.el.playBtn.textContent = '⏸ Pause';
      this._startAmbilight();
    });

    v.addEventListener('pause', () => {
      this.el.playBtn.textContent = '▶ Play';
      this._stopAmbilight();
    });

    v.addEventListener('waiting', () => {
      this.setLoading(true, 'Buffering stream...');
    });

    v.addEventListener('canplay', () => {
      this.setLoading(false);
    });

    v.addEventListener('timeupdate', () => {
      if (this.abStart !== null && this.abEnd !== null && this.abEnd > this.abStart) {
        if (v.currentTime >= this.abEnd || v.currentTime < this.abStart) {
          v.currentTime = this.abStart;
        }
      }
      this._updateProgressUI();
    });

    v.addEventListener('progress', () => {
      if (v.duration && v.buffered.length > 0) {
        const end = v.buffered.end(v.buffered.length - 1);
        this.el.buffered.style.width = `${Math.min(100, (end / v.duration) * 100)}%`;
      }
    });

    this.el.seekWrap.addEventListener('click', (e) => {
      if (!v.duration) return;
      const rect = this.el.seekWrap.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      v.currentTime = ratio * v.duration;
    });

    this.el.back10.addEventListener('click', () => { v.currentTime = Math.max(0, v.currentTime - 10); });
    this.el.fwd10.addEventListener('click', () => { v.currentTime = Math.min(v.duration || 0, v.currentTime + 10); });

    this.el.framePrev.addEventListener('click', () => {
      v.pause();
      v.currentTime = Math.max(0, v.currentTime - 1 / 30);
    });
    this.el.frameNext.addEventListener('click', () => {
      v.pause();
      v.currentTime = Math.min(v.duration || 0, v.currentTime + 1 / 30);
    });

    this.el.muteBtn.addEventListener('click', () => {
      v.muted = !v.muted;
      this.el.muteBtn.textContent = v.muted ? '🔇' : '🔊';
    });

    this.el.vol.addEventListener('input', (e) => {
      v.volume = Number(e.target.value);
      v.muted = v.volume === 0;
      this.el.muteBtn.textContent = v.muted ? '🔇' : '🔊';
    });

    this.el.speed.addEventListener('change', (e) => {
      const s = Number(e.target.value);
      v.playbackRate = s;
      this.el.fineSpeed.value = s;
      this.el.speedVal.textContent = `${s.toFixed(2)}x`;
    });

    this.el.fineSpeed.addEventListener('input', (e) => {
      const s = Number(e.target.value);
      v.playbackRate = s;
      this.el.speedVal.textContent = `${s.toFixed(2)}x`;
    });

    this.el.quality.addEventListener('change', (e) => {
      const idx = Number(e.target.value);
      const q = this.qualities[idx];
      if (!q) return;
      const savedTime = v.currentTime || 0;
      const wasPlaying = !v.paused;
      this._attachSource(q.streamUrl, q.isHls, () => {
        v.currentTime = savedTime;
        if (wasPlaying) v.play().catch(() => {});
      });
    });

    this.el.studioBtn.addEventListener('click', () => {
      this.el.studioPanel.classList.toggle('open');
      this.el.studioBtn.classList.toggle('active');
    });

    this.el.toggleAmbilight.addEventListener('change', (e) => {
      this.ambilightEnabled = e.target.checked;
      this.el.ambilight.style.opacity = this.ambilightEnabled ? '0.6' : '0';
      if (this.ambilightEnabled && !v.paused) this._startAmbilight();
      else this._stopAmbilight();
    });

    const applyFilters = () => {
      v.style.filter = `brightness(${this.filters.brightness}%) contrast(${this.filters.contrast}%) saturate(${this.filters.saturate}%)`;
    };

    this.el.fBright.addEventListener('input', (e) => { this.filters.brightness = e.target.value; applyFilters(); });
    this.el.fContrast.addEventListener('input', (e) => { this.filters.contrast = e.target.value; applyFilters(); });
    this.el.fSat.addEventListener('input', (e) => { this.filters.saturate = e.target.value; applyFilters(); });

    this.root.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.root.querySelectorAll('[data-preset]').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        const preset = btn.dataset.preset;
        const map = {
          normal: { brightness: 100, contrast: 100, saturate: 100 },
          cinema: { brightness: 95, contrast: 118, saturate: 112 },
          vivid: { brightness: 108, contrast: 122, saturate: 145 },
          night: { brightness: 80, contrast: 105, saturate: 85 },
        };
        this.filters = { ...(map[preset] || map.normal) };
        this.el.fBright.value = this.filters.brightness;
        this.el.fContrast.value = this.filters.contrast;
        this.el.fSat.value = this.filters.saturate;
        applyFilters();
      });
    });

    this.el.gainSlider.addEventListener('input', (e) => {
      const pct = Number(e.target.value);
      this.el.gainVal.textContent = `${pct}%`;
      this._ensureAudioBooster();
      if (this.gainNode) this.gainNode.gain.value = pct / 100;
    });

    this.el.setA.addEventListener('click', () => {
      this.abStart = v.currentTime;
      this._updateABUI();
    });
    this.el.setB.addEventListener('click', () => {
      this.abEnd = v.currentTime;
      this._updateABUI();
    });
    this.el.clearAB.addEventListener('click', () => {
      this.abStart = null;
      this.abEnd = null;
      this._updateABUI();
    });

    this.el.addBm.addEventListener('click', () => {
      const t = v.currentTime || 0;
      this.bookmarks.push(t);
      this._renderBookmarks();
    });

    this.el.snapBtn.addEventListener('click', () => this.captureScreenshot());
    this.el.pipBtn.addEventListener('click', async () => {
      try {
        if (document.pictureInPictureElement) await document.exitPictureInPicture();
        else if (document.pictureInPictureEnabled) await v.requestPictureInPicture();
      } catch {}
    });

    this.el.theaterBtn.addEventListener('click', () => {
      if (this.options.onToggleTheater) this.options.onToggleTheater();
    });

    this.el.fsBtn.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        this.el.shell.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    });

    document.addEventListener('keydown', (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
      if (!v.src) return;
      if (e.code === 'Space' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        this.togglePlay();
      } else if (e.key.toLowerCase() === 'j') {
        v.currentTime = Math.max(0, v.currentTime - 10);
      } else if (e.key.toLowerCase() === 'l') {
        v.currentTime = Math.min(v.duration || 0, v.currentTime + 10);
      } else if (e.key.toLowerCase() === 'm') {
        v.muted = !v.muted;
      } else if (e.key.toLowerCase() === 'f') {
        this.el.fsBtn.click();
      } else if (e.key.toLowerCase() === 't') {
        this.el.theaterBtn.click();
      }
    });
  }

  applyPlayerSettings(cfg = {}) {
    this.el.ambilight.style.display = cfg.enableAmbilight === false ? 'none' : 'block';
    this.el.boxVisuals.style.display = cfg.enableFilters === false && cfg.enableAmbilight === false ? 'none' : 'block';
    this.el.boxAudio.style.display = cfg.enableAudioBoost === false ? 'none' : 'block';
    this.el.boxAB.style.display = cfg.enableABLoop === false ? 'none' : 'block';
    this.el.framePrev.style.display = cfg.enableFrameStep === false ? 'none' : 'inline-flex';
    this.el.frameNext.style.display = cfg.enableFrameStep === false ? 'none' : 'inline-flex';
    this.el.snapBtn.style.display = cfg.enableScreenshot === false ? 'none' : 'inline-flex';
    this.el.pipBtn.style.display = cfg.enablePiP === false ? 'none' : 'inline-flex';

    if (cfg.watermarkText) {
      this.el.watermark.textContent = cfg.watermarkText;
      this.el.watermark.style.display = 'block';
    } else {
      this.el.watermark.style.display = 'none';
    }

    if (cfg.showIpRouteBadge === false) {
      this.el.routeBadge.style.display = 'none';
    }
    this.routeBadgeLabel = cfg.ipRouteBadgeLabel || 'Cloud Proxy Routed';
    this.showIpRouteBadge = cfg.showIpRouteBadge !== false;

    const maxSpd = Number(cfg.maxSpeed) || 3;
    this.el.fineSpeed.max = maxSpd;
  }

  setLoading(isLoading, text = 'Resolving stream via cloud proxy...') {
    this.el.loadingText.textContent = text;
    this.el.loading.classList.toggle('active', isLoading);
  }

  loadVideo(videoData) {
    this.el.placeholder.style.display = 'none';
    this.abStart = null;
    this.abEnd = null;
    this.bookmarks = [];
    this._updateABUI();
    this._renderBookmarks();

    this.qualities = videoData.qualities || [];
    if (this.qualities.length > 1) {
      this.el.quality.innerHTML = this.qualities
        .map((q, i) => `<option value="${i}">${q.label}</option>`)
        .join('');
      this.el.quality.style.display = 'inline-block';
    } else {
      this.el.quality.style.display = 'none';
    }

    this.el.metaBar.style.display = 'flex';
    this.el.metaTitle.textContent = videoData.title || 'Unlisted Video';
    this.el.metaSub.textContent = `${videoData.uploader || 'Unknown Source'} • ${videoData.source === 'youtube' ? 'YouTube Unlisted Stream' : 'Direct Stream'}`;
    this.el.proxyPill.textContent = `Route: ${videoData.proxyUsed || 'server-direct'}`;

    if (this.showIpRouteBadge) {
      this.el.routeText.textContent = `${this.routeBadgeLabel} (${videoData.proxyUsed || 'server'})`;
      this.el.routeBadge.style.display = 'inline-flex';
    }

    const first = this.qualities[0] || { streamUrl: videoData.defaultStreamUrl, isHls: videoData.isHls };
    this._attachSource(first.streamUrl, first.isHls, () => {
      this.el.video.play().catch(() => {});
    });
  }

  _attachSource(streamUrl, isHls, onReady) {
    const v = this.el.video;
   if (streamUrl && streamUrl.startsWith('/')) {
  streamUrl = 'https://ytunlistedvideos.sahumona344.workers.dev' + streamUrl;
}

    this.setLoading(true, 'Connecting to proxied video stream...');

    if (isHls && window.Hls && window.Hls.isSupported()) {
      this.hls = new window.Hls();
      this.hls.loadSource(streamUrl);
      this.hls.attachMedia(v);
      this.hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        this.setLoading(false);
        if (onReady) onReady();
      });
    } else {
      v.src = streamUrl;
      v.onloadedmetadata = () => {
        this.setLoading(false);
        if (onReady) onReady();
      };
    }
  }

  togglePlay() {
    const v = this.el.video;
    if (!v.src) return;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  }

  _ensureAudioBooster() {
    if (this.audioCtx) {
      if (this.audioCtx.state === 'suspended') this.audioCtx.resume();
      return;
    }
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AudioCtx();
      this.sourceNode = this.audioCtx.createMediaElementSource(this.el.video);
      this.gainNode = this.audioCtx.createGain();
      this.sourceNode.connect(this.gainNode);
      this.gainNode.connect(this.audioCtx.destination);
    } catch {
      // Ignore if AudioContext cannot attach
    }
  }

  _startAmbilight() {
    this._stopAmbilight();
    if (!this.ambilightEnabled) return;
    const canvas = document.createElement('canvas');
    canvas.width = 16;
    canvas.height = 9;
    const ctx = canvas.getContext('2d');

    this.ambilightTimer = setInterval(() => {
      const v = this.el.video;
      if (v.paused || v.ended || v.readyState < 2) return;
      try {
        ctx.drawImage(v, 0, 0, 16, 9);
        const px = ctx.getImageData(0, 0, 16, 9).data;
        let r = 0, g = 0, b = 0, count = 0;
        for (let i = 0; i < px.length; i += 16) {
          r += px[i];
          g += px[i + 1];
          b += px[i + 2];
          count++;
        }
        r = Math.round(r / count);
        g = Math.round(g / count);
        b = Math.round(b / count);
        this.el.ambilight.style.background = `radial-gradient(circle at 50% 50%, rgba(${r}, ${g}, ${b}, 0.72), transparent 72%)`;
      } catch {
        // Fallback if canvas tainted
      }
    }, 220);
  }

  _stopAmbilight() {
    if (this.ambilightTimer) {
      clearInterval(this.ambilightTimer);
      this.ambilightTimer = null;
    }
  }

  captureScreenshot() {
    const v = this.el.video;
    if (!v.videoWidth) return;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = v.videoWidth;
      canvas.height = v.videoHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `frame-${Math.round(v.currentTime)}s.png`;
      a.click();
    } catch {
      alert('Screenshot unavailable for this stream source.');
    }
  }

  _updateProgressUI() {
    const v = this.el.video;
    const dur = v.duration || 0;
    const cur = v.currentTime || 0;
    const pct = dur ? (cur / dur) * 100 : 0;
    this.el.progress.style.width = `${pct}%`;
    this.el.time.textContent = `${this._fmt(cur)} / ${this._fmt(dur)}`;
  }

  _updateABUI() {
    const dur = this.el.video.duration || 0;
    if (this.abStart !== null && this.abEnd !== null && this.abEnd > this.abStart && dur > 0) {
      this.el.abStatus.textContent = `Looping ${this._fmt(this.abStart)} → ${this._fmt(this.abEnd)}`;
      this.el.abRange.style.display = 'block';
      this.el.abRange.style.left = `${(this.abStart / dur) * 100}%`;
      this.el.abRange.style.width = `${((this.abEnd - this.abStart) / dur) * 100}%`;
    } else if (this.abStart !== null) {
      this.el.abStatus.textContent = `Point A set at ${this._fmt(this.abStart)} — now click Set B`;
      this.el.abRange.style.display = 'none';
    } else {
      this.el.abStatus.textContent = 'No A-B loop active';
      this.el.abRange.style.display = 'none';
    }
  }

  _renderBookmarks() {
    this.el.bookmarks.innerHTML = '';
    this.bookmarks.forEach((t) => {
      const btn = document.createElement('button');
      btn.className = 'chip-btn';
      btn.textContent = `⏱ ${this._fmt(t)}`;
      btn.addEventListener('click', () => {
        this.el.video.currentTime = t;
      });
      this.el.bookmarks.appendChild(btn);
    });
  }

  _fmt(sec) {
    if (!Number.isFinite(sec)) return '00:00';
    const s = Math.floor(sec % 60);
    const m = Math.floor((sec / 60) % 60);
    const h = Math.floor(sec / 3600);
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }
}

window.CustomStreamPlayer = CustomStreamPlayer;
