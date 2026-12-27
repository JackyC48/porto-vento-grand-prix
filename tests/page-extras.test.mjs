// A gamepad, and an update of the page while someone is racing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { missing, openGame, sleep } from './chrome.mjs';

test('a gamepad drives the car', { skip: missing, timeout: 60000 }, async t => {
  const p = await openGame({ before: () => {
    const pad = window.pad = { connected: true, axes: [0, 0], buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })) };
    navigator.getGamepads = () => [null, pad];
  } });
  t.after(p.end);
  await p.click('#go');
  await p.run(() => { const r = game.race; while (r.state === 'lights') r.step(); pad.buttons[7].value = 0.8; });
  await sleep(1500);
  let s = await p.run(() => ({ gas: game.race.player.throttle, kmh: game.race.player.vx * 3.6 }));
  assert.ok(Math.abs(s.gas - 0.8) < 0.01 && s.kmh > 30, JSON.stringify(s));
  await p.run(() => { pad.axes[0] = -0.7; pad.buttons[0].value = 1; }); await sleep(200);
  s = await p.run(() => ({ steer: game.race.player.steer })); assert.ok(s.steer < -0.005, JSON.stringify(s));
  await p.run(() => { pad.buttons[7].value = 0; pad.buttons[6].value = 1; pad.axes[0] = 0.05; }); await sleep(200);
  s = await p.run(() => ({ brake: game.race.player.brake, gas: game.race.player.throttle })); assert.ok(s.brake > 0.9 && s.gas === 0, JSON.stringify(s));
  await p.run(() => { pad.buttons[9].value = 1; }); await sleep(120); assert.equal(await p.run(() => game.screen), 'pause');
  await p.run(() => { pad.buttons[9].value = 0; }); await sleep(60);
  await p.run(() => { pad.buttons[9].value = 1; }); await sleep(120); assert.equal(await p.run(() => game.screen), 'drive');
  assert.deepEqual(p.problems, []);
});

test('a race goes on after the page is updated', { skip: missing, timeout: 60000 }, async t => {
  // Stands in for the host: keeps the snapshot over a reload, as plain JSON, and hands it to the new page.
  const p = await openGame({ before: () => {
    const kept = sessionStorage.getItem('kept'); let take = () => null;
    window.claude = { hot: { snapshot: f => { take = f; }, ready: f => f(kept ? JSON.parse(kept) : {}) } };
    window.keep = () => sessionStorage.setItem('kept', JSON.stringify(take()));
  } });
  t.after(p.end);
  await p.click('label:has(#team-maren)'); await p.click('label:has(#laps-5)'); await p.click('#go');
  await p.run(() => { const r = game.race; r.auto = true; while (r.player.dist < 5200) r.step(); r.auto = false; });
  await sleep(150);
  await p.press('p');
  const facts = () => { const m = game.race.player; return { x: m.x, z: m.z, vx: m.vx, lap: m.lap, place: m.place, time: game.race.time, team: m.team, laps: game.race.o.laps, last: m.last }; };
  const was = await p.run(facts);
  await p.run(() => keep());
  await p.goto(p.url); await p.until(() => window.game && game.race && !document.getElementById('go').disabled);
  assert.equal(await p.run(() => game.screen), 'pause');
  assert.deepEqual(await p.run(facts), was);
  await p.press('p'); await sleep(300);
  const now = await p.run(facts); assert.ok(now.time > was.time); assert.equal(now.lap, 2);
  await p.picture('extra-after-update');
  assert.deepEqual(p.problems, []);
});
