// Plays the real page with two thumbs on a phone-sized touch screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { missing, openGame, sleep } from './chrome.mjs';

const shapes = [['portrait', 390, 780], ['landscape', 780, 360]];
test('touch controls', { skip: missing, timeout: 60000, concurrency: true }, t => Promise.all(shapes.map(shape => t.test(shape[0], t => play(t, ...shape)))));

async function play(t, name, width, height) {
  const p = await openGame({ width, height, scale: 2, touch: true });
  t.after(p.end);
  await p.picture(`phone-${name}-menu`);
  assert.equal(await p.run(() => document.documentElement.classList.contains('istouch')), true);
  await p.click('#go');
  await sleep(200);
  assert.equal(await p.run(() => document.getElementById('touch').hidden), false);
  const go = await p.centre('#t-gas'), brake = await p.centre('#t-brake'), boost = await p.centre('#t-boost'), pad = await p.centre('#t-steer');
  await p.run(() => { const r = game.race; while (r.state === 'lights') r.step(); });
  await p.touches([{ ...go, id: 1 }]);
  await sleep(2500);
  let s = await p.run(() => { const m = game.race.player; return { kmh: m.vx * 3.6, gas: m.throttle, psi: m.psi }; });
  assert.ok(s.kmh > 75, 'speed with Go held: ' + s.kmh);
  await p.picture(`phone-${name}-drive`);

  // Second thumb: slide right to turn right.
  await p.touches([{ ...go, id: 1 }, { ...pad, id: 2 }]);
  for (let i = 1; i <= 6; i++) { await p.moves([{ ...go, id: 1 }, { x: pad.x + i * 9, y: pad.y, id: 2 }]); await sleep(16); }
  await sleep(260);
  const turned = await p.run(() => ({ psi: game.race.player.psi, steer: game.race.player.steer, knob: document.querySelector('#t-steer i').getBoundingClientRect().x }));
  assert.ok(turned.steer > 0.005, 'steering angle ' + turned.steer); assert.ok(Math.sin(turned.psi - s.psi) > 0.002, 'did not turn right');

  // Slide from Go to Boost without lifting, then to the brake.
  await p.moves([{ ...boost, id: 1 }, { ...pad, id: 2 }]); await sleep(120);
  s = await p.run(() => ({ boosting: game.race.player.boosting, gas: game.race.player.throttle })); assert.ok(s.boosting && s.gas > 0, 'boost');
  await p.moves([{ ...brake, id: 1 }, { ...pad, id: 2 }]); await sleep(150);
  s = await p.run(() => ({ brake: game.race.player.brake, gas: game.race.player.throttle })); assert.ok(s.brake > 0.5 && s.gas === 0, 'brake');
  await p.touches([]); await sleep(120);
  assert.equal(await p.run(() => game.race.player.throttle), 0);
  await p.click('#b-pause'); assert.equal(await p.run(() => game.screen), 'pause'); await p.picture(`phone-${name}-pause`);
  await p.click('#p-resume'); assert.equal(await p.run(() => game.screen), 'drive');
  await p.run(() => { const r = game.race; r.auto = true; while (r.player.dist < game.track.length * r.o.laps - 200) r.step(); });
  await p.until(() => game.screen === 'result', 20000); await sleep(300); await p.picture(`phone-${name}-result`);
  assert.deepEqual(p.problems, []);
}
