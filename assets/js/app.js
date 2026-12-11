/**
 * MizukiCry Homepage Controller
 * - Connects physically-informed RainSoundscapeEngine (AudioWorklet) & RainGlassEngine (WebGL)
 * - Material 3 Glass Parameter Sheet, Smooth 3D Panel Parallax & Persistent Preferences
 * - Visibility Auto-Pause & Original umi.ogg Easter Egg
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'mizuki_rain_glass_v3';

  const PRESETS = {
    drizzle:  { mood: 'drizzle',  rain: 36, wind: 22, fog: 30, blur: 46, lightning: false },
    twilight: { mood: 'twilight', rain: 62, wind: 45, fog: 44, blur: 58, lightning: true },
    storm:    { mood: 'storm',    rain: 88, wind: 78, fog: 60, blur: 66, lightning: true }
  };

  const DEFAULT_STATE = {
    mood: 'twilight',
    space: 'indoor',
    source: 'real',
    rain: 62,
    wind: 45,
    fog: 44,
    blur: 58,
    volume: 65,
    quality: 'balanced',
    lightning: true,
    parallax: true
  };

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
      wind: { input: document.getElementById('slider-wind'), out: document.getElementById('val-wind') },
      fog: { input: document.getElementById('slider-fog'), out: document.getElementById('val-fog') },
      blur: { input: document.getElementById('slider-blur'), out: document.getElementById('val-blur') },
      volume: { input: document.getElementById('slider-volume'), out: document.getElementById('val-volume') }
    };
    const toggleLightning = document.getElementById('toggle-lightning');
    const toggleParallax = document.getElementById('toggle-parallax');
    const presetBtns = Array.from(document.querySelectorAll('[data-preset]'));
    const spaceBtns = Array.from(document.querySelectorAll('[data-space]'));
    const sourceBtns = Array.from(document.querySelectorAll('[data-source]'));
    const qualityBtns = Array.from(document.querySelectorAll('[data-quality]'));

    const audio = new window.RainSoundscapeEngine();

    const engine = new window.RainGlassEngine(canvas, {
      onBackendChange: (name) => {
        if (backendLabel) backendLabel.textContent = name;
      },
      onLightning: (strength, azimuth) => {
        audio.playDistantThunder(strength, azimuth);
      }
    });

    /* -----------------------------------------------------------------------
     * Smooth Floating Offset, Subtle 3D Glass Tilt & Specular Sheen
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
      spaceBtns.forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.space === state.space);
      });
      sourceBtns.forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.source === state.source);
      });
      qualityBtns.forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.quality === state.quality);
      });

      engine.setConfig({
        mood: state.mood,
        rain: state.rain / 100,
        wind: state.wind / 100,
        fog: state.fog / 100,
        blur: state.blur / 100,
        quality: state.quality,
        lightning: !!state.lightning,
        parallax: !!state.parallax
      });

      audio.setParams({
        mood: state.mood,
        space: state.space,
        source: state.source,
        rain: state.rain / 100,
        wind: state.wind / 100,
        volume: state.volume / 100
      });

      if (persist) {
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => saveState(state), 220);
      }

      if (!state.parallax) {
        resetCardMotion();
      }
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
      if (active && state.lightning) {
        engine.scheduleSoonLightning(state.mood === 'storm' ? 1.8 : 3.2);
      }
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
        if (audio.active && state.lightning) {
          engine.scheduleSoonLightning(state.mood === 'storm' ? 1.5 : 3.5);
        }
      });
    });

    spaceBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.space = btn.dataset.space;
        applyState(true);
      });
    });

    sourceBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        state.source = btn.dataset.source;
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
      if (audio.active && state.lightning) {
        engine.scheduleSoonLightning(1.2);
      }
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
        audio.setDuck(0.30);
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
     * Performance Optimization: Auto-Pause GPU, Animation & Audio when Hidden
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
