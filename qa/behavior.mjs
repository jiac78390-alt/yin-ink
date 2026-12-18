// behavior.mjs — interaction / accessibility smoke checks for 洇 YIN
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const url = process.argv[2] || 'http://127.0.0.1:8123/';
const PORT = 9700 + Math.floor(Math.random() * 200);
const chrome = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--no-zygote',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=/tmp/yin-beh-${PORT}`,
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
  '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader',
  '--autoplay-policy=no-user-gesture-required', 'about:blank',
], { stdio: ['ignore', 'ignore', 'ignore'] });
process.on('exit', () => { try { chrome.kill('SIGKILL'); } catch {} });

const created = await (async () => {
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' }); if (r.ok) return await r.json(); } catch {}
    await sleep(100);
  }
  throw new Error('no chrome');
})();
const ws = new WebSocket(created.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0; const pending = new Map(); const errors = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result); }
  else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' '));
};
const send = (method, params = {}) => { const mid = ++id; ws.send(JSON.stringify({ id: mid, method, params })); return new Promise((res, rej) => pending.set(mid, { res, rej })); };
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};

await send('Page.enable'); await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url });
for (let i = 0; i < 150; i++) { if (await ev('window.__yin && window.__yin.ready === true')) break; await sleep(120); }
await sleep(2600);

const out = {};

// 1. tab order + focus visibility
const order = [];
for (let i = 0; i < 12; i++) {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
  await sleep(60);
  order.push(await ev(`(() => { const a = document.activeElement; if (!a || a === document.body) return 'BODY'; const cs = getComputedStyle(a); return (a.tagName + '|' + (a.getAttribute('aria-label') || a.textContent || '').trim().replace(/\\s+/g,' ').slice(0,18) + '|outline=' + cs.outlineStyle + '/' + cs.outlineWidth); })()`));
}
out.tabOrder = order;

// 2. sound toggle
out.soundBefore = await ev(`document.getElementById('sound-toggle').getAttribute('aria-pressed')`);
await ev(`document.getElementById('sound-toggle').click()`);
await sleep(700);
out.soundAfter = await ev(`JSON.stringify({ pressed: document.getElementById('sound-toggle').getAttribute('aria-pressed'), state: document.getElementById('sound-state').textContent, on: window.__yin.audioEngine.on })`);
await ev(`document.getElementById('sound-toggle').click()`);
await sleep(200);
out.soundOff = await ev(`JSON.stringify({ pressed: document.getElementById('sound-toggle').getAttribute('aria-pressed'), state: document.getElementById('sound-state').textContent, on: window.__yin.audioEngine.on })`);

// 3. scroll to pool, keyboard-select red swatch, check state
await ev(`document.getElementById('chapter-follow').scrollIntoView({ behavior: 'instant', block: 'start' })`);
await sleep(900);
await ev(`document.querySelector('.swatch--black').focus()`);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
await sleep(250);
out.radio = await ev(`JSON.stringify([...document.querySelectorAll('.swatch')].map(b => ({ ink: b.dataset.ink, checked: b.getAttribute('aria-checked'), on: b.classList.contains('is-on'), tab: b.tabIndex })))`);
out.penAfterArrow = await ev(`window.__yin.poolInk.pen`);

// 4. dblclick on pool center clears counter
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 500, y: 600, button: 'left', buttons: 1, clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 500, y: 600, button: 'left', buttons: 0, clickCount: 1 });
await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 500, y: 600, button: 'left', buttons: 1, clickCount: 2 });
await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 500, y: 600, button: 'left', buttons: 0, clickCount: 2 });
await sleep(600);
out.dropsAfterDblclick = await ev(`JSON.stringify({ drops: window.__yin.drops, text: document.getElementById('drop-count').textContent })`);

// 5. nav anchor scroll
await ev(`document.querySelector('.hud__nav a[data-nav="mount"]').click()`);
await sleep(1800);
out.anchorMount = await ev(`(() => { const r = document.getElementById('chapter-mount').getBoundingClientRect(); return JSON.stringify({ top: Math.round(r.top), scrollY: Math.round(window.scrollY) }); })()`);

// 6. replay from bottom
await ev(`window.scrollTo(0, document.documentElement.scrollHeight)`);
await sleep(500);
await ev(`document.getElementById('again').click()`);
await sleep(3200);
out.replay = await ev(`JSON.stringify({ scrollY: Math.round(window.scrollY), ready: window.__yin.ready, drops: window.__yin.drops })`);

// 7. reduced motion + role/alt audit
out.audit = await ev(`JSON.stringify({
  h1: document.querySelectorAll('h1').length,
  h2: [...document.querySelectorAll('h2')].map(h => h.textContent.trim()),
  buttons: [...document.querySelectorAll('button')].map(b => (b.getAttribute('aria-label') || b.textContent || '').trim().replace(/\\s+/g,' ').slice(0,26)),
  imgsNoAlt: [...document.querySelectorAll('img')].filter(i => !i.hasAttribute('alt')).length,
  lang: document.documentElement.lang,
  title: document.title,
})`);

out.errors = errors;
console.log(JSON.stringify(out, null, 2));
ws.close(); chrome.kill('SIGKILL'); process.exit(0);
