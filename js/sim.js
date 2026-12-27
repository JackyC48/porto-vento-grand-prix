/* The race itself: car physics, rival drivers, contact, laps and positions.
   No drawing code here, so the same file runs in the browser and in the Node tests.
   Every car, rivals included, is driven through the same stepCar() with steering, throttle and brake. */
(function (root) {
  'use strict';
  const GP = root.GP = root.GP || {};
  const { clamp, lerp, wrapAngle } = GP.util;

  const G = 9.81;
  const CAR = {
    mass: 800,            // kg with driver
    inertia: 1150,        // resistance to turning, kg m2
    front: 1.78, rear: 1.62, // centre of mass to each axle, m
    cgHeight: 0.28,
    track: 0.8,           // half the distance between left and right wheels
    halfLength: 1.85, radius: 0.98, // body as a rounded bar, for contact
    downforce: 0.6 * 4.2, // times speed squared = newtons
    drag: 0.6 * 1.32,
    frontAero: 0.455,
    power: 740e3, boostPower: 125e3,
    grip: 1.72,           // tyre friction
    peakFront: 0.1, peakRear: 0.092, // slip angle with most grip, rad
    maxSteer: 0.4,
    gearTop: [23, 33, 43.5, 54, 65, 76.5, 88.5, 103] // m/s at the rev limit in each gear
  };
  CAR.base = CAR.front + CAR.rear;
  const REV_LIMIT = 12000;

  const SURFACES = {
    road: { grip: 1, drag: 0, rough: 0 },
    kerb: { grip: 0.95, drag: 0, rough: 1 },
    tarmac: { grip: 0.95, drag: 0, rough: 0.05 },
    grass: { grip: 0.52, drag: 1.4, rough: 0.55 },
    gravel: { grip: 0.6, drag: 8, rough: 0.9 }
  };

  // Sideways grip against slip angle (1 = the angle with most grip). Falls off gently, so slides can be caught.
  const tyre = x => Math.sin(1.4 * Math.atan(2.2 * x));

  const TEAMS = [
    { id: 'solaro', name: 'Solaro', body: '#d92332', trim: '#ffffff', drivers: [['Marchi', 'MAR'], ['Brandt', 'BRA']] },
    { id: 'kestrel', name: 'Kestrel', body: '#f6b81a', trim: '#20262b', drivers: [['Ibarra', 'IBA'], ['Nakai', 'NAK']] },
    { id: 'maren', name: 'Maren', body: '#1667c9', trim: '#a8ecff', drivers: [['Lund', 'LUN'], ['Achard', 'ACH']] },
    { id: 'halden', name: 'Halden', body: '#eef0ee', trim: '#e0592a', drivers: [['Haugen', 'HAU'], ['Menon', 'MEN']] },
    { id: 'ironbark', name: 'Ironbark', body: '#15694a', trim: '#d8e6a2', drivers: [['Oduya', 'ODU'], ['Whitlam', 'WHI']] }
  ];
  // Rivals: corner speed as a share of the fastest the track allows, and share of full engine power.
  const LEVELS = {
    easy: { pace: 0.7, power: 0.55 },
    medium: { pace: 0.785, power: 0.7 },
    hard: { pace: 0.9, power: 0.92 }
  };
  // Driving help for the player: automatic braking, and how much of each bend the car steers by itself.
  const HELP = {
    full: { brake: true, steer: 0.55 },
    brake: { brake: true, steer: 0 },
    off: { brake: false, steer: 0 }
  };

  /* ---------- How fast can each part of the lap be driven ---------- */

  function speedProfile(track, curvature, step, share) {
    const n = track.n, v = new Float64Array(n), top = 99;
    const mu = CAR.grip * share, aero = CAR.downforce / CAR.mass;
    for (let i = 0; i < n; i++) {
      const k = Math.abs(curvature[i]), load = aero + track.bend[i];
      const d = k - mu * load;
      v[i] = d > 1e-6 ? Math.min(top, Math.sqrt(mu * G / d)) : top;
    }
    // Walk backwards twice round the lap: never arrive faster than the brakes can cope with.
    for (let q = 2 * n - 1; q >= 0; q--) {
      const i = q % n, j = (i + 1) % n, vj = v[j];
      const hold = mu * (G + aero * vj * vj), side = Math.min(1, Math.abs(curvature[i]) * vj * vj / hold);
      const slow = hold * 0.9 * Math.sqrt(1 - 0.85 * side * side) + CAR.drag / CAR.mass * vj * vj + G * track.grade[i];
      v[i] = Math.min(v[i], Math.sqrt(vj * vj + 2 * slow * step(i)));
    }
    return v;
  }

  function prepare(track) {
    if (track.speedLine) return track;
    track.speedLine = speedProfile(track, track.lineK, i => track.lineDs[i], 0.97);
    track.speedMiddle = speedProfile(track, track.k, () => track.ds, 0.95);
    return track;
  }

  /* ---------- One car ---------- */

  function newCar(id, team, name, code) {
    return {
      id, team, name, code, player: false,
      x: 0, z: 0, psi: 0, vx: 0, vy: 0, r: 0,       // position, heading, forward and sideways speed, turning rate
      steer: 0, wheel: 0, throttle: 0, brake: 0,    // steering angle in radians, steering input, pedals
      gear: 1, rpm: 4000, shift: 0, reverse: 0,
      battery: 1, boosting: false, tow: 0,
      i: 0, s: 0, lat: 0, dist: 0,                  // place on the track; dist counts up over the whole race
      ax: 0, ay: 0, slip: 0, spin: 0, lock: 0,      // for sound, smoke and camera
      rough: 0, ground: 'road', hit: 0,
      lap: 0, lapStart: 0, last: 0, best: 0, finished: 0, place: 0, gap: 0,
      stuck: 0, brain: null
    };
  }

  const spot = { i: 0, lat: 0, s: 0 };

  // Steering input (-1 to 1) that makes the car follow a given curvature at its present speed.
  function steerFor(curve, v) {
    const load = G + CAR.downforce * v * v / CAR.mass;
    const need = clamp(v * v * curve / (CAR.grip * load), -0.98, 0.98);
    const slip = Math.tan(Math.asin(need) / 1.4) / 2.2 * CAR.peakFront;   // the tyre curve, backwards
    const useful = Math.min(CAR.maxSteer, Math.atan(CAR.base * CAR.grip * load / Math.max(v * v, 60)) + CAR.peakFront * 0.95);
    return { steer: (Math.atan(CAR.base * curve) + slip * 0.55) / useful, useful };
  }

  function stepCar(car, input, dt, track, help) {
    const c = CAR;
    let steer = clamp(input.steer, -1, 1), throttle = clamp(input.throttle, 0, 1), brake = clamp(input.brake, 0, 1);
    const speed = Math.hypot(car.vx, car.vy), vx = car.vx;

    // Braking help: compare with the fastest safe speed a moment ahead.
    if (help && help.brake && vx > 12) {
      const over = vx - track.at(track.speedMiddle, car.s + vx * 0.14) * 0.95;
      if (over > 0) { brake = Math.max(brake, clamp(over * 0.28, 0, 1)); throttle = Math.min(throttle, clamp(1 - over * 0.8, 0, 1)); }
    }
    // Steering help: part of each bend, and a nudge to stay parallel with the road.
    if (help && help.steer && vx > 8) {
      const e = wrapAngle(car.psi - track.h[car.i]);
      if (Math.abs(e) < 1) steer = clamp(steer + help.steer * (steerFor(track.at(track.k, car.s + vx * 0.16), vx).steer - e * 1.6), -1, 1);
    }

    // What the four wheels are standing on.
    const e = car.psi - track.h[car.i], se = Math.sin(e), ce = Math.cos(e);
    let grip = 0, drag = 0, rough = 0, off = 0;
    for (let w = 0; w < 4; w++) {
      const along = w < 2 ? c.front : -c.rear, across = w % 2 ? c.track : -c.track;
      const kind = track.surface(car.i, car.lat + along * se + across * ce), s = SURFACES[kind];
      grip += s.grip / 4; drag += s.drag / 4; rough = Math.max(rough, s.rough);
      if (kind === 'grass' || kind === 'gravel') { off++; car.ground = kind; }
    }
    if (!off) car.ground = 'road';
    car.wheelsOff = off;
    car.rough = speed > 2 ? rough : 0;

    // Weight on the tyres: gravity, dips and crests, and downforce that grows with speed squared.
    const mu = c.grip * grip;
    const lift = c.downforce * vx * vx * (1 - 0.25 * car.tow);
    const weight = c.mass * Math.max(3.5, G + vx * vx * track.bend[car.i]);
    const load = weight + lift;
    car.press = vx * vx * track.bend[car.i];        // extra push into the road in a dip, m/s2
    const shift = clamp(c.mass * car.ax * c.cgHeight / c.base, -0.3 * load, 0.3 * load);
    const loadF = Math.max(0.12 * load, weight * c.rear / c.base + lift * c.frontAero - shift);
    const loadR = Math.max(0.12 * load, load - loadF);
    const aMax = mu * load / c.mass;

    // Steering: full input asks for about as much angle as the front tyres can use at this speed.
    const useful = Math.min(c.maxSteer, Math.atan(c.base * aMax / Math.max(vx * vx, 60)) + c.peakFront * 0.95);
    car.wheel = steer;
    car.steer += (car.wheel * useful - car.steer) * Math.min(1, dt * 22);

    // Slip angles and sideways force of each axle.
    const u = Math.max(Math.abs(vx), 5), dir = vx < -0.5 ? -1 : 1;
    const slipF = car.steer * dir - Math.atan((car.vy + c.front * car.r) / u);
    const slipR = -Math.atan((car.vy - c.rear * car.r) / u);
    let sideF = mu * loadF * tyre(slipF / c.peakFront);
    let sideR = 1.035 * mu * loadR * tyre(slipR / c.peakRear);

    // Engine. Traction control gives the rear tyres' sideways grip priority over drive.
    let power = c.power;
    car.boosting = !!input.boost && car.battery > 0.004 && throttle > 0.5 && vx > 20;
    if (car.boosting) { power += c.boostPower; car.battery = Math.max(0, car.battery - dt / 9); }
    let drive = 0, brakeF = 0, brakeR = 0;
    const capR = mu * loadR, usedR = clamp(Math.abs(sideR) / capR, 0, 1);
    if (car.shift > 0) car.shift -= dt;
    if (throttle > 0 && car.reverse < 0.3) {
      const want = car.shift > 0 ? 0 : throttle * power / Math.max(vx, 14);
      const limit = capR * Math.sqrt(1 - 0.94 * usedR * usedR) * 0.96;
      car.spin = clamp(want / Math.max(limit, 1) - 1, 0, 1) * (vx < 45 ? 1 : 0.3);
      drive = Math.min(want, limit);
    } else car.spin = 0;

    // Brakes, shared by load. Holding the brake at a standstill selects reverse.
    if (brake > 0.4 && throttle < 0.1 && Math.abs(vx) < 0.8) car.reverse = Math.min(1, car.reverse + dt * 2.5);
    else if (throttle > 0.1 || (brake < 0.1 && vx > -0.3)) car.reverse = 0;
    if (car.reverse >= 0.99) {
      drive = -c.mass * (vx > -9 ? 4 : 0) * brake;
    } else if (brake > 0) {
      const f = brake * mu * 0.97;
      brakeF = f * loadF * dir; brakeR = f * loadR * dir;
      car.battery = Math.min(1, car.battery + dt * brake * (vx > 15 ? 0.16 : 0));
    }
    if (throttle < 0.05 && vx > 6) {
      brakeR += c.mass * 1.6;                       // engine braking
      car.battery = Math.min(1, car.battery + dt * 0.03);
    }
    car.battery = Math.min(1, car.battery + dt * 0.006);
    car.lock = brake > 0.9 && speed > 15 ? 1 : 0;

    // A tyre that brakes or drives hard has less left for cornering.
    const useF = clamp(Math.abs(brakeF) / (mu * loadF), 0, 1), useR = clamp(Math.abs(drive - brakeR) / capR, 0, 1);
    sideF *= Math.sqrt(1 - 0.72 * useF * useF);
    const holdR = Math.sqrt(1 - 0.5 * useR * useR);
    sideR *= holdR;
    // Keep the front a little weaker than the rear, whatever the pedals do, so the nose runs wide before the tail spins.
    const mostF = 0.95 * capR * holdR * c.rear / c.front;
    sideF = clamp(sideF, -mostF, mostF);

    // Air, ground and hill resistance.
    const air = c.drag * (1 - 0.34 * car.tow) * vx * Math.abs(vx);
    const sign = Math.sign(vx), roll = (vx * sign > 0.3 ? 1 : 0) * sign * c.mass * (0.12 + drag * clamp(speed / 14, 0.25, 1.6));
    const cs = Math.cos(car.steer), sn = Math.sin(car.steer);
    const fx = drive - brakeR - brakeF * cs - sideF * sn - air - roll;
    const ax = fx / c.mass - G * track.grade[car.i] * ce;
    const ay = (sideF * cs - brakeF * sn + sideR) / c.mass;

    // Stability help: gently steer the turning rate towards what the front wheels ask for.
    const ask = clamp(vx * Math.tan(car.steer) / c.base, -aMax / u, aMax / u);
    const turn = (c.front * (sideF * cs - brakeF * sn) - c.rear * sideR) / c.inertia - (car.r - ask) * 2.4;

    const before = car.vx;
    car.vx += (ax + car.vy * car.r) * dt;
    car.vy += (ay - vx * car.r) * dt;
    car.r += turn * dt;
    if (brake > 0 && car.reverse < 0.99 && before * car.vx < 0) car.vx = 0;   // brakes stop the car, never push it back
    if (Math.abs(car.vx) < 7) {
      // Tyre maths breaks down at walking pace: roll along the arc the front wheels point at.
      const w = 1 - clamp((Math.abs(car.vx) - 2.5) / 4.5, 0, 1), arc = car.vx * Math.tan(car.steer) / c.base;
      car.r = lerp(car.r, arc, w); car.vy = lerp(car.vy, c.rear * arc, w);
    }
    if (throttle === 0 && car.reverse === 0 && Math.abs(car.vx) < 0.25) car.vx = 0;

    car.ax += (ax - car.ax) * Math.min(1, dt * 14);
    car.ay += (ay - car.ay) * Math.min(1, dt * 14);
    car.slip = Math.max(Math.abs(slipR) / c.peakRear, Math.abs(slipF) / c.peakFront * 0.8) * (speed > 6 ? 1 : 0);
    car.throttle = throttle; car.brake = brake;

    car.psi = wrapAngle(car.psi + car.r * dt);
    const cp = Math.cos(car.psi), sp = Math.sin(car.psi);
    car.x += (cp * car.vx - sp * car.vy) * dt;
    car.z += (sp * car.vx + cp * car.vy) * dt;

    gearbox(car, dt, throttle);
    follow(car, track);
    walls(car, track);
  }

  function gearbox(car, dt, throttle) {
    const v = Math.abs(car.vx), top = CAR.gearTop;
    let g = car.gear;
    if (car.vx < -0.4) { car.rpm = 4000 + v * 500; car.gear = 1; return; }
    if (g < 8 && v > top[g - 1] * 0.985) { car.gear = ++g; car.shift = 0.045; }
    else if (g > 1 && v < top[g - 2] * 0.86) { car.gear = --g; car.shift = 0.02; }
    const target = Math.max(v / top[g - 1] * REV_LIMIT, g === 1 ? 4200 + 5200 * throttle : 4200);
    car.rpm += (target - car.rpm) * Math.min(1, dt * 26);
  }

  // Update the car's place on the track and its total distance.
  function follow(car, track) {
    const old = car.s;
    track.locate(car.x, car.z, car.i, spot);
    let d = spot.s - old;
    if (d > track.length / 2) d -= track.length; else if (d < -track.length / 2) d += track.length;
    car.i = spot.i; car.s = spot.s; car.lat = spot.lat; car.dist += d;
  }

  function walls(car, track) {
    const i = car.i, e = car.psi - track.h[i];
    const reach = Math.abs(Math.sin(e)) * (CAR.halfLength + 0.75) + Math.abs(Math.cos(e)) * 0.95;
    const over = car.lat + reach - track.wallR[i], under = -car.lat + reach - track.wallL[i];
    const deep = Math.max(over, under);
    if (deep <= 0) return;
    const side = over > under ? 1 : -1;
    const nx = -track.tz[i] * side, nz = track.tx[i] * side;     // points into the wall
    car.x -= nx * deep; car.z -= nz * deep;
    car.lat -= side * deep;
    const cp = Math.cos(car.psi), sp = Math.sin(car.psi);
    let wx = cp * car.vx - sp * car.vy, wz = sp * car.vx + cp * car.vy;
    const into = wx * nx + wz * nz;
    if (into <= 0) return;
    const tx = track.tx[i], tz = track.tz[i], along = wx * tx + wz * tz;
    const keep = along - Math.sign(along) * Math.min(Math.abs(along), into * 0.5 + 0.02 * Math.abs(along));
    wx = tx * keep - nx * into * 0.22; wz = tz * keep - nz * into * 0.22;
    car.vx = cp * wx + sp * wz; car.vy = -sp * wx + cp * wz;
    // The wall turns the car to run along it.
    const line = Math.cos(e) >= 0 ? wrapAngle(e) : wrapAngle(e - Math.PI);
    car.r = car.r * 0.4 - clamp(line * 2.2, -1.6, 1.6);
    car.hit = Math.max(car.hit, into);
  }

  // Small movements of a key, stick or thumb give fine corrections; full movement gives full lock.
  const soften = w => w * (0.28 + 0.72 * Math.abs(w));

  // Turns key presses (-1, 0 or 1) into a smooth wheel movement: slower at speed, quick to straighten.
  function keySteer(wheel, key, speed, dt) {
    const quick = lerp(4.2, 1.8, clamp(speed / 80, 0, 1));
    const rate = key === 0 ? 5.5 : Math.sign(key) !== Math.sign(wheel) && wheel !== 0 ? 7 : quick;
    const d = key - wheel;
    return wheel + clamp(d, -rate * dt, rate * dt);
  }

  /* ---------- Contact between cars ---------- */

  function closest(a, b) {
    // Nearest points between two short bars, by checking each end against the other bar.
    let best = null;
    const test = (p, q, flip) => {
      const c = Math.cos(q.psi), s = Math.sin(q.psi);
      for (const e of [-1, -0.33, 0.33, 1]) {
        const px = p.x + Math.cos(p.psi) * CAR.halfLength * e, pz = p.z + Math.sin(p.psi) * CAR.halfLength * e;
        const t = clamp((px - q.x) * c + (pz - q.z) * s, -CAR.halfLength, CAR.halfLength);
        const qx = q.x + c * t, qz = q.z + s * t, d = Math.hypot(qx - px, qz - pz);
        if (!best || d < best.d) best = flip ? { d, ax: qx, az: qz, bx: px, bz: pz } : { d, ax: px, az: pz, bx: qx, bz: qz };
      }
    };
    test(a, b, false); test(b, a, true);
    return best;
  }

  function contact(a, b) {
    const dx = b.x - a.x, dz = b.z - a.z;
    if (dx * dx + dz * dz > 36) return;
    const p = closest(a, b), min = CAR.radius * 2;
    if (p.d >= min) return;
    let nx = p.bx - p.ax, nz = p.bz - p.az;
    const l = Math.hypot(nx, nz);
    if (l < 1e-3) { nx = dx; nz = dz; const q = Math.hypot(nx, nz) || 1; nx /= q; nz /= q; } else { nx /= l; nz /= l; }
    const push = (min - p.d) / 2;
    a.x -= nx * push; a.z -= nz * push; b.x += nx * push; b.z += nz * push;

    const world = c => [Math.cos(c.psi) * c.vx - Math.sin(c.psi) * c.vy, Math.sin(c.psi) * c.vx + Math.cos(c.psi) * c.vy];
    const va = world(a), vb = world(b);
    const cx = (p.ax + p.bx) / 2, cz = (p.az + p.bz) / 2;
    const rax = cx - a.x, raz = cz - a.z, rbx = cx - b.x, rbz = cz - b.z;
    const rel = (vb[0] - b.r * rbz - va[0] + a.r * raz) * nx + (vb[1] + b.r * rbx - va[1] - a.r * rax) * nz;
    if (rel >= 0) return;
    const ta = rax * nz - raz * nx, tb = rbx * nz - rbz * nx;
    const j = -1.12 * rel / (2 / CAR.mass + (ta * ta + tb * tb) / CAR.inertia);
    va[0] -= j * nx / CAR.mass; va[1] -= j * nz / CAR.mass; vb[0] += j * nx / CAR.mass; vb[1] += j * nz / CAR.mass;
    // Real cars would spin and shed parts. Damping the twist keeps a tap from ending the race.
    a.r = clamp(a.r - j * ta / CAR.inertia * 0.35, -2.5, 2.5); b.r = clamp(b.r + j * tb / CAR.inertia * 0.35, -2.5, 2.5);
    for (const [c, v] of [[a, va], [b, vb]]) {
      const cp = Math.cos(c.psi), sp = Math.sin(c.psi);
      c.vx = cp * v[0] + sp * v[1]; c.vy = -sp * v[0] + cp * v[1];
      c.hit = Math.max(c.hit, -rel * 0.6);
    }
  }

  /* ---------- Rival drivers ---------- */

  function newBrain(pace, power, rand) {
    return { pace, power, shift: 0, want: 0, phase: rand() * 100, nerve: 0.6 + rand() * 0.4, follow: 0, steer: 0, boost: 0 };
  }

  // Steers for a point ahead on the racing line (plus any sideways shift) and holds the speed the track allows.
  function drive(car, track, dt, out) {
    const b = car.brain, v = Math.max(car.vx, 1), room = track.hw - 1.15;
    b.shift += clamp(b.want - b.shift, -dt * 3.6, dt * 3.6);
    b.phase += dt;
    const ahead = 7 + v * 0.3, s = car.s + ahead;
    const wander = Math.sin(b.phase * 0.7) * 0.22 + Math.sin(b.phase * 1.9) * 0.1;
    const lat = clamp(track.at(track.line, s) + b.shift + wander, -room, room);
    const p = track.place(s, lat);
    const dx = p.x - car.x, dz = p.z - car.z;
    const angle = wrapAngle(Math.atan2(dz, dx) - car.psi);
    const curve = 2 * Math.sin(angle) / Math.hypot(dx, dz);
    // Steer for that arc, then correct with the turning rate the car really has.
    const f = steerFor(curve, v);
    const steer = clamp(f.steer + (v * curve - car.r) * 0.05 / f.useful, -1, 1);
    b.steer += (steer - b.steer) * Math.min(1, dt * 18);

    const wide = clamp(Math.abs(b.shift) / 3, 0, 1);
    const limit = q => lerp(track.at(track.speedLine, q), track.at(track.speedMiddle, q), wide);
    let target = Math.min(limit(car.s + v * 0.06), limit(car.s + v * 0.18) * 1.03) * b.pace;
    const away = Math.abs(car.lat) > track.hw + 0.5;
    if (away) target = Math.min(target, 34);
    if (b.follow) target = Math.min(target, b.follow);
    const over = car.vx - target;
    out.steer = b.steer;
    out.brake = over > 0.4 ? clamp(over * 0.35, 0, 1) : 0;
    out.throttle = over > 0.4 ? 0 : clamp(0.35 - over * 0.8, 0, b.power);
    out.boost = b.boost > 0;
    if (b.boost > 0) b.boost -= dt;
    return out;
  }

  // Look at the cars around and decide whether to pass, follow or leave room. Runs ten times a second.
  function think(car, cars, track, rand) {
    const b = car.brain, L = track.length, room = track.hw - 1.15;
    const gapTo = o => { let d = o.dist - car.dist; d -= Math.round(d / L) * L; return d; };
    const near = [];
    for (const o of cars) if (o !== car) { const d = gapTo(o); if (d > -14 && d < 70) near.push({ o, d }); }
    near.sort((p, q) => p.d - q.d);
    const line = track.at(track.line, car.s + 12);
    let want = 0, follow = 0;

    const front = near.find(({ o, d }) => d > 2.5 && Math.abs(o.lat - car.lat) < 2.5 + d * 0.02 && d < 9 + Math.max(0, car.vx - o.vx) * 1.7 + car.vx * 0.2);
    if (front) {
      const o = front.o, closing = car.vx - o.vx;
      // Try both sides of the car in front; prefer the one with space that is nearest to the ideal line.
      let best = null;
      for (const side of [-1, 1]) {
        const lat = o.lat + side * 2.75;
        if (Math.abs(lat) > room) continue;
        const busy = near.some(({ o: q, d }) => q !== o && d > -7 && d < front.d + 9 && Math.abs(q.lat - lat) < 2.3);
        if (busy) continue;
        const cost = Math.abs(lat - line) + Math.abs(lat - car.lat) * 0.6;
        if (!best || cost < best.cost) best = { lat, cost };
      }
      const k = Math.abs(track.at(track.k, car.s + 25)), straight = k < 1 / 180;
      if (best && (straight || front.d < 7 || closing > 5 * b.nerve)) {
        want = best.lat - line;
        if (straight && car.battery > 0.35 && rand() < 0.25 * b.nerve) b.boost = 1.6;
      }
      if (!best || Math.abs(o.lat - car.lat) < 1.9) follow = Math.max(8, o.vx + (front.d - 6.6) * 0.9);
    } else if (car.battery > 0.9 && Math.abs(track.at(track.k, car.s + 90)) < 1 / 400 && rand() < 0.06) b.boost = 2.5;

    // Leave a car's width to anyone alongside.
    for (const { o, d } of near) {
      if (Math.abs(d) > 5.6) continue;
      const side = Math.sign(car.lat - o.lat) || 1, gap = Math.abs(car.lat - o.lat);
      const plan = line + want;
      if ((plan - o.lat) * side < 2.5) want = o.lat + side * 2.6 - line;
      if (gap < 1.7 && d > 1) follow = follow ? Math.min(follow, o.vx - 0.5) : o.vx - 0.5;
    }
    b.want = clamp(line + want, -room, room) - line;
    b.follow = follow;
  }

  /* ---------- Race ---------- */

  // Whatever arrives from a keyboard, phone or gamepad, the cars only ever see sensible numbers.
  const num = v => Number.isFinite(v) ? v : 0;
  const tidy = i => i ? { steer: num(i.steer), throttle: num(i.throttle), brake: num(i.brake), boost: !!i.boost } : { steer: 0, throttle: 0, brake: 0, boost: false };

  const seeded = holder => () => {
    let t = holder.seed = (holder.seed + 0x6D2B79F5) | 0;
    t = Math.imul(t ^ t >>> 15, 1 | t);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };

  const STEP = 1 / 120;

  class Race {
    // options: mode 'race' | 'trial', laps, level, team, help 'full' | 'brake' | 'off', seed
    constructor(track, options) {
      this.track = prepare(track);
      this.o = Object.assign({ mode: 'race', laps: 3, level: 'medium', team: 'solaro', help: 'full', seed: 1 }, options);
      this.rng = { seed: this.o.seed | 0 };
      this.rand = seeded(this.rng);
      this.time = 0;                 // seconds since lights out (negative before)
      this.tick = 0;
      this.cars = [];
      this.leaderTimes = [];         // when the first car passed each 50 m mark
      this.finishers = 0;
      this.events = [];              // read and emptied by the page: lap, finish, lights ...
      this.lap = { valid: false, samples: [], marks: [] };
      this.auto = false;             // drive the player's car too (after the finish, and in tests)
      this.lights = 0;               // red start lights showing
      if (this.o.mode === 'race') this.grid(); else this.rolling();
      this.order();
    }

    get player() { return this.cars.find(c => c.player); }

    grid() {
      const entries = [];
      for (const t of TEAMS) t.drivers.forEach(([name, code], seat) => {
        if (t.id === this.o.team && seat === 0) entries.push({ t, name: 'You', code: 'YOU', player: true });
        else entries.push({ t, name, code });
      });
      const me = entries.find(e => e.player), rivals = entries.filter(e => !e.player);
      for (let i = rivals.length - 1; i > 0; i--) { const j = Math.floor(this.rand() * (i + 1)); [rivals[i], rivals[j]] = [rivals[j], rivals[i]]; }
      const base = LEVELS[this.o.level];
      const slot = 6;                                              // the player starts seventh
      const list = rivals.slice(0, slot).concat(me, rivals.slice(slot));
      let rank = 0;
      list.forEach((e, i) => {
        const car = newCar(i, e.t.id, e.name, e.code);
        car.player = !!e.player;
        // Quicker drivers start nearer the front, with a little mixing.
        const form = e.player ? 1 : 1.012 - rank++ * 0.0042 + (this.rand() - 0.5) * 0.008;
        car.brain = newBrain(base.pace * form, base.power, this.rand);
        this.put(car, -(7 + i * 8), i % 2 ? 3.1 : -3.1, 0);
        this.cars.push(car);
      });
      this.time = this.gridTime = -(5.6 + this.rand() * 1.6);
      this.state = 'lights';
    }

    rolling() {
      const team = TEAMS.find(t => t.id === this.o.team);
      const car = newCar(0, team.id, 'You', 'YOU');
      car.player = true;
      car.brain = newBrain(LEVELS[this.o.level].pace, LEVELS[this.o.level].power, this.rand);
      this.put(car, -430, this.track.at(this.track.line, -430), 62);
      this.cars.push(car);
      this.state = 'green';
    }

    put(car, dist, lat, speed) {
      const p = this.track.place(dist, lat);
      Object.assign(car, { x: p.x, z: p.z, psi: p.h, vx: speed, vy: 0, r: 0, steer: 0, wheel: 0, ax: 0, ay: 0, reverse: 0, stuck: 0, hit: 0 });
      car.i = this.track.nearest(p.x, p.z);
      this.track.locate(p.x, p.z, car.i, spot);
      car.s = spot.s; car.lat = spot.lat; car.i = spot.i; car.dist = dist;
      car.gear = 1; while (car.gear < 8 && speed > CAR.gearTop[car.gear - 1] * 0.96) car.gear++;
      car.rpm = Math.max(4200, speed / CAR.gearTop[car.gear - 1] * REV_LIMIT);
      if (car.brain) Object.assign(car.brain, { shift: lat - this.track.at(this.track.line, dist), want: 0, follow: 0, steer: 0 });
    }

    // Put a car back on the road, facing the right way, where it left it.
    rescue(car) {
      const lat = clamp(this.track.at(this.track.line, car.dist), -4, 4);
      this.put(car, car.dist, lat, 12);
      if (car.player) { this.lap.valid = false; this.events.push({ type: 'rescue' }); }
    }

    step(input) {
      input = tidy(input);
      const dt = STEP, { track, cars } = this;
      const was = this.time;
      this.time += dt; this.tick++;
      if (this.state === 'lights') {
        // Five red lights come on a second apart, then all go out after a random wait.
        const on = clamp(Math.floor(this.time - this.gridTime), 0, 5);
        if (on > this.lights) { this.lights = on; this.events.push({ type: 'light', on }); }
        for (const c of cars) {
          // Engines rev on the grid, nobody moves.
          const t = c.player ? clamp(input.throttle, 0, 1) : 0.55 + 0.2 * Math.sin(this.time * 7 + c.id);
          c.throttle = t; c.rpm += (4200 + 6400 * t - c.rpm) * dt * 9;
        }
        if (this.time < 0) return;
        this.state = 'green'; this.lights = 0;
        this.events.push({ type: 'go' });
        for (const c of cars) c.lapStart = 0;
      }

      if (this.tick % 12 === 0 && cars.length > 1) this.slipstream();
      const order = {};
      for (const c of cars) {
        let cmd = input;
        if (!c.player || this.auto) {
          if ((this.tick + c.id) % 12 === 0) think(c, cars, track, this.rand);
          cmd = drive(c, track, dt, order);
          // Rivals do not react to the lights at the same instant.
          if (this.o.mode === 'race' && this.time < 0.12 + (c.id * 37 % 10) * 0.022) cmd.throttle = 0;
          if (c.finished) cmd.throttle = Math.min(cmd.throttle, 0.55);
        }
        const from = c.dist;
        stepCar(c, cmd, dt, track, c.player && !this.auto ? HELP[this.o.help] : null);
        this.progress(c, from, was, dt);
        this.watchStuck(c, dt);
      }
      for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) contact(cars[i], cars[j]);
      if (this.tick % 6 === 0) this.order();
      if (this.o.mode === 'trial' || this.player.lap) this.record();
    }

    // Closely following another car: less drag on the straights, a little less downforce.
    slipstream() {
      for (const c of this.cars) {
        let tow = 0;
        const fx = Math.cos(c.psi), fz = Math.sin(c.psi);
        for (const o of this.cars) {
          if (o === c || o.vx < 20) continue;
          const dx = o.x - c.x, dz = o.z - c.z, d = dx * fx + dz * fz;
          if (d < 4 || d > 48) continue;
          const side = Math.abs(-dx * fz + dz * fx);
          tow = Math.max(tow, (1 - d / 48) * clamp(1.5 - side / 1.6, 0, 1));
        }
        c.tow += (tow - c.tow) * 0.35;
      }
    }

    progress(c, from, was, dt) {
      const L = this.track.length, mark = Math.floor(c.dist / 50);
      if (c.dist > from && mark > Math.floor(from / 50) && mark >= 0) {
        if (this.leaderTimes[mark] == null) this.leaderTimes[mark] = this.time;
        c.gap = this.time - this.leaderTimes[mark];
      }
      const next = c.lap * L;
      if (c.finished || c.dist < next || from >= next) return;
      const when = was + dt * clamp((next - from) / Math.max(c.dist - from, 1e-9), 0, 1);
      if (c.lap > 0) {
        const time = when - c.lapStart;
        c.last = time;
        const valid = !c.player || this.o.mode === 'race' || this.lap.valid;
        const record = valid && (!c.best || time < c.best);
        if (record) c.best = time;
        if (c.player) this.events.push({ type: 'lap', time, valid, best: record, lap: c.lap, samples: this.lap.samples, marks: this.lap.marks });
      }
      if (c.lap > 0 || this.o.mode === 'trial') c.lapStart = when;
      if (c.player) this.lap = { valid: true, samples: [], marks: [] };
      c.lap++;
      const flag = this.finishers > 0 && c.lap > 1;                // the winner is home: everyone stops at the line
      if (this.o.mode === 'race' && (c.lap > this.o.laps || flag)) {
        c.finished = when; c.place = ++this.finishers;
        c.lap = Math.min(c.lap, this.o.laps);
        this.events.push({ type: 'finish', id: c.id, player: c.player, place: c.place, time: when });
        if (c.player) { this.auto = true; c.brain.pace = 0.8; }
      }
    }

    // The player's current lap: position ten times a second (ghost car) and time every 50 m (gap to best lap).
    record() {
      const p = this.player;
      if (p.lap < 1 || p.finished) return;
      if (this.tick % 12 === 0) this.lap.samples.push(+p.x.toFixed(2), +p.z.toFixed(2), +p.psi.toFixed(3));
      const m = Math.floor(p.s / 50);
      if (this.lap.marks[m] == null) this.lap.marks[m] = +(this.time - p.lapStart).toFixed(3);
    }

    watchStuck(c, dt) {
      if (this.time < 3) return;
      const wrong = Math.cos(c.psi - this.track.h[c.i]) < -0.2;
      const idle = Math.abs(c.vx) < 3 && (!c.player || this.auto || c.throttle > 0.3);
      c.wrong = wrong && c.vx > 4;
      c.stuck = idle || (wrong && !c.player) ? c.stuck + dt : Math.max(0, c.stuck - dt * 2);
      if (c.stuck > (c.player && !this.auto ? 3.5 : 2.2)) this.rescue(c);
    }

    order() {
      const list = this.cars.slice().sort((a, b) => a.finished && b.finished ? a.place - b.place : a.finished ? -1 : b.finished ? 1 : b.dist - a.dist);
      list.forEach((c, i) => { c.place = i + 1; });
      this.ranking = list;
    }

    // Plain data, so a race can be put aside and picked up again.
    save() {
      const { o, rng, time, tick, cars, leaderTimes, finishers, lap, auto, state, lights, gridTime } = this;
      return { o, seed: rng.seed, time, tick, cars, leaderTimes, finishers, lap, auto, state, lights, gridTime };
    }
    static load(track, d) {
      const r = new Race(track, d.o);
      r.rng.seed = d.seed;
      for (const k of ['time', 'tick', 'cars', 'leaderTimes', 'finishers', 'lap', 'auto', 'state', 'lights', 'gridTime']) r[k] = d[k];
      r.order();
      return r;
    }
  }

  GP.sim = { CAR, TEAMS, LEVELS, HELP, SURFACES, STEP, REV_LIMIT, Race, prepare, stepCar, newCar, drive, newBrain, keySteer, soften };
})(typeof window !== 'undefined' ? window : globalThis);
