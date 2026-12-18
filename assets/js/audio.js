/* ==========================================================================
   audio.js — 声
   A small generative soundscape made with WebAudio: a low droney breath,
   air through a wide band, and water-drop plucks when ink lands.
   Silent by default; only wakes on an explicit tap of the sound toggle.
   ========================================================================== */

export class InkAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.on = false;
    this._built = false;
  }

  get supported() {
    return typeof window !== 'undefined' && !!(window.AudioContext || window.webkitAudioContext);
  }

  _build() {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = 0;
    // gentle limiter-ish soft clip via low gain staging; master straight to destination
    master.connect(ctx.destination);
    this.master = master;

    // --- drone bus ---
    const bus = ctx.createGain();
    bus.gain.value = 0.55;
    bus.connect(master);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 300;
    lp.Q.value = 0.6;
    lp.connect(bus);

    const voices = [
      { f: 55.0, type: 'sine', g: 0.30 },
      { f: 82.41, type: 'sine', g: 0.16 },
      { f: 110.2, type: 'triangle', g: 0.06 },
      { f: 164.6, type: 'sine', g: 0.035 },
    ];
    for (const v of voices) {
      const o = ctx.createOscillator();
      o.type = v.type;
      o.frequency.value = v.f;
      const g = ctx.createGain();
      g.gain.value = v.g;
      o.connect(g); g.connect(lp);
      o.start();
    }

    // slow filter LFO — the drone breathes
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.055;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 150;
    lfo.connect(lfoGain); lfoGain.connect(lp.frequency);
    lfo.start();

    // --- air ---
    const len = Math.floor(ctx.sampleRate * 2.5);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02; // brown-ish
      data[i] = last * 3.2;
    }
    const air = ctx.createBufferSource();
    air.buffer = buf;
    air.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 900;
    bp.Q.value = 0.55;
    const airGain = ctx.createGain();
    airGain.gain.value = 0.05;
    air.connect(bp); bp.connect(airGain); airGain.connect(master);
    air.start();

    // slow swell on the air band
    const lfo2 = ctx.createOscillator();
    lfo2.frequency.value = 0.041;
    const lfo2Gain = ctx.createGain();
    lfo2Gain.gain.value = 260;
    lfo2.connect(lfo2Gain); lfo2Gain.connect(bp.frequency);
    lfo2.start();

    this._built = true;
  }

  async enable() {
    if (!this.supported) return false;
    if (!this._built) this._build();
    if (!this.ctx) return false;
    try { await this.ctx.resume(); } catch { /* ignore */ }
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setValueAtTime(this.master.gain.value, now);
    this.master.gain.linearRampToValueAtTime(0.62, now + 1.4);
    this.on = true;
    return true;
  }

  disable() {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setValueAtTime(this.master.gain.value, now);
    this.master.gain.linearRampToValueAtTime(0.0001, now + 0.35);
    this.on = false;
  }

  async toggle() {
    if (this.on) { this.disable(); return false; }
    return this.enable();
  }

  /** A single water-drop pluck. strength ~0.4..1.3 */
  drop(strength = 1) {
    if (!this.on || !this.ctx || !this.master) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const s = Math.max(0.05, Math.min(1.6, strength));

    // resonant pluck
    const o = ctx.createOscillator();
    o.type = 'sine';
    const f0 = 680 + Math.random() * 320;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(165 + Math.random() * 30, t + 0.20);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.13 * s, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + 0.6);

    // second, higher partial for sparkle
    const o2 = ctx.createOscillator();
    o2.type = 'sine';
    o2.frequency.setValueAtTime(f0 * 2.02, t);
    o2.frequency.exponentialRampToValueAtTime(520, t + 0.12);
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.0001, t);
    g2.gain.exponentialRampToValueAtTime(0.035 * s, t + 0.008);
    g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o2.connect(g2); g2.connect(this.master);
    o2.start(t); o2.stop(t + 0.26);

    // splash: short filtered noise
    const n = Math.floor(ctx.sampleRate * 0.28);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < n; i++) {
      const k = 1 - i / n;
      ch[i] = (Math.random() * 2 - 1) * k * k * k;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1100 + Math.random() * 900;
    f.Q.value = 1.1;
    const ng = ctx.createGain();
    ng.gain.value = 0.1 * s;
    src.connect(f); f.connect(ng); ng.connect(this.master);
    src.start(t);
  }

  /** A soft paper-wash whoosh for clearing the pool. */
  wash() {
    if (!this.on || !this.ctx || !this.master) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const n = Math.floor(ctx.sampleRate * 0.9);
    const buf = ctx.createBuffer(1, n, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const env = Math.sin(Math.PI * u) ** 2;
      ch[i] = (Math.random() * 2 - 1) * env;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(2400, t);
    f.frequency.exponentialRampToValueAtTime(320, t + 0.85);
    f.Q.value = 0.7;
    const g = ctx.createGain();
    g.gain.value = 0.09;
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t);
  }
}
