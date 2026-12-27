/* Helpers for building models out of many small parts that end up in a single mesh. */
(function (root) {
  'use strict';
  const GP = root.GP, T = root.THREE;
  if (!T) return;                        // three.js did not load; main.js shows a message

  const cache = new Map();
  const color = c => {
    if (typeof c !== 'string') return c;
    if (!cache.has(c)) cache.set(c, new T.Color(c));
    return cache.get(c);
  };

  // Position, turn and size as one matrix.
  const at = (x, y, z, ry = 0, rx = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
    new T.Matrix4().compose(new T.Vector3(x, y, z), new T.Quaternion().setFromEuler(new T.Euler(rx, ry, rz, 'YXZ')), new T.Vector3(sx, sy, sz));

  class Builder {
    constructor() { this.pos = []; this.nor = []; this.col = []; }

    // paint is a colour, or a function (x, y, z, nx, ny, nz, strip) => colour. It is asked once per triangle, or once
    // per four-sided patch on a skin(), where strip counts the patches around the ring (-1 on the end caps).
    add(geometry, paint, matrix) {
      const g = geometry.index ? geometry.toNonIndexed() : geometry, { patches = 0, around = 1 } = geometry.userData;
      const p = g.attributes.position, n = g.attributes.normal;
      const turn = matrix && new T.Matrix3().getNormalMatrix(matrix);
      const v = new T.Vector3(), w = new T.Vector3();
      for (let i = 0, size; i < p.count; i += size) {
        const patch = i / 6 < patches;
        size = patch ? 6 : 3;
        let c = paint;
        if (typeof paint === 'function') {
          const mean = (a, f) => { let t = 0; for (let k = i; k < i + size; k++) t += a[f](k); return t / size; };
          c = paint(mean(p, 'getX'), mean(p, 'getY'), mean(p, 'getZ'), mean(n, 'getX'), mean(n, 'getY'), mean(n, 'getZ'), patch ? (i / 6) % around : -1);
        }
        c = color(c);
        for (let k = i; k < i + size; k++) {
          v.fromBufferAttribute(p, k); w.fromBufferAttribute(n, k);
          if (matrix) { v.applyMatrix4(matrix); w.applyMatrix3(turn).normalize(); }
          this.pos.push(v.x, v.y, v.z); this.nor.push(w.x, w.y, w.z); this.col.push(c.r, c.g, c.b);
        }
      }
      return this;
    }
    box(w, h, d, paint, matrix) { return this.add(new T.BoxGeometry(w, h, d), paint, matrix); }
    tube(top, bottom, h, sides, paint, matrix) { return this.add(new T.CylinderGeometry(top, bottom, h, sides), paint, matrix); }
    // A thin bar between two points.
    rod(a, b, r, paint, sides = 5) {
      const p = new T.Vector3(...a), q = new T.Vector3(...b), d = q.clone().sub(p);
      const m = new T.Matrix4().compose(p.clone().add(q).multiplyScalar(0.5), new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), d.clone().normalize()), new T.Vector3(1, 1, 1));
      return this.add(new T.CylinderGeometry(r, r, d.length(), sides), paint, m);
    }
    build() {
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3));
      g.setAttribute('normal', new T.Float32BufferAttribute(this.nor, 3));
      g.setAttribute('color', new T.Float32BufferAttribute(this.col, 3));
      return g;
    }
  }

  // Stretches a surface over a row of rings with the same number of points, with flat ends.
  function skin(rings) {
    const m = rings[0].length, pos = [], idx = [];
    rings.forEach(r => r.forEach(p => pos.push(p[0], p[1], p[2])));
    for (let i = 0; i + 1 < rings.length; i++) for (let j = 0; j < m; j++) {
      const a = i * m + j, b = i * m + (j + 1) % m;
      idx.push(a, b, a + m, b, b + m, a + m);
    }
    for (const [r, flip] of [[rings[0], false], [rings[rings.length - 1], true]]) {
      const o = pos.length / 3, c = [0, 1, 2].map(k => r.reduce((s, p) => s + p[k], 0) / m);
      r.forEach(p => pos.push(p[0], p[1], p[2])); pos.push(...c);
      for (let j = 0; j < m; j++) { const a = o + j, b = o + (j + 1) % m; flip ? idx.push(a, b, o + m) : idx.push(b, a, o + m); }
    }
    // Make sure the outside faces outwards whichever way the rings run.
    let volume = 0;
    for (let i = 0; i < idx.length; i += 3) {
      const [a, b, c] = [idx[i] * 3, idx[i + 1] * 3, idx[i + 2] * 3];
      volume += pos[a] * (pos[b + 1] * pos[c + 2] - pos[b + 2] * pos[c + 1]) - pos[a + 1] * (pos[b] * pos[c + 2] - pos[b + 2] * pos[c]) + pos[a + 2] * (pos[b] * pos[c + 1] - pos[b + 1] * pos[c]);
    }
    if (volume < 0) for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 1]] = [idx[i + 1], idx[i]];
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    g.userData = { patches: (rings.length - 1) * m, around: m };
    return g;
  }

  // Smooth values between listed rows of numbers.
  function through(rows, steps) {
    const out = [], n = rows.length;
    for (let i = 0; i < n - 1; i++) for (let k = 0; k < steps; k++) {
      const t = k / steps, a = rows[Math.max(0, i - 1)], b = rows[i], c = rows[i + 1], d = rows[Math.min(n - 1, i + 2)];
      out.push(b.map((_, q) => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t * t * t)));
    }
    out.push(rows[n - 1]);
    return out;
  }

  // Body panel along x. Each row: x, bottom, top, half width, centre z, squareness (2 = oval, 5 = nearly a box).
  function loft(rows, around = 24, steps = 4) {
    return skin(through(rows, steps).map(([x, lo, hi, w, cz, e]) => {
      const ring = [], power = 2 / e;
      for (let j = 0; j < around; j++) {
        const t = (j + 0.5) / around * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
        ring.push([x, (lo + hi) / 2 + Math.sign(s) * Math.abs(s) ** power * (hi - lo) / 2, cz + Math.sign(c) * Math.abs(c) ** power * w]);
      }
      return ring;
    }));
  }

  // Wing across z. Each row: z, leading edge x, leading edge y, chord, upward tilt, thickness.
  function foil(rows, steps = 3) {
    return skin(through(rows, steps).map(([z, x, y, chord, tilt, thick]) => {
      const ring = [], c = Math.cos(tilt), s = Math.sin(tilt);
      for (const [a, b] of [[0, 0], [0.12, 0.5], [0.5, 0.42], [1, 0.06], [1, -0.06], [0.5, -0.42], [0.12, -0.5]]) {
        const u = a * chord, v = b * thick;
        ring.push([x - u * c - v * s, y + u * s + v * c, z]);
      }
      return ring;
    }));
  }

  // Text or drawing on a canvas, as a texture.
  function canvasTexture(w, h, draw, repeat) {
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    draw(cv.getContext('2d'), w, h);
    const t = new T.CanvasTexture(cv);
    t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8;
    if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping;
    return t;
  }

  GP.shapes = { Builder, skin, loft, foil, through, at, color, canvasTexture };
})(window);
