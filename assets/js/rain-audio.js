/**
 * MizukiCry Dual-Engine Rainy Soundscape (Real Field Recordings + Procedural DSP)
 *
 * Engine A ("real" — 实录):
 *   Lazy-loads 6 Hi-Fi studio-mastered stereo CC0 field recordings (48 kHz VBR ~210 kbps
 *   true stereo, sourced from BigSoundBank / Joseph SARDIN Tascam DR-40 & Blanket / felix.blume;
 *   0 KB on initial page visit), strips MP3 encoder padding & bakes sample-accurate equal-power
 *   crossfades into decoded PCM buffers, then dynamically mixes terrace light/heavy rain,
 *   rain-on-window, clean stereo wind, and isolated no-rain thunderclaps with real-time
 *   acoustic perspective EQ (窗内 vs 檐下) and azimuth stereo panning.
 *
 * Engine B ("synth" — 合成):
 *   Zero-asset pure-code AudioWorklet engine with warm natural-slope rain strata (zero TV-static
 *   HF hiss), rigid glass taps (窗内), reverberant eaves gutter drips (檐下), Minnaert wet drips,
 *   multi-timescale stereo aeroacoustic wind, and multi-stage physical thunder.
 *
 * Both engines crossfade smoothly in real time for instant A/B listening.
 */
