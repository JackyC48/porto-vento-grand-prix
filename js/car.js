/* The car model, and the set of cars shown on track.
   Model space: x forward, y up, z to the driver's right, origin on the ground under the centre of mass. */
(function (root) {
  'use strict';
  const GP = root.GP, T = root.THREE;
  if (!T) return;
  const { Builder, loft, foil, at, color, canvasTexture } = GP.shapes;
  const { clamp, lerp, wrapAngle } = GP.util;
  const { CAR, TEAMS } = GP.sim;

  const CARBON = '#1d2023', DARK = '#0c0e10', METAL = '#8d9498';
  const FRONT = { x: CAR.front, z: 0.78, r: 0.355, w: 0.3 }, REAR = { x: -CAR.rear, z: 0.755, r: 0.36, w: 0.39 };
  const FLAP = { x: -2.2, y: 0.905 };

  function bodyGeometry(team) {
    const main = team.body, trim = team.trim, paint = new Builder(), carbon = new Builder();

    // Nose, cockpit sides and engine cover.
    // Strips are counted from the driver's right, over the top (6 is the centre line) and round underneath.
    const hull = (x, y, z, nx, ny, nz, strip) => {
      if (strip >= 15 && strip <= 25) return CARBON;
      if (x > 2.45 || (x > 0.72 && strip === 6)) return trim;
      if (x < -1.02 && (strip <= 1 || strip >= 11)) return trim;
      return main;
    };
    paint.add(loft([
      [2.93, 0.155, 0.225, 0.075, 0, 2.6], [2.62, 0.15, 0.31, 0.135, 0, 2.7], [2.1, 0.16, 0.425, 0.175, 0, 3],
      [1.55, 0.15, 0.53, 0.22, 0, 3.2], [1.05, 0.13, 0.61, 0.275, 0, 3.4], [0.6, 0.1, 0.66, 0.33, 0, 3.6],
      [0.15, 0.08, 0.68, 0.36, 0, 3.6], [-0.35, 0.08, 0.69, 0.36, 0, 3.2], [-0.95, 0.08, 0.6, 0.3, 0, 2.8],
      [-1.55, 0.1, 0.5, 0.19, 0, 2.6], [-2.12, 0.17, 0.4, 0.1, 0, 2.4]], 28, 4), hull);
    // Air intake over the driver's head, running back into the fin.
    paint.add(loft([
      [-0.2, 0.62, 1.0, 0.125, 0, 3], [-0.32, 0.6, 1.03, 0.14, 0, 3], [-0.7, 0.55, 0.96, 0.12, 0, 2.6],
      [-1.2, 0.48, 0.8, 0.07, 0, 2.4], [-1.75, 0.42, 0.66, 0.03, 0, 2.2], [-2.02, 0.4, 0.6, 0.014, 0, 2]], 18, 3),
      (x, y, z, nx, ny, nz, strip) => strip < 0 && x > -0.3 ? DARK : x < -1.02 ? trim : main);
    // Side pods.
    for (const s of [1, -1]) {
      paint.add(loft([
        [0.42, 0.3, 0.57, 0.17, s * 0.5, 4], [0.3, 0.24, 0.6, 0.2, s * 0.53, 4], [0, 0.14, 0.6, 0.235, s * 0.54, 3.6],
        [-0.5, 0.1, 0.54, 0.24, s * 0.5, 3.2], [-1, 0.09, 0.42, 0.19, s * 0.38, 2.8], [-1.5, 0.1, 0.28, 0.1, s * 0.26, 2.4]], 20, 3),
        (x, y, z, nx, ny, nz, strip) => strip < 0 ? DARK : strip >= 11 && strip <= 18 ? CARBON : strip === 19 || strip === 10 ? trim : main);
      // Mirrors.
      paint.box(0.07, 0.075, 0.17, (x, y, z, nx) => nx < -0.9 ? '#9dbccb' : main, at(0.66, 0.735, s * 0.5));
      carbon.rod([0.66, 0.7, s * 0.44], [0.6, 0.62, s * 0.3], 0.012, CARBON);
    }

    // Floor and diffuser.
    const plan = new T.Shape([[1.05, 0.22], [0.75, 0.62], [0.35, 0.76], [-0.75, 0.76], [-1.15, 0.5], [-2.0, 0.5], [-2.0, -0.5], [-1.15, -0.5], [-0.75, -0.76], [0.35, -0.76], [0.75, -0.62], [1.05, -0.22]].map(p => new T.Vector2(...p)));
    carbon.add(new T.ExtrudeGeometry(plan, { depth: 0.035, bevelEnabled: false }), CARBON, at(0, 0.085, 0, 0, Math.PI / 2));
    carbon.box(0.5, 0.02, 0.96, DARK, at(-2.08, 0.16, 0, 0, 0, -0.3));
    for (const z of [-0.46, -0.16, 0.16, 0.46]) carbon.box(0.44, 0.13, 0.015, CARBON, at(-2.08, 0.15, z));

    // Front wing: two elements that sweep back towards the ends, and end plates.
    const half = 0.93;
    carbon.add(foil([[-half, 2.63, 0.13, 0.26, 0.06, 0.03], [-0.5, 2.8, 0.11, 0.3, 0.05, 0.035], [0, 2.88, 0.13, 0.3, 0.03, 0.035], [0.5, 2.8, 0.11, 0.3, 0.05, 0.035], [half, 2.63, 0.13, 0.26, 0.06, 0.03]], 4), CARBON);
    for (const s of [1, -1]) {
      paint.add(foil([[s * 0.13, 2.68, 0.17, 0.17, 0.2, 0.025], [s * 0.5, 2.62, 0.16, 0.2, 0.34, 0.025], [s * half, 2.47, 0.17, 0.19, 0.42, 0.025]], 4), trim);
      paint.add(foil([[s * 0.17, 2.53, 0.225, 0.13, 0.4, 0.02], [s * 0.5, 2.46, 0.235, 0.15, 0.56, 0.02], [s * half, 2.32, 0.255, 0.14, 0.62, 0.02]], 4), main);
      paint.add(loft([[2.68, 0.08, 0.2, 0.012, s * half, 4], [2.5, 0.06, 0.3, 0.012, s * half, 4], [2.15, 0.06, 0.33, 0.012, s * (half + 0.02), 4]], 8, 2), main);
    }
    // Rear wing: main element, end plates, pillar and lower beam. The upper flap is separate because it moves.
    paint.add(foil([[-0.5, -2.02, 0.815, 0.26, 0.16, 0.035], [0, -2.0, 0.795, 0.28, 0.14, 0.04], [0.5, -2.02, 0.815, 0.26, 0.16, 0.035]], 4), main);
    for (const s of [1, -1]) paint.add(loft([[-1.95, 0.52, 0.93, 0.011, s * 0.505, 5], [-2.2, 0.36, 0.99, 0.011, s * 0.505, 5], [-2.46, 0.36, 1.0, 0.011, s * 0.505, 5]], 8, 2), (x, y) => y < 0.62 ? CARBON : main);
    carbon.rod([-1.98, 0.36, 0], [-2.13, 0.82, 0], 0.022, CARBON, 6);
    carbon.add(foil([[-0.48, -2.1, 0.44, 0.17, 0.25, 0.025], [0.48, -2.1, 0.44, 0.17, 0.25, 0.025]], 1), CARBON);

    // Halo, cockpit opening, helmet and camera.
    carbon.add(new T.SphereGeometry(1, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2), DARK, at(0.27, 0.655, 0, 0, 0, 0.03, 0.5, 0.05, 0.255));
    const curve = pts => new T.TubeGeometry(new T.CatmullRomCurve3(pts.map(p => new T.Vector3(...p))), 16, 0.026, 7);
    carbon.add(curve([[-0.3, 0.8, 0.26], [0.05, 0.87, 0.3], [0.45, 0.895, 0.22], [0.66, 0.9, 0], [0.45, 0.895, -0.22], [0.05, 0.87, -0.3], [-0.3, 0.8, -0.26]]), CARBON);
    carbon.rod([0.66, 0.9, 0], [0.88, 0.63, 0], 0.022, CARBON, 6);
    paint.add(new T.SphereGeometry(0.145, 20, 13).rotateX(Math.PI / 2), (x, y, z) => x > 0 && Math.abs(Math.atan2(y, x)) < 0.35 ? DARK : Math.abs(z) < 0.045 ? trim : main, at(0.08, 0.785, 0));
    paint.box(0.16, 0.05, 0.12, '#f2c318', at(-0.38, 1.05, 0));

    // Suspension arms.
    for (const s of [1, -1]) {
      const f = FRONT.x, r = REAR.x, zf = s * 0.62, zr = s * 0.56;
      carbon.rod([f + 0.32, 0.4, s * 0.17], [f, 0.47, zf], 0.013, CARBON); carbon.rod([f - 0.3, 0.45, s * 0.21], [f, 0.47, zf], 0.013, CARBON);
      carbon.rod([f + 0.3, 0.2, s * 0.17], [f, 0.22, zf], 0.013, CARBON); carbon.rod([f - 0.32, 0.18, s * 0.2], [f, 0.22, zf], 0.013, CARBON);
      carbon.rod([f + 0.06, 0.24, s * 0.62], [f - 0.02, 0.5, s * 0.21], 0.011, CARBON);
      carbon.rod([r + 0.5, 0.36, s * 0.2], [r, 0.5, zr], 0.015, CARBON); carbon.rod([r - 0.18, 0.36, s * 0.12], [r, 0.5, zr], 0.015, CARBON);
      carbon.rod([r + 0.45, 0.17, s * 0.2], [r, 0.2, zr], 0.015, CARBON); carbon.rod([r - 0.2, 0.2, s * 0.12], [r, 0.2, zr], 0.015, CARBON);
      carbon.rod([r, 0.34, s * 0.1], [r, 0.34, zr], 0.03, CARBON, 6);
    }
    return { paint: paint.build(), carbon: carbon.build() };
  }

  // One wheel of radius 1 and width 1, axle along z. Scaled for front and rear.
  function wheelGeometry() {
    const b = new Builder(), rim = 0.64;
    const profile = [[rim, -0.5], [0.76, -0.52], [0.84, -0.515], [0.94, -0.48], [1, -0.38], [1, 0.38], [0.94, 0.48], [0.84, 0.515], [0.76, 0.52], [rim, 0.5]].map(p => new T.Vector2(...p));
    const tyre = new T.LatheGeometry(profile, 30);
    b.add(tyre, (x, y, z) => { const r = Math.hypot(x, z) / 0.995; return r > 0.755 && r < 0.84 && Math.abs(y) > 0.45 ? '#e23a34' : r > 0.96 ? '#2a2b2d' : '#17181a'; }, at(0, 0, 0, 0, Math.PI / 2));
    for (const s of [1, -1]) {
      // Wheel cover with lighter blades, so that you can see it turn.
      const disc = new T.CircleGeometry(rim, 30);
      b.add(disc, (x, y) => { const a = Math.atan2(y, x) / (Math.PI * 2) * 5, k = a - Math.floor(a), r = Math.hypot(x, y); return r < 0.13 ? '#c9ced1' : k < 0.2 ? '#9aa1a6' : '#2d3135'; }, at(0, 0, s * 0.44, s > 0 ? 0 : Math.PI));
      b.add(new T.RingGeometry(rim * 0.93, rim, 30, 1), METAL, at(0, 0, s * 0.46, s > 0 ? 0 : Math.PI));
    }
    return b.build();
  }

  function flapGeometry() {
    return new Builder().add(foil([[-0.495, 0, 0, 0.2, 0.5, 0.025], [0.495, 0, 0, 0.2, 0.5, 0.025]], 1), '#ffffff').build();
  }

  function letterTexture(team) {
    return canvasTexture(512, 96, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      g.fillStyle = team.trim; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = 'italic 900 78px Archivo, "Arial Black", Arial, sans-serif';
      g.fillText(team.name, w / 2, h / 2 + 4);
    });
  }

  // Everything about the look of the cars in one race. Bodies are one mesh each; wheels, flaps and shadows are shared.
  class CarSet {
    constructor(scene, envMap, max = 11) {
      this.scene = scene;
      this.paint = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.08, envMap, envMapIntensity: 0.75 });
      this.carbon = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.2, envMap, envMapIntensity: 0.45 });
      this.rubber = new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0, envMap, envMapIntensity: 0.3 });
      this.models = {};
      for (const t of TEAMS) this.models[t.id] = Object.assign(bodyGeometry(t), { sign: new T.MeshBasicMaterial({ map: letterTexture(t), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }) });
      this.wheels = new T.InstancedMesh(wheelGeometry(), this.rubber, max * 4);
      this.flaps = new T.InstancedMesh(flapGeometry(), this.paint, max);
      this.flaps.setColorAt(0, color('#ffffff'));
      const shade = canvasTexture(64, 128, (g, w, h) => {
        const p = g.createRadialGradient(w / 2, w / 2, 4, w / 2, w / 2, w / 2);
        p.addColorStop(0, 'rgba(8,12,18,.85)'); p.addColorStop(0.62, 'rgba(8,12,18,.6)'); p.addColorStop(1, 'rgba(8,12,18,0)');
        g.setTransform(1, 0, 0, h / w, 0, 0); g.fillStyle = p; g.fillRect(0, 0, w, w);
      });
      const flat = new T.PlaneGeometry(2.3, 5.6); flat.rotateX(-Math.PI / 2); flat.rotateY(-Math.PI / 2);
      this.shadows = new T.InstancedMesh(flat, new T.MeshBasicMaterial({ map: shade, transparent: true, depthWrite: false, opacity: 0.75, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), max);
      this.lampOn = new T.MeshBasicMaterial({ color: '#ff2a1f' });
      this.lampOff = new T.MeshBasicMaterial({ color: '#5a0c0a' });
      this.lamp = new T.BoxGeometry(0.04, 0.12, 0.09);
      for (const m of [this.wheels, this.flaps, this.shadows]) { m.frustumCulled = false; m.count = 0; scene.add(m); }
      this.wheels.castShadow = true; this.flaps.castShadow = true; this.shadows.renderOrder = 2;
      this.cars = [];
    }

    clear() {
      for (const c of this.cars) this.scene.remove(c.group);
      this.cars = [];
      this.wheels.count = this.flaps.count = this.shadows.count = 0;
    }

    addCar(teamId, ghost) {
      const team = TEAMS.find(t => t.id === teamId) || TEAMS[0], model = this.models[team.id], group = new T.Group();
      let paint = this.paint, carbon = this.carbon;
      if (ghost) paint = carbon = new T.MeshBasicMaterial({ color: '#bff3ff', transparent: true, opacity: 0.3, depthWrite: false });
      const parts = [new T.Mesh(model.paint, paint), new T.Mesh(model.carbon, carbon)];
      parts.forEach(p => { p.castShadow = !ghost; group.add(p); });
      const sign = new T.Mesh(new T.PlaneGeometry(0.92, 0.17), model.sign);
      sign.position.set(-2.27, 0.862, 0); sign.rotation.set(0, -Math.PI / 2, 0); sign.rotateX(-1.28);
      if (!ghost) group.add(sign);
      const lamp = new T.Mesh(this.lamp, this.lampOff);
      lamp.position.set(-2.14, 0.33, 0); if (!ghost) group.add(lamp);
      this.scene.add(group);
      const car = { group, lamp, ghost, team, spin: 0, open: 0, pitch: 0, roll: 0, bump: 0, slot: this.cars.filter(c => !c.ghost).length };
      this.cars.push(car);
      if (!ghost) {
        this.flaps.setColorAt(car.slot, color(team.trim)); this.flaps.instanceColor.needsUpdate = true;
        this.wheels.count = (car.slot + 1) * 4; this.flaps.count = this.shadows.count = car.slot + 1;
      }
      return car;
    }

    // Set one car's place from its simulation state, blended between two steps.
    pose(car, s, dt, t) {
      const g = car.group, H = GP.groundHeight, cp = Math.cos(s.psi), sp = Math.sin(s.psi);
      const hF = H(s.x + cp * CAR.front, s.z + sp * CAR.front), hB = H(s.x - cp * CAR.rear, s.z - sp * CAR.rear);
      const hR = H(s.x - sp * 0.8, s.z + cp * 0.8), hL = H(s.x + sp * 0.8, s.z - cp * 0.8);
      const ease = Math.min(1, dt * 12);
      car.pitch += (clamp((s.ax || 0) * 0.00055, -0.03, 0.02) - car.pitch) * ease;
      car.roll += (clamp((s.ay || 0) * -0.0007, -0.035, 0.035) - car.roll) * ease;
      const rough = (s.rough || 0) * clamp(s.vx / 30, 0, 1);
      car.bump += ((Math.sin(t * 71 + car.slot) + Math.sin(t * 113)) * 0.014 * rough - car.bump) * Math.min(1, dt * 40);
      const y = (hF * CAR.rear + hB * CAR.front) / CAR.base;
      const slope = Math.atan2(hF - hB, CAR.base), bank = -Math.atan2(hR - hL, 1.6);
      g.position.set(s.x, y + car.bump, s.z);
      g.rotation.set(bank + car.roll, -s.psi, slope + car.pitch, 'YZX');
      g.updateMatrixWorld(true);
      if (car.ghost) return;

      // Wheels stay on the ground while the body leans.
      car.spin -= (s.vx || 0) / 0.36 * dt;
      const base = CarSet.m.compose(CarSet.v.set(s.x, y, s.z), CarSet.q.setFromEuler(CarSet.e.set(bank, -s.psi, slope, 'YZX')), CarSet.one);
      for (let i = 0; i < 4; i++) {
        const w = i < 2 ? FRONT : REAR, side = i % 2 ? 1 : -1;
        const jump = rough ? Math.sin(t * 90 + i * 2.1) * 0.012 * rough : 0;
        CarSet.e.set(0, i < 2 ? -(s.steer || 0) : 0, 0, 'YXZ');
        CarSet.a.compose(CarSet.v.set(w.x, w.r + jump, w.z * side), CarSet.q.setFromEuler(CarSet.e), CarSet.s.set(w.r, w.r, w.w));
        CarSet.b.makeRotationZ(car.spin);
        this.wheels.setMatrixAt(car.slot * 4 + i, CarSet.a.premultiply(base).multiply(CarSet.b));
      }
      // The rear flap lies flat on the straights, as on current cars.
      const straight = s.vx > 55 && s.throttle > 0.9 && Math.abs(s.ay || 0) < 14 ? 1 : 0;
      car.open += (straight - car.open) * Math.min(1, dt * 9);
      CarSet.e.set(0, 0, car.open * 0.46);
      CarSet.a.compose(CarSet.v.set(FLAP.x, FLAP.y, 0), CarSet.q.setFromEuler(CarSet.e), CarSet.one);
      this.flaps.setMatrixAt(car.slot, CarSet.a.premultiply(g.matrixWorld));
      this.shadows.setMatrixAt(car.slot, CarSet.b.makeTranslation(-0.1, 0.03, 0).premultiply(base));
      car.lamp.material = s.brake > 0.1 || (s.throttle < 0.05 && Math.sin(t * 24) > 0) ? this.lampOn : this.lampOff;
    }

    commit() { for (const m of [this.wheels, this.flaps, this.shadows]) m.instanceMatrix.needsUpdate = true; }
  }
  CarSet.m = new T.Matrix4(); CarSet.a = new T.Matrix4(); CarSet.b = new T.Matrix4();
  CarSet.v = new T.Vector3(); CarSet.s = new T.Vector3(); CarSet.one = new T.Vector3(1, 1, 1);
  CarSet.q = new T.Quaternion(); CarSet.e = new T.Euler();

  GP.CarSet = CarSet;
})(window);
