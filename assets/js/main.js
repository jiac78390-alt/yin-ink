/* ==========================================================================
   main.js — 洇 YIN
   Orchestrates: loader, scroll choreography, WebGL ink pools, ripple + mountain
   scenes, sound toggle, custom cursor and the "再落一滴" replay.
   ========================================================================== */

import { createInk } from './fluid.js';
import { RippleScene } from './ripple.js';
import { MountainScene } from './mountains.js';
import { InkAudio } from './audio.js';

const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

const rmq = window.matchMedia('(prefers-reduced-motion: reduce)');
let reduced = rmq.matches;
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

const dom = {
  loader: $('#loader'),
  loaderNum: $('#loader-num'),
  loaderBar: $('#loader-bar'),
  hud: $('#hud'),
  progressBar: $('#progress-bar'),
  hero: $('#top'),
  heroPin: $('.hero__pin'),
  heroTitle: $('#hero-title'),
  heroFade: [$('#hero-title'), $('.hero__sub'), $('#hero-hint'), $('.hero__cue'), $('.eyebrow')],
  ink: $('#ink'),
  fall: $('#chapter-fall'),
  fallLines: $$('.fall__line'),
  ripple: $('#ripple'),
  follow: $('#chapter-follow'),
  pool: $('#pool'),
  dropCount: $('#drop-count'),
  swatches: $$('.swatch'),
  clearBtn: $('#clear-pool'),
  mount: $('#chapter-mount'),
  mountains: $('#mountains'),
  mountLines: $$('.mount__line'),
  blank: $('#chapter-blank'),
  blankTrack: $('#blank-track'),
  again: $('#again'),
  soundToggle: $('#sound-toggle'),
  soundState: $('#sound-state'),
  cursor: $('#cursor'),
  cursorRing: $('.cursor__ring'),
  cursorDot: $('.cursor__dot'),
};

/* --------------------------------------------------------------------------
   ink instances & scenes
   -------------------------------------------------------------------------- */
const heroInk = createInk(dom.ink, {
  ambient: !reduced,
  dyeRes: 660,
  densityDissipation: 0.72,
  velocityDissipation: 0.22,
  exposure: 2.5,
  ambientMin: 2.4,
  ambientMax: 4.8,
});
const poolInk = createInk(dom.pool, {
  ambient: false,
  dyeRes: 720,
  densityDissipation: 0.46,
  velocityDissipation: 0.2,
  exposure: 2.95,
  moveDye: 0.115,
  dropDye: 0.92,
});
const ripple = new RippleScene(dom.ripple);
const mountains = new MountainScene(dom.mountains);
const audioEngine = new InkAudio();

if (dom.soundToggle && !audioEngine.supported) {
  dom.soundToggle.disabled = true;
  dom.soundToggle.setAttribute('aria-label', '此浏览器不支持环境声');
}

/* --------------------------------------------------------------------------
   small helpers
   -------------------------------------------------------------------------- */
function inView(el) {
  const r = el.getBoundingClientRect();
  return r.bottom > 0 && r.top < window.innerHeight;
}
function pinProgress(el) {
  const r = el.getBoundingClientRect();
  const total = el.offsetHeight - window.innerHeight;
  if (total <= 0) return 0;
  return clamp(-r.top / total, 0, 1);
}
function rectHas(r, x, y) {
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

/* --------------------------------------------------------------------------
   loader · 研墨 000 → 100
   -------------------------------------------------------------------------- */
document.documentElement.style.overflow = 'hidden';
if (!location.hash) window.scrollTo(0, 0);

let ready = false;
const loadStart = performance.now();
const MIN_LOAD = reduced ? 240 : 1650;
let fontsReady = false;
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(() => {
    fontsReady = true;
    measureTrack();
  }).catch(() => { fontsReady = true; });
} else {
  fontsReady = true;
}

function finishLoad() {
  if (ready) return;
  ready = true;
  dom.loaderNum.textContent = '100';
  dom.loaderBar.style.transform = 'scaleX(1)';
  document.documentElement.style.overflow = '';
  window.setTimeout(() => {
    dom.loader.classList.add('is-done');
    document.body.classList.remove('is-loading');
    document.body.classList.add('is-ready');
    window.setTimeout(() => dom.loader.remove(), 1500);
  }, 140);
  seedHero();
}

