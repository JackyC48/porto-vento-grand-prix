/* Smoke, dust and sparks, tyre marks, and the coloured driving line. */
(function (root) {
  'use strict';
  const GP = root.GP, T = root.THREE;
  if (!T) return;
  const { clamp, lerp } = GP.util;
  const H = GP.groundHeight;

  /* ---------- Smoke, dust and sparks ---------- */

  class Particles {
    constructor(scene, max = 420) {
      this.max = max; this.next = 0;
      this.pos = new Float32Array(max * 3); this.look = new Float32Array(max * 4); this.size = new Float32Array(max);
      this.list = Array.from({ length: max }, () => ({ life: 0 }));
      const g = this.geometry = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(this.pos, 3));
      g.setAttribute('look', new T.BufferAttribute(this.look, 4));
      g.setAttribute('size', new T.BufferAttribute(this.size, 1));
      this.material = new T.ShaderMaterial({
        transparent: true, depthWrite: false, uniforms: { scale: { value: 500 } },
        vertexShader: `attribute vec4 look; attribute float size; uniform float scale; varying vec4 c;
          void main(){ c = look; vec4 v = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * v; gl_PointSize = min(size * scale / max(-v.z, .5), 220.); }`,
        fragmentShader: `varying vec4 c;
          void main(){ float d = length(gl_PointCoord - .5) * 2.; float a = c.a * (1. - smoothstep(.25, 1., d)); if (a < .01) discard; gl_FragColor = vec4(c.rgb, a);
            #include <colorspace_fragment>
          }`
      });
      const m = new T.Points(g, this.material); m.frustumCulled = false; m.renderOrder = 5;
      scene.add(m);
    }
    emit(x, y, z, vx, vy, vz, color, alpha, size, grow, life, fall = 0) {
      const p = this.list[this.next]; this.next = (this.next + 1) % this.max;
      Object.assign(p, { x, y, z, vx, vy, vz, color, alpha, size, grow, life, full: life, fall });
    }
    update(dt) {
      this.list.forEach((p, i) => {
        if (p.life <= 0) { this.look[i * 4 + 3] = 0; this.size[i] = 0; return; }
        p.life -= dt; p.vy -= p.fall * dt;
        const drag = Math.exp(-dt * (p.fall ? 0.4 : 1.6));
        p.vx *= drag; p.vz *= drag; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt; p.size += p.grow * dt;
        const ground = p.fall ? H(p.x, p.z) + 0.03 : -1e9;
        if (p.y < ground) { p.y = ground; p.vy = Math.abs(p.vy) * 0.4; }
        this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
        this.look[i * 4] = p.color.r; this.look[i * 4 + 1] = p.color.g; this.look[i * 4 + 2] = p.color.b;
        this.look[i * 4 + 3] = p.alpha * clamp(p.life / p.full, 0, 1); this.size[i] = p.size;
      });
      for (const k of ['position', 'look', 'size']) this.geometry.attributes[k].needsUpdate = true;
    }
    clear() { this.list.forEach(p => { p.life = 0; }); }
  }

  const SMOKE = new T.Color('#e9ebec'), DUST = { grass: new T.Color('#a99d63'), gravel: new T.Color('#dcc99c') }, SPARK = new T.Color('#ffb84a');

  // Decide what each car throws up this frame.
  function carEffects(particles, marks, c, dt, near) {
    if (!near) return;
    const cp = Math.cos(c.psi), sp = Math.sin(c.psi), v = Math.hypot(c.vx, c.vy);
    const wx = cp * c.vx - sp * c.vy, wz = sp * c.vx + cp * c.vy;
    const chance = r => Math.random() < r * dt;
    for (const side of [-1, 1]) {
      const x = c.x - cp * 1.62 - sp * 0.76 * side, z = c.z - sp * 1.62 + cp * 0.76 * side, y = H(x, z);
      const slide = clamp((c.slip - 1.25) * 0.9, 0, 1) * clamp(v / 18, 0, 1), locked = c.lock * clamp((v - 20) / 25, 0, 1), spin = c.spin * clamp(1 - v / 32, 0, 1);
      const burn = c.ground === 'road' ? Math.max(slide, spin * 0.8, locked * 0.35) : 0;
      if (burn > 0.08 && chance(70 * burn)) particles.emit(x, y + 0.15, z, wx * 0.25 + (Math.random() - 0.5) * 2, 0.5 + Math.random(), wz * 0.25 + (Math.random() - 0.5) * 2, SMOKE, 0.34 * burn + 0.08, 0.7, 2.6, 0.9 + Math.random() * 0.5);
      if (c.ground !== 'road' && v > 7 && chance(55 * clamp(v / 40, 0.2, 1))) particles.emit(x, y + 0.2, z, wx * 0.35 + (Math.random() - 0.5) * 3, 1 + Math.random() * 1.8, wz * 0.35 + (Math.random() - 0.5) * 3, DUST[c.ground], 0.5, 0.9, 3.4, 0.8 + Math.random() * 0.6);
      marks.add(c.id * 2 + (side > 0 ? 1 : 0), x, y, z, cp, sp, burn > 0.12 || (c.ground !== 'road' && v > 6) ? (c.ground === 'road' ? 0.1 + burn * 0.5 : 0.2) : 0);
    }
    // Sparks from the floor through fast dips, over kerbs and against the wall.
    const scrape = (v > 74 && c.press > 3.4 ? 0.7 : 0) + (c.rough >= 1 && c.ground === 'road' && v > 55 ? 0.35 : 0);
    const spray = c.hit > 2.5 ? 26 : chance(60 * scrape) ? 2 : 0;
    for (let k = 0; k < spray; k++) particles.emit(c.x - cp * 1.9 + (Math.random() - 0.5), H(c.x, c.z) + 0.08, c.z - sp * 1.9 + (Math.random() - 0.5), wx * (0.5 + Math.random() * 0.35) + (Math.random() - 0.5) * 7, 1 + Math.random() * 3.6, wz * (0.5 + Math.random() * 0.35) + (Math.random() - 0.5) * 7, SPARK, 1, 0.09 + Math.random() * 0.06, 0, 0.35 + Math.random() * 0.5, 12);
  }

  /* ---------- Tyre marks ---------- */

  class Marks {
    constructor(scene, max = 1400) {
      this.max = max; this.next = 0; this.last = new Map();
      this.pos = new Float32Array(max * 18); this.col = new Float32Array(max * 24);
      const g = this.geometry = new T.BufferGeometry();
      g.setAttribute('position', new T.BufferAttribute(this.pos, 3).setUsage(T.DynamicDrawUsage));
      g.setAttribute('color', new T.BufferAttribute(this.col, 4).setUsage(T.DynamicDrawUsage));
      const m = new T.Mesh(g, new T.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }));
      m.frustumCulled = false; m.renderOrder = 1; scene.add(m);
    }
    // Called for every tyre in every frame, with how dark its mark should be now. Marks fade in and out along the road.
    add(key, x, y, z, cp, sp, want) {
      const old = this.last.get(key), w = 0.16, at = dark => ({ x, z, dark, l: [x + sp * w, y + 0.03, z - cp * w], r: [x - sp * w, y + 0.03, z + cp * w] });
      if (!old) { if (want) this.last.set(key, at(0)); return; }
      const d = Math.hypot(x - old.x, z - old.z);
      if (d < 0.7) return;
      const now = at(d > 6 ? 0 : want > old.dark ? Math.min(want, old.dark + 0.09) : Math.max(want, old.dark - 0.09));
      if (d < 6) {
        const i = this.next; this.next = (this.next + 1) % this.max;
        [old, old, now, old, now, now].forEach((p, k) => { this.pos.set(k === 0 || k === 2 || k === 5 ? p.l : p.r, i * 18 + k * 3); this.col.set([0.012, 0.012, 0.014, p.dark], i * 24 + k * 4); });
        this.dirty = true;
      }
      if (now.dark || want) this.last.set(key, now); else this.last.delete(key);
    }
    update() { if (this.dirty) { this.geometry.attributes.position.needsUpdate = true; this.geometry.attributes.color.needsUpdate = true; this.dirty = false; } }
    clear() { this.pos.fill(0); this.last.clear(); this.dirty = true; }
  }

  /* ---------- Driving line ---------- */

  // Arrows on the road ahead: green to stay flat out, amber to ease off, red to brake.
  class GuideLine {
    constructor(scene, track, count = 46, gap = 6) {
      this.track = track; this.count = count; this.gap = gap;
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute([-1.5, 0, -0.42, 0.55, 0, -0.42, 1.5, 0, 0, -1.5, 0, 0.42, -1.5, 0, -0.42, 1.5, 0, 0, -1.5, 0, 0.42, 1.5, 0, 0, 0.55, 0, 0.42], 3));
      this.mesh = new T.InstancedMesh(g, new T.MeshBasicMaterial({ transparent: true, opacity: 0.78, depthWrite: false, side: T.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), count);
      this.mesh.frustumCulled = false; this.mesh.renderOrder = 2;
      for (let i = 0; i < count; i++) this.mesh.setColorAt(i, new T.Color('#ffffff'));
      scene.add(this.mesh);
      this.go = new T.Color('#21c46b'); this.ease = new T.Color('#ffc21a'); this.stop = new T.Color('#ff2d23');
      this.m = new T.Matrix4(); this.q = new T.Quaternion(); this.e = new T.Euler(); this.v = new T.Vector3(); this.s = new T.Vector3(); this.c = new T.Color();
    }
    update(car, shown) {
      this.mesh.visible = shown;
      if (!shown) return;
      const { track, gap } = this, first = Math.ceil((car.s + 7) / gap);
      for (let k = 0; k < this.count; k++) {
        const s = (first + k) * gap, a = track.place(s - 1.5, track.at(track.line, s - 1.5)), b = track.place(s + 1.5, track.at(track.line, s + 1.5));
        const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2, ya = H(a.x, a.z), yb = H(b.x, b.z);
        const fade = Math.min(1, (this.count - k) / 10);
        this.e.set(0, -Math.atan2(b.z - a.z, b.x - a.x), Math.atan2(yb - ya, 3), 'YXZ');
        this.mesh.setMatrixAt(k, this.m.compose(this.v.set(x, (ya + yb) / 2 + 0.05, z), this.q.setFromEuler(this.e), this.s.set(fade, 1, fade)));
        const over = car.vx / (Math.min(track.at(track.speedLine, s), 97) * 0.985);
        if (over < 1) this.c.copy(this.go).lerp(this.ease, clamp((over - 0.93) / 0.07, 0, 1)); else this.c.copy(this.ease).lerp(this.stop, clamp((over - 1) / 0.08, 0, 1));
        this.mesh.setColorAt(k, this.c);
      }
      this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor.needsUpdate = true;
    }
  }

  GP.effects = { Particles, Marks, GuideLine, carEffects };
})(window);
