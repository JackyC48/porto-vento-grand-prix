// Run everything with: node --test --test-concurrency=3 tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { S, track, idle } from './load.mjs';
const between = (v, lo, hi, what) => assert.ok(v >= lo && v <= hi, `${what}: ${v} is not between ${lo} and ${hi}`);

test('rivals: lap times match each level and solo laps are clean', () => {
  const want = { easy: [90, 96], medium: [83, 88], hard: [75, 79] };
  for (const level of Object.keys(want)) {
    const r = new S.Race(track, { mode: 'trial', level });
    r.auto = true;
    const laps = [];
    for (let k = 0; k < 120 * 240 && laps.length < 2; k++) {
      r.step(idle);
      assert.equal(r.player.hit, 0, level + ' touched a barrier'); assert.equal(r.player.wheelsOff, 0, level + ' left the road');
      for (const e of r.events.splice(0)) if (e.type === 'lap') laps.push(e.time);
    }
    laps.forEach(t => between(t, ...want[level], level + ' lap'));
  }
});

test('races: everyone finishes, in order, without getting stuck', () => {
  for (const level of ['easy', 'medium', 'hard']) for (let seed = 1; seed <= 6; seed++) {
    const r = new S.Race(track, { mode: 'race', laps: 3, level, seed });
    r.auto = true;
    let lights = 0, rescues = 0;
    while (r.finishers < 10 && r.time < 420) { r.step(idle); for (const e of r.events.splice(0)) { if (e.type === 'light') lights++; if (e.type === 'rescue') rescues++; } }
    assert.equal(r.finishers, 10, `${level} seed ${seed}: only ${r.finishers} finished`);
    assert.equal(lights, 5); assert.equal(rescues, 0, `${level} seed ${seed}: rescues`);
    r.ranking.forEach((c, i) => {
      assert.equal(c.place, i + 1); assert.equal(c.lap, 3); assert.ok(c.best > 0 && c.gap >= 0);
      if (i) assert.ok(c.finished >= r.ranking[i - 1].finished, 'finish times out of order');
    });
    between(r.ranking[9].finished - r.ranking[0].finished, 3, 40, `${level} seed ${seed}: spread of the field`);
  }
});