function loaderTick(now) {
  if (ready) return;
  const raw = clamp((now - loadStart) / MIN_LOAD, 0, 1);
  const e = easeOutCubic(raw);
  dom.loaderNum.textContent = String(Math.min(99, Math.floor(e * 100))).padStart(3, '0');
  dom.loaderBar.style.transform = `scaleX(${(e * 0.985).toFixed(3)})`;
  if (raw >= 1 && fontsReady) { finishLoad(); return; }
  requestAnimationFrame(loaderTick);
}
requestAnimationFrame(loaderTick);

function seedHero() {
  if (reduced) {
    heroInk.burst(0.66, 0.46, { amount: 0.46, radius: 0.004, swirl: 70 });
    return;
  }
  heroInk.burst(0.68, 0.44, { amount: 0.62, radius: 0.0042, swirl: 170 });
  window.setTimeout(() => heroInk.burst(0.30, 0.64, { amount: 0.42, radius: 0.0036, swirl: 140 }), 560);
  window.setTimeout(() => heroInk.burst(0.80, 0.66, { amount: 0.34, radius: 0.0032, swirl: 120 }), 1220);
}

/* --------------------------------------------------------------------------
   interactive ink — hero (pointer anywhere on the hero paper)
   -------------------------------------------------------------------------- */
let heroDown = false;

function heroUV(e) {
  const r = dom.heroPin.getBoundingClientRect();
  if (!rectHas(r, e.clientX, e.clientY)) return null;
  return { nx: (e.clientX - r.left) / r.width, ny: (e.clientY - r.top) / r.height };
}

