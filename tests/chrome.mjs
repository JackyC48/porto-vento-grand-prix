// Runs the game in a private, headless copy of Chrome with an empty profile. Needs Chrome, but no packages.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.jpg': 'image/jpeg' };
const found = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', 'C:/Program Files/Google/Chrome/Application/chrome.exe'].find(p => p && existsSync(p));

export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const missing = !found && 'needs Google Chrome';
export const shots = process.env.SHOTS;                  // set SHOTS to a folder to keep pictures

// Open the game in a fresh browser and wait until it can be played.
export async function openGame(options = {}) {
  const site = await serve(), chrome = await launch(options.flags), end = async () => { await chrome.close(); site.close(); };
  try { return await start(options, site, chrome, end); } catch (e) { await end(); throw e; }
}

async function start(options, site, chrome, end) {
  const page = await chrome.page(options);
  if (options.before) await page.say('Page.addScriptToEvaluateOnNewDocument', { source: `(${options.before})()` });
  page.ready = () => page.until(() => window.game && game.screen === 'menu' && !document.getElementById('go').disabled, 30000);
  page.url = site.url; page.site = site;
  page.end = end;
  page.picture = async name => { if (shots) await page.shot(join(shots, name + '.jpg')); };
  await page.goto(site.url); await page.ready();
  return page;
}

