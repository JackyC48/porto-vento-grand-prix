/* Circuit geometry: centre line, terrain height, kerbs, run-off, barriers and racing line.
   No drawing code here, so the same file runs in the browser and in the Node tests.

   Conventions used everywhere in the game:
   x runs east, z runs south, y is up. Heading 0 points east and grows clockwise seen from above.
   "lat" is the sideways distance from the centre line in metres, positive to the driver's right.
   Curvature is positive in a right-hand corner. */
(function (root) {
  'use strict';
  const GP = root.GP = root.GP || {};

  const PORTO_VENTO = {
    name: 'Porto Vento',
    halfWidth: 7.5,
    // Corner points of the centre line, driven clockwise. r is the corner radius.
    points: [
      { x: -430, z: 380, r: 31 },
      { x: -340, z: 128, r: 110 },
      { x: -462, z: -92, r: 100 },
      { x: -350, z: -322, r: 68 },
      { x: -120, z: -392, r: 420 },
      { x: 96, z: -404, r: 42 },
      { x: 128, z: -96, r: 26 },
      { x: 296, z: -236, r: 420 },
      { x: 430, z: -322, r: 130 },
      { x: 722, z: -268, r: 92 },
      { x: 792, z: -28, r: 46 },
      { x: 512, z: 62, r: 33 },
      { x: 584, z: 226, r: 58 },
      { x: 872, z: 178, r: 48 },
      { x: 896, z: 380, r: 60 }
    ],
    // Metres of straight between the start line and the first corner point.
    startBeforeFirstPoint: 400
  };

  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const wrapAngle = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };

  /* ---------- Terrain ---------- */

  // Height of the ground in metres above the sea. Broad shapes only, so the road can lie straight on it.
  const HILLS = [
    // x, z, radius, height
    [-330, -330, 230, 11],
    [90, -470, 260, 9],
    [140, -90, 170, -7],
    [430, -330, 210, 7],
    [800, 60, 170, -4],
    [520, 130, 170, -5],
    [150, 130, 190, 7],
    [-640, -140, 260, 16],
    [360, -720, 330, 46],
    [-300, -820, 380, 70],
    [900, -640, 330, 40],
    [-1000, -420, 380, 62],
    [1250, -300, 300, 34]
  ];
  function groundHeight(x, z) {
    // The land climbs from the harbour in the south to the ridge in the north.
    let h = 5 + 19 * smooth(330, -330, z) + 30 * smooth(-520, -1300, z);
    for (const [hx, hz, r, a] of HILLS) {
      const d2 = ((x - hx) ** 2 + (z - hz) ** 2) / (r * r);
      if (d2 < 9) h += a * Math.exp(-d2 * 1.6);
    }
    // Shoreline: south of the harbour wall and east of the headland the ground drops into the sea.
    const south = smooth(438, 474, z);
    const east = smooth(1010, 1090, x + 0.18 * (z - 100));
    const west = smooth(-900, -1050, x) * smooth(120, 300, z);
    const sea = Math.max(south, east, west);
    return lerp(h, -9, sea);
  }

  /* ---------- Centre line ---------- */

  function roundedPolygon(points, step) {
    const n = points.length, out = [];
    const legs = points.map((p, i) => {
      const a = points[(i + n - 1) % n], b = points[(i + 1) % n];
      const inX = p.x - a.x, inZ = p.z - a.z, outX = b.x - p.x, outZ = b.z - p.z;
      const li = Math.hypot(inX, inZ), lo = Math.hypot(outX, outZ);
      const h0 = Math.atan2(inZ, inX), h1 = Math.atan2(outZ, outX);
      const turn = wrapAngle(h1 - h0);
      const tan = p.r * Math.tan(Math.abs(turn) / 2);
      return { p, li, lo, h0, h1, turn, tan };
    });
    legs.forEach((c, i) => {
      const next = legs[(i + 1) % n];
      if (c.tan + next.tan > c.lo + 1e-6) throw new Error('Corners ' + (i + 1) + ' and ' + (i + 2) + ' overlap');
    });
    legs.forEach((c, i) => {
      const next = legs[(i + 1) % n];
      // Arc around this corner point.
      const sx = c.p.x - Math.cos(c.h0) * c.tan, sz = c.p.z - Math.sin(c.h0) * c.tan;
      const side = Math.sign(c.turn);
      const cx = sx - Math.sin(c.h0) * c.p.r * side, cz = sz + Math.cos(c.h0) * c.p.r * side;
      const arc = Math.abs(c.turn) * c.p.r, m = Math.max(2, Math.round(arc / step));
      for (let k = 0; k < m; k++) {
        const h = c.h0 + c.turn * k / m;
        out.push([cx + Math.sin(h) * c.p.r * side, cz - Math.cos(h) * c.p.r * side]);
      }
      // Straight to the start of the next arc.
      const ex = c.p.x + Math.cos(c.h1) * c.tan, ez = c.p.z + Math.sin(c.h1) * c.tan;
      const len = c.lo - c.tan - next.tan, q = Math.max(1, Math.round(len / step));
      for (let k = 0; k < q; k++) out.push([ex + Math.cos(c.h1) * len * k / q, ez + Math.sin(c.h1) * len * k / q]);
    });
    return out;
  }

  // Even spacing around a closed loop.
  function resample(loop, count) {
    const n = loop.length, cum = [0];
    for (let i = 0; i < n; i++) {
      const a = loop[i], b = loop[(i + 1) % n];
      cum.push(cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]));
    }
    const total = cum[n], out = [];
    let j = 0;
    for (let i = 0; i < count; i++) {
      const d = total * i / count;
      while (cum[j + 1] < d) j++;
      const t = (d - cum[j]) / (cum[j + 1] - cum[j]);
      const a = loop[j], b = loop[(j + 1) % n];
      out.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]);
    }
    return { pts: out, total };
  }

  // Repeated box blur on closed loops: turns the sudden start of each arc into a gradual one.
  function blurLoop(values, radius, passes) {
    const n = values.length;
    let src = Float64Array.from(values);
    for (let p = 0; p < passes; p++) {
      const dst = new Float64Array(n);
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += src[(k + n) % n];
      for (let i = 0; i < n; i++) {
        dst[i] = sum / (2 * radius + 1);
        sum += src[(i + radius + 1) % n] - src[(i - radius + n) % n];
      }
      src = dst;
    }
    return src;
  }

  /* ---------- Track ---------- */

  class Track {
    constructor(def) {
      this.def = def;
      this.name = def.name;
      this.buildCentre(def);
      this.findCorners();
      this.buildEdges(def);
      this.buildRacingLine();
    }

    buildCentre(def) {
      const raw = resample(roundedPolygon(def.points, 1), 5000).pts;
      const bx = blurLoop(raw.map(p => p[0]), 7, 3), bz = blurLoop(raw.map(p => p[1]), 7, 3);
      const blurred = Array.from(bx, (x, i) => [x, bz[i]]);
      const rough = resample(blurred, 5000);
      const n = this.n = Math.round(rough.total / 2);
      let { pts, total } = resample(blurred, n);

      // Rotate the list so that sample 0 is the start line.
      const p0 = def.points[0], pPrev = def.points[def.points.length - 1];
      const L = Math.hypot(p0.x - pPrev.x, p0.z - pPrev.z);
      const sx = p0.x + (pPrev.x - p0.x) / L * def.startBeforeFirstPoint;
      const sz = p0.z + (pPrev.z - p0.z) / L * def.startBeforeFirstPoint;
      let best = 0, bd = 1e9;
      pts.forEach((p, i) => { const d = Math.hypot(p[0] - sx, p[1] - sz); if (d < bd) { bd = d; best = i; } });
      pts = pts.slice(best).concat(pts.slice(0, best));

      this.length = total;
      this.ds = total / n;
      const F = () => new Float64Array(n);
      this.x = F(); this.z = F(); this.y = F();
      this.tx = F(); this.tz = F(); this.h = F(); this.k = F();
      for (let i = 0; i < n; i++) { this.x[i] = pts[i][0]; this.z[i] = pts[i][1]; }
      for (let i = 0; i < n; i++) {
        const a = (i + n - 1) % n, b = (i + 1) % n;
        const dx = this.x[b] - this.x[a], dz = this.z[b] - this.z[a], l = Math.hypot(dx, dz);
        this.tx[i] = dx / l; this.tz[i] = dz / l;
        this.h[i] = Math.atan2(dz, dx);
        this.y[i] = groundHeight(this.x[i], this.z[i]);
      }
      const k = F();
      for (let i = 0; i < n; i++) {
        const a = (i + n - 1) % n, b = (i + 1) % n;
        k[i] = wrapAngle(this.h[b] - this.h[a]) / (2 * this.ds);
      }
      this.k = blurLoop(k, 2, 2);

      // Gradient (climb per metre) and how sharply the road bends up (+, a dip) or down (-, a crest).
      const grade = F(), bend = F(), q = 5, span = q * this.ds;
      for (let i = 0; i < n; i++) {
        const a = this.y[(i + n - q) % n], b = this.y[(i + q) % n];
        grade[i] = (b - a) / (2 * span);
        bend[i] = (b - 2 * this.y[i] + a) / (span * span);
      }
      this.grade = grade; this.bend = blurLoop(bend, 3, 2);
    }

    findCorners() {
      const n = this.n, on = i => Math.abs(this.k[(i + n) % n]) > 1 / 260;
      const list = [];
      let i = 0;
      while (i < n && on(i)) i++;             // the start line is on a straight
      for (; i < n; i++) {
        if (!on(i)) continue;
        const dir = Math.sign(this.k[i]), from = i;
        let apex = i;
        while (i < n && on(i) && Math.sign(this.k[i]) === dir) {
          if (Math.abs(this.k[i]) > Math.abs(this.k[apex])) apex = i;
          i++;
        }
        const to = i - 1;
        // Use the middle of the arc as the apex: curvature is flat along most of it.
        const strong = [];
        for (let q = from; q <= to; q++) if (Math.abs(this.k[q]) > 0.9 * Math.abs(this.k[apex])) strong.push(q);
        apex = strong[strong.length >> 1];
        let turn = 0;
        for (let q = from; q <= to; q++) turn += this.k[q] * this.ds;
        if (Math.abs(turn) > 0.12) list.push({ from, to, apex, dir, radius: 1 / Math.abs(this.k[apex]), turn });
        i--;
      }
      this.corners = list;
    }

    // Distance from the start line of the spot on the centre line closest to a point (slow, whole lap).
    nearest(x, z) {
      let best = 0, bd = Infinity;
      for (let i = 0; i < this.n; i++) {
        const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      return best;
    }

    buildEdges(def) {
      const n = this.n, ds = this.ds, hw = def.halfWidth;
      this.hw = hw;
      const at = m => ((Math.round(m / ds) % n) + n) % n;
      const L = new Float64Array(n).fill(15), R = new Float64Array(n).fill(15);   // run-off beyond the road edge
      const sL = new Array(n).fill('grass'), sR = new Array(n).fill('grass');
      const set = (arr, a, b, v) => { for (let i = a; i !== (b + 1) % n; i = (i + 1) % n) arr[i] = v; };

      // Wide gravel on the outside of slow corners, where people run out of road.
      this.corners.forEach(c => {
        const slow = c.radius < 60, wide = slow ? 30 : c.radius < 100 ? 24 : 18;
        const a = (c.from - at(slow ? 40 : 10) + n) % n, b = (c.to + at(slow ? 26 : 34)) % n;
        const [w, s] = c.dir > 0 ? [L, sL] : [R, sR];
        for (let i = a; i !== b; i = (i + 1) % n) w[i] = Math.max(w[i], wide);
        set(s, a, b, 'gravel');
      });

      // Start straight: harbour wall and stands on the left, pit wall on the right.
      const finalCorner = this.corners[this.corners.length - 1], first = this.corners[0];
      const a = (finalCorner.to + at(46)) % n, b = (first.from - at(46) + n) % n;
      set(L, a, b, 7); set(R, a, b, 5);
      set(sL, a, b, 'tarmac'); set(sR, a, b, 'tarmac');
      this.pit = { from: a, to: b };

      this.runL = blurLoop(L, 5, 3); this.runR = blurLoop(R, 5, 3);

      // On the inside of a tight corner the run-off cannot be wider than the corner itself.
      for (let i = 0; i < n; i++) {
        const k = this.k[i], cap = Math.abs(k) > 1e-4 ? 0.8 / Math.abs(k) - hw : 1e9;
        if (k > 0) this.runR[i] = Math.min(this.runR[i], cap); else this.runL[i] = Math.min(this.runL[i], cap);
      }
      this.runL = blurLoop(this.runL, 3, 2); this.runR = blurLoop(this.runR, 3, 2);
      this.surfL = sL; this.surfR = sR;
      this.wallL = this.runL.map(v => v + hw); this.wallR = this.runR.map(v => v + hw);

      // Kerbs: inside of each corner, and on the outside where cars run wide on the way out.
      this.kerbL = new Uint8Array(n); this.kerbR = new Uint8Array(n);
      this.kerbW = 1.3;
      this.corners.forEach(c => {
        const inside = c.dir > 0 ? this.kerbR : this.kerbL, outside = c.dir > 0 ? this.kerbL : this.kerbR;
        const len = c.to - c.from;
        set(inside, (c.from + Math.round(len * 0.1)) % n, (c.to - Math.round(len * 0.05) + n) % n, 1);
        set(outside, (c.to - Math.round(len * 0.18) + n) % n, (c.to + at(c.radius < 60 ? 24 : 40)) % n, 1);
        set(outside, (c.from - at(14) + n) % n, (c.from + at(6)) % n, 1);
      });
    }

    /* ---------- Racing line ---------- */

    // The smoothest path that fits on the road: slides points sideways until total bending stops falling.
    buildRacingLine() {
      const margin = 1.35, room = this.hw - margin;
      let step = 32, off = null, count = 0;
      while (step >= 2) {
        const m = Math.floor(this.n / step);
        const next = new Float64Array(m);
        if (off) for (let i = 0; i < m; i++) {
          const f = i * count / m, a = Math.floor(f), t = f - a;
          next[i] = lerp(off[a % count], off[(a + 1) % count], t);
        }
        off = next; count = m;
        const cx = new Float64Array(m), cz = new Float64Array(m), nx = new Float64Array(m), nz = new Float64Array(m);
        for (let i = 0; i < m; i++) {
          const q = Math.round(i * this.n / m) % this.n;
          cx[i] = this.x[q]; cz[i] = this.z[q]; nx[i] = -this.tz[q]; nz[i] = this.tx[q];
        }
        const X = i => cx[i] + nx[i] * off[i], Z = i => cz[i] + nz[i] * off[i];
        const passes = step > 8 ? 900 : 700;
        for (let p = 0; p < passes; p++) {
          for (let i = 0; i < m; i++) {
            const a2 = (i + m - 2) % m, a = (i + m - 1) % m, b = (i + 1) % m, b2 = (i + 2) % m;
            // Zero of the derivative of the summed squared second difference with respect to this point.
            const gx = (4 * (X(a) + X(b)) - X(a2) - X(b2)) / 6 - cx[i];
            const gz = (4 * (Z(a) + Z(b)) - Z(a2) - Z(b2)) / 6 - cz[i];
            const want = gx * nx[i] + gz * nz[i];
            off[i] = clamp(off[i] + 1.2 * (want - off[i]), -room, room);
          }
        }
        step /= 2;
      }
      const n = this.n, line = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const f = i * count / n, a = Math.floor(f);
        line[i] = lerp(off[a % count], off[(a + 1) % count], f - a);
      }
      this.line = blurLoop(line, 3, 2);
      this.lx = new Float64Array(n); this.lz = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        this.lx[i] = this.x[i] - this.tz[i] * this.line[i];
        this.lz[i] = this.z[i] + this.tx[i] * this.line[i];
      }
      const k = new Float64Array(n), len = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const a = (i + n - 2) % n, b = (i + 2) % n;
        const h0 = Math.atan2(this.lz[i] - this.lz[a], this.lx[i] - this.lx[a]);
        const h1 = Math.atan2(this.lz[b] - this.lz[i], this.lx[b] - this.lx[i]);
        const d = Math.hypot(this.lx[b] - this.lx[a], this.lz[b] - this.lz[a]);
        k[i] = wrapAngle(h1 - h0) / (d / 2);
        const e = (i + 1) % n;
        len[i] = Math.hypot(this.lx[e] - this.lx[i], this.lz[e] - this.lz[i]);
      }
      this.lineK = blurLoop(k, 3, 2);
      this.lineDs = len;
    }

    /* ---------- Queries ---------- */

    // Where a point sits on the circuit. "hint" is the sample index from the last call, so this stays cheap.
    locate(x, z, hint, out) {
      const n = this.n;
      let best = hint, bd = Infinity;
      for (let q = -14; q <= 14; q++) {
        const i = (hint + q + n) % n;
        const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
      const dx = x - this.x[best], dz = z - this.z[best];
      const along = clamp(dx * this.tx[best] + dz * this.tz[best], -this.ds, this.ds);
      out.i = best;
      out.lat = -dx * this.tz[best] + dz * this.tx[best];
      out.s = best * this.ds + along;
      if (out.s < 0) out.s += this.length; else if (out.s >= this.length) out.s -= this.length;
      return out;
    }

    // Value of a per-sample array at a distance along the lap.
    at(arr, s) {
      const f = ((s / this.ds) % this.n + this.n) % this.n, a = Math.floor(f) % this.n;
      return lerp(arr[a], arr[(a + 1) % this.n], f - Math.floor(f));
    }

    // World position of a distance along the lap and a sideways offset.
    place(s, lat) {
      const f = ((s / this.ds) % this.n + this.n) % this.n, a = Math.floor(f) % this.n, b = (a + 1) % this.n, t = f - Math.floor(f);
      const x = lerp(this.x[a], this.x[b], t), z = lerp(this.z[a], this.z[b], t);
      const h = this.h[a] + wrapAngle(this.h[b] - this.h[a]) * t;
      return { x: x - Math.sin(h) * lat, z: z + Math.cos(h) * lat, h };
    }

    // What a wheel is standing on.
    surface(i, lat) {
      const a = Math.abs(lat), hw = this.hw;
      if (a <= hw) return 'road';
      const kerb = lat > 0 ? this.kerbR[i] : this.kerbL[i];
      if (kerb && a <= hw + this.kerbW) return 'kerb';
      return lat > 0 ? this.surfR[i] : this.surfL[i];
    }
  }

  GP.util = { clamp, lerp, smooth, wrapAngle, blurLoop };
  GP.groundHeight = groundHeight;
  GP.Track = Track;
  GP.circuits = { portoVento: PORTO_VENTO };
})(typeof window !== 'undefined' ? window : globalThis);
