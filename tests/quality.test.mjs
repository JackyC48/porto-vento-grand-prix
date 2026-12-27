// Run everything with: node --test --test-concurrency=3 tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { GP } from './load.mjs';

// Play for some seconds on a pretend machine: cost(quality, time) is how long it takes to draw a frame, and the screen
// shows a new one every 1/60 s at most.
function play(q, seconds, cost, hz = 60) {
  let t = 0, changes = 0;
  while (t < seconds) { const f = Math.ceil(cost(q, t) * hz - 1e-6) / hz; t += f; if (q.frame(f)) changes++; }
  return changes;
}

test('quality: a quick machine keeps the sharpest picture', () => {
  for (const hz of [60, 120]) { const q = new GP.Quality(2); assert.equal(play(q, 120, () => 0.005, hz), 0); assert.equal(q.ratio, 2); }
});

test('quality: a slower machine settles on a size it can draw smoothly', () => {
  const cost = q => 0.004 + 0.0075 * q.ratio ** 2, q = new GP.Quality(2);       // smooth up to a ratio of about 1.3
  play(q, 20, cost);
  assert.ok(cost(q) < 1 / 48 && q.ratio > 1, 'ratio ' + q.ratio);
  const changes = play(q, 300, cost);
  assert.ok(changes <= 14, changes + ' changes in five minutes'); assert.ok(q.shadows);
});

test('quality: a short hiccup is made good again', () => {
  const q = new GP.Quality(2);
  play(q, 60, (q, t) => t < 3 ? 0.06 : 0.008);
  assert.equal(q.ratio, 2); assert.ok(q.shadows);
});

test('quality: one long hiccup changes nothing', () => {
  const q = new GP.Quality(2);
  play(q, 3, () => 0.008); q.frame(0.6);
  assert.equal(play(q, 10, () => 0.008), 0); assert.equal(q.ratio, 2);
});

test('quality: a machine that crawls gets the simplest picture within three seconds', () => {
  const q = new GP.Quality(2);
  play(q, 3, () => 0.3);
  assert.equal(q.ratio, 0.65); assert.equal(q.shadows, false);
});

test('quality: shadows come back when the slowness passes', () => {
  const q = new GP.Quality(2);
  play(q, 5, () => 0.2); assert.equal(q.shadows, false);
  play(q, 80, () => 0.008); assert.equal(q.ratio, 2); assert.equal(q.shadows, true);
});

test('quality: shadows that cost too much are given up again, and tried less and less', () => {
  const cost = q => q.shadows ? 0.03 : 0.01, q = new GP.Quality(1);
  play(q, 5, () => 0.2); assert.equal(q.shadows, false);
  const changes = play(q, 300, cost);
  assert.ok(changes <= 24, changes + ' changes in five minutes'); assert.equal(q.shadows, false);
});

test('quality: a 30 frames a second battery saver does not cost sharpness', () => {
  const q = new GP.Quality(2);
  play(q, 10, () => 0.01, 30);
  assert.equal(q.ratio, 2); assert.ok(q.shadows); assert.equal(play(q, 120, () => 0.01, 30), 0);
});

test('quality: a very slow graphics chip ends with the smallest picture and no shadows', () => {
  const q = new GP.Quality(1.5);
  play(q, 60, q => 0.012 + 0.03 * q.ratio + (q.shadows ? 0.012 : 0));
  assert.ok(q.ratio < 0.7); assert.equal(q.shadows, false);
});

test('quality: time in the background is ignored', () => {
  const q = new GP.Quality(2);
  for (let i = 0; i < 100; i++) assert.equal(q.frame(1), false);
  assert.equal(q.ratio, 2);
});
