// A stand-in for a person on arrow keys. It has learned how the car reacts, so it imagines the next moment for each
// key and picks the best one, but it only decides every "think" seconds, acts "delay" late and misjudges its position.
import { GP, S, track } from './load.mjs';
const { clamp, wrapAngle } = GP.util;
export const people = {
  first: { think: 0.24, delay: 0.24, err: 1.7, nerve: 0.86 },
  casual: { think: 0.17, delay: 0.18, err: 1.0, nerve: 0.93 },
  gamer: { think: 0.11, delay: 0.13, err: 0.5, nerve: 1.0 }
};
export function person({ think, delay, err, nerve }, help, seed = 7) {
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const H = S.HELP[help], queue = [];
  let wheel = 0, key = 0, wait = 0, gas = 1, stop = 0, bias = 0, biasT = 0;
  return (car, dt) => {
    wait -= dt; biasT -= dt;
    if (biasT <= 0) { bias = (rnd() + rnd() + rnd() + rnd() - 2) * err; biasT = 0.6; }
    if (wait <= 0) {
      wait = think * (0.8 + rnd() * 0.4);
      const v = car.vx, limit = track.at(track.speedMiddle, car.s + v * (delay + 0.12)) * nerve;
      const nextGas = H.brake || v <= limit - 0.5 ? 1 : 0, nextStop = !H.brake && v > limit + 1.5 ? 1 : 0;
      let best = null;
      for (const k1 of [0, -1, 1]) for (const k2 of [0, -1, 1]) {
        const c = { ...car }, d = 1 / 60;
        let w = wheel, cost = 0;
        for (let i = 0; i < Math.round((delay + 0.62) * 60); i++) {
          const t = i * d, late = t < delay;
          w = S.keySteer(w, late ? key : t < delay + think ? k1 : k2, c.vx, d);
          S.stepCar(c, { steer: S.soften(w), throttle: late ? gas : nextGas, brake: late ? stop : nextStop, boost: false }, d, track, H);
          if (i % 6 === 5) cost += (c.lat - track.at(track.line, c.s) * 0.7 - bias) ** 2 * 0.5 + 30 * Math.max(0, Math.abs(c.lat) - 6.4);
        }
        const e = wrapAngle(c.psi - track.h[c.i]) - Math.atan((track.at(track.line, c.s + 6) - track.at(track.line, c.s - 6)) * 0.7 / 12);
        cost += (e * 12) ** 2;
        if (!best || cost < best.cost - 0.2) best = { cost, k1 };
      }
      queue.push({ at: delay, key: best.k1, gas: nextGas, stop: nextStop });
    }
    for (const q of queue) q.at -= dt;
    while (queue.length && queue[0].at <= 0) ({ key, gas, stop } = queue.shift());
    wheel = S.keySteer(wheel, key, car.vx, dt);
    return { steer: S.soften(wheel), throttle: gas, brake: stop, boost: false, key };
  };
}
