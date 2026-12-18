/* ==========================================================================
   mountains.js — 叁 · 成山
   Layered ink-wash mountains, a cinnabar sun, drifting mist and a few birds.
   Scroll progress p (0..1) lifts the ridges out of the paper one after another.
   ========================================================================== */

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

const PAPER = [234, 227, 211];
const INK = [23, 20, 15];
const CINNABAR = [198, 58, 43];

const LAYERS = [
  { crest: 0.34, alpha: 0.085, freq: 1.30, seed: 1.7, drift: 0.018, delay: 0.00, rough: 0.42 },
  { crest: 0.42, alpha: 0.150, freq: 1.70, seed: 3.3, drift: 0.032, delay: 0.06, rough: 0.50 },
  { crest: 0.49, alpha: 0.240, freq: 2.20, seed: 5.9, drift: 0.048, delay: 0.12, rough: 0.56 },
  { crest: 0.56, alpha: 0.380, freq: 2.75, seed: 8.4, drift: 0.066, delay: 0.18, rough: 0.62 },
  { crest: 0.64, alpha: 0.740, freq: 3.20, seed: 11.8, drift: 0.086, delay: 0.24, rough: 0.66 },
];

/** fractal ridge profile in ~[0, 1.1] */
function ridgeAt(u, seed, rough) {
  let y = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * 1.0 + seed * 1.71);
  y = Math.pow(y, 1.25);
  let amp = 0.35;
  let f = 2.0;
  for (let o = 0; o < 4; o++) {
    const s = Math.sin(
      u * Math.PI * 2 * f + seed * (2.3 + o * 1.9) +
      Math.sin(u * Math.PI * 2 * (f * 0.5) + seed) * 0.8
    );
    y += (0.5 - 0.5 * Math.abs(s)) * amp * rough * 2;
    amp *= 0.52;
    f *= 2.03;
  }
  return clamp(y, 0, 1.0);
}

