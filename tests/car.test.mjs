// Run everything with: node --test --test-concurrency=3 tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { GP, S, track, idle } from './load.mjs';
const between = (v, lo, hi, what) => assert.ok(v >= lo && v <= hi, `${what}: ${v} is not between ${lo} and ${hi}`);

test('circuit: length, corners and heights are sensible', () => {
  between(track.length, 4300, 4800, 'length');
  assert.equal(track.corners.length, 13);
  for (let i = 0; i < track.n; i++) {
    const j = (i + 1) % track.n;
    between(Math.hypot(track.x[j] - track.x[i], track.z[j] - track.z[i]), 1.8, 2.2, 'spacing at ' + i);
    assert.ok(track.y[i] > 2, 'road above the sea at ' + i);
    assert.ok(Math.abs(track.grade[i]) < 0.11, 'gradient at ' + i);
    assert.ok(Math.abs(track.line[i]) < track.hw - 1, 'racing line on the road at ' + i);
    for (const lat of [-track.wallL[i], track.wallR[i]]) {
      const x = track.x[i] - track.tz[i] * lat, z = track.z[i] + track.tx[i] * lat;
      assert.ok(GP.groundHeight(x, z) > 1.5, 'barrier on dry land at ' + i);
    }
  }
});

test('circuit: no part of the track runs through another part', () => {
  for (let i = 0; i < track.n; i += 4) for (const lat of [-track.wallL[i], track.wallR[i]]) {
    const x = track.x[i] - track.tz[i] * lat, z = track.z[i] + track.tx[i] * lat;
    for (let j = 0; j < track.n; j += 4) {
      const gap = Math.min(Math.abs(i - j), track.n - Math.abs(i - j)) * track.ds;
      if (gap < 90) continue;
      const d = Math.hypot(track.x[j] - x, track.z[j] - z);
      assert.ok(d > track.hw + 6, `barrier at ${i} is ${d.toFixed(1)} m from the road at ${j}`);
    }
  }
});

test('car: accelerates, brakes and corners like a grand prix car', () => {
  const flat = Object.create(track), zero = new Float64Array(track.n);
  Object.assign(flat, { h: zero, grade: zero, bend: zero, wallL: new Float64Array(track.n).fill(1e6), wallR: new Float64Array(track.n).fill(1e6) });
  flat.surface = () => 'road';
  flat.locate = (x, z, hint, out) => Object.assign(out, { i: 0, lat: 0, s: 0 });
  const c = S.newCar(0, 'solaro', 'x', 'X');
  let t = 0, t100, t200;
  while (t < 40) { S.stepCar(c, { ...idle, throttle: 1 }, S.STEP, flat, null); t += S.STEP; if (!t100 && c.vx > 27.8) t100 = t; if (!t200 && c.vx > 55.6) t200 = t; }
  between(t100, 2.2, 3.2, '0-100 km/h'); between(t200, 4.4, 5.8, '0-200 km/h'); between(c.vx * 3.6, 330, 365, 'top speed');
  c.vx = 320 / 3.6; const x0 = c.x;
  while (c.vx > 80 / 3.6) S.stepCar(c, { ...idle, brake: 1 }, S.STEP, flat, null);
  between(c.x - x0, 75, 115, 'braking distance 320 to 80 km/h');
});

test('car: braking hard with a little steering does not spin it', () => {
  for (const kmh of [320, 250, 180, 100]) for (const steer of [-0.4, -0.15, 0.15, 0.4]) {
    const r = new S.Race(track, { mode: 'trial', help: 'off' }), c = r.player;
    r.put(c, 3760, 0, kmh / 3.6);
    let worst = 0;
    for (let k = 0; k < 90 && c.vx > 8; k++) {
      S.stepCar(c, { ...idle, steer: k < 30 ? steer : 0, brake: 1 }, S.STEP, track, null);
      worst = Math.max(worst, Math.abs(Math.atan2(c.vy, c.vx)));
    }
    assert.ok(worst < 0.3, `slid to ${(worst * 57).toFixed(0)} degrees at ${kmh} km/h, steer ${steer}`);
  }
});

test('car: wild random driving never breaks the physics or escapes the barriers', () => {
  for (let seed = 1; seed <= 4; seed++) {
    let q = seed * 99991; const rnd = () => (q = (q * 1664525 + 1013904223) >>> 0) / 4294967296;
    const r = new S.Race(track, { mode: 'race', level: 'medium', help: ['full', 'brake', 'off', 'full'][seed - 1], laps: 50, seed });
    let u = { ...idle };
    for (let k = 0; k < 120 * 150; k++) {
      if (k % 40 === 0) u = { steer: rnd() * 2 - 1, throttle: rnd() < 0.7 ? 1 : 0, brake: rnd() < 0.25 ? 1 : 0, boost: rnd() < 0.3 };
      r.step(u);
      for (const c of r.cars) {
        assert.ok(Number.isFinite(c.x + c.z + c.vx + c.vy + c.r + c.psi + c.rpm + c.battery), 'number broke at tick ' + k);
        if (k % 6 === 0) {
          assert.ok(c.lat < track.wallR[c.i] + 0.6 && -c.lat < track.wallL[c.i] + 0.6, `car ${c.id} outside the barrier at ${c.s.toFixed(0)} m, lat ${c.lat.toFixed(1)}`);
          assert.ok(Math.abs(c.vx) < 120, 'speed limit');
        }
      }
    }
  }
});
