// Starts a race with the mouse and drives it with real key presses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { missing, openGame, sleep } from './chrome.mjs';
import { people, person } from './player.mjs';
import { S, track } from './load.mjs';

const state = () => { const r = game.race, m = r.player; return { screen: game.screen, state: r.state, time: r.time, dist: m.dist, kmh: m.vx * 3.6, lap: m.lap, place: m.place, hit: m.hit, message: document.getElementById('message').textContent }; };

// How far the same simulated person gets in a race that runs outside the browser.
function expected(seconds) {
  const r = new S.Race(track, { mode: 'race', laps: 3, level: 'medium', help: 'full', team: 'kestrel', seed: 5 }), hands = person(people.casual, 'full');
  while (r.time < seconds) r.step(hands(r.player, S.STEP));
  return r.player.dist;
}

test('driving a race with the arrow keys', { skip: missing, timeout: 60000 }, async t => {
  const p = await openGame();
  t.after(p.end);
  await p.picture('desk-menu');
  await p.click('label:has(#team-kestrel)');
  assert.equal(await p.run(() => document.getElementById('teamname').textContent), 'Kestrel');
  await p.click('label:has(#level-medium)');
  await p.click('#go');

  // The start: five lights, nobody moves, then go.
  await p.down('ArrowUp');
  await p.until(() => document.querySelectorAll('#lights i.on').length === 3);
  let s = await p.run(state);
  assert.equal(s.state, 'lights'); assert.ok(Math.abs(s.kmh) < 0.1, 'moved before the start'); assert.match(s.message, /Hold ↑/);
  await p.picture('desk-lights');
  await p.until(() => game.race.state === 'green');
  const from = s.dist;
  await sleep(4000);
  s = await p.run(state);
  assert.ok(s.kmh > 130, 'speed after four seconds: ' + s.kmh); assert.ok(s.dist - from > 70);

  // A casual player on the arrow keys, for real, for a good part of the lap.
  const hands = person(people.casual, 'full'), held = { ArrowUp: true };
  const hold = async (k, on) => { if (!!held[k] !== on) { held[k] = on; await (on ? p.down(k) : p.up(k)); } };
  const car = () => { const { brain, ...c } = game.race.player; return c; };
  let last = performance.now(), hits = 0;
  const end = last + 13000;
  while (last < end) {
    const c = await p.run(car), now = performance.now(), u = hands(c, (now - last) / 1000);
    last = now; if (c.hit > 3) hits++;
    await hold('ArrowLeft', u.key < 0); await hold('ArrowRight', u.key > 0); await hold('ArrowUp', u.throttle > 0); await hold('ArrowDown', u.brake > 0);
    await sleep(8);
  }
  s = await p.run(state);
  await p.picture('desk-driving');
  const should = expected(s.time);
  assert.ok(s.dist > should * 0.8, `got ${s.dist.toFixed(0)} m, expected about ${should.toFixed(0)} m`); assert.ok(hits < 3, hits + ' hard hits');
  assert.deepEqual(p.problems, []);
});
