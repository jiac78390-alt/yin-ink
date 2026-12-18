/* ==========================================================================
   ripple.js — 壹 · 落墨
   A drop falls through the dark, hits the water at 20% of the chapter,
   and the ripples answer. Entirely scrubbed by scroll progress p (0..1).
   ========================================================================== */

function mulberry32(seed) {
  let a = seed;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const lerp = (a, b, t) => a + (b - a) * t;

export class RippleScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 0; this.h = 0; this.dpr = 1;
    this.dust = [];
    this.resize();

    // deterministic dust
    const rnd = mulberry32(20261118);
    for (let i = 0; i < 34; i++) {
      this.dust.push({
        x: rnd(),
        y: rnd(),
        s: 0.35 + rnd() * 0.9,
        r: 0.5 + rnd() * 1.1,
        ph: rnd() * Math.PI * 2,
        a: 0.03 + rnd() * 0.08,
      });
    }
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
   * @param {number} p chapter progress 0..1
   * @param {number} timeMs performance.now()
   * @param {boolean} reduced respect prefers-reduced-motion
   */
  draw(p, timeMs, reduced = false) {
    if (!this.w) this.resize();
    const { ctx, w, h, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const mobile = w < 860;
    const cx = mobile ? w * 0.5 : w * 0.665;
    const cy = mobile ? h * 0.34 : h * 0.53;
    const minDim = Math.min(w, h);
    const t = reduced ? 0 : timeMs * 0.001;

    // warm breath behind the impact point
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) * 0.6);
    glow.addColorStop(0, 'rgba(198,58,43,0.105)');
    glow.addColorStop(0.35, 'rgba(198,58,43,0.04)');
    glow.addColorStop(1, 'rgba(198,58,43,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);

    // water line
    const hg = ctx.createLinearGradient(0, 0, w, 0);
    hg.addColorStop(0, 'rgba(236,229,214,0)');
    hg.addColorStop(0.5, 'rgba(236,229,214,0.11)');
    hg.addColorStop(1, 'rgba(236,229,214,0)');
    ctx.strokeStyle = hg;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w * 0.05, cy + 0.5);
    ctx.lineTo(w * 0.95, cy + 0.5);
    ctx.stroke();

    // floating dust
    for (const d of this.dust) {
      const yy = (((d.y - t * 0.0045 * d.s) % 1) + 1) % 1;
      const xx = d.x + Math.sin(t * 0.25 + d.ph) * 0.008;
      const alpha = d.a * (0.6 + 0.4 * Math.sin(t * 0.8 + d.ph));
      ctx.fillStyle = `rgba(236,229,214,${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(xx * w, yy * h, d.r, 0, Math.PI * 2);
      ctx.fill();
    }

    const IMPACT = 0.2;

    // the falling drop
    if (p < IMPACT + 0.025) {
      const u = clamp(p / IMPACT, 0, 1);
      const dropY = lerp(-40, cy, u * u);
      const trailLen = 95;
      const tg = ctx.createLinearGradient(0, Math.max(0, dropY - trailLen), 0, dropY);
      tg.addColorStop(0, 'rgba(236,229,214,0)');
      tg.addColorStop(0.75, 'rgba(236,229,214,0.5)');
      tg.addColorStop(1, 'rgba(240,233,219,0.92)');
      ctx.strokeStyle = tg;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(cx, Math.max(-10, dropY - trailLen));
      ctx.lineTo(cx, dropY);
      ctx.stroke();

      const rg = ctx.createRadialGradient(cx, dropY, 0, cx, dropY, 20);
      rg.addColorStop(0, 'rgba(236,229,214,0.4)');
      rg.addColorStop(1, 'rgba(236,229,214,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(cx - 20, dropY - 20, 40, 40);

      ctx.fillStyle = 'rgba(244,238,226,0.96)';
      ctx.beginPath();
      ctx.arc(cx, dropY, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // ripples after impact
    if (p >= IMPACT) {
      const q = clamp((p - IMPACT) / (1 - IMPACT), 0, 1);
      const rings = 9;

      // impact flash
      const flash = clamp(1 - q * 5.2, 0, 1);
      if (flash > 0) {
        const fr = 26 + (1 - flash) * 90;
        const fg = ctx.createRadialGradient(cx, cy, 0, cx, cy, fr * 2.2);
        fg.addColorStop(0, `rgba(244,238,226,${(0.5 * flash).toFixed(3)})`);
        fg.addColorStop(1, 'rgba(244,238,226,0)');
        ctx.fillStyle = fg;
        ctx.beginPath();
        ctx.ellipse(cx, cy, fr * 2.2, fr * 0.7, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      for (let i = 0; i < rings; i++) {
        const phase = q * 1.5 - i * 0.105;
        if (phase <= 0 || phase >= 1) continue;
        const e = 1 - Math.pow(1 - phase, 2.3);
        const r = minDim * 0.46 * e * (0.24 + i * 0.09) + 8;
        const alpha = Math.pow(1 - phase, 1.5) * (0.78 - i * 0.04);
        if (alpha <= 0.004) continue;
        ctx.strokeStyle = `rgba(236,229,214,${alpha.toFixed(3)})`;
        ctx.lineWidth = Math.max(0.6, 1.2 - i * 0.05);
        ctx.beginPath();
        ctx.ellipse(cx, cy, r, r * 0.3, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // calm core — a small bright ellipse that slowly dissolves
      const core = clamp(1 - q * 2.6, 0, 1);
      if (core > 0) {
        ctx.strokeStyle = `rgba(236,229,214,${(0.5 * core).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(cx, cy, 14 + q * 120, (14 + q * 120) * 0.3, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
  }
}
