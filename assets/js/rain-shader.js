/**
 * MizukiCry Rainy Glass Renderer (Pure Procedural WebGL1/2 + Canvas2D Fallback)
 * Zero external bitmap images — balanced luminous anime gradients (晴雨/暮雨/夜雨),
 * 3-depth organic non-repeating rainfall, silky Gaussian-frosted glass, and
 * strictly downward-gliding 3D spherical-cap refractive raindrops.
 */
(function (global) {
  'use strict';

  const VERT_SRC = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() {
      vUv = aPos * 0.5 + 0.5;
      gl_Position = vec4(aPos, 0.0, 1.0);
    }
  `;

  /* -------------------------------------------------------------------------
   * Pass 1: Balanced Anime Gradient Field + Organic 3-Depth Falling Rain
   * Calibrated exposure across 晴雨 (clear cool cerulean, zero blowout),
   * 暮雨 (rich twilight indigo-rose), and 夜雨 (deep serene rainy midnight).
   * ------------------------------------------------------------------------- */
  const SCENE_FRAG_SRC = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
    #else
      precision mediump float;
    #endif

    varying vec2 vUv;
    uniform vec2 uRes;
    uniform float uTime;
    uniform float uRain;
    uniform float uWind;
    uniform float uLightning;
    uniform vec2 uLightningPos;
    uniform vec2 uParallax;
    uniform vec3 uMood; // x = drizzle (晴雨), y = twilight (暮雨), z = storm (夜雨)

    float hash11(float p) {
      p = fract(p * 0.1031);
      p *= p + 33.33;
      p *= p + p;
      return fract(p);
    }

    vec3 hash23(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
      p3 += dot(p3, p3.yxz + 33.33);
      return fract((p3.xxy + p3.yzz) * p3.zyx);
    }

    // Soft floating anime iris bokeh orbs
    vec3 bokehLayer(vec2 sp, float t) {
      vec3 acc = vec3(0.0);
      for (int i = 0; i < 10; i++) {
        float fi = float(i);
        float rx = hash11(fi * 17.3 + 1.1);
        float ry = hash11(fi * 31.7 + 4.7);
        float rs = hash11(fi * 11.9 + 9.2);

        float xPos = (rx * 2.0 - 1.0) * 0.92 + sin(t * (0.09 + 0.05 * rs) + fi * 1.4) * 0.05;
        float yPos = mix(0.12, 0.88, ry) + cos(t * (0.08 + 0.05 * rx) + fi * 1.9) * 0.04;
        float radius = mix(0.052, 0.145, rs);

        float d = length(sp - vec2(xPos, yPos));
        float disc = smoothstep(radius, radius * 0.56, d);
        float ring = smoothstep(radius * 0.44, radius * 0.90, d) * disc;
        float bokeh = disc * 0.34 + ring * 0.38;

        vec3 colD = mix(vec3(0.62, 0.84, 0.96), vec3(0.88, 0.86, 0.82), step(0.58, rx));
        vec3 colT = mix(vec3(0.42, 0.80, 0.98), vec3(0.92, 0.68, 0.66), step(0.52, rx));
        colT = mix(colT, vec3(0.76, 0.64, 0.96), step(0.80, rx));
        vec3 colS = mix(vec3(0.20, 0.54, 0.78), vec3(0.54, 0.32, 0.64), step(0.55, rx));

        vec3 col = colD * uMood.x + colT * uMood.y + colS * uMood.z;
        float breathe = 0.76 + 0.24 * sin(t * (0.50 + rs * 0.75) + fi * 2.3);
        float weight = (0.08 * uMood.x + 0.14 * uMood.y + 0.11 * uMood.z) * breathe;
        acc += col * bokeh * weight;
      }
      return acc;
    }

    // Single organic depth plane of non-repeating tapered anime raindrops
    float rainPlane(vec2 sp, float t, vec2 scale, float speed, float wind, float width, float density, float seed) {
      float sway = wind + sin(t * 0.35 + sp.x * 1.1 + seed) * 0.024;
      vec2 p = vec2(sp.x + sp.y * sway, sp.y) * scale;
      p.y += t * speed;

      // Golden-ratio row stagger ensures zero repeating vertical rails
      float row = floor(p.y);
      p.x += fract(row * 0.6180339887 + seed * 0.37) * 7.31;

      vec2 cell = floor(p);
      vec2 f = fract(p);

      vec3 rnd = hash23(cell + vec2(seed * 19.7, seed * 7.3));
      float active = step(1.0 - density, rnd.z);
      if (active < 0.5) return 0.0;

      float cx = 0.22 + 0.56 * rnd.x;
      float len = mix(0.28, 0.78, rnd.y);
      float headY = 0.10 + (0.82 - len) * fract(rnd.x * 3.7 + rnd.z * 2.3);
      float tailY = headY + len;

      float along = clamp((f.y - headY) / max(len, 0.001), 0.0, 1.0);
      float inY = smoothstep(headY - 0.03, headY + 0.02, f.y) * smoothstep(tailY + 0.04, tailY - 0.16, f.y);

      float w = width * mix(1.22, 0.32, pow(along, 0.75));
      float dx = abs(f.x - cx);
      float core = smoothstep(w, 0.0, dx);
      float softHalo = smoothstep(w * 2.8, 0.0, dx) * 0.30;

      float profile = pow(1.0 - along, 1.65) * 0.85 + smoothstep(0.18, 0.0, along) * 0.55;
      float brightness = 0.55 + 0.45 * fract(rnd.z * 11.3);

      return (core + softHalo) * inY * profile * brightness;
    }

    // 3-Depth Organic Anime Rainfall (slant & sway scale dynamically with uWind)
    float outsideRain(vec2 sp, float t, float rainAmt, float windAmt) {
      if (rainAmt <= 0.01) return 0.0;
      float wBase = 0.06 + windAmt * 0.24;
      float dFar  = rainPlane(sp, t, vec2(26.0, 4.4), 3.6 + windAmt * 0.8, wBase,        0.095, 0.22 + 0.42 * rainAmt, 1.1);
      float dMid  = rainPlane(sp, t, vec2(17.0, 2.7), 5.4 + windAmt * 1.2, wBase + 0.02, 0.072, 0.16 + 0.36 * rainAmt, 3.7);
      float dNear = rainPlane(sp, t, vec2(9.5,  1.6), 7.6 + windAmt * 1.6, wBase + 0.04, 0.115, 0.08 + 0.20 * rainAmt, 7.3);
      return (dFar * 0.10 + dMid * 0.15 + dNear * 0.12) * smoothstep(0.0, 0.25, rainAmt);
    }

    void main() {
      float aspect = uRes.x / max(uRes.y, 1.0);
      vec2 uv = vUv + uParallax * 0.022;
      vec2 sp = vec2((uv.x - 0.5) * aspect, uv.y);

      // Calibrated 4-anchor anime palettes:
      // 晴雨 (Drizzle): calm overcast-sunbreak cerulean — crisp, airy, never overexposed
      vec3 topD = vec3(0.105, 0.265, 0.475);
      vec3 midD = vec3(0.185, 0.435, 0.655);
      vec3 botD = vec3(0.355, 0.595, 0.755);
      vec3 accD = vec3(0.68,  0.78,  0.84);

      // 暮雨 (Twilight): serene blue-hour sapphire & soft rose-lavender
      vec3 topT = vec3(0.038, 0.085, 0.205);
      vec3 midT = vec3(0.095, 0.235, 0.425);
      vec3 botT = vec3(0.205, 0.405, 0.585);
      vec3 accT = vec3(0.68,  0.44,  0.56);

      // 夜雨 (Storm): genuinely deep, calm rainy midnight navy & dim indigo-teal
      vec3 topS = vec3(0.008, 0.016, 0.048);
      vec3 midS = vec3(0.020, 0.048, 0.112);
      vec3 botS = vec3(0.042, 0.094, 0.175);
      vec3 accS = vec3(0.22,  0.14,  0.34);

      vec3 cTop = topD * uMood.x + topT * uMood.y + topS * uMood.z;
      vec3 cMid = midD * uMood.x + midT * uMood.y + midS * uMood.z;
      vec3 cBot = botD * uMood.x + botT * uMood.y + botS * uMood.z;
      vec3 cAcc = accD * uMood.x + accT * uMood.y + accS * uMood.z;

      // Silky drifting gradient wash
      float wave = sin(sp.x * 1.45 + uTime * 0.14) * 0.06 + cos(uv.y * 2.1 - uTime * 0.11) * 0.04;
      float gY = clamp(uv.y + wave, 0.0, 1.0);
      vec3 col = mix(cBot, cMid, smoothstep(0.0, 0.52, gY));
      col = mix(col, cTop, smoothstep(0.42, 1.0, gY));

      // Restrained atmospheric color aura blooms (rich refractions without blowout)
      vec2 orb1 = vec2(0.42 * aspect * cos(uTime * 0.10), 0.72 + 0.08 * sin(uTime * 0.13));
      vec2 orb2 = vec2(-0.38 * aspect + 0.14 * sin(uTime * 0.09), 0.24 + 0.07 * cos(uTime * 0.12));
      vec2 orb3 = vec2(0.32 * aspect + 0.10 * sin(uTime * 0.11 + 2.0), 0.28 + 0.09 * sin(uTime * 0.09));

      float glow1 = exp(-dot(sp - orb1, sp - orb1) * 1.55);
      float glow2 = exp(-dot(sp - orb2, sp - orb2) * 1.75);
      float glow3 = exp(-dot(sp - orb3, sp - orb3) * 1.95);

      float glowScale = 0.55 * uMood.x + 0.82 * uMood.y + 0.42 * uMood.z;
      col += mix(cMid, vec3(0.38, 0.70, 0.88), 0.45) * glow1 * 0.22 * glowScale;
      col += cAcc * glow2 * (0.14 * uMood.x + 0.30 * uMood.y + 0.22 * uMood.z);
      col += vec3(0.28, 0.64, 0.82) * glow3 * (0.10 * uMood.x + 0.18 * uMood.y + 0.14 * uMood.z);

      // Subtle translucent light arcs & gentle diagonal sheen
      vec2 arcCenter = vec2(0.28 * aspect, 0.68);
      float arcD = length(sp - arcCenter);
      float arc1 = exp(-abs(arcD - 0.56) * 28.0) * 0.048;
      float arc2 = exp(-abs(arcD - 0.88) * 22.0) * 0.034;
      float diagSheen = exp(-abs((sp.x * 0.58 + (uv.y - 0.5) * 0.82) - 0.12 * sin(uTime * 0.08)) * 5.2) * 0.055;
      col += mix(vec3(0.68, 0.86, 0.98), cAcc, 0.32) * (arc1 + arc2 + diagSheen) * (0.75 * uMood.x + 0.90 * uMood.y + 0.45 * uMood.z);

      // Distant ambient lightning pulse
      float lDist = length(sp - vec2((uLightningPos.x - 0.5) * aspect, uLightningPos.y));
      col += vec3(0.68, 0.86, 1.0) * uLightning * exp(-lDist * 1.35) * (0.42 + 0.28 * uMood.z);

      // Soft iris bokeh orbs
      col += bokehLayer(sp, uTime);

      // Organic 3-depth falling rain behind frosted glass
      float rainStr = outsideRain(sp, uTime, uRain, uWind);
      vec3 rainTint = mix(vec3(0.66, 0.84, 0.98), vec3(0.84, 0.92, 0.98), uMood.x);
      rainTint = mix(rainTint, vec3(0.42, 0.62, 0.82), uMood.z);
      col += rainTint * rainStr * (0.80 + 0.55 * uLightning);

      gl_FragColor = vec4(clamp(col, 0.0, 1.4), 1.0);
    }
  `;

  /* -------------------------------------------------------------------------
   * Pass 2 & 3: Separable 9-tap Optical Gaussian Blur (velvety frosted window)
   * ------------------------------------------------------------------------- */
  const BLUR_FRAG_SRC = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
    #else
      precision mediump float;
    #endif

    varying vec2 vUv;
    uniform sampler2D uTex;
    uniform vec2 uDir;

    void main() {
      vec3 sum = texture2D(uTex, vUv).rgb * 0.227027027;
      sum += texture2D(uTex, vUv + uDir * 1.384615385).rgb * 0.316216216;
      sum += texture2D(uTex, vUv - uDir * 1.384615385).rgb * 0.316216216;
      sum += texture2D(uTex, vUv + uDir * 3.230769231).rgb * 0.070270270;
      sum += texture2D(uTex, vUv - uDir * 3.230769231).rgb * 0.070270270;
      gl_FragColor = vec4(sum, 1.0);
    }
  `;

  /* -------------------------------------------------------------------------
   * Pass 4: Crystal-Clear Anime Rainy Window Glass Compositor
   * Airy, transparent jewel-like clinging & sliding raindrops with strictly
   * downward stick-slip gravity (mathematically guaranteed never to rebound
   * upward) over velvety Gaussian-frosted glass.
   * ------------------------------------------------------------------------- */
  const GLASS_FRAG_SRC = `
    #ifdef GL_FRAGMENT_PRECISION_HIGH
      precision highp float;
    #else
      precision mediump float;
    #endif

    varying vec2 vUv;
    uniform sampler2D uSceneTex;
    uniform sampler2D uBlurTex;
    uniform vec2 uRes;
    uniform float uTime;
    uniform float uRain;
    uniform float uFog;
    uniform float uBlur;
    uniform float uLightning;
    uniform vec3 uMood;

    float N11(float t) {
      return fract(sin(t * 12345.564) * 7658.76);
    }

    vec3 N13(float p) {
      vec3 p3 = fract(vec3(p) * vec3(0.1031, 0.11369, 0.13787));
      p3 += dot(p3, p3.yzx + 19.19);
      return fract(vec3((p3.x + p3.y) * p3.z, (p3.x + p3.z) * p3.y, (p3.y + p3.z) * p3.x));
    }

    float N21(vec2 p) {
      p = fract(p * vec2(123.34, 345.45));
      p += dot(p, p + 34.345);
      return fract(p.x * p.y);
    }

    float saw(float b, float t) {
      return smoothstep(0.0, b, t) * smoothstep(1.0, b, t);
    }

    // Dynamic sliding drop layer with guaranteed strictly downward stick-slip motion:
    // Grid scrolls downward at v_grid = 0.78 * 2.0 = 1.56 cell/t;
    // Max upward derivative of y(ti) is (1.5 / 0.78) * 0.64 = 1.23 < 1.56 -> NEVER moves upward!
    vec2 dropLayer(vec2 uv, float t) {
      vec2 UV = uv;
      uv.y += t * 0.78;
      vec2 a = vec2(6.0, 1.0);
      vec2 grid = a * 2.0;
      vec2 id = floor(uv * grid);

      float colShift = N11(id.x);
      uv.y += colShift;
      id = floor(uv * grid);
      vec3 n = N13(id.x * 35.2 + id.y * 2376.1);
      vec2 st = fract(uv * grid) - vec2(0.5, 0.0);

      float x = n.x - 0.5;
      float y = UV.y * 19.0;
      float wiggle = sin(y + sin(y));
      x += wiggle * (0.5 - abs(x)) * (n.z - 0.5);
      x *= 0.72;

      float ti = fract(t + n.z);
      y = (saw(0.78, ti) - 0.5) * 0.64 + 0.5;
      vec2 p = vec2(x, y);

      float d = length((st - p) * a.yx);
      float mainDrop = smoothstep(0.32, 0.0, d);

      float r = sqrt(smoothstep(1.0, y, st.y));
      float cd = abs(st.x - x);
      float trail = smoothstep(0.17 * r, 0.06 * r * r, cd);
      float trailFront = smoothstep(-0.02, 0.03, st.y - y);
      trail *= trailFront * r * r;

      // Delicate trailing beads left in the wake of sliding drops
      float y2 = fract(UV.y * 11.0) + (st.y - 0.5);
      float dd = length(st - vec2(x, y2));
      float trailDrops = smoothstep(0.23 * r, 0.0, dd) * trailFront;
      float m = mainDrop + trailDrops * r * 0.76;

      return vec2(m, trail);
    }

    // Airy clinging micro-droplets across the frosted glass pane
    float staticDrops(vec2 uv, float t, float scale) {
      uv *= scale;
      vec2 id = floor(uv);
      vec2 st = fract(uv) - 0.5;
      vec3 n = N13(id.x * 107.45 + id.y * 3543.654);
      vec2 p = (n.xy - 0.5) * 0.70;
      float d = length(st - p);
      float fade = saw(0.03, fract(t + n.z));
      return smoothstep(0.25, 0.0, d) * fract(n.z * 10.0) * fade;
    }

    vec2 rainField(vec2 uv, float aspect, float t, float rainAmt) {
      vec2 ruv = (uv - 0.5) * vec2(aspect, 1.0);
      float sAmt = smoothstep(0.0, 0.58, rainAmt) * 1.15;
      float l1Amt = smoothstep(0.02, 0.62, rainAmt);
      float l2Amt = smoothstep(0.26, 0.95, rainAmt) * 0.88;

      float s = (staticDrops(ruv, t * 0.22, 36.0) + staticDrops(ruv + vec2(4.3, 1.9), t * 0.17, 54.0) * 0.58) * sAmt;
      vec2 l1 = dropLayer(ruv * 1.24, t * 0.19) * l1Amt;
      vec2 l2 = dropLayer(ruv * 1.90 + vec2(3.1, 1.7), t * 0.24) * l2Amt;

      float c = smoothstep(0.28, 1.0, s + l1.x + l2.x);
      float trail = clamp(max(l1.y, l2.y), 0.0, 1.0);
      return vec2(c, trail);
    }

    void main() {
      float aspect = uRes.x / max(uRes.y, 1.0);
      float t = uTime * (0.82 + 0.52 * uRain);

      // Evaluate drop height & analytical 2-sample gradient normal
      vec2 c = rainField(vUv, aspect, t, uRain);
      vec2 e = vec2(0.0014, 0.0);
      float cx = rainField(vUv + e.xy, aspect, t, uRain).x;
      float cy = rainField(vUv + e.yx, aspect, t, uRain).x;
      vec2 normal = vec2(cx - c.x, cy - c.x);

      // Sliding raindrops naturally clear glossy trails through the frosted Gaussian glass
      float trailClear = smoothstep(0.05, 0.72, c.y * 0.92 + smoothstep(0.08, 0.45, c.x));
      float mistAmount = clamp(uFog * (1.0 - trailClear * 0.88), 0.0, 1.0);

      // Velvety default Gaussian blur across window, clearing inside raindrops & wet trails
      float baseBlur = clamp(uBlur * 0.92 + mistAmount * 0.40, 0.0, 1.0);
      float localBlur = baseBlur * (1.0 - trailClear * 0.90);

      // Ultra-fine frosted glass micro-grain
      float frostNoise = (N21(floor(vUv * uRes * 0.5)) - 0.5) * 0.0014 * (0.30 + mistAmount * 0.70);
      vec2 baseUv = clamp(vUv + vec2(frostNoise), 0.002, 0.998);

      // Crystal-clear convex droplet optical refraction + subtle chromatic prism edge
      vec2 refractOffset = normal * 0.30;
      vec2 dropUv = clamp(vUv + refractOffset, 0.002, 0.998);
      vec2 caShift = normal * 0.032;

      vec3 sharpRefract = vec3(
        texture2D(uSceneTex, clamp(dropUv + caShift, 0.002, 0.998)).r,
        texture2D(uSceneTex, dropUv).g,
        texture2D(uSceneTex, clamp(dropUv - caShift, 0.002, 0.998)).b
      );
      vec3 blurredGlass = texture2D(uBlurTex, clamp(baseUv + refractOffset * 0.28, 0.002, 0.998)).rgb;

      float inDrop = smoothstep(0.02, 0.30, c.x);
      vec3 col = mix(sharpRefract, blurredGlass, localBlur * (1.0 - inDrop * 0.96));

      // Luminance-aware frosted mist veil (preserves deep 夜雨 darkness & crisp 晴雨 clarity)
      float sceneLuma = dot(blurredGlass, vec3(0.299, 0.587, 0.114));
      vec3 fogLift = vec3(0.010, 0.018, 0.028) * (0.45 + sceneLuma * 1.4);
      vec3 fogScatter = mix(blurredGlass, vec3(sceneLuma) * vec3(0.92, 0.98, 1.05), 0.34) + fogLift;
      col = mix(col, fogScatter, mistAmount * 0.34);

      // Crisp jewel-like transparent anime droplet lighting:
      // 1. Subtle contact shadow beneath droplet
      float shadow = smoothstep(0.0, 0.35, -normal.y) * inDrop;
      col *= (1.0 - shadow * 0.24);
      // 2. Clean upper-left sky specular crescent highlight
      vec2 lightDir = normalize(vec2(-0.55, 0.82));
      float specDot = max(0.0, dot(normalize(normal + vec2(0.0001)), lightDir));
      float spec = pow(specDot, 5.5) * smoothstep(0.02, 0.22, length(normal)) * inDrop;
      vec3 specTint = mix(vec3(0.90, 0.97, 1.0), vec3(0.68, 0.86, 1.0), uMood.z);
      col += specTint * spec * (0.76 + 0.38 * uLightning);
      // 3. Delicate lower inner caustic rim glow
      float caustic = smoothstep(0.03, 0.24, -normal.y) * inDrop;
      vec3 causticTint = mix(vec3(0.78, 0.92, 1.0), vec3(0.96, 0.84, 0.86), uMood.y);
      causticTint = mix(causticTint, vec3(0.45, 0.72, 0.94), uMood.z);
      col += causticTint * caustic * (0.20 + 0.14 * sceneLuma);

      // Clean filmic roll-off (preserves deep 夜雨 blacks & prevents 晴雨 highlight blowout)
      col = col / (1.0 + col * 0.18) * 1.02;

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `;

  function clamp(v, min, max) {
    return v < min ? min : v > max ? max : v;
  }

  class RainGlassEngine {
    constructor(canvas, options) {
      this.canvas = canvas;
      this.onBackendChange = options && options.onBackendChange;
      this.onLightning = options && options.onLightning;

      this.config = {
        rain: 0.62,
        wind: 0.45,
        fog: 0.44,
        blur: 0.58,
        quality: 'balanced',
        mood: 'twilight',
        lightning: true,
        parallax: true,
        reducedMotion: global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches
      };

      this.moodCurrent = [0, 1, 0];
      this.moodTarget = [0, 1, 0];

      this.pointerTarget = { x: 0, y: 0 };
      this.pointerCurr = { x: 0, y: 0 };

      this.lightningIntensity = 0;
      this.lightningPos = [0.65, 0.76];
      this.nextLightningAt = 7 + Math.random() * 9;

      this.time = 0;
      this.lastFrame = 0;
      this.rafId = 0;
      this.running = false;
      this.isWebGL = false;

      this._initBackend();
      this._bindResize();
      this.start();
    }

    _getDprCap() {
      const dpr = global.devicePixelRatio || 1;
      const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
      if (this.config.quality === 'eco') return Math.min(dpr, 0.72);
      if (this.config.quality === 'hd') return Math.min(dpr, isMobile ? 1.5 : 1.75);
      return Math.min(dpr, isMobile ? 1.05 : 1.25);
    }

    _initBackend() {
      const attrs = {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'default',
        preserveDrawingBuffer: false
      };
      const gl = this.canvas.getContext('webgl', attrs) || this.canvas.getContext('experimental-webgl', attrs);
      if (gl && this._setupWebGL(gl)) {
        this.gl = gl;
        this.isWebGL = true;
        if (this.onBackendChange) this.onBackendChange('WebGL');
        this.canvas.addEventListener('webglcontextlost', (e) => {
          e.preventDefault();
          this.stop();
        }, false);
        this.canvas.addEventListener('webglcontextrestored', () => {
          if (this._setupWebGL(this.gl)) {
            this.resize();
            this.start();
          }
        }, false);
      } else {
        this.isWebGL = false;
        this.ctx2d = this.canvas.getContext('2d');
        this._initFallback2D();
        if (this.onBackendChange) this.onBackendChange('Canvas2D');
      }
      this.resize();
    }

    _compileShader(gl, type, src) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.warn('[RainGlass] Shader error:', gl.getShaderInfoLog(s));
        gl.deleteShader(s);
        return null;
      }
      return s;
    }

    _createProgram(gl, fragSrc) {
      const vs = this._compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = this._compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
      if (!vs || !fs) return null;
      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        console.warn('[RainGlass] Link error:', gl.getProgramInfoLog(prog));
        gl.deleteProgram(prog);
        return null;
      }
      return prog;
    }

    _createFBO(gl, w, h) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { fbo, tex, w, h };
    }

    _disposeFBO(gl, target) {
      if (!target) return;
      gl.deleteFramebuffer(target.fbo);
      gl.deleteTexture(target.tex);
    }

    _setupWebGL(gl) {
      this.sceneProg = this._createProgram(gl, SCENE_FRAG_SRC);
      this.blurProg = this._createProgram(gl, BLUR_FRAG_SRC);
      this.glassProg = this._createProgram(gl, GLASS_FRAG_SRC);
      if (!this.sceneProg || !this.blurProg || !this.glassProg) return false;

      this.quadBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

      this.uScene = {
        aPos: gl.getAttribLocation(this.sceneProg, 'aPos'),
        uRes: gl.getUniformLocation(this.sceneProg, 'uRes'),
        uTime: gl.getUniformLocation(this.sceneProg, 'uTime'),
        uRain: gl.getUniformLocation(this.sceneProg, 'uRain'),
        uWind: gl.getUniformLocation(this.sceneProg, 'uWind'),
        uLightning: gl.getUniformLocation(this.sceneProg, 'uLightning'),
        uLightningPos: gl.getUniformLocation(this.sceneProg, 'uLightningPos'),
        uParallax: gl.getUniformLocation(this.sceneProg, 'uParallax'),
        uMood: gl.getUniformLocation(this.sceneProg, 'uMood')
      };

      this.uBlur = {
        aPos: gl.getAttribLocation(this.blurProg, 'aPos'),
        uTex: gl.getUniformLocation(this.blurProg, 'uTex'),
        uDir: gl.getUniformLocation(this.blurProg, 'uDir')
      };

      this.uGlass = {
        aPos: gl.getAttribLocation(this.glassProg, 'aPos'),
        uSceneTex: gl.getUniformLocation(this.glassProg, 'uSceneTex'),
        uBlurTex: gl.getUniformLocation(this.glassProg, 'uBlurTex'),
        uRes: gl.getUniformLocation(this.glassProg, 'uRes'),
        uTime: gl.getUniformLocation(this.glassProg, 'uTime'),
        uRain: gl.getUniformLocation(this.glassProg, 'uRain'),
        uFog: gl.getUniformLocation(this.glassProg, 'uFog'),
        uBlur: gl.getUniformLocation(this.glassProg, 'uBlur'),
        uLightning: gl.getUniformLocation(this.glassProg, 'uLightning'),
        uMood: gl.getUniformLocation(this.glassProg, 'uMood')
      };

      return true;
    }

    _bindResize() {
      let timer = 0;
      global.addEventListener('resize', () => {
        clearTimeout(timer);
        timer = setTimeout(() => this.resize(), 80);
      }, { passive: true });
    }

    resize() {
      const cap = this._getDprCap();
      const w = Math.max(2, Math.floor(global.innerWidth * cap));
      const h = Math.max(2, Math.floor(global.innerHeight * cap));
      if (this.canvas.width === w && this.canvas.height === h && this.sceneFBO) return;

      this.canvas.width = w;
      this.canvas.height = h;
      this.width = w;
      this.height = h;

      if (this.isWebGL && this.gl) {
        const gl = this.gl;
        this._disposeFBO(gl, this.sceneFBO);
        this._disposeFBO(gl, this.blurFBO_A);
        this._disposeFBO(gl, this.blurFBO_B);

        const sw = Math.max(2, Math.floor(w * (this.config.quality === 'hd' ? 1.0 : 0.86)));
        const sh = Math.max(2, Math.floor(h * (this.config.quality === 'hd' ? 1.0 : 0.86)));
        const bw = Math.max(2, Math.floor(w * 0.26));
        const bh = Math.max(2, Math.floor(h * 0.26));

        this.sceneFBO = this._createFBO(gl, sw, sh);
        this.blurFBO_A = this._createFBO(gl, bw, bh);
        this.blurFBO_B = this._createFBO(gl, bw, bh);
      }
    }

    setConfig(partial) {
      const prevQuality = this.config.quality;
      Object.assign(this.config, partial);
      if (partial.mood) {
        if (partial.mood === 'drizzle') this.moodTarget = [1, 0, 0];
        else if (partial.mood === 'storm') this.moodTarget = [0, 0, 1];
        else this.moodTarget = [0, 1, 0];
      }
      if (partial.quality && partial.quality !== prevQuality) {
        this.resize();
      }
    }

    setPointer(normX, normY) {
      this.pointerTarget.x = clamp(normX * 2 - 1, -1, 1);
      this.pointerTarget.y = clamp(normY * 2 - 1, -1, 1);
    }

    scheduleSoonLightning(delaySec) {
      if (!this.config.lightning || this.config.reducedMotion) return;
      this.nextLightningAt = Math.min(this.nextLightningAt, Math.max(0.4, delaySec));
    }

    start() {
      if (this.running) return;
      this.running = true;
      this.lastFrame = performance.now();
      const loop = (now) => {
        if (!this.running) return;
        this.rafId = requestAnimationFrame(loop);
        const dt = Math.min((now - this.lastFrame) * 0.001, 0.05);
        this.lastFrame = now;
        this._step(dt);
        if (this.isWebGL) this._renderWebGL();
        else this._renderFallback2D(dt);
      };
      this.rafId = requestAnimationFrame(loop);
    }

    stop() {
      this.running = false;
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
      }
    }

    _step(dt) {
      const speedScale = this.config.reducedMotion ? 0.25 : 1.0;
      this.time += dt * speedScale;

      const lerpRate = Math.min(1, dt * 3.2);
      for (let i = 0; i < 3; i++) {
        this.moodCurrent[i] += (this.moodTarget[i] - this.moodCurrent[i]) * lerpRate;
      }

      const pTargetX = this.config.parallax && !this.config.reducedMotion ? this.pointerTarget.x : 0;
      const pTargetY = this.config.parallax && !this.config.reducedMotion ? this.pointerTarget.y : 0;
      this.pointerCurr.x += (pTargetX - this.pointerCurr.x) * Math.min(1, dt * 4.2);
      this.pointerCurr.y += (pTargetY - this.pointerCurr.y) * Math.min(1, dt * 4.2);

      if (this.config.lightning && !this.config.reducedMotion && this.config.rain > 0.08) {
        this.nextLightningAt -= dt;
        if (this.nextLightningAt <= 0) {
          this.lightningIntensity = 0.72 + Math.random() * 0.42;
          this.lightningPos = [0.18 + Math.random() * 0.64, 0.60 + Math.random() * 0.26];
          const stormBias = this.config.mood === 'storm' ? 0.62 : 1.0;
          this.nextLightningAt = (9.5 + Math.random() * 10.5) * stormBias;
          // Pass stereo azimuth (-1 left .. +1 right) matching visual sky flash position
          const azimuth = this.lightningPos[0] * 2 - 1;
          if (this.onLightning) this.onLightning(this.lightningIntensity, azimuth);
        }
      }
      if (this.lightningIntensity > 0.002) {
        this.lightningIntensity *= Math.exp(-dt * 4.6);
      } else {
        this.lightningIntensity = 0;
      }
    }

    _drawQuad(gl, loc) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuf);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    _renderWebGL() {
      const gl = this.gl;
      if (!gl || !this.sceneFBO) return;

      // PASS 1: Pure Luminous Gradient + Organic Rain -> sceneFBO
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFBO.fbo);
      gl.viewport(0, 0, this.sceneFBO.w, this.sceneFBO.h);
      gl.useProgram(this.sceneProg);
      gl.uniform2f(this.uScene.uRes, this.sceneFBO.w, this.sceneFBO.h);
      gl.uniform1f(this.uScene.uTime, this.time);
      gl.uniform1f(this.uScene.uRain, this.config.rain);
      gl.uniform1f(this.uScene.uWind, this.config.wind);
      gl.uniform1f(this.uScene.uLightning, this.lightningIntensity);
      gl.uniform2f(this.uScene.uLightningPos, this.lightningPos[0], this.lightningPos[1]);
      gl.uniform2f(this.uScene.uParallax, this.pointerCurr.x, -this.pointerCurr.y);
      gl.uniform3f(this.uScene.uMood, this.moodCurrent[0], this.moodCurrent[1], this.moodCurrent[2]);
      this._drawQuad(gl, this.uScene.aPos);

      // PASS 2 & 3: Separable Optical Gaussian Blur
      const blurSpread = 1.05 + this.config.blur * 2.4 + this.config.fog * 0.85;
      gl.useProgram(this.blurProg);
      gl.uniform1i(this.uBlur.uTex, 0);
      gl.activeTexture(gl.TEXTURE0);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFBO_A.fbo);
      gl.viewport(0, 0, this.blurFBO_A.w, this.blurFBO_A.h);
      gl.bindTexture(gl.TEXTURE_2D, this.sceneFBO.tex);
      gl.uniform2f(this.uBlur.uDir, blurSpread / this.blurFBO_A.w, 0.0);
      this._drawQuad(gl, this.uBlur.aPos);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFBO_B.fbo);
      gl.bindTexture(gl.TEXTURE_2D, this.blurFBO_A.tex);
      gl.uniform2f(this.uBlur.uDir, 0.0, blurSpread / this.blurFBO_B.h);
      this._drawQuad(gl, this.uBlur.aPos);

      const extraPasses = this.config.quality === 'eco' ? 0 : (this.config.blur > 0.35 ? 2 : 1);
      for (let i = 0; i < extraPasses; i++) {
        const spread = blurSpread * (1.45 + i * 0.65);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFBO_A.fbo);
        gl.bindTexture(gl.TEXTURE_2D, this.blurFBO_B.tex);
        gl.uniform2f(this.uBlur.uDir, spread / this.blurFBO_A.w, 0.0);
        this._drawQuad(gl, this.uBlur.aPos);

        gl.bindFramebuffer(gl.FRAMEBUFFER, this.blurFBO_B.fbo);
        gl.bindTexture(gl.TEXTURE_2D, this.blurFBO_A.tex);
        gl.uniform2f(this.uBlur.uDir, 0.0, spread / this.blurFBO_B.h);
        this._drawQuad(gl, this.uBlur.aPos);
      }

      // PASS 4: Final Realistic Frosted Rainy Glass Compositor -> Screen
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.width, this.height);
      gl.useProgram(this.glassProg);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.sceneFBO.tex);
      gl.uniform1i(this.uGlass.uSceneTex, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.blurFBO_B.tex);
      gl.uniform1i(this.uGlass.uBlurTex, 1);

      gl.uniform2f(this.uGlass.uRes, this.width, this.height);
      gl.uniform1f(this.uGlass.uTime, this.time);
      gl.uniform1f(this.uGlass.uRain, this.config.rain);
      gl.uniform1f(this.uGlass.uFog, this.config.fog);
      gl.uniform1f(this.uGlass.uBlur, this.config.blur);
      gl.uniform1f(this.uGlass.uLightning, this.lightningIntensity);
      gl.uniform3f(this.uGlass.uMood, this.moodCurrent[0], this.moodCurrent[1], this.moodCurrent[2]);

      this._drawQuad(gl, this.uGlass.aPos);
    }

    /* -----------------------------------------------------------------------
     * Graceful Canvas 2D Fallback
     * ----------------------------------------------------------------------- */
    _initFallback2D() {
      this.fallbackDrops = Array.from({ length: 72 }, () => ({
        x: Math.random(),
        y: Math.random(),
        r: 1.5 + Math.random() * 3.8,
        vy: 0.06 + Math.random() * 0.16,
        alpha: 0.25 + Math.random() * 0.45
      }));
      this.fallbackBokeh = Array.from({ length: 10 }, () => ({
        x: Math.random(),
        y: 0.15 + Math.random() * 0.72,
        r: 26 + Math.random() * 58,
        hue: Math.random() > 0.45 ? '110, 190, 236' : '188, 146, 196'
      }));
    }

    _renderFallback2D(dt) {
      const ctx = this.ctx2d;
      if (!ctx) return;
      const w = this.width;
      const h = this.height;

      const grad = ctx.createLinearGradient(0, 0, w * 0.25, h);
      if (this.config.mood === 'drizzle') {
        grad.addColorStop(0, '#1b4478');
        grad.addColorStop(0.55, '#306fa6');
        grad.addColorStop(1, '#5a97be');
      } else if (this.config.mood === 'storm') {
        grad.addColorStop(0, '#030816');
        grad.addColorStop(0.55, '#09152e');
        grad.addColorStop(1, '#122745');
      } else {
        grad.addColorStop(0, '#0a1636');
        grad.addColorStop(0.54, '#1a3d6d');
        grad.addColorStop(1, '#366894');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      for (const b of this.fallbackBokeh) {
        const bx = b.x * w + Math.sin(this.time * 0.22 + b.r) * 16;
        const by = b.y * h;
        const g = ctx.createRadialGradient(bx, by, 2, bx, by, b.r);
        g.addColorStop(0, `rgba(${b.hue}, 0.18)`);
        g.addColorStop(0.75, `rgba(${b.hue}, 0.06)`);
        g.addColorStop(1, `rgba(${b.hue}, 0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(bx, by, b.r, 0, Math.PI * 2);
        ctx.fill();
      }

      const activeCount = Math.floor(this.fallbackDrops.length * clamp(this.config.rain, 0.08, 1));
      for (let i = 0; i < activeCount; i++) {
        const d = this.fallbackDrops[i];
        d.y += d.vy * dt * (0.4 + this.config.rain * 1.1);
        if (d.y > 1.05) {
          d.y = -0.04;
          d.x = Math.random();
        }
        const x = d.x * w;
        const y = d.y * h;
        ctx.fillStyle = `rgba(218, 242, 255, ${d.alpha * 0.55})`;
        ctx.beginPath();
        ctx.ellipse(x, y, d.r * 0.82, d.r * 1.15, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = `rgba(255, 255, 255, ${d.alpha * 0.85})`;
        ctx.beginPath();
        ctx.arc(x - d.r * 0.25, y - d.r * 0.35, d.r * 0.28, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  global.RainGlassEngine = RainGlassEngine;
})(window);