// Serves the game. For a test, "edits" can change, delay or break a file: edits['js/hud.js'] = { change: text => text, delay: 500, fail: true }.
export async function serve() {
  const edits = {}, server = createServer(async (req, res) => {
    if (req.url === '/favicon.ico') { res.writeHead(204); return res.end(); }
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^[/\\]+/, '') || 'index.html';
    const edit = edits[path] || {};
    if (edit.delay) await sleep(edit.delay);
    try { if (edit.fail) throw new Error('broken for a test'); let body = await readFile(join(root, path)); if (edit.change) body = edit.change(String(body)); res.writeHead(200, { 'content-type': types[extname(path)] || 'application/octet-stream', 'cache-control': 'no-store' }); res.end(body); }
    catch { res.writeHead(404); res.end(); }
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/`, edits, close: () => { server.close(); server.closeAllConnections(); } };
}

export async function launch(flags = []) {
  if (!found) throw new Error('Chrome was not found. Set CHROME to its path.');
  const profile = await mkdtemp(join(process.env.TEST_TMP || tmpdir(), 'porto-vento-'));
  const child = spawn(found, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-component-update', '--disable-breakpad', '--mute-audio', '--window-size=1280,760', ...flags, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const address = await new Promise((ok, no) => {
    let text = '';
    child.stderr.on('data', d => { text += d; const m = /DevTools listening on (ws:\S+)/.exec(text); if (m) ok(m[1]); });
    child.on('exit', code => no(new Error(`Chrome stopped (${code})\n${text}`)));
  });
  const ws = new WebSocket(address), waiting = new Map(), listeners = [];
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = no; });
  let id = 0;
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w.no(new Error(`${w.method}: ${m.error.message}`)) : w.ok(m.result); }
    else for (const f of listeners) f(m);
  };
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => { waiting.set(++id, { ok, no, method }); ws.send(JSON.stringify({ id, method, params, sessionId })); });

  async function page({ width = 1280, height = 760, scale = 1, touch = false, dark = false, calm = false, slow = 1, regular = false } = {}) {
    const { browserContextId } = regular ? {} : await send('Target.createBrowserContext');      // otherwise like a private window
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', width, height, ...(regular ? { newWindow: true } : { browserContextId }) });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const say = (method, params) => send(method, params, sessionId), problems = [], notes = [];
    listeners.push(m => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; problems.push((d.exception && d.exception.description) || d.text); }
      if (m.method === 'Runtime.consoleAPICalled') { const t = m.params.args.map(a => a.value ?? a.description).join(' '); (m.params.type === 'error' ? problems : notes).push(`${m.params.type}: ${t}`); }
      if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') problems.push(m.params.entry.text + ' ' + (m.params.entry.url || ''));
    });
    await Promise.all([say('Page.enable'), say('Runtime.enable'), say('Log.enable')]);
    const size = (w, h, s = scale) => say('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: s, mobile: touch });
    await size(width, height);
    if (touch) { await say('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }); await say('Emulation.setEmitTouchEventsForMouse', { enabled: false }); }
    await say('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: calm ? 'reduce' : 'no-preference' }] });
    if (slow > 1) await say('Emulation.setCPUThrottlingRate', { rate: slow });
    await say('Emulation.setFocusEmulationEnabled', { enabled: true });

    const run = async (fn, ...args) => {
      const expression = typeof fn === 'string' ? fn : `(${fn})(...${JSON.stringify(args)})`;
      const r = await say('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || r.exceptionDetails.text);
      return r.result.value;
    };
    const until = async (fn, ms = 15000, ...args) => { const end = Date.now() + ms; for (;;) { const v = await run(fn, ...args); if (v) return v; if (Date.now() > end) throw new Error('Timed out: ' + fn); await sleep(40); } };
    const codes = { ' ': ['Space', 32], Enter: ['Enter', 13], Escape: ['Escape', 27], Shift: ['ShiftLeft', 16], ArrowUp: ['ArrowUp', 38], ArrowDown: ['ArrowDown', 40], ArrowLeft: ['ArrowLeft', 37], ArrowRight: ['ArrowRight', 39] };
    const key = (type, k) => { const [code, n] = codes[k] || ['Key' + k.toUpperCase(), k.toUpperCase().charCodeAt(0)]; return say('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: n, ...(type === 'keyDown' && k.length === 1 ? { text: k } : k === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) }); };
    const centre = sel => run(s => { const el = document.querySelector(s); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const b = el.getBoundingClientRect(); return b.width ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null; }, sel);
    const mouse = async (type, p) => say('Input.dispatchMouseEvent', { type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
    return {
      say, run, until, size, problems, notes,
      goto: async url => { await say('Page.navigate', { url }); await until(() => document.readyState === 'complete'); },
      down: k => key('keyDown', k), up: k => key('keyUp', k), press: async k => { await key('keyDown', k); await sleep(30); await key('keyUp', k); },
      click: async sel => { const p = await centre(sel); if (!p) throw new Error('Not visible: ' + sel); if (touch) { await say('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] }); await say('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); } else { await mouse('mouseMoved', p); await mouse('mousePressed', p); await mouse('mouseReleased', p); } },
      touches: points => say('Input.dispatchTouchEvent', { type: points.length ? 'touchStart' : 'touchEnd', touchPoints: points }), centre,
      moves: points => say('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points }),
      shot: async file => { const { data } = await say('Page.captureScreenshot', { format: file.endsWith('.jpg') ? 'jpeg' : 'png', ...(file.endsWith('.jpg') ? { quality: 88 } : {}) }); await writeFile(file, Buffer.from(data, 'base64')); return file; },
      // Cuts the page and its background worker off from the internet.
      offline: async () => {
        const workers = (await send('Target.getTargets')).targetInfos.filter(t => t.type === 'service_worker' && t.url.startsWith('http'));
        const each = [say, ...await Promise.all(workers.map(async w => { const { sessionId } = await send('Target.attachToTarget', { targetId: w.targetId, flatten: true }); return (method, params) => send(method, params, sessionId); }))];
        for (const tell of each) { await tell('Network.enable'); await tell('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); }
        return workers.length;
      },
      close: () => send('Target.closeTarget', { targetId })
    };
  }

  return { page, async close() { try { await send('Browser.close'); } catch { /* already gone */ } ws.close(); child.stderr.destroy(); if (child.exitCode === null) await new Promise(r => { const late = setTimeout(() => { child.kill(); r(); }, 3000); child.on('exit', () => { clearTimeout(late); r(); }); }); await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {}); } };
}
