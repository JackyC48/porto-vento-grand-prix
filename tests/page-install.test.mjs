// The game as an installed app: installing it, playing without internet, getting a newer version, and the back gesture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { missing, openGame, sleep } from './chrome.mjs';

const options = { skip: missing, timeout: 60000 };
// Runs in the page: is a complete copy saved, with the 3D library and the typeface?
const saved = async () => {
  const names = await caches.keys(), kept = names.includes('porto-vento-outside') ? (await (await caches.open('porto-vento-outside')).keys()).map(r => r.url) : [];
  const versions = names.filter(n => /-\d+$/.test(n)).sort(), last = versions.length && await caches.open(versions.at(-1));
  return !!(last && await last.match(new URL('./', location)) && kept.some(u => u.includes('three')) && kept.filter(u => u.includes('.woff2')).length >= 2);
};
// Stands in for the phone's own offer to install the game.
const offer = () => { const e = new Event('beforeinstallprompt', { cancelable: true }); window.asked = 0; e.prompt = () => { asked++; }; dispatchEvent(e); return e.defaultPrevented; };
const button = () => document.getElementById('install').getBoundingClientRect().width > 0;
const drive = async p => { await p.click('#go'); await p.run(() => { const r = game.race; while (r.state === 'lights') r.step(); r.auto = true; }); await sleep(1200); return p.run(() => game.race.player.vx * 3.6); };

test('a phone can install it', options, async t => {
  const p = await openGame({ width: 800, height: 360, touch: true, regular: true });
  t.after(p.end);
  const { errors, data } = await p.say('Page.getAppManifest'), app = JSON.parse(data);
  assert.deepEqual(errors, []);
  assert.deepEqual((await p.say('Page.getInstallabilityErrors')).installabilityErrors, []);
  const wrong = await p.run(async list => {
    const out = [];
    for (const { src, sizes, type } of list) { const blob = await (await fetch(src)).blob(), b = await createImageBitmap(blob); if (`${b.width}x${b.height}` !== sizes || blob.type !== type) out.push(`${src} is ${b.width}x${b.height} ${blob.type}`); }
    return out;
  }, [...app.icons, ...app.screenshots]);
  assert.deepEqual(wrong, []);

  // Chrome offers to install the game by itself, and the button appears.
  await p.until(button, 10000); await p.picture('install-button');
  assert.equal(await p.run(offer), true); await p.click('#install');
  assert.equal(await p.run(() => asked), 1); assert.equal(await p.run(button), false);
  assert.deepEqual(p.problems, []);
});

test('no install button where it is no use', options, async t => {
  const p = await openGame();
  t.after(p.end);
  assert.equal(await p.run(button), false, 'without an offer');
  assert.equal(await p.run(offer), false); assert.equal(await p.run(button), false, 'on a computer');
});

test('an iPhone player is told how to install it', options, async t => {
  const p = await openGame({ width: 800, height: 360, touch: true, before: () => Object.defineProperty(navigator, 'standalone', { get: () => localStorage.home === 'yes' }) });
  t.after(p.end);
  const how = () => document.getElementById('install-how').getBoundingClientRect().width > 0;
  assert.equal(await p.run(button), true); assert.equal(await p.run(how), false);
  await p.click('#install'); assert.equal(await p.run(how), true); await p.picture('install-iphone');
  await p.click('#install'); assert.equal(await p.run(how), false);

  // Opened from the home screen: nothing left to install, and no step in the history for a steering thumb to swipe back to.
  await p.run(() => { localStorage.home = 'yes'; }); await p.goto(p.url); await p.ready();
  assert.equal(await p.run(button), false);
  const steps = await p.run(() => history.length); await p.click('#go');
  assert.equal(await p.run(() => game.screen), 'drive'); assert.equal(await p.run(() => history.length), steps);
  assert.deepEqual(p.problems, []);
});

test('it works without internet', options, async t => {
  const p = await openGame({ width: 800, height: 360, touch: true });
  t.after(p.end);
  await p.until(saved, 20000);
  p.site.close(); assert.equal(await p.offline(), 1, 'one background worker');
  await p.goto(p.url); await p.ready();
  assert.equal(await p.run(() => fetch('nothing-here').then(() => 'online', () => 'offline')), 'offline');
  assert.equal(await p.run(() => document.fonts.check('italic 900 40px Archivo') && [...document.fonts].some(f => f.status === 'loaded')), true, 'the typeface');
  assert.ok(await drive(p) > 30); await p.picture('install-offline');
});

test('a newer version arrives as a whole', options, async t => {
  const p = await openGame(), { edits } = p.site;
  t.after(p.end);
  const seen = () => document.title + ', ' + window.hudVersion, open = async () => { const t0 = Date.now(); await p.goto(p.url); await p.ready(); return Date.now() - t0; };
  const release = n => { edits['index.html'] = { change: s => s.replace(/<title>.*?</, `<title>Version ${n}<`) }; edits['js/hud.js'] = { change: s => s + `\nwindow.hudVersion = ${n};` }; };
  await p.until(saved, 20000);
  release(2); await open(); assert.equal(await p.run(seen), 'Version 2, 2', 'online, a new version is used straight away');

  // Slow internet: start with the saved version, and have the new one ready for the next time.
  release(3); edits['js/hud.js'].delay = 5000;
  const took = await open(); assert.equal(await p.run(seen), 'Version 2, 2', 'slow internet'); assert.ok(took < 5000, `opened after ${took} ms`);
  await sleep(3500); edits['js/hud.js'].delay = 0;
  await open(); assert.equal(await p.run(seen), 'Version 3, 3', 'the time after');

  // Half a release: one file cannot be fetched, so nothing changes.
  release(4); edits['js/sim.js'] = { fail: true };
  await open(); assert.equal(await p.run(seen), 'Version 3, 3', 'half a release');
  delete edits['js/sim.js']; await open(); assert.equal(await p.run(seen), 'Version 4, 4');
  assert.ok(await p.run(async () => (await caches.keys()).length) <= 3, 'old versions are cleared away');
});

test('the back gesture pauses the installed app', options, async t => {
  const p = await openGame({ width: 800, height: 360, touch: true, before: () => { const real = matchMedia.bind(window); window.matchMedia = q => q.includes('display-mode: fullscreen') ? { matches: true } : real(q); } });
  t.after(p.end);
  const back = async () => { await p.run(() => history.back()); await sleep(150); return p.run(() => game.screen); }, steps = () => p.run(() => history.length), before = await steps();
  assert.equal(await p.run(() => document.getElementById('b-full').hidden), true, 'already full screen');
  await p.click('#go'); assert.equal(await p.run(() => game.screen), 'drive');
  assert.equal(await back(), 'pause');
  await p.click('#p-resume'); assert.equal(await p.run(() => game.screen), 'drive');
  await p.click('#b-pause'); assert.equal(await back(), 'menu');
  await p.click('#go'); await p.click('#b-pause'); await p.click('#p-menu'); await sleep(150);
  assert.equal(await p.run(() => game.screen + ' ' + JSON.stringify(history.state)), 'menu null', 'nothing left over in the menu');
  assert.equal(await steps(), before + 1);
  assert.deepEqual(p.problems, []);
});
