/**
 * MizukiCry Homepage Controller
 * - Procedural Web Audio API Rain, Window Patter & Distant Thunder
 * - Material 3 Glass Parameter Sheet, Dynamic Card Specular Sheen & Preferences
 * - Visibility Auto-Pause & Original umi.ogg Easter Egg
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'mizuki_rain_glass_v2';

  const PRESETS = {
    drizzle: { mood: 'drizzle', rain: 36, fog: 30, blur: 46, lightning: false },
    twilight: { mood: 'twilight', rain: 62, fog: 44, blur: 58, lightning: true },
    storm: { mood: 'storm', rain: 88, fog: 60, blur: 66, lightning: true }
  };

  const DEFAULT_STATE = {
    mood: 'twilight',
    rain: 62,
    fog: 44,
    blur: 58,
    volume: 65,
    quality: 'balanced',
    lightning: true,
    parallax: true
  };

  /* =========================================================================
   * Procedural Web Audio Rain Soundscape (Zero External Audio Files)
   * ========================================================================= */
  class RainAudioEngine {
    constructor() {
      this.ctx = null;
      this.active = false;
      this.volume = 0.65;
      this.rainIntensity = 0.62;
      this.duckFactor = 1.0;
      this.patterTimer = 0;
      this.noiseBuffer = null;
    }

    _ensureContext() {
      if (this.ctx) return true;
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Transparent DynamicsCompressor limiter so boosted rain & thunder stay rich and clip-free
      this.limiter = ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -6;
      this.limiter.knee.value = 12;
      this.limiter.ratio.value = 6;
      this.limiter.attack.value = 0.005;
      this.limiter.release.value = 0.16;
      this.limiter.connect(ctx.destination);

      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = 0.0001;
      this.masterGain.connect(this.limiter);

      // Seamless 5s stereo sculpted pink/brown noise buffer, normalized for full presence
      const length = ctx.sampleRate * 5;
      const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const data = buffer.getChannelData(ch);
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        let brown = 0;
        let sumSq = 0;
        for (let i = 0; i < length; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.0168980;
          const pink = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.045;
          b6 = white * 0.115926;
          brown = (brown + 0.02 * white) / 1.02;
          const s = pink * 0.72 + brown * 0.58;
          data[i] = s;
          sumSq += s * s;
        }
        // Normalize RMS to 0.24 (approx. 5x fuller presence while keeping generous headroom)
        const rms = Math.sqrt(sumSq / length) || 0.05;
        const normGain = 0.24 / rms;
        for (let i = 0; i < length; i++) {
          data[i] = Math.max(-0.92, Math.min(0.92, data[i] * normGain));
        }
        const fadeSamples = Math.floor(ctx.sampleRate * 0.25);
        for (let i = 0; i < fadeSamples; i++) {
          const t = i / fadeSamples;
          data[i] = data[i] * t + data[length - fadeSamples + i] * (1 - t);
        }
      }
      this.noiseBuffer = buffer;

      this.rainSrc = ctx.createBufferSource();
      this.rainSrc.buffer = buffer;
      this.rainSrc.loop = true;

      this.hpFilter = ctx.createBiquadFilter();
      this.hpFilter.type = 'highpass';
      this.hpFilter.frequency.value = 78;

      this.lpFilter = ctx.createBiquadFilter();
      this.lpFilter.type = 'lowpass';
      this.lpFilter.frequency.value = 1450;
      this.lpFilter.Q.value = 0.55;

      // Subtle slow wind-gust LFO for natural breathing rain ambience
      this.lfo = ctx.createOscillator();
      this.lfo.frequency.value = 0.13;
      this.lfoGain = ctx.createGain();
      this.lfoGain.gain.value = 140;
      this.lfo.connect(this.lfoGain);
      this.lfoGain.connect(this.lpFilter.frequency);

      this.rainGain = ctx.createGain();
      this.rainGain.gain.value = 0.48;

      this.rainSrc.connect(this.hpFilter);
      this.hpFilter.connect(this.lpFilter);
      this.lpFilter.connect(this.rainGain);
      this.rainGain.connect(this.masterGain);

      this.rainSrc.start();
      this.lfo.start();
      return true;
    }

    async setEnabled(enabled) {
      if (enabled) {
        if (!this._ensureContext()) return false;
        if (this.ctx.state === 'suspended') {
          await this.ctx.resume();
        }
        this.active = true;
        this._syncParams(0.55);
        this._schedulePatter();
        return true;
      } else {
        this.active = false;
        clearTimeout(this.patterTimer);
        if (this.ctx && this.masterGain) {
          const now = this.ctx.currentTime;
          this.masterGain.gain.cancelScheduledValues(now);
          this.masterGain.gain.setTargetAtTime(0.0001, now, 0.14);
        }
        return false;
      }
    }

    setVolume(vol01) {
      this.volume = Math.max(0, Math.min(1, vol01));
      if (this.active) this._syncParams(0.12);
    }

    setRainIntensity(rain01) {
      this.rainIntensity = Math.max(0, Math.min(1, rain01));
      if (this.active) this._syncParams(0.18);
    }

    setDuck(duck) {
      this.duckFactor = duck;
      if (this.active) this._syncParams(0.16);
    }

    _syncParams(timeConst) {
      if (!this.ctx || !this.masterGain) return;
      const now = this.ctx.currentTime;
      const targetMaster = Math.max(0.0001, this.volume * this.duckFactor * 1.15);
      const rainGainVal = 0.22 + this.rainIntensity * 0.86;
      const cutoff = 760 + this.rainIntensity * 2100;

      this.masterGain.gain.setTargetAtTime(targetMaster, now, timeConst);
      this.rainGain.gain.setTargetAtTime(rainGainVal, now, timeConst);
      this.lpFilter.frequency.setTargetAtTime(cutoff, now, timeConst);
    }

    _schedulePatter() {
      clearTimeout(this.patterTimer);
      if (!this.active || document.hidden) return;

      const rate = 0.2 + this.rainIntensity * 2.2;
      const nextMs = Math.max(95, (220 + Math.random() * 520) / rate);
      this.patterTimer = setTimeout(() => {
        if (!this.active || document.hidden) return;
        if (this.rainIntensity > 0.08) this._playGlassTap();
        this._schedulePatter();
      }, nextMs);
    }

    _playGlassTap() {
      if (!this.ctx || !this.active || this.ctx.state !== 'running') return;
      const ctx = this.ctx;
      const now = ctx.currentTime;

      let dest = this.masterGain;
      if (ctx.createStereoPanner) {
        const panner = ctx.createStereoPanner();
        panner.pan.value = (Math.random() * 2 - 1) * 0.75;
        panner.connect(this.masterGain);
        dest = panner;
      }

      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1400 + Math.random() * 2200;
      bp.Q.value = 4.5 + Math.random() * 4.0;

      const g = ctx.createGain();
      const amp = (0.14 + Math.random() * 0.20) * (0.45 + this.rainIntensity * 0.75);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(amp, now + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.032 + Math.random() * 0.022);

      src.connect(bp);
      bp.connect(g);
      g.connect(dest);
      src.start(now, Math.random() * 4.2, 0.06);
    }

    playDistantThunder(strength) {
      if (!this.ctx || !this.active || this.ctx.state !== 'running' || !this.noiseBuffer) return;
      const ctx = this.ctx;
      const delay = 0.55 + Math.random() * 0.55;
      const start = ctx.currentTime + delay;

      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(165, start);
      lp.frequency.exponentialRampToValueAtTime(52, start + 3.2);
      lp.Q.value = 1.2;

      const g = ctx.createGain();
      const peak = Math.min(1.55, 1.05 * (strength || 0.85));
      g.gain.setValueAtTime(0.0001, start);
      g.gain.linearRampToValueAtTime(peak, start + 0.24);
      g.gain.exponentialRampToValueAtTime(peak * 0.58, start + 0.95);
      g.gain.linearRampToValueAtTime(peak * 0.72, start + 1.35);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 3.5);

      src.connect(lp);
      lp.connect(g);
      g.connect(this.masterGain);
      src.start(start, Math.random() * 1.2, 3.6);
    }

    suspendForHidden() {
      clearTimeout(this.patterTimer);
      if (this.ctx && this.active && this.ctx.state === 'running') {
        this.ctx.suspend();
      }
    }

    resumeFromVisible() {
      if (this.ctx && this.active && this.ctx.state === 'suspended') {
        this.ctx.resume().then(() => this._schedulePatter());
      }
    }
  }

  /* =========================================================================
   * Application Bootstrap
   * ========================================================================= */
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return Object.assign({}, DEFAULT_STATE);
      return Object.assign({}, DEFAULT_STATE, JSON.parse(raw));
    } catch (_) {
      return Object.assign({}, DEFAULT_STATE);
    }
  }

  function saveState(state) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {
      // Ignore storage quota or private mode errors
    }
  }

  function init() {
    const state = loadState();
    const root = document.documentElement;
    const canvas = document.getElementById('rain-canvas');
    const heroCard = document.getElementById('hero-card');
    const settingsPanel = document.getElementById('settings-panel');

    const btnSound = document.getElementById('btn-sound');
    const btnImmersive = document.getElementById('btn-immersive');
    const btnSettings = document.getElementById('btn-settings');
    const btnReset = document.getElementById('btn-reset');
    const btnUmi = document.getElementById('btn-umi');
    const umiAudio = document.getElementById('umi-audio');
    const backendLabel = document.getElementById('render-backend');

    const sliders = {
      rain: { input: document.getElementById('slider-rain'), out: document.getElementById('val-rain') },
      fog: { input: document.getElementById('slider-fog'), out: document.getElementById('val-fog') },
      blur: { input: document.getElementById('slider-blur'), out: document.getElementById('val-blur') },
      volume: { input: document.getElementById('slider-volume'), out: document.getElementById('val-volume') }
    };
    const toggleLightning = document.getElementById('toggle-lightning');
    const toggleParallax = document.getElementById('toggle-parallax');
    const presetBtns = Array.from(document.querySelectorAll('[data-preset]'));
    const qualityBtns = Array.from(document.querySelectorAll('[data-quality]'));

    const audio = new RainAudioEngine();

    const engine = new window.RainGlassEngine(canvas, {
      onBackendChange: (name) => {
        if (backendLabel) backendLabel.textContent = name;
      },
      onLightning: (strength) => {
        audio.playDistantThunder(strength);
      }
    });

    let saveTimer = 0;
    function applyState(persist) {
      root.setAttribute('data-mood', state.mood);
      const cardBlurPx = Math.round(8 + (state.blur / 100) * 24);
      root.style.setProperty('--card-blur', `${cardBlurPx}px`);

      Object.keys(sliders).forEach((key) => {
        const val = state[key];
        sliders[key].input.value = String(val);
        sliders[key].input.style.setProperty('--val', `${val}%`);
        sliders[key].out.textContent = `${val}%`;
      });

      toggleLightning.checked = !!state.lightning;
      toggleParallax.checked = !!state.parallax;

      presetBtns.forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.preset === state.mood);
      });
      qualityBtns.forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.quality === state.quality);
      });

      engine.setConfig({
        mood: state.mood,
        rain: state.rain / 100,
        fog: state.fog / 100,
        blur: state.blur / 100,
        quality: state.quality,
        lightning: !!state.lightning,
        parallax: !!state.parallax
      });

      audio.setRainIntensity(state.rain / 100);
      audio.setVolume(state.volume / 100);

      if (persist) {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => saveState(state), 220);
      }

      if (!state.parallax && typeof resetCardMotion === 'function') {
        resetCardMotion();
      }
    }

    /* -----------------------------------------------------------------------
     * Smooth Floating Offset, 3D Glass Tilt & Specular Sheen on Hero Panel
     * ----------------------------------------------------------------------- */
    const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const cardMotion = {
      tx: 0, ty: 0, cx: 0, cy: 0,
      rafId: 0, lastTs: 0
    };

    function scheduleCardMotion() {
      if (cardMotion.rafId || !heroCard || document.hidden) return;
      cardMotion.lastTs = performance.now();
      const step = (now) => {
        const dt = Math.min((now - cardMotion.lastTs) * 0.001, 0.05);
        cardMotion.lastTs = now;
        const ease = 1 - Math.exp(-dt * 6.8);

        cardMotion.cx += (cardMotion.tx - cardMotion.cx) * ease;
        cardMotion.cy += (cardMotion.ty - cardMotion.cy) * ease;

        const moveX = cardMotion.cx * 6;
        const moveY = cardMotion.cy * 4.5;
        const rotY = cardMotion.cx * 1.8;
        const rotX = -cardMotion.cy * 1.5;

        heroCard.style.transform =
          `perspective(1200px) translate3d(${moveX.toFixed(2)}px, ${moveY.toFixed(2)}px, 0) ` +
          `rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg)`;

        if (
          Math.abs(cardMotion.tx - cardMotion.cx) > 0.002 ||
          Math.abs(cardMotion.ty - cardMotion.cy) > 0.002
        ) {
          cardMotion.rafId = requestAnimationFrame(step);
        } else {
          cardMotion.cx = cardMotion.tx;
          cardMotion.cy = cardMotion.ty;
          if (cardMotion.cx === 0 && cardMotion.cy === 0) {
            heroCard.style.transform = '';
          }
          cardMotion.rafId = 0;
        }
      };
      cardMotion.rafId = requestAnimationFrame(step);
    }

    function resetCardMotion() {
      cardMotion.tx = 0;
      cardMotion.ty = 0;
      scheduleCardMotion();
    }

    applyState(false);

    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const nx = e.clientX / Math.max(window.innerWidth, 1);
      const ny = e.clientY / Math.max(window.innerHeight, 1);
      engine.setPointer(nx, ny);

      if (heroCard && !document.body.classList.contains('is-immersive')) {
        if (state.parallax && !reducedMotion) {
          cardMotion.tx = Math.max(-1, Math.min(1, nx * 2 - 1));
          cardMotion.ty = Math.max(-1, Math.min(1, ny * 2 - 1));
          scheduleCardMotion();
        }

        const rect = heroCard.getBoundingClientRect();
        if (
          e.clientX >= rect.left - 120 &&
          e.clientX <= rect.right + 120 &&
          e.clientY >= rect.top - 120 &&
          e.clientY <= rect.bottom + 120
        ) {
          const rx = ((e.clientX - rect.left) / rect.width) * 100;
          const ry = ((e.clientY - rect.top) / rect.height) * 100;
          heroCard.style.setProperty('--mx', `${rx.toFixed(1)}%`);
          heroCard.style.setProperty('--my', `${ry.toFixed(1)}%`);
        }
      }
    }, { passive: true });

    document.addEventListener('mouseleave', () => {
      engine.setPointer(0.5, 0.5);
      resetCardMotion();
    }, { passive: true });

    /* -----------------------------------------------------------------------
     * Top Dock & Settings Sheet Controls
     * ----------------------------------------------------------------------- */
    async function toggleSound(forceState) {
      const next = typeof forceState === 'boolean' ? forceState : !audio.active;
      const active = await audio.setEnabled(next);
      btnSound.setAttribute('aria-pressed', String(active));
    }

    btnSound.addEventListener('click', () => toggleSound());

    function setSettingsOpen(open) {
      settingsPanel.classList.toggle('is-open', open);
      settingsPanel.setAttribute('aria-hidden', String(!open));
      btnSettings.setAttribute('aria-expanded', String(open));
    }

    btnSettings.addEventListener('click', (e) => {
      e.stopPropagation();
      setSettingsOpen(!settingsPanel.classList.contains('is-open'));
    });

    document.addEventListener('click', (e) => {
      if (
        settingsPanel.classList.contains('is-open') &&
        !settingsPanel.contains(e.target) &&
        !e.target.closest('.top-dock')
      ) {
        setSettingsOpen(false);
      }
    });

    function setImmersive(enabled) {
      document.body.classList.toggle('is-immersive', enabled);
      btnImmersive.setAttribute('aria-pressed', String(enabled));
      if (enabled) setSettingsOpen(false);
    }

    btnImmersive.addEventListener('click', () => {
      setImmersive(!document.body.classList.contains('is-immersive'));
    });

    presetBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const preset = PRESETS[btn.dataset.preset];
        if (!preset) return;
        Object.assign(state, preset);
        applyState(true);
      });
    });

    qualityBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.quality = btn.dataset.quality;
        applyState(true);
      });
    });

    Object.keys(sliders).forEach((key) => {
      sliders[key].input.addEventListener('input', (e) => {
        state[key] = Number(e.target.value);
        applyState(true);
        if (key === 'volume' && state.volume > 0 && !audio.active) {
          toggleSound(true);
        }
      });
    });

    toggleLightning.addEventListener('change', () => {
      state.lightning = toggleLightning.checked;
      applyState(true);
    });

    toggleParallax.addEventListener('change', () => {
      state.parallax = toggleParallax.checked;
      applyState(true);
    });

    btnReset.addEventListener('click', () => {
      Object.assign(state, DEFAULT_STATE);
      applyState(true);
    });

    /* -----------------------------------------------------------------------
     * Original umi.ogg Easter Egg
     * ----------------------------------------------------------------------- */
    if (btnUmi && umiAudio) {
      btnUmi.addEventListener('click', () => {
        umiAudio.currentTime = 0;
        const playPromise = umiAudio.play();
        btnUmi.classList.add('is-playing');
        audio.setDuck(0.32);
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => {
            btnUmi.classList.remove('is-playing');
            audio.setDuck(1.0);
          });
        }
      });

      const resetUmi = () => {
        btnUmi.classList.remove('is-playing');
        audio.setDuck(1.0);
      };
      umiAudio.addEventListener('ended', resetUmi);
      umiAudio.addEventListener('pause', resetUmi);
      umiAudio.addEventListener('error', resetUmi);
    }

    /* -----------------------------------------------------------------------
     * Keyboard Shortcuts
     * ----------------------------------------------------------------------- */
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = document.activeElement && document.activeElement.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      if (e.key === 'Escape') {
        if (settingsPanel.classList.contains('is-open')) setSettingsOpen(false);
        else if (document.body.classList.contains('is-immersive')) setImmersive(false);
        return;
      }

      if (e.key === 'm' || e.key === 'M') {
        toggleSound();
        return;
      }

      if (e.key === 'h' || e.key === 'H') {
        setImmersive(!document.body.classList.contains('is-immersive'));
      }
    });

    /* -----------------------------------------------------------------------
     * Performance Optimization: Auto-Pause GPU & Audio when Tab is Hidden
     * ----------------------------------------------------------------------- */
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        engine.stop();
        audio.suspendForHidden();
        if (cardMotion.rafId) {
          cancelAnimationFrame(cardMotion.rafId);
          cardMotion.rafId = 0;
        }
      } else {
        engine.start();
        audio.resumeFromVisible();
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