export class MountainScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0; this.h = 0; this.dpr = 1;
    this.resize();
  }

  resize() {
    const c = this.canvas;
    const w = c.clientWidth || window.innerWidth;
    const h = c.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = Math.max(1, Math.round(w * dpr));
    c.height = Math.max(1, Math.round(h * dpr));
    this.w = w; this.h = h; this.dpr = dpr;
  }

  /**
   * @param {number} p 0..1 scroll progress of the chapter
   * @param {number} timeMs performance.now()
   * @param {boolean} reduced
   */
  draw(p, timeMs, reduced = false) {
    if (!this.w) this.resize();
    const { ctx, w, h, dpr } = this;
    const mobile = w < 860;
    const t = reduced ? 0 : timeMs * 0.001;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // paper
    ctx.fillStyle = `rgb(${PAPER[0]},${PAPER[1]},${PAPER[2]})`;
    ctx.fillRect(0, 0, w, h);

    // subtle paper vignette (darker toward bottom edge)
    const vg = ctx.createLinearGradient(0, 0, 0, h);
    vg.addColorStop(0, 'rgba(23,20,15,0.0)');
    vg.addColorStop(0.72, 'rgba(23,20,15,0.0)');
    vg.addColorStop(1, 'rgba(23,20,15,0.07)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, w, h);

    // gentle camera push-in while climbing
    const zoom = 1 + 0.055 * smooth(0, 1, p);
    ctx.save();
    ctx.translate(w / 2, h);
    ctx.scale(zoom, zoom);
    ctx.translate(-w / 2, -h);

    // sun
    const sunT = smooth(0.02, 0.3, p);
    if (sunT > 0.001) {
      const sx = w * (mobile ? 0.80 : 0.735);
      const sy = h * (mobile ? 0.25 : 0.30) - p * 12;
      const sr = Math.min(w, h) * (mobile ? 0.115 : 0.082);
      const halo = ctx.createRadialGradient(sx, sy, sr * 0.4, sx, sy, sr * 3.4);
      halo.addColorStop(0, `rgba(${CINNABAR[0]},${CINNABAR[1]},${CINNABAR[2]},${0.16 * sunT})`);
      halo.addColorStop(1, 'rgba(198,58,43,0)');
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(sx, sy, sr * 3.4, 0, Math.PI * 2); ctx.fill();

      ctx.fillStyle = `rgba(${CINNABAR[0]},${CINNABAR[1]},${CINNABAR[2]},${0.86 * sunT})`;
      ctx.beginPath(); ctx.arc(sx, sy, sr, 0, Math.PI * 2); ctx.fill();
    }

    // birds (a few brush strokes drifting across the sky)
    const birdT = smooth(0.16, 0.42, p);
    if (birdT > 0.01) {
      ctx.strokeStyle = `rgba(${INK[0]},${INK[1]},${INK[2]},${0.42 * birdT})`;
      ctx.lineWidth = 1.25;
      ctx.lineCap = 'round';
      for (let i = 0; i < 5; i++) {
        const speed = 0.007 + i * 0.0016;
        const bx = (((0.12 + i * 0.075 + t * speed) % 1.18) - 0.09) * w;
        const by = h * (0.215 + i * 0.018) + Math.sin(t * 0.7 + i * 1.3) * 7 - p * 14;
        const flap = Math.sin(t * 5.2 + i * 1.7) * 1.9;
        const s = 4.2 + (i % 3) * 1.1;
        ctx.beginPath();
        ctx.moveTo(bx - s, by);
        ctx.quadraticCurveTo(bx - s * 0.35, by - 2.6 + flap, bx, by);
        ctx.quadraticCurveTo(bx + s * 0.35, by - 2.6 + flap, bx + s, by);
        ctx.stroke();
      }
    }

    // mountains far → near
    const step = w > 1200 ? 7 : 5;
    for (let li = 0; li < LAYERS.length; li++) {
      const L = LAYERS[li];
      const rise = smooth(L.delay, L.delay + 0.52, p);
      if (rise <= 0.0005) continue;

      const lift = L.crest * h * rise * 0.94;
      const drift = (p - 0.5) * L.drift;
      const baseU = drift + L.seed;

      ctx.beginPath();
      ctx.moveTo(-2, h + 2);
      for (let x = -2; x <= w + step; x += step) {
        const u = x / w;
        const prof = ridgeAt(u * (mobile ? 0.78 : 1.0) + baseU, L.seed, L.rough);
        const y = h - lift * prof;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w + 2, h + 2);
      ctx.closePath();
      ctx.fillStyle = `rgba(${INK[0]},${INK[1]},${INK[2]},${L.alpha})`;
      ctx.fill();

      // ink edge — a hairline along the ridge, like a dry brush stroke
      ctx.strokeStyle = `rgba(${INK[0]},${INK[1]},${INK[2]},${Math.min(0.5, L.alpha * 0.85)})`;
      ctx.lineWidth = li === LAYERS.length - 1 ? 1.2 : 0.9;
      ctx.beginPath();
      let first = true;
      for (let x = -2; x <= w + step; x += step) {
        const u = x / w;
        const prof = ridgeAt(u * (mobile ? 0.78 : 1.0) + baseU, L.seed, L.rough);
        const y = h - lift * prof;
        if (first) { ctx.moveTo(x, y); first = false; } else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // mist rolling in front of this ridge (and behind the next nearer one)
      if (li < LAYERS.length - 1) {
        const mistT = smooth(0.18, 0.72, p);
        if (mistT > 0.01) {
          const bandH = Math.max(90, L.crest * h * 0.5);
          const bandTop = h - lift * 0.66 - bandH * 0.35 +
            Math.sin(t * 0.35 + li * 1.9) * 10;
          const mg = ctx.createLinearGradient(0, bandTop, 0, bandTop + bandH);
          mg.addColorStop(0, `rgba(${PAPER[0]},${PAPER[1]},${PAPER[2]},0)`);
          mg.addColorStop(0.45, `rgba(${PAPER[0]},${PAPER[1]},${PAPER[2]},${(0.38 - li * 0.035) * mistT})`);
          mg.addColorStop(1, `rgba(${PAPER[0]},${PAPER[1]},${PAPER[2]},0)`);
          ctx.fillStyle = mg;
          ctx.fillRect(0, bandTop, w, bandH);
        }
      }
    }

    ctx.restore();
  }
}