(function (global) {
  'use strict';

  const SAMPLE_URLS = {
    lightRain: './assets/audio/light-rain.mp3?v=hifi2',
    windowRain: './assets/audio/rain-on-window.mp3?v=hifi2',
    heavyRain: './assets/audio/heavy-rain.mp3?v=hifi2',
    wind: './assets/audio/wind.mp3?v=hifi2',
    thunderA: './assets/audio/thunder-a.mp3?v=hifi2',
    thunderB: './assets/audio/thunder-b.mp3?v=hifi2'
  };

  /* =========================================================================
   * Engine B: Pure-Code AudioWorklet Processor (Calibrated Full-Presence DSP)
   * ========================================================================= */
  const WORKLET_CODE = `
    const TWO_PI = 6.283185307179586;

    class SVF {
      constructor() {
        this.ic1eq = 0; this.ic2eq = 0;
        this.a1 = 0; this.a2 = 0; this.a3 = 0; this.k = 1;
      }
      set(freq, q, sr) {
        const fc = Math.max(18, Math.min(freq, sr * 0.44));
        const g = Math.tan(Math.PI * fc / sr);
        const k = 1 / Math.max(0.35, q);
        this.k = k;
        this.a1 = 1 / (1 + g * (g + k));
        this.a2 = g * this.a1;
        this.a3 = g * this.a2;
      }
      step(v0) {
        const v3 = v0 - this.ic2eq;
        const v1 = this.a1 * this.ic1eq + this.a2 * v3;
        const v2 = this.ic2eq + this.a2 * this.ic1eq + this.a3 * v3;
        this.ic1eq = 2 * v1 - this.ic1eq;
        this.ic2eq = 2 * v2 - this.ic2eq;
        return { lp: v2, bp: v1, hp: v0 - this.k * v1 - v2 };
      }
    }

    class SmoothNoise {
      constructor(seed, stepSamples) {
        this.s = (seed | 0) || 9876543;
        this.stepLen = Math.max(64, stepSamples | 0);
        this.pos = 0;
        this.v0 = this._rand();
        this.v1 = this._rand();
      }
      _rand() {
        let x = this.s;
        x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
        this.s = x;
        return (x >>> 0) / 4294967296;
      }
      next() {
        this.pos++;
        if (this.pos >= this.stepLen) {
          this.pos = 0;
          this.v0 = this.v1;
          this.v1 = this._rand();
        }
        const t = this.pos / this.stepLen;
        const u = t * t * (3 - 2 * t);
        return this.v0 + (this.v1 - this.v0) * u;
      }
    }

    class PinkGen {
      constructor() {
        this.b0 = 0; this.b1 = 0; this.b2 = 0; this.b3 = 0;
        this.b4 = 0; this.b5 = 0; this.b6 = 0;
      }
      step(w) {
        this.b0 = 0.99886 * this.b0 + w * 0.0555179;
        this.b1 = 0.99332 * this.b1 + w * 0.0750759;
        this.b2 = 0.96900 * this.b2 + w * 0.1538520;
        this.b3 = 0.86650 * this.b3 + w * 0.3104856;
        this.b4 = 0.55000 * this.b4 + w * 0.5329522;
        this.b5 = -0.7616 * this.b5 - w * 0.0168980;
        const p = (this.b0 + this.b1 + this.b2 + this.b3 + this.b4 + this.b5 + this.b6 + w * 0.5362) * 0.068;
        this.b6 = w * 0.115926;
        return p;
      }
    }

    class WeatherDSPProcessor extends AudioWorkletProcessor {
      constructor() {
        super();
        this.sr = sampleRate;
        this.rng = 0x5EED1337;

        this.rainT = 0.62; this.rain = 0.62;
        this.windT = 0.45; this.wind = 0.45;
        this.moodT = 1;
        this.indoorT = 1;  this.indoor = 1;

        this.rainDeepL = new PinkGen(); this.rainDeepR = new PinkGen();
        this.rainMidL  = new PinkGen(); this.rainMidR  = new PinkGen();
        this.rainAirL  = new PinkGen(); this.rainAirR  = new PinkGen();
        this.windSrcL  = new PinkGen(); this.windSrcR  = new PinkGen();
        this.thSrcL    = new PinkGen(); this.thSrcR    = new PinkGen();

        this.brownRainL = 0; this.brownRainR = 0;
        this.brownWindL = 0; this.brownWindR = 0;

        this.deepLP_L = new SVF(); this.deepLP_R = new SVF();
        this.midBP_L  = new SVF(); this.midBP_R  = new SVF();
        this.airBP_L  = new SVF(); this.airBP_R  = new SVF();

        this.glassBodyL = new SVF(); this.glassBodyR = new SVF();
        this.glassBodyL.set(1150, 1.0, this.sr);
        this.glassBodyR.set(1220, 1.0, this.sr);

        this.buffetL = new SVF(); this.buffetR = new SVF();
        this.canopyL = new SVF(); this.canopyR = new SVF();
        this.draftL  = new SVF(); this.draftR  = new SVF();

        this.thSubL   = new SVF(); this.thSubR   = new SVF();
        this.thBodyL  = new SVF(); this.thBodyR  = new SVF();
        this.thCrackL = new SVF(); this.thCrackR = new SVF();
        this.thSubL.set(66, 1.15, this.sr);
        this.thSubR.set(62, 1.15, this.sr);
        this.thBodyL.set(165, 0.80, this.sr);
        this.thBodyR.set(155, 0.80, this.sr);
        this.thCrackL.set(950, 0.68, this.sr);
        this.thCrackR.set(910, 0.68, this.sr);

        const ctrlRate = this.sr / 32;
        this.gustSlowL = new SmoothNoise(101, ctrlRate * 16.0);
        this.gustSlowR = new SmoothNoise(103, ctrlRate * 16.6);
        this.gustMedL  = new SmoothNoise(211, ctrlRate * 5.0);
        this.gustMedR  = new SmoothNoise(223, ctrlRate * 5.4);
        this.gustFastL = new SmoothNoise(307, ctrlRate * 1.5);
        this.gustFastR = new SmoothNoise(311, ctrlRate * 1.65);

        this.swellDeepL = new SmoothNoise(401, ctrlRate * 10.5);
        this.swellDeepR = new SmoothNoise(409, ctrlRate * 11.2);
        this.swellMidL  = new SmoothNoise(503, ctrlRate * 5.2);
        this.swellMidR  = new SmoothNoise(509, ctrlRate * 5.7);
        this.swellAirL  = new SmoothNoise(601, ctrlRate * 3.4);
        this.swellAirR  = new SmoothNoise(607, ctrlRate * 3.8);
        // Organic fast micro-density ripple (45-65ms) so rain texture breathes instead of flat static
        this.ripMidL    = new SmoothNoise(641, Math.max(24, ctrlRate * 0.055));
        this.ripMidR    = new SmoothNoise(647, Math.max(24, ctrlRate * 0.062));
        this.ripAirL    = new SmoothNoise(653, Math.max(20, ctrlRate * 0.042));
        this.ripAirR    = new SmoothNoise(659, Math.max(20, ctrlRate * 0.048));

        this.thWaveL = new SmoothNoise(701, ctrlRate * 0.68);
        this.thWaveR = new SmoothNoise(709, ctrlRate * 0.74);
        this.thModL = 0.8; this.thModR = 0.8;

        this.gustDelayLen = Math.max(16, Math.floor(ctrlRate * 0.40));
        this.gustDelayBuf = new Float32Array(this.gustDelayLen);
        this.gustDelayIdx = 0;
        this.gustL = 0.2; this.gustR = 0.2;
        this.mDeepL = 1; this.mDeepR = 1;
        this.mMidL  = 1; this.mMidR  = 1;
        this.mAirL  = 1; this.mAirR  = 1;
        this.ctrlCounter = 0;

        this.MAX_GLASS = 14;
        this.gActive = new Uint8Array(this.MAX_GLASS);
        this.gAge    = new Float32Array(this.MAX_GLASS);
        this.gF1     = new Float32Array(this.MAX_GLASS);
        this.gF2     = new Float32Array(this.MAX_GLASS);
        this.gPh1    = new Float32Array(this.MAX_GLASS);
        this.gPh2    = new Float32Array(this.MAX_GLASS);
        this.gDec1   = new Float32Array(this.MAX_GLASS);
        this.gDec2   = new Float32Array(this.MAX_GLASS);
        this.gAmp    = new Float32Array(this.MAX_GLASS);
        this.gPanL   = new Float32Array(this.MAX_GLASS);
        this.gPanR   = new Float32Array(this.MAX_GLASS);
        this.gCursor = 0;

        this.MAX_BUBBLE = 16;
        this.bActive = new Uint8Array(this.MAX_BUBBLE);
        this.bAge    = new Float32Array(this.MAX_BUBBLE);
        this.bF0     = new Float32Array(this.MAX_BUBBLE);
        this.bDamp   = new Float32Array(this.MAX_BUBBLE);
        this.bXi     = new Float32Array(this.MAX_BUBBLE);
        this.bPh     = new Float32Array(this.MAX_BUBBLE);
        this.bAmp    = new Float32Array(this.MAX_BUBBLE);
        this.bPanL   = new Float32Array(this.MAX_BUBBLE);
        this.bPanR   = new Float32Array(this.MAX_BUBBLE);
        this.bCursor = 0;

        // Dedicated 檐下 roof-eaves runoff drips (larger, deeper Minnaert water plops into puddles)
        this.MAX_EAVES = 10;
        this.eActive = new Uint8Array(this.MAX_EAVES);
        this.eAge    = new Float32Array(this.MAX_EAVES);
        this.eF0     = new Float32Array(this.MAX_EAVES);
        this.eDamp   = new Float32Array(this.MAX_EAVES);
        this.eXi     = new Float32Array(this.MAX_EAVES);
        this.ePh     = new Float32Array(this.MAX_EAVES);
        this.eAmp    = new Float32Array(this.MAX_EAVES);
        this.ePanL   = new Float32Array(this.MAX_EAVES);
        this.ePanR   = new Float32Array(this.MAX_EAVES);
        this.eCursor = 0;

        this.MAX_TH = 12;
        this.thActive   = new Uint8Array(this.MAX_TH);
        this.thDelay    = new Int32Array(this.MAX_TH);
        this.thAge      = new Float32Array(this.MAX_TH);
        this.thAtk      = new Float32Array(this.MAX_TH);
        this.thDec      = new Float32Array(this.MAX_TH);
        this.thAmp      = new Float32Array(this.MAX_TH);
        this.thCrackAmt = new Float32Array(this.MAX_TH);
        this.thPanL     = new Float32Array(this.MAX_TH);
        this.thPanR     = new Float32Array(this.MAX_TH);
        this.thCursor   = 0;

        this.dcAlpha = Math.exp(-TWO_PI * 24 / this.sr);
        this.dcWX_L = 0; this.dcWY_L = 0; this.dcWX_R = 0; this.dcWY_R = 0;
        this.dcTX_L = 0; this.dcTY_L = 0; this.dcTX_R = 0; this.dcTY_R = 0;

        this._updateFilters();

        this.port.onmessage = (e) => {
          const msg = e.data;
          if (!msg) return;
          if (msg.type === 'params') {
            if (typeof msg.rain === 'number') this.rainT = msg.rain;
            if (typeof msg.wind === 'number') this.windT = msg.wind;
            if (typeof msg.mood === 'number') this.moodT = msg.mood;
            if (typeof msg.indoor === 'number') this.indoorT = msg.indoor;
          } else if (msg.type === 'thunder') {
            this._triggerThunder(msg.distanceKm || 2.0, msg.intensity || 1.0, msg.azimuth || 0);
          }
        };
      }

      _rand() {
        let x = this.rng;
        x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
        this.rng = x;
        return (x >>> 0) / 4294967296;
      }

      _randBipolar() { return this._rand() * 2 - 1; }

      _sampleDropDiameter() {
        const rRate = 0.4 + Math.pow(this.rain, 2.0) * 50.0;
        const lambda = 4.1 * Math.pow(rRate, -0.21);
        const u = Math.min(0.9985, this._rand());
        return Math.max(0.4, Math.min(4.6, -Math.log(1 - u) / lambda));
      }

      _spawnGlassDrop(diameter, gustBoost) {
        const i = this.gCursor;
        this.gCursor = (i + 1) % this.MAX_GLASS;
        const massNorm = Math.max(0, Math.min(1, (diameter - 0.4) / 3.4));
        this.gActive[i] = 1;
        this.gAge[i] = 0;
        this.gF1[i] = 1420 - massNorm * 680 + this._randBipolar() * 140;
        this.gF2[i] = 4000 - massNorm * 1350 + this._randBipolar() * 340;
        this.gPh1[i] = 0; this.gPh2[i] = 0;
        this.gDec1[i] = 185 + (1 - massNorm) * 140;
        this.gDec2[i] = 460 + (1 - massNorm) * 260;
        this.gAmp[i] = (0.24 + Math.pow(massNorm, 1.25) * 0.65) * (0.75 + gustBoost * 0.48) * (0.65 + this._rand() * 0.65);

        const pan = (this._rand() * 2 - 1) * 0.85;
        const ang = (pan + 1) * 0.78539816;
        this.gPanL[i] = Math.cos(ang);
        this.gPanR[i] = Math.sin(ang);
      }

      _spawnBubble(diameter) {
        const i = this.bCursor;
        this.bCursor = (i + 1) % this.MAX_BUBBLE;
        const r = Math.max(0.00055, Math.min(0.0025, (0.00055 + diameter * 0.00040) * (0.75 + this._rand() * 0.55)));
        const f0 = Math.max(600, Math.min(3400, 3.26 / r));
        const dRaw = 0.13 / r + 0.0072 * Math.pow(r, -1.5);
        const damp = Math.max(46, Math.min(210, dRaw * 0.34));

        this.bActive[i] = 1;
        this.bAge[i] = 0;
        this.bF0[i] = f0;
        this.bDamp[i] = damp;
        this.bXi[i] = 0.07 + this._rand() * 0.05;
        this.bPh[i] = 0;

        const radiusWeight = Math.max(0, Math.min(1, r / 0.0022));
        this.bAmp[i] = (0.055 + radiusWeight * 0.13) * (0.65 + this._rand() * 0.65);

        const pan = (this._rand() * 2 - 1) * 0.92;
        const ang = (pan + 1) * 0.78539816;
        this.bPanL[i] = Math.cos(ang);
        this.bPanR[i] = Math.sin(ang);
      }

      _spawnEavesDrip() {
        const i = this.eCursor;
        this.eCursor = (i + 1) % this.MAX_EAVES;
        // Larger roof-runoff drop (radius 1.4-2.8mm -> warm deep liquid plop 560-1450 Hz)
        const r = 0.0014 + this._rand() * 0.0014;
        const f0 = Math.max(540, Math.min(1550, 2.35 / r * (0.85 + this._rand() * 0.30)));
        const damp = 38 + (0.0028 - r) * 32000 + this._rand() * 18;

        this.eActive[i] = 1;
        this.eAge[i] = 0;
        this.eF0[i] = f0;
        this.eDamp[i] = damp;
        this.eXi[i] = 0.08 + this._rand() * 0.06;
        this.ePh[i] = 0;
        this.eAmp[i] = (0.11 + this._rand() * 0.14);

        // Spread drips naturally along left & right eaves overhang
        const pan = (this._rand() * 2 - 1) * 0.94;
        const ang = (pan + 1) * 0.78539816;
        this.ePanL[i] = Math.cos(ang);
        this.ePanR[i] = Math.sin(ang);
      }

      _triggerThunder(distanceKm, intensity, azimuth) {
        const dist = Math.max(0.9, Math.min(6.5, distanceKm));
        const crackCutoff = Math.max(320, Math.min(2400, 2200 / Math.pow(dist, 0.92)));
        this.thCrackL.set(crackCutoff, 0.68, this.sr);
        this.thCrackR.set(crackCutoff * 0.94, 0.68, this.sr);

        const baseDelay = Math.min(1.6, Math.max(0.35, dist * 0.30));
        const closeness = Math.max(0.30, Math.min(1.0, 2.5 / dist));

        const stages = [
          { dt: 0.0,                        atk: 0.022 + dist * 0.015, dec: 0.90 + dist * 0.12, amp: 1.45, crack: closeness },
          { dt: 0.32 + this._rand() * 0.25, atk: 0.055 + dist * 0.020, dec: 1.10 + dist * 0.14, amp: 1.05, crack: closeness * 0.68 },
          { dt: 0.90 + this._rand() * 0.45, atk: 0.20  + this._rand() * 0.14, dec: 1.35 + dist * 0.15, amp: 0.95, crack: closeness * 0.35 },
          { dt: 1.90 + this._rand() * 0.65, atk: 0.35  + this._rand() * 0.18, dec: 1.55,              amp: 0.50, crack: 0.12 }
        ];

        for (let k = 0; k < stages.length; k++) {
          const st = stages[k];
          const idx = this.thCursor;
          this.thCursor = (idx + 1) % this.MAX_TH;

          const pan = Math.max(-0.86, Math.min(0.86, azimuth + (k - 1.5) * 0.16 * (azimuth >= 0 ? -1 : 1) + this._randBipolar() * 0.22));
          const ang = (pan + 1) * 0.78539816;

          this.thActive[idx]   = 1;
          this.thDelay[idx]    = Math.floor((baseDelay + st.dt) * this.sr);
          this.thAge[idx]      = 0;
          this.thAtk[idx]      = st.atk;
          this.thDec[idx]      = st.dec;
          this.thAmp[idx]      = intensity * st.amp * (0.78 + closeness * 0.48);
          this.thCrackAmt[idx] = st.crack;
          this.thPanL[idx]     = Math.cos(ang);
          this.thPanR[idx]     = Math.sin(ang);
        }
      }

      _updateFilters() {
        const r = this.rain;
        const w = this.wind;
        const gAvg = (this.gustL + this.gustR) * 0.5;
        const openAir = 1 - this.indoor;

        // Natural warm-slope rain spectrum (modeled on Tascam DR-40 terrace rain:
        // peak energy 350-1200 Hz, smooth natural rolloff above 2 kHz — NEVER 7-12 kHz TV static!)
        const deepFc = 320 + r * 340 + gAvg * 110 + openAir * 55;
        this.deepLP_L.set(deepFc, 0.56, this.sr);
        this.deepLP_R.set(deepFc * 1.03, 0.56, this.sr);

        const midFc = 760 + r * 520 + gAvg * 160 + openAir * 240;
        this.midBP_L.set(midFc, 0.58, this.sr);
        this.midBP_R.set(midFc * 1.04, 0.58, this.sr);

        // Soft upper-mid wet mist sheen (2.2-3.6 kHz, never harsh 8 kHz white snow!)
        const airFc = 2200 + r * 850 + openAir * 550;
        this.airBP_L.set(airFc, 0.64, this.sr);
        this.airBP_R.set(airFc * 1.03, 0.64, this.sr);

        this.buffetL.set(52 + this.gustL * 95, 1.35, this.sr);
        this.buffetR.set(50 + this.gustR * 95, 1.35, this.sr);

        this.canopyL.set(280 + this.gustL * 620 + w * 130, 0.72, this.sr);
        this.canopyR.set(295 + this.gustR * 600 + w * 130, 0.72, this.sr);

        this.draftL.set(300 + this.gustL * 340, 4.8, this.sr);
        this.draftR.set(318 + this.gustR * 330, 4.8, this.sr);
      }

      process(inputs, outputs) {
        const outGlass   = outputs[0];
        const outWorld   = outputs[1];
        const outThunder = outputs[2];
        if (!outGlass || !outGlass[0] || !outWorld || !outWorld[0] || !outThunder || !outThunder[0]) return true;

        const gL = outGlass[0];   const gR = outGlass[1] || gL;
        const wL = outWorld[0];   const wR = outWorld[1] || wL;
        const tL = outThunder[0]; const tR = outThunder[1] || tL;
        const blockLen = gL.length;
        const invSr = 1 / this.sr;

        for (let n = 0; n < blockLen; n++) {
          if ((this.ctrlCounter++ & 31) === 0) {
            this.rain += (this.rainT - this.rain) * 0.015;
            this.wind += (this.windT - this.wind) * 0.015;
            this.indoor += (this.indoorT - this.indoor) * 0.025;

            const rawGustL = this.gustSlowL.next() * 0.55 + this.gustMedL.next() * 0.33 + this.gustFastL.next() * 0.12;
            const rawGustR = this.gustSlowR.next() * 0.55 + this.gustMedR.next() * 0.33 + this.gustFastR.next() * 0.12;
            const delayedL = this.gustDelayBuf[this.gustDelayIdx];
            this.gustDelayBuf[this.gustDelayIdx] = rawGustL;
            this.gustDelayIdx = (this.gustDelayIdx + 1) % this.gustDelayLen;

            const windScale = 0.08 + this.wind * 1.15;
            this.gustL = Math.min(1.2, Math.pow(rawGustL, 1.25) * windScale);
            this.gustR = Math.min(1.2, Math.pow(delayedL * 0.60 + rawGustR * 0.40, 1.25) * windScale);

            this.mDeepL = 0.78 + this.swellDeepL.next() * 0.40 + this.gustL * 0.22;
            this.mDeepR = 0.78 + this.swellDeepR.next() * 0.40 + this.gustR * 0.22;
            this.mMidL  = (0.72 + this.swellMidL.next() * 0.44 + this.gustL * 0.26) * (0.86 + this.ripMidL.next() * 0.28);
            this.mMidR  = (0.72 + this.swellMidR.next() * 0.44 + this.gustR * 0.26) * (0.86 + this.ripMidR.next() * 0.28);
            this.mAirL  = (0.68 + this.swellAirL.next() * 0.46 + this.gustL * 0.24) * (0.82 + this.ripAirL.next() * 0.36);
            this.mAirR  = (0.68 + this.swellAirR.next() * 0.46 + this.gustR * 0.24) * (0.82 + this.ripAirR.next() * 0.36);

            this.thModL = 0.55 + this.thWaveL.next() * 0.92;
            this.thModR = 0.55 + this.thWaveR.next() * 0.92;

            this._updateFilters();
          }

          const r = this.rain;
          const w = this.wind;
          const gAvg = (this.gustL + this.gustR) * 0.5;
          const openAir = 1 - this.indoor;

          // Multi-band full-presence rain (calibrated ~ -18 dBFS to match real recordings)
          const pDeepL = this.rainDeepL.step(this._randBipolar());
          const pDeepR = this.rainDeepR.step(this._randBipolar());
          this.brownRainL = (this.brownRainL + 0.045 * pDeepL) / 1.045;
          this.brownRainR = (this.brownRainR + 0.045 * pDeepR) / 1.045;

          const pMidL = this.rainMidL.step(this._randBipolar());
          const pMidR = this.rainMidR.step(this._randBipolar());
          const pAirL = this.rainAirL.step(this._randBipolar());
          const pAirR = this.rainAirR.step(this._randBipolar());

          const deepGain = (0.36 + Math.pow(r, 1.08) * 1.48) * (1.0 + openAir * 0.10);
          const sDeepL = this.deepLP_L.step(this.brownRainL * 2.2 + pDeepL * 1.05).lp * deepGain * this.mDeepL;
          const sDeepR = this.deepLP_R.step(this.brownRainR * 2.2 + pDeepR * 1.05).lp * deepGain * this.mDeepR;

          // In 檐下, rain feels closer and fuller in warm mid-range rather than harsh high static
          const midGain = (0.28 + Math.pow(r, 1.02) * 1.22) * (0.94 + openAir * 0.26);
          const sMidL = this.midBP_L.step(pMidL).bp * midGain * this.mMidL;
          const sMidR = this.midBP_R.step(pMidR).bp * midGain * this.mMidR;

          // Restrained upper-mid silky raindrop sheen (zero TV static hiss!)
          const airGain = (0.055 + Math.pow(r, 1.0) * 0.24) * (0.68 + openAir * 0.38);
          const sAirL = this.airBP_L.step(pAirL).bp * airGain * this.mAirL;
          const sAirR = this.airBP_R.step(pAirR).bp * airGain * this.mAirR;

          // Rounded rigid glass water beads
          const glassRate = r > 0.03 ? (1.8 + Math.pow(r, 1.45) * 13.0) * (0.75 + gAvg * 0.95) : 0;
          if (glassRate > 0 && this._rand() < glassRate * invSr) {
            this._spawnGlassDrop(this._sampleDropDiameter(), gAvg);
          }

          let rawGlassL = 0; let rawGlassR = 0;
          for (let i = 0; i < this.MAX_GLASS; i++) {
            if (!this.gActive[i]) continue;
            const age = this.gAge[i];
            if (age > 0.028) { this.gActive[i] = 0; continue; }
            const atk = age < 0.0012 ? 0.5 - 0.5 * Math.cos(Math.PI * age / 0.0012) : 1.0;
            const env1 = Math.exp(-this.gDec1[i] * age);
            const env2 = Math.exp(-this.gDec2[i] * age);
            this.gPh1[i] += TWO_PI * this.gF1[i] * invSr;
            this.gPh2[i] += TWO_PI * this.gF2[i] * invSr;
            const sig = atk * this.gAmp[i] * (Math.sin(this.gPh1[i]) * env1 * 0.72 + Math.sin(this.gPh2[i]) * env2 * 0.28);
            rawGlassL += sig * this.gPanL[i];
            rawGlassR += sig * this.gPanR[i];
            this.gAge[i] = age + invSr;
          }
          const glassOutL = rawGlassL * 0.55 + this.glassBodyL.step(rawGlassL).lp * 0.65;
          const glassOutR = rawGlassR * 0.55 + this.glassBodyR.step(rawGlassR).lp * 0.65;

          // Minnaert wet drips
          const bubbleRate = r > 0.03 ? (2.0 + Math.pow(r, 1.05) * 10.0) * (1.2 - r * 0.25) : 0;
          if (bubbleRate > 0 && this._rand() < bubbleRate * invSr) {
            this._spawnBubble(this._sampleDropDiameter());
          }
          let bubSumL = 0; let bubSumR = 0;
          for (let i = 0; i < this.MAX_BUBBLE; i++) {
            if (!this.bActive[i]) continue;
            const age = this.bAge[i];
            const damp = this.bDamp[i];
            const env = Math.exp(-damp * age);
            if (env < 0.0015 || age > 0.09) { this.bActive[i] = 0; continue; }
            const atk = age < 0.0014 ? 0.5 - 0.5 * Math.cos(Math.PI * age / 0.0014) : 1.0;
            const fInst = this.bF0[i] * (1 + this.bXi[i] * damp * age);
            this.bPh[i] += TWO_PI * fInst * invSr;
            const sig = atk * env * this.bAmp[i] * Math.sin(this.bPh[i]);
            bubSumL += sig * this.bPanL[i];
            bubSumR += sig * this.bPanR[i];
            this.bAge[i] = age + invSr;
          }

          // Dedicated 檐下 eaves-gutter runoff drips falling into courtyard puddles
          const eavesRate = (r > 0.03 && openAir > 0.02) ? (2.2 + Math.pow(r, 0.85) * 6.5) * openAir : 0;
          if (eavesRate > 0 && this._rand() < eavesRate * invSr) {
            this._spawnEavesDrip();
          }
          let eavesSumL = 0; let eavesSumR = 0;
          for (let i = 0; i < this.MAX_EAVES; i++) {
            if (!this.eActive[i]) continue;
            const age = this.eAge[i];
            const damp = this.eDamp[i];
            const env = Math.exp(-damp * age);
            if (env < 0.0015 || age > 0.14) { this.eActive[i] = 0; continue; }
            const atk = age < 0.0022 ? 0.5 - 0.5 * Math.cos(Math.PI * age / 0.0022) : 1.0;
            const fInst = this.eF0[i] * (1 + this.eXi[i] * damp * age);
            this.ePh[i] += TWO_PI * fInst * invSr;
            const sig = atk * env * this.eAmp[i] * Math.sin(this.ePh[i]);
            eavesSumL += sig * this.ePanL[i];
            eavesSumR += sig * this.ePanR[i];
            this.eAge[i] = age + invSr;
          }

          // 3-layer aeroacoustic wind
          let windOutL = 0; let windOutR = 0;
          if (w > 0.01) {
            const wpL = this.windSrcL.step(this._randBipolar());
            const wpR = this.windSrcR.step(this._randBipolar());
            this.brownWindL = (this.brownWindL + 0.024 * wpL) / 1.024;
            this.brownWindR = (this.brownWindR + 0.024 * wpR) / 1.024;
            const gL2 = this.gustL * this.gustL;
            const gR2 = this.gustR * this.gustR;

            const bufL = this.buffetL.step(this.brownWindL * 6.5 + wpL * 0.72).lp * (0.30 + gL2 * 1.65);
            const bufR = this.buffetR.step(this.brownWindR * 6.5 + wpR * 0.72).lp * (0.30 + gR2 * 1.65);
            const canL = this.canopyL.step(wpL).bp * (0.14 + gL2 * 1.15);
            const canR = this.canopyR.step(wpR).bp * (0.14 + gR2 * 1.15);
            const dGateL = Math.max(0, this.gustL - 0.38);
            const dGateR = Math.max(0, this.gustR - 0.38);
            const drfL = this.draftL.step(wpL).bp * dGateL * dGateL * 0.68;
            const drfR = this.draftR.step(wpR).bp * dGateR * dGateR * 0.68;

            const windGain = Math.pow(w, 0.85);
            windOutL = (bufL * 0.92 + canL * 0.88 + drfL) * windGain;
            windOutR = (bufR * 0.92 + canR * 0.88 + drfR) * windGain;
          }

          // Multi-stage thunder
          let thEnvL = 0; let thEnvR = 0;
          let thCrkL = 0; let thCrkR = 0;
          let thAny = false;
          for (let k = 0; k < this.MAX_TH; k++) {
            if (!this.thActive[k]) continue;
            if (this.thDelay[k] > 0) { this.thDelay[k]--; continue; }
            const age = this.thAge[k];
            const atk = this.thAtk[k];
            const dec = this.thDec[k];
            if (age > atk + dec * 4.5) { this.thActive[k] = 0; continue; }
            thAny = true;
            const env = age < atk ? Math.sin((age / atk) * 1.570796) : Math.exp(-(age - atk) / dec);
            const a = env * this.thAmp[k];
            thEnvL += a * this.thPanL[k];
            thEnvR += a * this.thPanR[k];
            if (age < atk + 0.55) {
              const cEnv = Math.exp(-age * 5.2) * this.thCrackAmt[k] * this.thAmp[k];
              thCrkL += cEnv * this.thPanL[k];
              thCrkR += cEnv * this.thPanR[k];
            }
            this.thAge[k] = age + invSr;
          }

          let thOutL = 0; let thOutR = 0;
          if (thAny) {
            const tpL = this.thSrcL.step(this._randBipolar());
            const tpR = this.thSrcR.step(this._randBipolar());
            const twL = this._randBipolar();
            const twR = this._randBipolar();

            const subL = this.thSubL.step(tpL * 3.6).lp * thEnvL * this.thModL;
            const subR = this.thSubR.step(tpR * 3.6).lp * thEnvR * this.thModR;
            const bodyL = this.thBodyL.step(tpL * 3.2 + twL * 0.45).bp * thEnvL * (0.72 + this.thModL * 0.55);
            const bodyR = this.thBodyR.step(tpR * 3.2 + twR * 0.45).bp * thEnvR * (0.72 + this.thModR * 0.55);
            const crkL = this.thCrackL.step(twL * 1.8 + tpL * 1.8).lp * thCrkL;
            const crkR = this.thCrackR.step(twR * 1.8 + tpR * 1.8).lp * thCrkR;

            const rawTL = Math.tanh((subL + bodyL * 1.2 + crkL * 1.1) * 0.82) * 1.25;
            const rawTR = Math.tanh((subR + bodyR * 1.2 + crkR * 1.1) * 0.82) * 1.25;
            thOutL = rawTL - this.dcTX_L + this.dcAlpha * this.dcTY_L;
            this.dcTX_L = rawTL; this.dcTY_L = thOutL;
            thOutR = rawTR - this.dcTX_R + this.dcAlpha * this.dcTY_R;
            this.dcTX_R = rawTR; this.dcTY_R = thOutR;
          }

          const glassWeight  = 0.06 + this.indoor * 1.02;
          const bubbleWeight = 0.52 + openAir * 0.82;
          gL[n] = glassOutL * glassWeight;
          gR[n] = glassOutR * glassWeight;

          const rawWL = sDeepL + sMidL + sAirL + bubSumL * bubbleWeight + eavesSumL * openAir + windOutL;
          const rawWR = sDeepR + sMidR + sAirR + bubSumR * bubbleWeight + eavesSumR * openAir + windOutR;
          const cleanWL = rawWL - this.dcWX_L + this.dcAlpha * this.dcWY_L;
          this.dcWX_L = rawWL; this.dcWY_L = cleanWL;
          const cleanWR = rawWR - this.dcWX_R + this.dcAlpha * this.dcWY_R;
          this.dcWX_R = rawWR; this.dcWY_R = cleanWR;
          wL[n] = cleanWL;
          wR[n] = cleanWR;

          tL[n] = thOutL;
          tR[n] = thOutR;
        }
        return true;
      }
    }

    registerProcessor('weather-dsp-processor', WeatherDSPProcessor);
  `;

  /* =========================================================================
   * Helpers: Procedural Stereo IR + Sample-Accurate Seamless Loop Buffer Baker
   * ========================================================================= */
  function createOutdoorSpaceIR(ctx, durationSec) {
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * durationSec);
    const ir = ctx.createBuffer(2, len, sr);
    let seed = 0x1A2B3C4D;
    const rand = () => {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      return ((seed >>> 0) / 4294967296) * 2 - 1;
    };
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      let lp = 0, lp2 = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const onset = Math.min(1, t / 0.03);
        const decay = Math.exp(-t * 1.9) * 0.52 + Math.exp(-t * 0.72) * 0.48;
        const damp = Math.max(0.05, 0.48 * Math.exp(-t * 0.95));
        lp += (rand() - lp) * damp;
        lp2 += (lp - lp2) * (damp * 0.85);
        data[i] = lp2 * onset * decay * 0.35;
      }
    }
    return ir;
  }

  // Strips MP3 encoder padding & bakes an 0.8s equal-power crossfade so Web Audio loops seamlessly!
  function bakeSeamlessLoopBuffer(ctx, decoded) {
    const sr = decoded.sampleRate;
    const trim = Math.floor(sr * 0.07);
    const xfade = Math.floor(sr * 0.80);
    const usable = decoded.length - trim * 2;
    if (usable <= xfade * 2) return decoded;

    const outLen = usable - xfade;
    const chCount = decoded.numberOfChannels;
    const out = ctx.createBuffer(chCount, outLen, sr);
    for (let ch = 0; ch < chCount; ch++) {
      const src = decoded.getChannelData(ch);
      const dst = out.getChannelData(ch);
      for (let i = 0; i < outLen; i++) {
        dst[i] = src[trim + i];
      }
      for (let i = 0; i < xfade; i++) {
        const t = i / xfade;
        const wHead = Math.sin(t * Math.PI * 0.5);
        const wTail = Math.cos(t * Math.PI * 0.5);
        dst[i] = dst[i] * wHead + src[trim + outLen + i] * wTail;
      }
    }
    return out;
  }

  /* =========================================================================
   * Unified Dual-Engine RainSoundscapeEngine
   * ========================================================================= */
  class RainSoundscapeEngine {
    constructor() {
      this.ctx = null;
      this.active = false;
      this.initialized = false;
      this.synthReady = false;
      this.realReady = false;
      this.realLoading = null;

      this.sourceMode = 'real'; // 'real' (实录) | 'synth' (合成)
      this.volume = 0.65;
      this.rain = 0.62;
      this.wind = 0.45;
      this.mood = 'twilight';
      this.space = 'indoor'; // 'indoor' (窗内) | 'eaves' (檐下)
      this.duckFactor = 1.0;

      this.realBuffers = {};
      this.realNodes = {};
      this.thunderToggle = 0;
      this.pendingTimers = new Set();
    }

    _ensureBaseGraph() {
      if (this.initialized) return true;
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return false;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      // Shared transparent mastering limiter
      this.limiter = ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -4;
      this.limiter.knee.value = 12;
      this.limiter.ratio.value = 5;
      this.limiter.attack.value = 0.004;
      this.limiter.release.value = 0.18;
      this.limiter.connect(ctx.destination);

      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = 0.0001;
      this.masterGain.connect(this.limiter);

      // Dual engine crossfade buses
      this.realBus = ctx.createGain();
      this.realBus.gain.value = 0.0001;
      this.realBus.connect(this.masterGain);

      this.synthBus = ctx.createGain();
      this.synthBus.gain.value = 0.0001;
      this.synthBus.connect(this.masterGain);

      // Shared Procedural Stereo Reverb (for Synth space & gentle Real thunder width)
      this.reverb = ctx.createConvolver();
      this.reverb.buffer = createOutdoorSpaceIR(ctx, 2.5);

      // Real Engine Routing:
      // Exterior real stems (light-rain, heavy-rain, wind) -> realWorldLPF (窗内 vs 檐下) -> realBus
      // Window glass stem (rain-on-window) -> realGlassGain -> realBus (stays intimate & clear in 窗内!)
      // Thunder one-shots -> realThunderLPF -> realBus
      this.realWorldLPF = ctx.createBiquadFilter();
      this.realWorldLPF.type = 'lowpass';
      this.realWorldLPF.frequency.value = 3600;
      this.realWorldLPF.Q.value = 0.55;
      this.realWorldLPF.connect(this.realBus);

      this.realThunderLPF = ctx.createBiquadFilter();
      this.realThunderLPF.type = 'lowpass';
      this.realThunderLPF.frequency.value = 2600;
      this.realThunderLPF.Q.value = 0.55;
      this.realThunderLPF.connect(this.realBus);

      // Synth Engine Routing (3-output AudioWorklet -> balanced warm EQ + reverb -> synthBus)
      this.synthGlassLPF = ctx.createBiquadFilter();
      this.synthGlassLPF.type = 'lowpass';
      this.synthGlassLPF.frequency.value = 4600;
      this.synthGlassLPF.Q.value = 0.5;

      this.synthWorldLPF = ctx.createBiquadFilter();
      this.synthWorldLPF.type = 'lowpass';
      this.synthWorldLPF.frequency.value = 3400;
      this.synthWorldLPF.Q.value = 0.52;

      this.synthThunderLPF = ctx.createBiquadFilter();
      this.synthThunderLPF.type = 'lowpass';
      this.synthThunderLPF.frequency.value = 1100;
      this.synthThunderLPF.Q.value = 0.55;

      this.synthRevReturn = ctx.createGain();
      this.synthRevReturn.gain.value = 0.52;
      this.reverb.connect(this.synthRevReturn);
      this.synthRevReturn.connect(this.synthBus);

      this.synthGlassDry = ctx.createGain(); this.synthGlassDry.gain.value = 0.90;
      this.synthGlassRev = ctx.createGain(); this.synthGlassRev.gain.value = 0.20;
      this.synthGlassLPF.connect(this.synthGlassDry); this.synthGlassDry.connect(this.synthBus);
      this.synthGlassLPF.connect(this.synthGlassRev); this.synthGlassRev.connect(this.reverb);

      this.synthWorldDry = ctx.createGain(); this.synthWorldDry.gain.value = 0.92;
      this.synthWorldRev = ctx.createGain(); this.synthWorldRev.gain.value = 0.28;
      this.synthWorldLPF.connect(this.synthWorldDry); this.synthWorldDry.connect(this.synthBus);
      this.synthWorldLPF.connect(this.synthWorldRev); this.synthWorldRev.connect(this.reverb);

      this.synthThDry = ctx.createGain(); this.synthThDry.gain.value = 1.0;
      this.synthThRev = ctx.createGain(); this.synthThRev.gain.value = 0.65;
      this.synthThunderLPF.connect(this.synthThDry); this.synthThDry.connect(this.synthBus);
      this.synthThunderLPF.connect(this.synthThRev); this.synthThRev.connect(this.reverb);

      this.initialized = true;
      return true;
    }

    async _ensureSynthLoaded() {
      if (this.synthReady || !this.ctx) return this.synthReady;
      const ctx = this.ctx;
      if (ctx.audioWorklet && typeof Blob !== 'undefined' && URL.createObjectURL) {
        try {
          const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
          const url = URL.createObjectURL(blob);
          await ctx.audioWorklet.addModule(url);
          URL.revokeObjectURL(url);

          this.workletNode = new AudioWorkletNode(ctx, 'weather-dsp-processor', {
            numberOfInputs: 0,
            numberOfOutputs: 3,
            outputChannelCount: [2, 2, 2]
          });
          this.workletNode.connect(this.synthGlassLPF, 0);
          this.workletNode.connect(this.synthWorldLPF, 1);
          this.workletNode.connect(this.synthThunderLPF, 2);
          this.synthReady = true;
          this._pushSynthParams();
          return true;
        } catch (err) {
          console.warn('[RainSoundscape] AudioWorklet failed:', err);
        }
      }
      return false;
    }

    async _ensureRealLoaded() {
      if (this.realReady) return true;
      if (this.realLoading) return this.realLoading;

      this.realLoading = (async () => {
        const ctx = this.ctx;
        try {
          const keys = Object.keys(SAMPLE_URLS);
          const decodedEntries = await Promise.all(
            keys.map(async (key) => {
              const resp = await fetch(SAMPLE_URLS[key]);
              if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${key}`);
              const arr = await resp.arrayBuffer();
              const buf = await ctx.decodeAudioData(arr);
              return [key, buf];
            })
          );

          for (const [key, buf] of decodedEntries) {
            if (key === 'thunderA' || key === 'thunderB') {
              this.realBuffers[key] = buf;
            } else {
              this.realBuffers[key] = bakeSeamlessLoopBuffer(ctx, buf);
            }
          }

          // Start the 4 continuous real stems in perfect parallel sync with per-stem GainNodes
          const loopDefs = [
            { key: 'lightRain',  dest: this.realWorldLPF },
            { key: 'heavyRain',  dest: this.realWorldLPF },
            { key: 'wind',       dest: this.realWorldLPF },
            { key: 'windowRain', dest: this.realBus }
          ];

          for (const def of loopDefs) {
            const gain = ctx.createGain();
            gain.gain.value = 0.0001;
            gain.connect(def.dest);

            const src = ctx.createBufferSource();
            src.buffer = this.realBuffers[def.key];
            src.loop = true;
            src.connect(gain);
            // Offset start phase slightly per stem so loops never align rhythmically
            const offset = Math.random() * Math.max(0.1, src.buffer.duration * 0.5);
            src.start(0, offset);
            this.realNodes[def.key] = { src, gain };
          }

          this.realReady = true;
          this._syncAll(0.35);
          return true;
        } catch (err) {
          console.warn('[RainSoundscape] Real audio stems unavailable, falling back to synth:', err);
          this.realLoading = null;
          return false;
        }
      })();

      return this.realLoading;
    }

    _pushSynthParams() {
      if (!this.synthReady || !this.workletNode) return;
      const moodIdx = this.mood === 'drizzle' ? 0 : this.mood === 'storm' ? 2 : 1;
      this.workletNode.port.postMessage({
        type: 'params',
        rain: this.rain,
        wind: this.wind,
        mood: moodIdx,
        indoor: this.space === 'indoor' ? 1 : 0
      });
    }

    _syncAll(timeConst) {
      if (!this.ctx || !this.masterGain) return;
      const now = this.ctx.currentTime;
      const r = this.rain;
      const w = this.wind;
      const indoor = this.space === 'indoor';
      const useReal = this.sourceMode === 'real' && this.realReady;

      // Master volume (logarithmic comfort curve, generous headroom)
      const shapedVol = Math.pow(this.volume, 1.2) * 1.45;
      const targetMaster = this.active ? Math.max(0.0001, shapedVol * this.duckFactor) : 0.0001;
      this.masterGain.gain.setTargetAtTime(targetMaster, now, timeConst);

      // Smooth A/B engine crossfade
      this.realBus.gain.setTargetAtTime(useReal ? 1.0 : 0.0001, now, 0.22);
      this.synthBus.gain.setTargetAtTime(useReal ? 0.0001 : 1.0, now, 0.22);

      // Real Engine dynamic stem mix & acoustic perspective EQ (48kHz CC0 studio masters)
      if (this.realReady) {
        // Gentle terrace rain shines in 晴雨 / low-mid rain; blends naturally into heavy downpour
        const gLight = r > 0.01 ? (0.42 + (1 - r * 0.42) * 0.62) * Math.min(1, r * 2.4) * (indoor ? 0.58 : 1.08) : 0.0001;
        // Heavy terrace downpour swells smoothly from mid to heavy rain
        const gHeavy = r > 0.10 ? Math.pow(Math.max(0, (r - 0.08) / 0.92), 1.28) * (indoor ? 0.78 : 1.18) : 0.0001;
        // Rain on window glass is focal in 窗内, nearly silent in 檐下 (standing outside under eaves)
        const gWindow = r > 0.01 ? (0.30 + Math.pow(r, 0.9) * 0.92) * (indoor ? 1.12 : 0.06) : 0.0001;
        // Clean felix.blume stereo wind scales cleanly with 风声强度
        const gWind = w > 0.01 ? Math.pow(w, 1.0) * (indoor ? 0.78 : 1.12) : 0.0001;

        this.realNodes.lightRain.gain.gain.setTargetAtTime(Math.max(0.0001, gLight), now, 0.22);
        this.realNodes.heavyRain.gain.gain.setTargetAtTime(Math.max(0.0001, gHeavy), now, 0.22);
        this.realNodes.windowRain.gain.gain.setTargetAtTime(Math.max(0.0001, gWindow), now, 0.22);
        this.realNodes.wind.gain.gain.setTargetAtTime(Math.max(0.0001, gWind), now, 0.22);

        // Authentic glass transmission (窗内: warm 2.3-3.4 kHz) vs natural outdoor eaves air (檐下: silky 9.5 kHz)
        const realWorldCut = indoor ? (2300 + r * 1100) : 9500;
        const realThCut = indoor ? 1650 : 6800;
        this.realWorldLPF.frequency.setTargetAtTime(realWorldCut, now, 0.25);
        this.realThunderLPF.frequency.setTargetAtTime(realThCut, now, 0.25);
      }

      // Synth Engine acoustic perspective EQ (warm natural outdoor air — zero 8-12 kHz TV-static hiss!)
      const synthWorldCut = indoor ? (2200 + r * 1000) : (3900 + r * 1100);
      const synthThCut = indoor ? 950 : 2200;
      this.synthWorldLPF.frequency.setTargetAtTime(synthWorldCut, now, 0.25);
      this.synthThunderLPF.frequency.setTargetAtTime(synthThCut, now, 0.25);
      this.synthWorldRev.gain.setTargetAtTime(indoor ? 0.22 : 0.44, now, 0.25);
    }

    async setEnabled(enabled) {
      if (enabled) {
        const ok = this._ensureBaseGraph();
        if (!ok) return false;
        const resumePromise = this.ctx.state === 'suspended' ? this.ctx.resume() : Promise.resolve();
        await resumePromise;
        this.active = true;

        if (this.sourceMode === 'real') {
          const realOk = await this._ensureRealLoaded();
          if (!realOk) {
            await this._ensureSynthLoaded();
          }
        } else {
          await this._ensureSynthLoaded();
        }
        this._syncAll(0.42);
        return true;
      } else {
        this.active = false;
        this._clearPendingTimers();
        if (this.ctx && this.masterGain) {
          const now = this.ctx.currentTime;
          this.masterGain.gain.cancelScheduledValues(now);
          this.masterGain.gain.setTargetAtTime(0.0001, now, 0.16);
        }
        return false;
      }
    }

    async setSourceMode(mode) {
      this.sourceMode = mode === 'synth' ? 'synth' : 'real';
      if (this.initialized) {
        if (this.sourceMode === 'real' && !this.realReady) {
          await this._ensureRealLoaded();
        } else if (this.sourceMode === 'synth' && !this.synthReady) {
          await this._ensureSynthLoaded();
        }
        this._syncAll(0.28);
      }
    }

    setParams(partial) {
      if (typeof partial.volume === 'number') this.volume = Math.max(0, Math.min(1, partial.volume));
      if (typeof partial.rain === 'number') this.rain = Math.max(0, Math.min(1, partial.rain));
      if (typeof partial.wind === 'number') this.wind = Math.max(0, Math.min(1, partial.wind));
      if (typeof partial.mood === 'string') this.mood = partial.mood;
      if (typeof partial.space === 'string') this.space = partial.space;
      if (typeof partial.source === 'string' && partial.source !== this.sourceMode) {
        this._pushSynthParams();
        this.setSourceMode(partial.source);
        return;
      }
      this._pushSynthParams();
      if (this.initialized) this._syncAll(0.16);
    }

    setDuck(duck) {
      this.duckFactor = duck;
      if (this.initialized && this.active) this._syncAll(0.16);
    }

    _clearPendingTimers() {
      for (const tid of this.pendingTimers) {
        clearTimeout(tid);
      }
      this.pendingTimers.clear();
    }

    playDistantThunder(strength, azimuth) {
      if (!this.active || !this.initialized || !this.ctx || this.ctx.state !== 'running') return;
      const pan = typeof azimuth === 'number'
        ? Math.max(-0.82, Math.min(0.82, azimuth))
        : (Math.random() * 2 - 1) * 0.65;

      if (this.sourceMode === 'real' && this.realReady) {
        // Real field-recorded rolling thunder synchronized with sky flash!
        const delayMs = Math.round((this.mood === 'storm' ? 420 : 850) + Math.random() * 550);
        const tid = setTimeout(() => {
          this.pendingTimers.delete(tid);
          if (!this.active || !this.ctx || this.ctx.state !== 'running' || this.sourceMode !== 'real') return;
          const key = (this.thunderToggle++ % 2 === 0) ? 'thunderA' : 'thunderB';
          const buf = this.realBuffers[key];
          if (!buf) return;

          const ctx = this.ctx;
          const src = ctx.createBufferSource();
          src.buffer = buf;
          // Subtle pitch variation so consecutive strikes never sound identical
          src.playbackRate.value = 0.90 + Math.random() * 0.18;

          const gain = ctx.createGain();
          const amp = (this.mood === 'storm' ? 1.15 : 0.82) * Math.min(1.25, (strength || 0.9));
          gain.gain.value = amp;

          let outNode = this.realThunderLPF;
          if (ctx.createStereoPanner) {
            const panner = ctx.createStereoPanner();
            panner.pan.value = pan * 0.72;
            panner.connect(this.realThunderLPF);
            outNode = panner;
          }
          src.connect(gain);
          gain.connect(outNode);
          src.start();
        }, delayMs);
        this.pendingTimers.add(tid);
      } else if (this.synthReady && this.workletNode) {
        const distKm = this.mood === 'storm'
          ? 1.1 + Math.random() * 1.9
          : 2.2 + Math.random() * 2.5;
        this.workletNode.port.postMessage({
          type: 'thunder',
          distanceKm: distKm,
          intensity: Math.min(1.5, (strength || 0.95) * (this.mood === 'storm' ? 1.35 : 1.05)),
          azimuth: pan
        });
      }
    }

    suspendForHidden() {
      this._clearPendingTimers();
      if (this.ctx && this.active && this.ctx.state === 'running') {
        this.ctx.suspend();
      }
    }

    resumeFromVisible() {
      if (this.ctx && this.active && this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
    }
  }

  global.RainSoundscapeEngine = RainSoundscapeEngine;
})(window);
