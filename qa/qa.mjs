// qa.mjs — headless Chrome QA harness for 洇 YIN
// Usage: node qa/qa.mjs <url> <outDir> <scenario: desktop|mobile|reduced>
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const [url = 'http://127.0.0.1:8123/', outDir = 'qa/out', scenario = 'desktop'] = process.argv.slice(2);
const PORT = 9400 + Math.floor(Math.random() * 300);
mkdirSync(outDir, { recursive: true });

const chrome = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--no-zygote',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=/tmp/yin-qa-${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
  '--force-device-scale-factor=1', '--enable-webgl', '--ignore-gpu-blocklist',
  '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required',
  'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore'] });
const cleanup = () => { try { chrome.kill('SIGKILL'); } catch {} };
process.on('exit', cleanup);

async function waitFor(fn, timeout = 20000, gap = 120) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { const v = await fn(); if (v) return v; } catch {}
    await sleep(gap);
  }
  throw new Error('timeout');
}

const created = await waitFor(async () => {
  const r = await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' });
  return r.ok ? r.json() : null;
});

const ws = new WebSocket(created.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let id = 0;
const pending = new Map();
const errors = [];
const logs = [];
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { res, rej } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result);
  } else if (msg.method === 'Runtime.exceptionThrown') {
    errors.push('EXCEPTION: ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text));
  } else if (msg.method === 'Runtime.consoleAPICalled') {
    const text = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
    if (msg.params.type === 'error') errors.push('CONSOLE.ERROR: ' + text);
    else if (msg.params.type === 'warning') logs.push('WARN: ' + text);
  } else if (msg.method === 'Log.entryAdded') {
    const e = msg.params.entry;
    if (e.level === 'error') errors.push('LOG.ERROR: ' + e.text + ' ' + (e.url || ''));
  }
};
function send(method, params = {}) {
  const mid = ++id;
  ws.send(JSON.stringify({ id: mid, method, params }));
  return new Promise((res, rej) => pending.set(mid, { res, rej }));
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('eval error: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  const file = path.join(outDir, name + '.png');
  writeFileSync(file, Buffer.from(r.data, 'base64'));
  console.log('shot', file);
}
async function scrollTo(y) {
  await evaluate(`window.scrollTo(0, ${Math.round(y)})`);
  await sleep(520);
}
async function mouse(type, x, y, extra = {}) {
  await send('Input.dispatchMouseEvent', {
    type, x, y, button: 'left', buttons: type === 'mouseMoved' && extra.down ? 1 : (type === 'mousePressed' ? 1 : (type === 'mouseReleased' ? 0 : 0)),
    clickCount: extra.clickCount || 1, pointerType: 'mouse', ...extra,
  });
}
async function movePath(points, { down = false, steps = 1, delay = 16 } = {}) {
  for (let i = 0; i < points.length - 1; i++) {
    const [x0, y0] = points[i]; const [x1, y1] = points[i + 1];
    for (let s = 1; s <= steps; s++) {
      const x = x0 + (x1 - x0) * (s / steps);
      const y = y0 + (y1 - y0) * (s / steps);
      await mouse('mouseMoved', x, y, { down });
      await sleep(delay);
    }
  }
}

const W = scenario === 'mobile' ? 390 : 1440;
const H = scenario === 'mobile' ? 844 : 900;
const mobile = scenario === 'mobile';

await send('Page.enable');
await send('Runtime.enable');
await send('Log.enable');
await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile });
if (mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
if (scenario === 'reduced') {
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
}
await send('Page.navigate', { url });

const prefix = scenario;
await waitFor(() => evaluate(`window.__yin && window.__yin.ready === true`), 15000);
await sleep(scenario === 'reduced' ? 500 : 2600);
// remove loader residue wait
await sleep(900);

const report = { scenario, viewport: [W, H] };
report.kind = await evaluate(`JSON.stringify(window.__yin.kind)`);
report.metrics = await evaluate(`JSON.stringify({
  sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight,
  iw: innerWidth, ih: innerHeight,
  scrollW: document.body.scrollWidth,
  fallH: document.getElementById('chapter-fall').offsetHeight,
  mountH: document.getElementById('chapter-mount').offsetHeight,
  heroH: document.getElementById('top').offsetHeight,
  loader: !!document.getElementById('loader'),
})`);
console.log('metrics', report.metrics, 'kind', report.kind);

// ---- 1. hero
await shot(`${prefix}-01-hero`);

// simulate a stroke over the hero paper
if (!mobile || scenario === 'desktop') {
  await mouse('mousePressed', W * 0.30, H * 0.66);
  await movePath([[W * 0.30, H * 0.66], [W * 0.42, H * 0.55], [W * 0.55, H * 0.60], [W * 0.66, H * 0.48], [W * 0.76, H * 0.38]], { down: true, steps: 6, delay: 16 });
  await mouse('mouseReleased', W * 0.76, H * 0.38);
  await sleep(700);
  await shot(`${prefix}-02-hero-painted`);
}

// ---- 2. fall (night) at several progress points
const posOf = async (sel) => JSON.parse(await evaluate(`(() => { const el = document.querySelector('${sel}'); const r = el.getBoundingClientRect(); const top = r.top + window.scrollY; return JSON.stringify({ top, h: el.offsetHeight }); })()`));
const fall = await posOf('#chapter-fall');
const fp = (p) => fall.top + p * (fall.h - H);
await scrollTo(fp(0.06)); await shot(`${prefix}-03-fall-early`);
await scrollTo(fp(0.22)); await sleep(350); await shot(`${prefix}-04-fall-impact`);
await scrollTo(fp(0.5)); await sleep(350); await shot(`${prefix}-05-fall-mid`);
await scrollTo(fp(0.82)); await sleep(350); await shot(`${prefix}-06-fall-late`);

// ---- 3. follow pool
const follow = await posOf('#chapter-follow');
await scrollTo(follow.top);
await sleep(1200);
await shot(`${prefix}-07-pool-empty`);
// draw with mouse
if (scenario === 'desktop') {
  const cx = W * 0.5, cy = H * 0.5;
  await mouse('mousePressed', W * 0.36, H * 0.52);
  await movePath([
    [W * 0.36, H * 0.52], [W * 0.44, H * 0.44], [W * 0.52, H * 0.5], [W * 0.6, H * 0.42],
    [W * 0.66, H * 0.52], [W * 0.58, H * 0.62], [W * 0.48, H * 0.58], [W * 0.42, H * 0.68],
  ], { down: true, steps: 8, delay: 16 });
  await mouse('mouseReleased', W * 0.42, H * 0.68);
  // a second stroke in red
  await evaluate(`document.querySelector('.swatch--red').click()`);
  await mouse('mousePressed', W * 0.74, H * 0.34);
  await movePath([[W * 0.74, H * 0.34], [W * 0.7, H * 0.44], [W * 0.78, H * 0.54], [W * 0.72, H * 0.64]], { down: true, steps: 8, delay: 16 });
  await mouse('mouseReleased', W * 0.72, H * 0.64);
  await sleep(900);
  await shot(`${prefix}-08-pool-painted`);
  report.dropsAfterPaint = await evaluate(`window.__yin.drops`);
  report.dropText = await evaluate(`document.getElementById('drop-count').textContent`);
  // clear
  await evaluate(`document.getElementById('clear-pool').click()`);
  await sleep(600);
  report.dropsAfterClear = await evaluate(`window.__yin.drops`);
} else {
  // mobile: tap to drop
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: W * 0.5, y: H * 0.5 }] });
  await sleep(60);
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await sleep(700);
  await shot(`${prefix}-08-pool-tapped`);
}

