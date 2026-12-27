// Uses everything around the driving: keys, pause, result, time trial, saved settings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { missing, openGame, sleep } from './chrome.mjs';

const state = () => { const r = game.race, m = r.player; return { screen: game.screen, state: r.state, time: r.time, dist: m.dist, kmh: m.vx * 3.6, lap: m.lap, place: m.place, hit: m.hit, message: document.getElementById('message').textContent }; };
const shown = id => { const e = document.getElementById(id); return !e.hidden && e.getBoundingClientRect().width > 0; };

test('keys, pause, result, time trial and saved settings', { skip: missing, timeout: 60000 }, async t => {
  const p = await openGame();
  t.after(p.end);
  await p.click('label:has(#team-kestrel)'); await p.click('#go');
  await p.run(() => { const r = game.race; while (r.time < 3) r.step({ throttle: 1 }); });
  await sleep(100);
  let s;

  // Keys for everything else.
  await p.press('c'); await sleep(80); assert.match((await p.run(state)).message, /Onboard/); await p.picture('desk-onboard');
  await p.press('c'); await p.press('c'); await sleep(80); assert.match((await p.run(state)).message, /Chase/);
  await p.press('m'); assert.equal(await p.run(() => document.getElementById('b-sound').classList.contains('off')), true); await p.press('m');
  await p.press('l'); assert.match(await p.run(() => document.getElementById('p-line').textContent), /off/); await p.press('l');
  await p.press('r'); await sleep(80); assert.match((await p.run(state)).message, /Back on track/);
  await p.press('p'); assert.equal((await p.run(state)).screen, 'pause'); await p.picture('desk-pause');
  const stopped = (await p.run(state)).time; await sleep(300); assert.equal((await p.run(state)).time, stopped, 'time ran on while paused');
  await p.press('Escape'); await sleep(200); s = await p.run(state); assert.equal(s.screen, 'drive'); assert.ok(s.time > stopped);

  // Hand over to the computer, skip to the last corner, and watch the finish in real time.
  await p.run(() => { const r = game.race, L = game.track.length; r.auto = true; while (r.player.dist < L * r.o.laps - 120) r.step(); });
  await p.until(() => game.screen === 'result', 20000);
  await sleep(300); await p.picture('desk-result');
  const table = await p.run(() => ({ title: document.getElementById('resulttitle').textContent, rows: document.querySelectorAll('#rows tr').length, me: document.querySelector('#rows tr.me').textContent, line: document.getElementById('resultline').textContent }));
  assert.match(table.title, /You finished \d+(st|nd|rd|th)/); assert.equal(table.rows, 10); assert.match(table.me, /You/); assert.match(table.line, /Best lap 1:\d\d\.\d{3}/);

  // Again, then back to the menu.
  await p.click('#r-again'); s = await p.run(state); assert.equal(s.screen, 'drive'); assert.equal(s.state, 'lights'); assert.equal(s.lap, 0);
  await p.click('#b-pause'); await p.click('#p-menu'); assert.equal(await p.run(shown, 'menu'), true);

  // Time trial: one lap sets the time, the next is against the ghost.
  await p.click('label:has(#mode-trial)');
  assert.equal(await p.run(() => document.getElementById('go').textContent), 'Start time trial'); assert.equal(await p.run(shown, 'raceonly'), false);
  await p.click('#go');
  await p.run(() => { const r = game.race; r.auto = true; while (r.player.lap < 2) r.step(); });
  await sleep(300);
  const best = await p.run(() => game.best && game.best.time);
  assert.ok(best > 60 && best < 120, 'best lap ' + best);
  await p.run(() => { const r = game.race; for (let k = 0; k < 120 * 14; k++) r.step(k > 700 && k < 760 ? { brake: 1 } : undefined); });
  await sleep(500); await p.picture('desk-trial');
  assert.equal(await p.run(shown, 'delta'), true, 'gap to the best lap');

  // Settings and the best lap are still there after a reload.
  await p.goto(p.url); await p.ready();
  assert.equal(await p.run(() => new FormData(document.getElementById('setup')).get('mode')), 'trial');
  assert.equal(await p.run(() => document.getElementById('teamname').textContent), 'Kestrel');
  assert.equal(await p.run(() => game.best.time), best);
  assert.deepEqual(p.problems, []);
});
