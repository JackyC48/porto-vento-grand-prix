// Looks at every screen of the game in many window sizes: nothing cut off, overlapping, too small to read or to press.
import test from 'node:test';
import assert from 'node:assert/strict';
import { missing, openGame, sleep } from './chrome.mjs';

const sizes = { mouse: [[1920, 1080], [1280, 760], [1024, 640], [860, 700], [720, 720], [560, 800], [400, 760], [600, 500]], touch: [[1024, 768], [820, 1180], [780, 360], [667, 330], [740, 300], [568, 320], [430, 850], [390, 664], [360, 640]] };

// Runs in the page.
function inspect(ids, width, height, touch) {
  const problems = [], box = e => e.getBoundingClientRect(), visible = e => { const b = box(e); return b.width > 0 && b.height > 0 && getComputedStyle(e).visibility !== 'hidden' && +getComputedStyle(e).opacity > 0.05; };
  if (document.documentElement.scrollWidth > width) problems.push('page is wider than the window');
  const panels = ids.map(id => document.getElementById(id)).filter(visible);
  for (const e of panels) { const b = box(e); if (b.left < -0.5 || b.right > width + 0.5 || b.top < -0.5 || b.bottom > height + 0.5) problems.push(`#${e.id} sticks out: ${[b.left, b.top, b.right, b.bottom].map(Math.round)}`); }
  panels.forEach((a, i) => panels.slice(i + 1).forEach(c => { const p = box(a), q = box(c), x = Math.min(p.right, q.right) - Math.max(p.left, q.left), y = Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top); if (x > 1 && y > 1) problems.push(`#${a.id} covers #${c.id} by ${Math.round(x)}x${Math.round(y)}`); }));
  for (const e of document.querySelectorAll('body *')) {
    if (!visible(e) || !e.checkVisibility()) continue;
    const text = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (text && parseFloat(getComputedStyle(e).fontSize) < 13) problems.push(`small text: ${e.textContent.trim().slice(0, 20)}`);
    if (text && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' && e.clientWidth) problems.push(`text too wide: ${e.id || e.textContent.trim().slice(0, 20)}`);
    if (touch && e.tagName === 'BUTTON') { const b = box(e); if (b.width < 44 || b.height < 44) problems.push(`small button: ${e.id} ${Math.round(b.width)}x${Math.round(b.height)}`); }
  }
  return problems;
}
const hud = ['tower', 'spot', 'times', 'map', 'dash', 'tools', 'lights', 'message', 't-steer', 't-pedals'];

test('layouts', { skip: missing, timeout: 60000, concurrency: true }, t => Promise.all(Object.keys(sizes).map(kind => t.test(kind, t => check(t, kind)))));

async function check(t, kind) {
  const p = await openGame({ touch: kind === 'touch' }), found = [];
  t.after(p.end);
  const look = async (screen, ids, w, h) => { for (const q of await p.run(inspect, ids, w, h, kind === 'touch')) found.push(`${screen} ${w}x${h}: ${q}`); await p.picture(`layout-${kind}-${w}x${h}-${screen}`); };
  for (const [w, h] of sizes[kind]) {
    await p.size(w, h); await sleep(120);
    // These two buttons only appear on the published pages, one on each, so show them here.
    await p.run(() => { document.querySelector('claude-share').hidden = document.getElementById('install').hidden = false; });
    await look('menu', [], w, h);
    const covered = await p.run(() => ['share', 'install'].flatMap(id => {
      const s = document.getElementById(id).getBoundingClientRect(), text = document.createRange();
      return ['h1', '#setup', '#keys'].filter(q => { const e = document.querySelector(q); text.selectNodeContents(e); const b = q === 'h1' ? text.getBoundingClientRect() : e.getBoundingClientRect(); return Math.min(s.right, b.right) - Math.max(s.left, b.left) > 1 && Math.min(s.bottom, b.bottom) - Math.max(s.top, b.top) > 1; }).map(q => `#${id} covers ${q}`);
    }));
    for (const q of covered) found.push(`menu ${w}x${h}: ${q}`);
    await p.run(() => { document.getElementById('install-how').hidden = false; });
    await look('install', ['install', 'install-how'], w, h);
    await p.run(() => { document.getElementById('install-how').hidden = true; });
    const go = await p.run(() => { const b = document.getElementById('go').getBoundingClientRect(); return b.bottom <= innerHeight && b.top >= 0; });
    if (!go) found.push(`menu ${w}x${h}: the start button is out of sight`);
    await p.run(() => { game.start({ mode: 'race', team: 'halden', level: 'hard', laps: 10, help: 'full' }); for (let k = 0; k < 480; k++) game.race.step(); });
    await sleep(330); await look('lights', hud, w, h);
    await p.run(() => { const r = game.race; r.auto = true; while (r.player.dist < 4700) r.step(); });
    await sleep(120); await look('race', hud, w, h);
    await p.run(() => game.command('pause')); await sleep(40); await look('pause', ['pause'], w, h);
    await p.run(() => { game.command('pause'); const r = game.race; r.o.laps = 2; while (r.finishers < 10) r.step(); });
    await p.run(() => { for (let i = 0; i < 60 && game.screen !== 'result'; i++) game.tick(0.1); }); await sleep(40); await look('result', ['result'], w, h);
    await p.run(() => { document.getElementById('r-menu').click(); });
  }
  assert.equal(found.join('\n'), ''); assert.deepEqual(p.problems, []);
}

// A race only sometimes gets this far down the field and this far in laps, so the longest text is filled in here.
test('the longest place and lap count fit on phones', { skip: missing, timeout: 60000 }, async t => {
  const p = await openGame({ touch: true }), found = [];
  t.after(p.end);
  await p.run(() => game.start({ mode: 'race', team: 'solaro', level: 'easy', laps: 10, help: 'full' }));
  for (const [w, h] of [[320, 560], [360, 640], [375, 667], [390, 844], [412, 860], [430, 930], [480, 800], [568, 320], [667, 375], [844, 390]]) {
    await p.size(w, h); await sleep(120);
    const covered = await p.run(() => {
      const box = id => document.getElementById(id).getBoundingClientRect();
      document.getElementById('place').textContent = 'P10'; document.getElementById('lapsmall').textContent = 'Lap 10/10';
      const s = box('spot');
      return ['tools', 'map', 'lights', 'times'].filter(id => { const b = box(id); return b.width && Math.min(s.right, b.right) - Math.max(s.left, b.left) > 1 && Math.min(s.bottom, b.bottom) - Math.max(s.top, b.top) > 1; });
    });
    for (const id of covered) found.push(`${w}x${h}: the place covers #${id}`);
    await p.picture(`longest-${w}x${h}`);
  }
  assert.equal(found.join('\n'), '');
});