window.addEventListener('pointermove', (e) => {
  // custom cursor dot — zero-latency
  if (cursorActive) {
    mouseX = e.clientX; mouseY = e.clientY;
    dom.cursorDot.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0)`;
  }
  if (!ready) return;
  if (e.target && e.target.closest && e.target.closest('.hud, .pool__controls')) return;
  const uv = heroUV(e);
  if (uv) heroInk.move(uv.nx, uv.ny);
}, { passive: true });

window.addEventListener('pointerdown', (e) => {
  if (!ready) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  if (e.target && e.target.closest && e.target.closest('a, button, .pool__controls')) return;
  const uv = heroUV(e);
  if (uv) {
    heroDown = true;
    heroInk.down(uv.nx, uv.ny);
    audioEngine.drop(0.55);
  }
}, { passive: true });

window.addEventListener('pointerup', () => {
  if (heroDown) { heroDown = false; heroInk.up(); }
}, { passive: true });
window.addEventListener('pointercancel', () => {
  if (heroDown) { heroDown = false; heroInk.up(); }
}, { passive: true });

/* --------------------------------------------------------------------------
   interactive ink — pool (pointer events on the canvas only)
   -------------------------------------------------------------------------- */
let drops = 0;
function renderDrops() {
  dom.dropCount.textContent = String(Math.min(999, drops)).padStart(3, '0');
}

function poolUV(e) {
  const r = dom.pool.getBoundingClientRect();
  return {
    nx: clamp((e.clientX - r.left) / r.width, 0, 1),
    ny: clamp((e.clientY - r.top) / r.height, 0, 1),
  };
}

dom.pool.addEventListener('pointerdown', (e) => {
  if (!ready) return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  try { dom.pool.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  const uv = poolUV(e);
  poolInk.down(uv.nx, uv.ny);
  drops += 1;
  renderDrops();
  audioEngine.drop(0.95);
});

dom.pool.addEventListener('pointermove', (e) => {
  if (!ready) return;
  const uv = poolUV(e);
  poolInk.move(uv.nx, uv.ny);
}, { passive: true });

function endPool() {
  poolInk.up();
}
dom.pool.addEventListener('pointerup', endPool);
dom.pool.addEventListener('pointercancel', endPool);
dom.pool.addEventListener('pointerleave', (e) => {
  if (e.pointerType !== 'touch') poolInk.up();
});

let poolSeeded = false;
dom.pool.addEventListener('dblclick', () => washPool(true));

dom.clearBtn.addEventListener('click', () => washPool(true));

function washPool(seed = true) {
  poolInk.clear();
  drops = 0;
  renderDrops();
  audioEngine.wash();
  if (seed) {
    window.setTimeout(() => {
      if (!inView(dom.follow)) return;
      poolInk.burst(0.64, 0.52, { amount: 0.44, radius: 0.004, swirl: 150 });
    }, 280);
  }
}

function selectInk(btn) {
  dom.swatches.forEach((b) => {
    const on = b === btn;
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-checked', on ? 'true' : 'false');
    b.tabIndex = on ? 0 : -1;
  });
  poolInk.setPen(btn.dataset.ink);
  audioEngine.drop(0.4);
}

dom.swatches.forEach((btn, i) => {
  btn.addEventListener('click', () => selectInk(btn));
  btn.addEventListener('keydown', (e) => {
    if (['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault();
      const next = dom.swatches[(i + 1) % dom.swatches.length];
      selectInk(next);
      next.focus();
    }
  });
});

/* --------------------------------------------------------------------------
   sound toggle
   -------------------------------------------------------------------------- */
dom.soundToggle.addEventListener('click', async () => {
  const on = await audioEngine.toggle();
  dom.soundToggle.setAttribute('aria-pressed', on ? 'true' : 'false');
  dom.soundState.textContent = on ? '开' : '关';
  if (on) audioEngine.drop(0.6);
});

/* --------------------------------------------------------------------------
   replay · 再落一滴
   -------------------------------------------------------------------------- */
let replayPending = false;
dom.again.addEventListener('click', () => {
  audioEngine.drop(1.1);
  replayPending = true;
  window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
});

/* --------------------------------------------------------------------------
   custom cursor (pointer:fine only)
   -------------------------------------------------------------------------- */
const cursorActive = finePointer && !reduced;
let mouseX = window.innerWidth / 2;
let mouseY = window.innerHeight / 2;
let ringX = mouseX, ringY = mouseY;

let cursorLive = false;
if (cursorActive) {
  document.addEventListener('pointermove', () => {
    if (cursorLive) return;
    cursorLive = true;
    document.documentElement.classList.add('has-cursor', 'cursor-live');
  }, { passive: true, once: true });
  document.addEventListener('pointerover', (e) => {
    const hot = e.target && e.target.closest && e.target.closest('a, button, .swatch');
    dom.cursor.classList.toggle('is-hover', !!hot);
  });
}

/* --------------------------------------------------------------------------
   blank marquee width
   -------------------------------------------------------------------------- */
let trackUnit = 1;
function measureTrack() {
  const w = dom.blankTrack.scrollWidth / 3;
  if (w > 0) trackUnit = w;
}
window.addEventListener('load', measureTrack);

/* --------------------------------------------------------------------------
   resize
   -------------------------------------------------------------------------- */
let resizeTimer = 0;
function onResize() {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    heroInk.resize();
    poolInk.resize();
    ripple.resize();
    mountains.resize();
    measureTrack();
  }, 120);
}
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', onResize);

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { heroInk.stop(); poolInk.stop(); }
});

rmq.addEventListener?.('change', (e) => {
  reduced = e.matches;
  heroInk.opts.ambient = !reduced;
});

/* --------------------------------------------------------------------------
   the single rAF pipeline
   -------------------------------------------------------------------------- */
function frame(now) {
  requestAnimationFrame(frame);

  const vh = window.innerHeight;
  const scrollY = window.scrollY || document.documentElement.scrollTop || 0;

  // ---- global progress
  const doc = document.documentElement;
  const max = doc.scrollHeight - vh;
  const gp = max > 0 ? clamp(scrollY / max, 0, 1) : 0;
  dom.progressBar.style.transform = `scaleX(${gp.toFixed(4)})`;

  // ---- visibility of stages
  const heroIn = inView(dom.hero);
  const fallIn = inView(dom.fall);
  const followIn = inView(dom.follow);
  const mountIn = inView(dom.mount);
  const blankIn = inView(dom.blank);

  // ---- ink runtimes only while visible
  if (ready) {
    if (heroIn && !heroInk.running) { heroInk.resize(); heroInk.start(); }
    else if (!heroIn && heroInk.running) heroInk.stop();

    if (followIn && !poolInk.running) { poolInk.resize(); poolInk.start(); }
    else if (!followIn && poolInk.running) poolInk.stop();
  }

  // ---- HERO scroll fade
  const hp = pinProgress(dom.hero);
  if (!reduced) {
    dom.heroTitle.style.transform =
      `translate3d(0, ${(-hp * 15).toFixed(2)}vh, 0) scale(${(1 - hp * 0.06).toFixed(4)})`;
    const fade = clamp(1 - hp * 1.75, 0, 1).toFixed(3);
    for (const el of dom.heroFade) el.style.opacity = fade;
  } else {
    dom.heroTitle.style.transform = '';
    for (const el of dom.heroFade) el.style.opacity = '';
  }

  // ---- 壹 · 落墨
  if (fallIn) {
    const fp = pinProgress(dom.fall);
    ripple.draw(fp, now, reduced);
    dom.fallLines.forEach((el, i) => {
      const t0 = [0.12, 0.3, 0.52][i];
      const k = reduced ? 1 : smooth(t0, t0 + 0.11, fp);
      el.style.opacity = k.toFixed(3);
      el.style.transform = `translateY(${((1 - k) * 0.32).toFixed(3)}em)`;
      el.style.filter = `blur(${((1 - k) * 5).toFixed(2)}px)`;
    });
  }

  // ---- 贰 · 随形 — first-arrival welcome bloom
  if (followIn && ready && !poolSeeded) {
    poolSeeded = true;
    window.setTimeout(() => {
      poolInk.burst(0.67, 0.5, { amount: 0.5, radius: 0.0042, swirl: 150 });
      window.setTimeout(() => poolInk.burst(0.44, 0.62, { amount: 0.3, radius: 0.0034, swirl: 110 }), 620);
    }, 320);
  }

  // ---- 叁 · 成山
  if (mountIn) {
    const mp = pinProgress(dom.mount);
    mountains.draw(mp, now, reduced);
    dom.mountLines.forEach((el, i) => {
      const t0 = [0.4, 0.56][i];
      const k = reduced ? 1 : smooth(t0, t0 + 0.12, mp);
      el.style.opacity = k.toFixed(3);
      el.style.transform = `translateY(${((1 - k) * 0.4).toFixed(3)}em)`;
    });
  }

  // ---- 肆 · 留白 marquee drift
  if (blankIn) {
    const off = -((scrollY * 0.42) % trackUnit);
    dom.blankTrack.style.transform = `translate3d(${off.toFixed(2)}px, 0, 0)`;
  }

  // ---- HUD theme over the night chapter
  const fr = dom.fall.getBoundingClientRect();
  dom.hud.classList.toggle('is-night', fr.top <= 44 && fr.bottom > 44);

  // ---- replay: once the page has returned to the top, drop again
  if (replayPending && scrollY < 4) {
    replayPending = false;
    window.setTimeout(() => {
      heroInk.clear();
      poolInk.clear();
      drops = 0; renderDrops();
      poolSeeded = true;
      seedHero();
    }, 200);
  }

  // ---- cursor ring lag
  if (cursorActive) {
    ringX += (mouseX - ringX) * 0.18;
    ringY += (mouseY - ringY) * 0.18;
    dom.cursorRing.style.transform = `translate3d(${ringX.toFixed(1)}px, ${ringY.toFixed(1)}px, 0)`;
  }
}
requestAnimationFrame(frame);

// mark boot for QA
window.__yin = {
  get kind() { return { hero: heroInk.kind, pool: poolInk.kind }; },
  get ready() { return ready; },
  get drops() { return drops; },
  heroInk, poolInk, ripple, mountains, audioEngine,
};