// ---- 4. mount
const mount = await posOf('#chapter-mount');
const mp = (p) => mount.top + p * (mount.h - H);
await scrollTo(mp(0.12)); await shot(`${prefix}-09-mount-early`);
await scrollTo(mp(0.42)); await sleep(400); await shot(`${prefix}-10-mount-mid`);
await scrollTo(mp(0.72)); await sleep(400); await shot(`${prefix}-11-mount-late`);

// ---- 5. blank + finale
const blank = await posOf('#chapter-blank');
await scrollTo(blank.top); await sleep(600); await shot(`${prefix}-12-blank`);
await scrollTo(blank.top + H * 0.9); await sleep(600); await shot(`${prefix}-13-finale`);
await evaluate(`window.scrollTo(0, document.documentElement.scrollHeight)`);
await sleep(600);
await shot(`${prefix}-14-bottom`);
report.bottom = await evaluate(`JSON.stringify({ sw: document.documentElement.scrollWidth, iw: innerWidth })`);

// ---- console state
report.errors = errors.slice();
report.warnings = logs.slice();
report.cursorEnabled = await evaluate(`document.documentElement.classList.contains('has-cursor')`);
report.heroInkPixels = await evaluate(`(() => { const c = document.getElementById('ink'); return c.width + 'x' + c.height; })()`);
console.log(JSON.stringify(report, null, 2));

writeFileSync(path.join(outDir, `${prefix}-report.json`), JSON.stringify(report, null, 2));
ws.close();
chrome.kill('SIGKILL');
process.exit(0);
