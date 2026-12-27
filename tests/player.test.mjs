// Run everything with: node --test --test-concurrency=3 tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { GP, S, track, idle } from './load.mjs';
import { people, person } from './player.mjs';
const { wrapAngle } = GP.util;
const between = (v, lo, hi, what) => assert.ok(v >= lo && v <= hi, `${what}: ${v} is not between ${lo} and ${hi}`);

test('player: keyboard drivers of three skill levels can lap with full help', () => {
  const most = { first: 112, casual: 98, gamer: 91 };
  for (const who of Object.keys(people)) {
    const r = new S.Race(track, { mode: 'trial', help: 'full' }), hands = person(people[who], 'full'), laps = [];
    let rescues = 0;
    for (let k = 0; k < 120 * 360 && laps.length < 2; k++) { r.step(hands(r.player, S.STEP)); for (const e of r.events.splice(0)) { if (e.type === 'lap') laps.push(e.time); if (e.type === 'rescue') rescues++; } }
    assert.equal(laps.length, 2, who + ' did not finish two laps'); assert.equal(rescues, 0, who + ' needed rescuing');
    laps.forEach(t => assert.ok(t < most[who], `${who} lap ${t.toFixed(1)} s`));
  }
});

test('player: a car stuck against the wall is put back on the road', () => {
  const r = new S.Race(track, { mode: 'trial', help: 'off' }), c = r.player;
  for (let k = 0; k < 400; k++) r.step(idle);
  r.put(c, 900, 0, 0); c.psi = wrapAngle(c.psi + 1.6);
  let rescued = false;
  for (let k = 0; k < 120 * 12 && !rescued; k++) { r.step({ ...idle, throttle: 1 }); rescued = r.events.splice(0).some(e => e.type === 'rescue'); }
  assert.ok(rescued); assert.ok(Math.abs(wrapAngle(c.psi - track.h[c.i])) < 0.2);
});

test('player: holding the brake at a standstill reverses, throttle drives off again', () => {
  const r = new S.Race(track, { mode: 'trial', help: 'full' }), c = r.player;
  r.put(c, 3800, 0, 0);
  for (let k = 0; k < 240; k++) r.step({ ...idle, brake: 1 });
  assert.ok(c.vx < -2, 'reversing speed ' + c.vx);
  for (let k = 0; k < 240; k++) r.step({ ...idle, throttle: 1 });
  assert.ok(c.vx > 10, 'forward speed ' + c.vx);
});

test('a saved race continues exactly as it would have', () => {
  const a = new S.Race(track, { mode: 'race', laps: 2, level: 'medium', seed: 5 });
  a.auto = true;
  for (let k = 0; k < 120 * 70; k++) a.step(idle);
  a.events.length = 0;
  const b = S.Race.load(track, JSON.parse(JSON.stringify(a.save())));
  for (let k = 0; k < 120 * 60; k++) { a.step(idle); b.step(idle); }
  a.cars.forEach((c, i) => { assert.equal(c.x, b.cars[i].x); assert.equal(c.vx, b.cars[i].vx); assert.equal(c.place, b.cars[i].place); });
});

test('time trial: records the lap for the ghost and the split times', () => {
  const r = new S.Race(track, { mode: 'trial', level: 'hard' });
  r.auto = true;
  let lap;
  while (!lap && r.time < 200) { r.step(idle); lap = r.events.splice(0).find(e => e.type === 'lap'); }
  assert.ok(lap.valid && lap.best);
  between(lap.samples.length / 3, lap.time * 10 - 3, lap.time * 10 + 3, 'ghost samples');
  assert.equal(lap.marks.length, Math.floor(track.length / 50) + 1);
  assert.ok(lap.marks.every((m, i) => i === 0 || m > lap.marks[i - 1]), 'split times rise');
});

test('player: missing or broken input is treated as no input', () => {
  for (const bad of [undefined, null, {}, { steer: NaN, throttle: undefined, brake: 'x', boost: 1 }]) {
    const r = new S.Race(track, { mode: 'race', laps: 1, level: 'easy', seed: 3 });
    for (let k = 0; k < 120 * 12; k++) r.step(bad);
    assert.equal(r.state, 'green');
    for (const c of r.cars) assert.ok(Number.isFinite(c.x + c.z + c.vx + c.rpm + c.throttle), 'a number broke');
  }
});
