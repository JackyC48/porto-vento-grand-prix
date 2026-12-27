/* Everything around the cars: road, kerbs, run-off, barriers, land, sea, sky, harbour, town, stands and trees. */
(function (root) {
  'use strict';
  const GP = root.GP, T = root.THREE;
  if (!T) return;
  const { Builder, at, color, canvasTexture, loft } = GP.shapes;
  const { clamp, lerp, smooth } = GP.util;
  const H = GP.groundHeight;

  const SUN = new T.Vector3(0.5, 0.66, -0.56).normalize();      // behind you on the start straight, lighting the stands and harbour
  const HAZE = '#dfe8e4';
  const FOG = { near: 380, far: 3300 };
  const RED = '#d8242f', WHITE = '#f6f3ec', TEAL = '#0f5f6b', CONCRETE = '#cfc8ba';
  // Drawing order. What is usually in front goes first, so that hidden pixels are skipped: cars and buildings (0), then these.
  const ROAD = 1, VERGE = 2, LAND = 3, SEA = 4, LAST = 5;

  /* ---------- Small tools ---------- */

  const hash = (x, z) => { let h = Math.imul(x | 0, 374761393) + Math.imul(z | 0, 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
  function noise(x, z) {
    const a = Math.floor(x), b = Math.floor(z), u = x - a, v = z - b, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v);
    return lerp(lerp(hash(a, b), hash(a + 1, b), s), lerp(hash(a, b + 1), hash(a + 1, b + 1), s), t);
  }
  const patches = (x, z) => noise(x / 46, z / 46) * 0.55 + noise(x / 17 + 9, z / 17) * 0.3 + noise(x / 6, z / 6 + 5) * 0.15;
  function dice(seed) { return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const mix = (a, b, t) => color(a).clone().lerp(color(b), clamp(t, 0, 1));

  // How far a point is outside the barriers (negative inside), using the closest part of the track.
  function fieldFor(track) {
    const step = 6, ids = [];
    for (let i = 0; i < track.n; i += step) ids.push(i);
    return (x, z) => {
      let best = 0, bd = Infinity;
      for (const i of ids) { const d = (track.x[i] - x) ** 2 + (track.z[i] - z) ** 2; if (d < bd) { bd = d; best = i; } }
      if (bd > 160 * 160) return Math.sqrt(bd) - 25;
      const o = best; bd = Infinity;
      for (let q = -step; q <= step; q++) { const i = (o + q + track.n) % track.n, d = (track.x[i] - x) ** 2 + (track.z[i] - z) ** 2; if (d < bd) { bd = d; best = i; } }
      const lat = -(x - track.x[best]) * track.tz[best] + (z - track.z[best]) * track.tx[best];
      return Math.sqrt(bd) - (lat > 0 ? track.wallR[best] : track.wallL[best]);
    };
  }

  // A strip that follows the track. lat(i, j) is the sideways place of column j; lift and paint can vary along it.
  function ribbon(track, { from = 0, count = track.n, cols, lat, lift = () => 0, paint, uv }) {
    const rows = count + 1, size = rows * cols, pos = new Float32Array(size * 3), col = paint && new Float32Array(size * 3), uvs = uv && new Float32Array(size * 2), idx = [];
    for (let r = 0; r < rows; r++) {
      const i = (from + r) % track.n;
      for (let j = 0; j < cols; j++) {
        const q = r * cols + j, l = lat(i, j, r), x = track.x[i] - track.tz[i] * l, z = track.z[i] + track.tx[i] * l;
        pos[q * 3] = x; pos[q * 3 + 1] = H(x, z) + lift(i, j, r); pos[q * 3 + 2] = z;
        if (col) { const c = color(paint(i, j, x, z, r)); col[q * 3] = c.r; col[q * 3 + 1] = c.g; col[q * 3 + 2] = c.b; }
        if (uvs) { const w = uv(r, j, x, z, l); uvs[q * 2] = w[0]; uvs[q * 2 + 1] = w[1]; }
        if (r < count && j < cols - 1) idx.push(q, q + 1, q + cols, q + 1, q + cols + 1, q + cols);
      }
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(pos, 3));
    if (col) g.setAttribute('color', new T.BufferAttribute(col, 3));
    if (uvs) g.setAttribute('uv', new T.BufferAttribute(uvs, 2));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  }

  // Stretches of the track where test(i) holds, as [first sample, number of samples].
  function runs(track, test) {
    const n = track.n, list = [];
    let start = 0;
    while (start < n && test(start)) start++;
    if (start === n) return [[0, n]];
    for (let q = 0; q < n; q++) {
      const i = (start + q) % n;
      if (!test(i)) continue;
      let len = 0;
      while (test((i + len) % n)) len++;
      list.push([i, len]); q += len;
    }
    return list;
  }

  // The map is divided into square areas. Big models are cut up along them, so that whatever is behind you is skipped.
  const AREA = 420, areaOf = (x, z) => Math.floor(x / AREA) * 1000 + Math.floor(z / AREA);
  function cut(geometry) {
    const p = geometry.attributes.position, index = geometry.index && geometry.index.array, n = index ? index.length : p.count, lists = new Map();
    if (n < 24000) return [geometry];
    for (let k = 0; k < n; k += 3) {
      const [a, b, c] = index ? [index[k], index[k + 1], index[k + 2]] : [k, k + 1, k + 2];
      const key = areaOf((p.getX(a) + p.getX(b) + p.getX(c)) / 3, (p.getZ(a) + p.getZ(b) + p.getZ(c)) / 3);
      if (!lists.has(key)) lists.set(key, []);
      lists.get(key).push(a, b, c);
    }
    const place = new Int32Array(p.count);                    // where a corner went in the new list, counted from 1
    return [...lists.values()].map(list => {
      const from = [], idx = list.map(a => (place[a] || (place[a] = from.push(a))) - 1), g = new T.BufferGeometry();
      for (const a of from) place[a] = 0;
      for (const [name, { array, itemSize }] of Object.entries(geometry.attributes)) {
        const copy = new Float32Array(from.length * itemSize);
        from.forEach((a, i) => { for (let c = 0; c < itemSize; c++) copy[i * itemSize + c] = array[a * itemSize + c]; });
        g.setAttribute(name, new T.BufferAttribute(copy, itemSize));
      }
      g.setIndex(idx);
      return g;
    });
  }
  function lay(scene, geometry, material, { order = 0, shadow = false } = {}) {
    for (const g of cut(geometry)) { const m = new T.Mesh(g, material); m.receiveShadow = shadow; m.renderOrder = order; scene.add(m); }
  }

  function instanced(geometry, material, list, tints) {
    const m = new T.InstancedMesh(geometry, material, list.length);
    list.forEach((x, i) => { m.setMatrixAt(i, x); if (tints) m.setColorAt(i, color(tints[i])); });
    m.computeBoundingSphere();
    return m;
  }

  /* ---------- Sky and sea ---------- */

  function skyTexture() {
    const w = 2048, h = 640, rnd = dice(11);
    const t = canvasTexture(w, h, g => {
      const sky = g.createLinearGradient(0, h, 0, 0);
      [[0, '#f7ecd8'], [0.13, '#e3ece6'], [0.27, '#b3dbe9'], [0.5, '#67b4de'], [1, '#2a78bd']].forEach(s => sky.addColorStop(...s));
      g.fillStyle = sky; g.fillRect(0, 0, w, h);
      // Far mountains on the land side: west, north and north-east.
      [['#c3d5da', 0.3, 5], ['#a9c3c4', 0.23, 23], ['#91b0a8', 0.165, 57]].forEach(([c, size, seed]) => {
        g.fillStyle = c; g.beginPath(); g.moveTo(0, h);
        for (let x = 0; x <= w; x += 4) {
          const u = x / w, land = smooth(0.5, 0.42, u) + smooth(0.93, 0.99, u), a = (u > 0.7 ? u - 1 : u) * 40 + seed;     // the picture wraps round without a step
          const ridge = 0.45 + 0.55 * noise(a * 0.55, seed) + 0.22 * noise(a * 1.9, seed) + 0.07 * noise(a * 6, seed);
          g.lineTo(x, h - h * size * ridge * land + 1);
        }
        g.lineTo(w, h); g.fill();
      });
      const cloud = (cx, base, size) => {
        for (const wrap of [-w, 0, w]) {
          g.save(); g.beginPath(); g.rect(cx + wrap - size, base - size, size * 2, size); g.clip();
          const puffs = Array.from({ length: 11 }, (_, i) => { const t = i / 10 * 2 - 1; return [cx + wrap + t * size * 0.78, base - size * 0.1 - (1 - t * t) * size * (0.1 + 0.16 * noise(cx + i * 3.7, base)), size * (0.12 + 0.13 * (1 - Math.abs(t)) + 0.05 * noise(i * 5.1, cx))]; });
          g.fillStyle = '#dfe3ea'; puffs.forEach(([x, y, r]) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); });
          g.fillStyle = '#ffffff'; puffs.forEach(([x, y, r]) => { g.beginPath(); g.arc(x - r * 0.1, y - r * 0.2, r * 0.86, 0, 7); g.fill(); });
          g.restore();
        }
      };
      for (let i = 0; i < 17; i++) cloud(i / 17 * w + rnd() * 70, h * (0.74 - rnd() * 0.3), 46 + rnd() * 74);
      g.globalAlpha = 0.5; g.fillStyle = '#ffffff';
      for (let i = 0; i < 26; i++) { const x = rnd() * w, y = h * (0.78 + rnd() * 0.12); g.beginPath(); g.ellipse(x, y, 40 + rnd() * 90, 2 + rnd() * 3, 0, 0, 7); g.fill(); }
      g.globalAlpha = 1;
      // Haze where sky meets land and water.
      const haze = g.createLinearGradient(0, h, 0, h * 0.8);
      haze.addColorStop(0, 'rgba(232,236,228,.95)'); haze.addColorStop(1, 'rgba(232,236,228,0)');
      g.fillStyle = haze; g.fillRect(0, h * 0.8, w, h * 0.2);
    }, true);
    t.minFilter = T.LinearFilter; t.generateMipmaps = false; t.wrapT = T.ClampToEdgeWrapping;
    return t;
  }

  function buildSky(scene) {
    const dome = new T.Mesh(new T.SphereGeometry(4200, 40, 20), new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false, fog: false,
      uniforms: { map: { value: skyTexture() }, sun: { value: SUN } },
      vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = (projectionMatrix * modelViewMatrix * vec4(position, 1.)).xyww; }',     // always furthest away
      fragmentShader: `uniform sampler2D map; uniform vec3 sun; varying vec3 d;
        void main(){ vec3 n = normalize(d);
          vec3 c = texture2D(map, vec2(atan(n.z, n.x) / 6.2831853 + .5, sqrt(clamp(n.y, 0., 1.)))).rgb;
          float s = max(dot(n, sun), 0.);
          c += vec3(1., .86, .6) * (pow(s, 900.) * 3. + pow(s, 40.) * .22 + pow(s, 6.) * .07);
          gl_FragColor = vec4(c, 1.);
          #include <colorspace_fragment>
        }`
    }));
    dome.renderOrder = LAST; dome.frustumCulled = false;
    scene.add(dome);
    return dome;
  }

  // Reflections for the paintwork: a tiny picture of sky, sun and ground.
  function environment(renderer) {
    const tex = canvasTexture(256, 128, (g, w, h) => {
      const s = g.createLinearGradient(0, 0, 0, h);
      [[0, '#3f8fcb'], [0.34, '#a8d6ea'], [0.49, '#fff6e2'], [0.505, '#8d8a68'], [0.75, '#5b5b4c'], [1, '#45463e']].forEach(q => s.addColorStop(...q));
      g.fillStyle = s; g.fillRect(0, 0, w, h);
      const u = (Math.atan2(SUN.z, SUN.x) / (2 * Math.PI) + 0.5) * w, v = (0.5 - Math.asin(SUN.y) / Math.PI) * h;
      const glow = g.createRadialGradient(u, v, 2, u, v, 26);
      glow.addColorStop(0, '#ffffff'); glow.addColorStop(0.35, 'rgba(255,250,235,.95)'); glow.addColorStop(1, 'rgba(255,240,210,0)');
      g.fillStyle = glow; g.fillRect(0, 0, w, h);
    });
    tex.mapping = T.EquirectangularReflectionMapping;
    const pmrem = new T.PMREMGenerator(renderer), env = pmrem.fromEquirectangular(tex).texture;
    pmrem.dispose(); tex.dispose();
    return env;
  }

  function buildSea(scene) {
    const sea = new T.Mesh(new T.PlaneGeometry(12000, 12000).rotateX(-Math.PI / 2), new T.ShaderMaterial({
      uniforms: {
        time: { value: 0 }, sun: { value: SUN }, near: { value: FOG.near }, far: { value: FOG.far },
        deep: { value: color('#0d6d93') }, light: { value: color('#2fb3bd') }, haze: { value: color(HAZE) }
      },
      vertexShader: 'varying vec3 w; varying float depth; void main(){ w = position; vec4 v = modelViewMatrix * vec4(position, 1.); depth = -v.z; gl_Position = projectionMatrix * v; }',
      fragmentShader: `uniform float time, near, far; uniform vec3 sun, deep, light, haze; varying vec3 w; varying float depth;
        float h(vec2 p){ return fract(sin(dot(floor(p), vec2(127.1, 311.7))) * 43758.5453); }
        float n(vec2 p){ vec2 f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h(p), h(p + vec2(1., 0.)), f.x), mix(h(p + vec2(0., 1.)), h(p + 1.), f.x), f.y); }
        void main(){
          vec2 p = w.xz; float dist = length(p - cameraPosition.xz);
          float shore = 1. - smoothstep(20., 190., w.z - 455.);
          vec3 c = mix(deep, light, clamp(shore * .75 + n(p * .012 + time * .02) * .3, 0., 1.));
          float a = n(p * vec2(.09, .3) + vec2(time * .25, time * .5)), b = n(p * vec2(.17, .5) - vec2(time * .4, time * .3));
          float crest = smoothstep(.93, 1.18, a + b * .55) * (1. - smoothstep(300., 1100., dist));
          c = mix(c, vec3(.86, .96, .95), crest * .55);
          vec3 view = normalize(cameraPosition - w), r = reflect(-view, normalize(vec3((a - .5) * .22, 1., (b - .5) * .22)));
          c += vec3(1., .93, .78) * pow(max(dot(r, sun), 0.), 90.) * .9;
          c = mix(c, haze, smoothstep(near * 1.4, far, depth) * .92);
          gl_FragColor = vec4(c, 1.);
          #include <colorspace_fragment>
        }`
    }));
    sea.renderOrder = SEA; scene.add(sea);
    return sea;
  }

  /* ---------- Ground ---------- */

  const grassTexture = () => canvasTexture(256, 256, (g, w, h) => {
    const rnd = dice(3);
    g.fillStyle = '#e6e6e6'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 5200; i++) {
      const v = 190 + rnd() * 65 | 0; g.strokeStyle = `rgba(${v},${v},${v},.55)`; g.lineWidth = 1 + rnd();
      const x = rnd() * w, y = rnd() * h; g.beginPath(); g.moveTo(x, y); g.lineTo(x + rnd() * 5 - 2.5, y - 2 - rnd() * 6); g.stroke();
    }
  }, true);

  const grass = (x, z) => {
    const p = patches(x, z), c = mix('#7f9440', '#b3a653', smooth(0.42, 0.72, p));
    return c.lerp(color('#66803a'), smooth(0.42, 0.22, p) * 0.7);
  };

  function buildLand(scene, track, field, tex) {
    // Fine squares near the circuit, growing larger towards the horizon.
    const axis = (from, to, step, lo, hi) => {
      const out = []; for (let v = from; v <= to; v += step) out.push(v);
      for (let s = step * 1.2, v = from - s; ; s *= 1.22, v -= s) { out.unshift(Math.max(v, lo)); if (v <= lo) break; }
      for (let s = step * 1.2, v = to + s; ; s *= 1.22, v += s) { out.push(Math.min(v, hi)); if (v >= hi) break; }
      return out;
    };
    const xs = axis(-640, 1100, 15, -3000, 2100), zs = axis(-520, 500, 15, -3000, 900), m = xs.length;
    const pos = [], col = [], uv = [], idx = [];
    zs.forEach((z, r) => xs.forEach((x, q) => {
      let y = H(x, z);
      const out = field(x, z), slope = Math.hypot(H(x + 4, z) - y, H(x, z + 4) - y) / 4;
      if (out < 16) y -= 1.7 * smooth(16, 4, out);          // tuck the coarse land under the finely shaped verge
      pos.push(x, y, z); uv.push(x / 7, z / 7);
      const c = grass(x, z);
      c.lerp(color('#6b7d48'), smooth(30, 80, y) * 0.6);
      c.lerp(color('#c4ad86'), smooth(0.22, 0.42, slope));
      c.lerp(color('#e2cd9c'), smooth(3.6, 1.6, y));
      col.push(c.r, c.g, c.b);
      if (r < zs.length - 1 && q < m - 1) { const a = r * m + q; idx.push(a, a + m, a + 1, a + 1, a + m, a + m + 1); }
    }));
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals();
    lay(scene, g, new T.MeshLambertMaterial({ vertexColors: true, map: tex }), { order: LAND });
  }

  function buildRoad(scene, track, tex) {
    const hw = track.hw, n = track.n;
    const add = (g, o, order = ROAD) => lay(scene, g, new T.MeshLambertMaterial(o), { order, shadow: true });

    // Asphalt, with a darker band of rubber along the racing line.
    const asphalt = canvasTexture(1024, 1024, (g, w, h) => {
      const rnd = dice(5);
      g.fillStyle = '#d6d6d8'; g.fillRect(0, 0, w, h);
      for (let i = 0; i < 26000; i++) { const v = 150 + rnd() * 105 | 0; g.fillStyle = `rgba(${v},${v},${v + 3},.5)`; g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 3, 1 + rnd() * 5); }
      g.strokeStyle = 'rgba(70,70,76,.28)'; g.lineWidth = 2.5;
      for (const x of [w * 0.335, w * 0.665]) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
      for (let i = 0; i < 9; i++) { g.strokeStyle = 'rgba(60,60,66,.2)'; g.beginPath(); let x = rnd() * w, y = rnd() * h; g.moveTo(x, y); for (let k = 0; k < 6; k++) g.lineTo(x += rnd() * 50 - 25, y += 18 + rnd() * 26); g.stroke(); }
    }, true);
    const cols = 15, lat = j => -hw + 2 * hw * j / (cols - 1);
    add(ribbon(track, {
      cols, lat: (i, j) => lat(j),
      paint: (i, j, x, z) => {
        const d = lat(j) - track.line[i], busy = Math.exp(-(d * d) / 3.4), k = 0.92 + 0.16 * noise(x / 9, z / 9);
        return mix('#6d6f75', '#3f4146', busy * 0.8).multiplyScalar(k);
      },
      uv: (r, j) => [j / (cols - 1), r * track.ds / (2 * hw)]
    }), { vertexColors: true, map: asphalt });
    // White lines just inside both edges.
    for (const s of [-1, 1]) add(ribbon(track, { cols: 2, lat: (i, j) => s * (hw - 0.32) + (j - 0.5) * 0.22, lift: () => 0.012 }), { color: '#f4f4f0', polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -3 });

    // Grass verge on both sides, mown in bands, running down behind the barrier.
    for (const s of [-1, 1]) {
      const wall = s > 0 ? track.wallR : track.wallL;
      const place = (i, j) => { const w = wall[i]; return [hw, hw + 1.6, lerp(hw + 1.6, w, 0.35), lerp(hw + 1.6, w, 0.7), w, w + 2.2, w + 11][j]; };
      const g = ribbon(track, {
        cols: 7, lat: (i, j) => s * place(i, s > 0 ? j : 6 - j),
        lift: (i, j) => [0, 0, 0, 0, 0, -0.05, -1.9][s > 0 ? j : 6 - j],
        paint: (i, j, x, z) => { const q = s > 0 ? j : 6 - j, c = grass(x, z); if (q < 5) c.lerp(color((i * track.ds / 14 | 0) % 2 ? '#8ba548' : '#6f8a3a'), 0.62); if (q === 4) c.multiplyScalar(0.72); return c; },
        uv: (r, j, x, z) => [x / 4, z / 4]
      });
      add(g, { vertexColors: true, map: tex }, VERGE);

      // Gravel traps, and tarmac beside the start straight.
      const surf = s > 0 ? track.surfR : track.surfL;
      const over = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 };
      for (const kind of ['gravel', 'tarmac']) for (const [from, count] of runs(track, i => surf[i] === kind)) {
        const taper = r => Math.min(1, smooth(0, 9, r), smooth(0, 9, count - r)), inner = kind === 'gravel' ? hw + 1.7 : hw;
        const edge = (i, q, r) => lerp(inner, kind === 'gravel' ? wall[i] - 0.5 : wall[i], [0, 0.33, 0.66, 1][q] * (kind === 'gravel' ? 0.15 + 0.85 * taper(r) : 1));
        add(ribbon(track, {
          from, count, cols: 4, lat: (i, j, r) => s * edge(i, s > 0 ? j : 3 - j, r), lift: () => 0.02,
          paint: (i, j, x, z, r) => {
            if (kind === 'gravel') return mix('#dcc596', '#c4a974', noise(x / 3.2, z / 3.2)).multiplyScalar((r + (s > 0 ? j : 3 - j)) % 2 ? 1 : 0.95);
            return mix('#8b8d90', '#77797d', noise(x / 5, z / 5));
          },
          uv: (r, j, x, z) => [x / 5, z / 5]
        }), { vertexColors: true, map: tex, ...over });
      }

      // Kerbs in two-metre red and white blocks.
      const kerb = s > 0 ? track.kerbR : track.kerbL, pos = [], col = [];
      for (const [from, count] of runs(track, i => kerb[i])) for (let r = 0; r < count; r++) {
        const c = color(r % 2 ? WHITE : RED), end = q => Math.min(1, q / 3, (count - q) / 3);
        const p = (q, w, y) => { const i = (from + q) % n, l = s * (hw + w), x = track.x[i] - track.tz[i] * l, z = track.z[i] + track.tx[i] * l; return [x, H(x, z) + y * end(q) + 0.012, z]; };
        const quad = (a, b, d, e) => { for (const v of s > 0 ? [a, b, d, b, e, d] : [a, d, b, b, d, e]) { pos.push(...v); col.push(c.r, c.g, c.b); } };
        quad(p(r, 0, 0.015), p(r, track.kerbW, 0.06), p(r + 1, 0, 0.015), p(r + 1, track.kerbW, 0.06));
        quad(p(r, track.kerbW, 0.06), p(r, track.kerbW + 0.14, -0.02), p(r + 1, track.kerbW, 0.06), p(r + 1, track.kerbW + 0.14, -0.02));
      }
      const kg = new T.BufferGeometry();
      kg.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); kg.setAttribute('color', new T.Float32BufferAttribute(col, 3));
      kg.computeVertexNormals();
      add(kg, { vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    }

    // Paint on the road: start line, finish chequers and grid boxes.
    const paint = new Builder(), mark = (dist, side, len, wide, c, up = 0.02) => {
      const p = track.place(dist, side);
      paint.box(len, 0.004, wide, c, at(p.x, H(p.x, p.z) + up, p.z, -p.h));
    };
    for (let a = 0; a < 3; a++) for (let b = 0; b < 24; b++) mark(0.3 + a * 0.6, -hw + (b + 0.5) * 2 * hw / 24, 0.6, 2 * hw / 24, (a + b) % 2 ? '#ffffff' : '#17191c');
    for (let i = 0; i < 10; i++) {
      const d = -(7 + i * 8) + 3.1, side = i % 2 ? 3.1 : -3.1;
      mark(d, side, 0.16, 2.5, '#ffffff'); for (const e of [-1.17, 1.17]) mark(d - 0.7, side + e, 1.4, 0.16, '#ffffff');
    }
    add(paint.build(), { vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  }

  /* ---------- Barriers ---------- */

  const NAMES = [['Porto Vento', RED, '#ffffff'], ['Lumaca', '#ffffff', TEAL], ['Solaro', '#ffffff', RED], ['Bora', '#1667c9', '#ffffff'], ['Kestrel', '#f6b81a', '#20262b'], ['Salina', TEAL, '#ffffff'], ['Halden', '#ffffff', '#e0592a'], ['Ironbark', '#15694a', '#e9f2c4']];
  const boardTexture = () => canvasTexture(2048, 128, (g, w, h) => {
    NAMES.forEach(([name, back, ink], i) => {
      g.fillStyle = back; g.fillRect(i * 256, 0, 256, h);
      g.save(); g.translate(i * 256 + 128, h / 2 + 6); g.scale(0.37, 1); g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = 'italic 900 88px Archivo, "Arial Black", Arial, sans-serif'; g.fillText(name, 0, 0, 620); g.restore();
    });
    g.fillStyle = 'rgba(0,0,0,.16)'; g.fillRect(0, h - 12, w, 12);
  }, true);

  function buildBarriers(scene, track, boards) {
    const railTex = canvasTexture(64, 128, (g, w, h) => {
      g.fillStyle = '#b9bfc1'; g.fillRect(0, 0, w, h);
      for (const y of [8, 50, 92]) { const s = g.createLinearGradient(0, y, 0, y + 32); [[0, '#f0f2f2'], [0.4, '#d5dadb'], [0.5, '#8f989b'], [0.62, '#d5dadb'], [1, '#a5adaf']].forEach(q => s.addColorStop(...q)); g.fillStyle = s; g.fillRect(0, y, w, 32); }
      g.fillStyle = 'rgba(60,66,68,.55)'; g.fillRect(0, 0, 3, h);
    }, true);
    const tyreTex = canvasTexture(256, 128, (g, w, h) => {
      g.fillStyle = '#1b1d1f'; g.fillRect(0, 0, w, h);
      for (let c = 0; c < 8; c++) for (let r = 0; r < 4; r++) {
        const hue = c % 4 === 3 ? '#e9e6df' : c % 4 === 1 ? '#c9333a' : '#33373a';
        g.fillStyle = hue; g.fillRect(c * 32 + 2, r * 32 + 5, 28, 22); g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(c * 32 + 2, r * 32 + 20, 28, 7);
      }
    }, true);
    for (const s of [-1, 1]) {
      const wall = s > 0 ? track.wallR : track.wallL, surf = s > 0 ? track.surfR : track.surfL;
      // Tyres stand in front of the barrier wherever there is a gravel trap.
      const soft = GP.util.blurLoop(surf.map(v => v === 'gravel' ? 1 : 0), 6, 2);
      const face = i => wall[i] + soft[i] * 1.05, high = 1.05;
      const pick = (test, map, scale) => {
        for (const [from, count] of runs(track, test)) {
          const g = ribbon(track, { from, count, cols: 2, lat: i => s * face(i), lift: (i, j) => (s > 0 ? j : 1 - j) ? high : -0.4, uv: (r, j) => [(s > 0 ? -r : r) * track.ds / scale, (s > 0 ? j : 1 - j)] });
          const m = new T.Mesh(g, new T.MeshLambertMaterial({ map, side: map === railTex ? T.DoubleSide : T.FrontSide })); m.receiveShadow = true; scene.add(m);
          if (map !== railTex) scene.add(new T.Mesh(g, new T.MeshLambertMaterial({ color: '#b9b4a8', side: T.BackSide })));     // boards are plain behind
        }
      };
      const isBoard = i => boards(i * track.ds, s);
      pick(isBoard, buildBarriers.boards = buildBarriers.boards || boardTexture(), 48);
      pick(i => !isBoard(i), railTex, 3);
      // Flat top.
      const top = new T.Mesh(ribbon(track, { cols: 2, lat: (i, j) => s * (face(i) + (s > 0 ? j : 1 - j) * 0.32), lift: () => high }), new T.MeshLambertMaterial({ color: '#e9e6de', side: T.DoubleSide }));
      scene.add(top);
      for (const [from, count] of runs(track, i => soft[i] > 0.98)) {
        const g = ribbon(track, { from, count, cols: 3, lat: (i, j) => s * (wall[i] + ((s > 0 ? j : 2 - j) === 2 ? 1 : 0)), lift: (i, j) => (s > 0 ? j : 2 - j) ? 0.92 : -0.3, uv: (r, j) => [r * track.ds / 5, [0, 1, 1.25][s > 0 ? j : 2 - j]] });
        const m = new T.Mesh(g, new T.MeshLambertMaterial({ map: tyreTex, side: T.DoubleSide })); m.receiveShadow = true; scene.add(m);
      }
    }
  }

  function buildFence(scene, track, where) {
    const mesh = canvasTexture(64, 64, (g, w, h) => {
      g.clearRect(0, 0, w, h); g.strokeStyle = 'rgba(70,80,84,.75)'; g.lineWidth = 2;
      for (const d of [0, 32, 64]) { g.beginPath(); g.moveTo(d - 64, 0); g.lineTo(d, 64); g.moveTo(d, 0); g.lineTo(d + 64, 64); g.moveTo(d + 64, 0); g.lineTo(d, 64); g.moveTo(d, 0); g.lineTo(d - 64, 64); g.stroke(); }
    }, true);
    const posts = [];
    for (const s of [-1, 1]) for (const [from, count] of runs(track, i => where(i * track.ds, s))) {
      const wall = s > 0 ? track.wallR : track.wallL, l = i => s * (wall[i] + 0.4);
      const g = ribbon(track, { from, count, cols: 2, lat: l, lift: (i, j) => j ? 3.9 : 1, uv: (r, j) => [r * track.ds / 0.8, j * 3.6] });
      const m = new T.Mesh(g, new T.MeshBasicMaterial({ map: mesh, transparent: true, opacity: 0.42, side: T.DoubleSide, depthWrite: false }));
      m.renderOrder = 3; scene.add(m);
      for (let r = 0; r <= count; r += 3) { const i = (from + r) % track.n, x = track.x[i] - track.tz[i] * l(i), z = track.z[i] + track.tx[i] * l(i); posts.push(at(x, H(x, z) + 2, z, -track.h[i])); }
    }
    scene.add(instanced(new T.BoxGeometry(0.09, 4, 0.09), new T.MeshLambertMaterial({ color: '#7d888c' }), posts));
  }

  /* ---------- Buildings and landmarks ---------- */

  // Where something stands beside the track, turned to face it. Positive lat is to the driver's right.
  function beside(track, s, lat) {
    const p = track.place(s, lat);
    return { x: p.x, z: p.z, y: H(p.x, p.z), ry: lat < 0 ? -p.h : -p.h + Math.PI };
  }

  function crowdTexture() {
    return canvasTexture(1024, 256, (g, w, h) => {
      const rnd = dice(21), shirts = ['#d8242f', '#f6b81a', '#1667c9', '#f4f2ec', '#15694a', '#e0592a', '#2b3338', '#7cc4d8', '#f0e2c4', '#a83250'], skin = ['#f0c9a4', '#d79f74', '#a86f4a', '#6f4630'];
      g.clearRect(0, 0, w, h);
      for (let r = 0; r < 4; r++) for (let i = 0; i < 40; i++) {
        if (rnd() < 0.1) continue;
        const x = (i + 0.5 + (rnd() - 0.5) * 0.35) * w / 40, y = r * 64 + 64, up = rnd() < 0.22, tall = up ? 6 : 0;
        g.fillStyle = shirts[rnd() * shirts.length | 0];
        g.beginPath(); g.roundRect(x - 9, y - 34 - tall, 18, 42 + tall, 6); g.fill();
        if (up) { g.lineWidth = 5; g.strokeStyle = g.fillStyle; g.beginPath(); g.moveTo(x - 7, y - 30 - tall); g.lineTo(x - 12, y - 56); g.moveTo(x + 7, y - 30 - tall); g.lineTo(x + 12, y - 56); g.stroke(); }
        g.fillStyle = skin[rnd() * skin.length | 0]; g.beginPath(); g.arc(x, y - 42 - tall, 7, 0, 7); g.fill();
        g.fillStyle = rnd() < 0.5 ? shirts[rnd() * shirts.length | 0] : '#3a2a20'; g.beginPath(); g.arc(x, y - 44 - tall, 7.4, Math.PI, 0); g.fill();
      }
    });
  }

  // Grandstands: list of [distance, side offset, length, rows, roof?].
  function buildStands(scene, track, list, busy) {
    const solid = new Builder(), pos = [], uv = [], seats = ['#1667c9', '#d8242f', '#f4f2ec'];
    const rnd = dice(4);
    list.forEach(([s, lat, len, rows, roof], n) => {
      const p = beside(track, s, lat), m = at(p.x, p.y, p.z, p.ry), rise = 0.46, deep = 0.82, base = 1.5;
      const local = (x, y, z, ...r) => m.clone().multiply(at(x, y, z, ...r));
      busy.push({ x: p.x - Math.sin(p.ry) * rows * 0.4, z: p.z - Math.cos(p.ry) * rows * 0.4, r: len / 2 + 7 });
      for (let r = 0; r < rows; r++) {
        const y = base + r * rise, z = -r * deep - deep / 2;
        solid.box(len, rise, deep, CONCRETE, local(0, y - rise / 2, z));
        solid.box(len, 0.06, 0.34, seats[(n + (r / 4 | 0)) % 3], local(0, y + 0.3, z - 0.18));
        const row = rnd() * 4 | 0, shift = rnd(), a = new T.Vector3(), v0 = 1 - (row + 1) / 4, v1 = 1 - row / 4;
        for (const [x, h, q] of [[-0.5, 0, 0], [0.5, 0, 1], [-0.5, 1, 0], [0.5, 0, 1], [0.5, 1, 1], [-0.5, 1, 0]]) {
          a.set(x * (len - 1), y + h * 1.25, z + 0.05).applyMatrix4(m); pos.push(a.x, a.y, a.z); uv.push(shift + q * len / 23, h ? v1 - 0.004 : v0 + 0.004);
        }
      }
      const back = rows * deep, top = base + rows * rise;
      solid.box(len, base + 3, 0.3, WHITE, local(0, base / 2 - 1.5 + 0.5, 0.05));
      solid.box(len, top + 4, 0.35, '#e8e2d6', local(0, top / 2 - 1.2, -back - 0.1));
      for (const e of [-1, 1]) solid.add(new T.ExtrudeGeometry(new T.Shape([[0, -3], [0, base + 0.7], [-back, top + 0.7], [-back, -3]].map(q => new T.Vector2(...q))), { depth: 0.25, bevelEnabled: false }), '#e8e2d6', local(e * len / 2 + 0.12, 0, 0, -Math.PI / 2));
      if (roof) {
        solid.box(len + 2, 0.22, back + 1.5, WHITE, local(0, top + 3.5, -back / 2 + 0.2, 0, -0.07));
        solid.box(len + 2, 0.5, 0.2, seats[n % 3], local(0, top + 3.55, 0.95));
        for (let x = -len / 2 + 1; x <= len / 2; x += (len - 2) / 4) solid.box(0.3, 4.2, 0.3, '#aeb4b6', local(x, top + 1.5, -back + 0.6));
      }
    });
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    const tex = crowdTexture(); tex.wrapS = T.RepeatWrapping;
    lay(scene, g, new T.MeshBasicMaterial({ map: tex, alphaTest: 0.45, side: T.DoubleSide, color: '#f1ece4' }));
    return solid;
  }

  function textPlane(text, w, h, back, ink, px = 1024) {
    const tex = canvasTexture(px, Math.round(px * h / w), (g, cw, ch) => {
      if (back) { g.fillStyle = back; g.fillRect(0, 0, cw, ch); }
      g.fillStyle = ink; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `italic 900 ${ch * 0.72 | 0}px Archivo, "Arial Black", Arial, sans-serif`;
      g.fillText(text, cw / 2, ch * 0.54, cw * 0.94);
    });
    return new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: tex, transparent: !back, side: T.FrontSide }));
  }

  function buildPits(scene, track, solid, busy) {
    const hw = track.hw, from = -330, to = 250, mid = (from + to) / 2, len = to - from;
    const p = beside(track, mid, track.wallR[track.nearest(track.place(mid, 0).x, track.place(mid, 0).z)] + 17), m = at(p.x, p.y, p.z, p.ry);
    const local = (x, y, z, ...r) => m.clone().multiply(at(x, y, z, ...r));
    const L = 250, deep = 15;
    for (let x = -L / 2 - 20; x <= L / 2 + 20; x += 40) busy.push({ x: p.x + x, z: p.z - 6, r: 32 });
    // Pit lane, garages, glass floor and roof terrace.
    solid.box(len, 0.1, 15, '#7b7e82', local(0, 0.02, 8.6));
    solid.box(len, 0.02, 0.18, '#ffffff', local(0, 0.09, 4.2));
    solid.box(L, 4.4, deep, WHITE, local(0, 2.2, -deep / 2));
    const bays = 20, w = L / bays, teams = GP.sim.TEAMS;
    for (let i = 0; i < bays; i++) {
      const x = -L / 2 + (i + 0.5) * w, t = teams[(i / 4 | 0) % 5];
      solid.box(w - 1.6, 3.2, 0.12, '#23282c', local(x, 1.6, 0.05));
      solid.box(w - 1.6, 0.6, 0.2, t.body, local(x, 3.55, 0.1));
      solid.box(1.1, 4.4, 0.3, i % 2 ? t.body : '#dcd7cc', local(x + w / 2, 2.2, 0.08));
    }
    solid.box(L + 3, 0.35, deep + 3, '#ffffff', local(0, 4.6, -deep / 2 + 1));
    solid.box(L - 4, 2.9, deep - 4, '#2c6c7c', local(0, 6.2, -deep / 2 - 1));
    for (let x = -L / 2 + 6; x < L / 2; x += 6.1) solid.box(0.22, 2.9, 0.25, '#ffffff', local(x, 6.2, -deep / 2 - 1 + (deep - 4) / 2 + 0.05));
    solid.box(L + 5, 0.4, deep + 2, '#ffffff', local(0, 7.85, -deep / 2));
    // Control tower with the circuit's name.
    solid.box(16, 17, 13, WHITE, local(L / 2 + 10, 8.5, -deep / 2));
    solid.box(16.4, 2.8, 13.4, '#2c6c7c', local(L / 2 + 10, 13.8, -deep / 2));
    solid.box(18, 0.5, 15, '#ffffff', local(L / 2 + 10, 17.2, -deep / 2));
    const sign = textPlane('Porto Vento', 60, 4.4, null, RED, 2048);
    const holder = new T.Object3D(); holder.applyMatrix4(local(-20, 10.2, -1.2)); holder.add(sign); scene.add(holder);
    for (let x = -46; x <= 8; x += 9) solid.box(0.2, 2.2, 0.2, '#aeb4b6', local(x, 9, -1.4));
    // Flags along the roof.
    for (let i = 0; i < 14; i++) { const x = -L / 2 + 6 + i * (L - 12) / 13; solid.box(0.08, 5, 0.08, '#cfd4d6', local(x, 10.3, -deep + 2)); solid.box(2.1, 1.25, 0.04, teams[i % 5].body, local(x + 1.1, 12.1, -deep + 2, 0.25)); }
  }

  function buildGantry(scene, track, solid) {
    const p = track.place(1.2, 0), y = H(p.x, p.z), m = at(p.x, y, p.z, -p.h), local = (x, yy, z, ...r) => m.clone().multiply(at(x, yy, z, ...r));
    const wide = 25.5;
    for (const z of [-1, 1]) { solid.box(0.7, 9, 0.7, '#dfe3e4', local(1.4, 4, z * wide / 2 - (z > 0 ? 0.6 : -0.6))); }
    solid.box(1.1, 2, wide, '#17303a', local(1.4, 8, 0));
    solid.box(1.3, 0.2, wide + 0.4, RED, local(1.4, 9.05, 0));
    const sign = textPlane('Porto Vento Grand Prix', 15, 1.5, '#17303a', '#ffffff');
    const back = new T.Object3D(); back.applyMatrix4(local(0.82, 8, 0, -Math.PI / 2)); back.add(sign); scene.add(back);
    // Five start lights, low enough to read from the grid.
    solid.box(0.3, 1.15, 7.2, '#101416', local(0.7, 6.25, 0));
    const lamps = [];
    for (let i = 0; i < 5; i++) for (const row of [0, 1]) lamps.push(local(0.53, 6.5 - row * 0.5, (i - 2) * 1.35, -Math.PI / 2));
    const mesh = new T.InstancedMesh(new T.CircleGeometry(0.2, 18), new T.MeshBasicMaterial({ color: '#ffffff' }), 10);
    lamps.forEach((q, i) => { mesh.setMatrixAt(i, q); mesh.setColorAt(i, color('#3a0d0d')); });
    scene.add(mesh);
    let shown = -1;
    return count => { if (count === shown) return; shown = count; for (let i = 0; i < 10; i++) mesh.setColorAt(i, color((i / 2 | 0) < count ? '#ff2418' : '#3a0d0d')); mesh.instanceColor.needsUpdate = true; };
  }

  // Footbridges with a name on each side.
  function buildBridge(scene, track, solid, s, name, back, ink) {
    const i = Math.round(((s % track.length) + track.length) % track.length / track.ds) % track.n, p = track.place(s, 0), a = -track.wallL[i] - 2.4, b = track.wallR[i] + 2.4, wide = b - a, mid = (a + b) / 2;
    const m = at(p.x, H(p.x, p.z), p.z, -p.h), local = (x, y, z, ...r) => m.clone().multiply(at(x, y, z, ...r));
    solid.box(3.4, 2.1, wide + 2, back, local(0, 7.4, mid));
    solid.box(3.8, 0.22, wide + 2.6, '#ffffff', local(0, 8.55, mid)); solid.box(3.8, 0.22, wide + 2.6, '#ffffff', local(0, 6.3, mid));
    for (const z of [a, b]) solid.box(2.6, 11, 2, '#e6e0d3', local(0, 1.6, z));
    for (const e of [-1, 1]) { const t = textPlane(name, 14, 1.8, back, ink), o = new T.Object3D(); o.applyMatrix4(local(e * 1.74, 7.42, 0, e * Math.PI / 2)); o.add(t); scene.add(o); }
  }

  function buildTown(solid, field, busy) {
    const rnd = dice(8), walls = ['#f7f0e2', '#f2d9b1', '#efb99a', '#f6e8cf', '#e6a37f', '#f3cfc0', '#ffffff'], roofs = ['#c65a35', '#b84d2e', '#d06a40'];
    const placed = [];
    const house = (x, z, w, d, h, ry) => {
      const y = Math.min(H(x - w / 2, z - d / 2), H(x + w / 2, z + d / 2), H(x - w / 2, z + d / 2), H(x + w / 2, z - d / 2));
      const m = at(x, y, z, ry), local = (a, b, c, ...r) => m.clone().multiply(at(a, b, c, ...r)), wall = walls[rnd() * walls.length | 0];
      solid.box(w, h + 5, d, wall, local(0, h / 2 - 2.5, 0));
      const roof = new T.ExtrudeGeometry(new T.Shape([[-d / 2 - 0.5, 0], [d / 2 + 0.5, 0], [0, d * 0.34]].map(q => new T.Vector2(...q))), { depth: w + 1, bevelEnabled: false });
      solid.add(roof, roofs[rnd() * 3 | 0], local(-w / 2 - 0.5, h - 0.05, 0, Math.PI / 2));
      const shutter = rnd() < 0.5 ? '#3f7c86' : '#56704f';
      for (let f = 0; f < Math.floor(h / 3); f++) for (let a = -w / 2 + 1.6; a < w / 2 - 0.8; a += 2.7) for (const e of [-1, 1]) {
        const flat = (w, h, x, out, c) => solid.add(new T.PlaneGeometry(w, h), c, local(x, 1.8 + f * 3, e * (d / 2 + out), e > 0 ? 0 : Math.PI));
        flat(1, 1.45, a, 0.05, '#33424a'); for (const q of [-0.72, 0.72]) flat(0.42, 1.5, a + q, 0.08, shutter);
      }
    };
    const cluster = (cx, cz, r, count, turn) => {
      for (let i = 0, tries = 0; i < count && tries < 3000; tries++) {
        const a = rnd() * 7, q = Math.sqrt(rnd()) * r, x = cx + Math.cos(a) * q, z = cz + Math.sin(a) * q * 0.8, w = 8 + rnd() * 7, d = 7 + rnd() * 4;
        if (field(x, z) < 13 || H(x, z) < 3.4 || placed.some(p => Math.hypot(p.x - x, p.z - z) < 13.5) || busy.some(b => Math.hypot(b.x - x, b.z - z) < b.r + 9)) continue;
        placed.push({ x, z }); house(x, z, w, d, rnd() < 0.35 ? 9.2 : 6.2, turn + (rnd() - 0.5) * 0.35 + (rnd() < 0.3 ? Math.PI / 2 : 0)); i++;
      }
    };
    cluster(-640, -200, 165, 74, 0.5); cluster(-560, 260, 85, 20, 0.2); cluster(300, 40, 90, 12, 0.3); cluster(-20, -555, 110, 16, 0);
    placed.forEach(p => busy.push({ x: p.x, z: p.z, r: 7 }));
    return placed;
  }

  function buildLandmarks(scene, track, solid, busy) {
    // Chapel above the esses.
    let p = beside(track, 1135, -(track.hw + 24 + 30)), m = at(p.x, p.y, p.z, p.ry + 0.5), local = (x, y, z, ...r) => m.clone().multiply(at(x, y, z, ...r));
    busy.push({ x: p.x, z: p.z, r: 20 });
    solid.box(11, 13, 19, '#fbf5e9', local(0, 4, 0)); solid.box(7, 27, 7, '#fbf5e9', local(-8, 9, 6));
    solid.add(new T.ExtrudeGeometry(new T.Shape([[-6.2, 0], [6.2, 0], [0, 4.4]].map(q => new T.Vector2(...q))), { depth: 20, bevelEnabled: false }), '#c65a35', local(0, 10.4, -10));
    solid.add(new T.ConeGeometry(5.4, 5.5, 4), '#c65a35', local(-8, 25.2, 6, Math.PI / 4));
    for (const a of [0, 1, 2, 3]) solid.box(2, 3.6, 0.2, '#4a5a60', local(-8, 18.5, 6, a * Math.PI / 2).multiply(at(0, 0, 3.52)));
    solid.box(2.4, 4, 0.2, '#6b4a35', local(0, 2, 9.55)); solid.add(new T.CircleGeometry(1.2, 16), '#4a5a60', local(0, 8, 9.56));

    // Lighthouse on the headland.
    p = beside(track, 3530, -(track.hw + 30 + 24)); p.y = Math.max(p.y, 2); m = at(p.x, p.y, p.z);
    local = (x, y, z, ...r) => m.clone().multiply(at(x, y, z, ...r));
    busy.push({ x: p.x, z: p.z, r: 24 });
    solid.tube(6.5, 8.5, 5, 14, '#cbb896', local(0, 0, 0));
    for (let i = 0; i < 6; i++) solid.tube(3.3 - (i + 1) * 0.24, 3.3 - i * 0.24, 4.4, 18, i % 2 ? RED : '#ffffff', local(0, 4.6 + i * 4.4, 0));
    solid.tube(3, 3, 0.5, 18, '#2a3a40', local(0, 29.1, 0)); solid.tube(1.5, 1.5, 2.8, 10, '#ffe9a6', local(0, 30.7, 0));
    solid.tube(0.2, 2.2, 2, 14, RED, local(0, 33.1, 0)); solid.box(11, 5, 7, '#ffffff', local(9, 4, 2)); solid.box(12, 0.5, 8, '#c65a35', local(9, 6.7, 2));

    // Hot-air balloons, handy for telling which way you are heading.
    const balloon = (x, y, z, r, a, b) => {
      solid.add(new T.SphereGeometry(r, 20, 14), (px, py, pz) => (Math.floor((Math.atan2(pz, px) / Math.PI + 1) * 6) % 2 ? a : b), at(x, y, z, 0, 0, 0, 1, 1.12, 1));
      solid.tube(r * 0.62, r * 0.2, r * 0.75, 14, a, at(x, y - r * 1.12, z)); solid.box(r * 0.3, r * 0.26, r * 0.3, '#8a5a34', at(x, y - r * 1.85, z));
      for (const e of [-1, 1]) for (const f of [-1, 1]) solid.rod([x + e * r * 0.13, y - r * 1.7, z + f * r * 0.13], [x + e * r * 0.18, y - r * 1.4, z + f * r * 0.18], 0.06, '#5a4a3a', 3);
    };
    balloon(-900, 150, 60, 20, RED, '#ffffff'); balloon(-520, 190, -640, 17, '#f6b81a', '#0f5f6b'); balloon(560, 175, -760, 18, '#1667c9', '#ffffff'); balloon(1250, 120, 330, 19, '#ffffff', '#e0592a');
  }

  function buildHarbour(scene, track, solid, busy) {
    // Quay wall and promenade between the start straight and the water.
    solid.box(1240, 9, 20, '#d9c8a5', at(240, 0.55, 446)); solid.box(1240, 0.5, 1.2, '#f1e7d2', at(240, 5.25, 455.6));
    for (let x = -370; x < 850; x += 13) solid.tube(0.28, 0.34, 0.8, 7, '#33424a', at(x, 5.4, 454));
    // Breakwater with a small beacon.
    for (let i = 0; i < 46; i++) { const a = i / 45, x = 900 - a * 330, z = 520 + Math.sin(a * 2.2) * 70; solid.add(new T.DodecahedronGeometry(6.4 + hash(i, 3) * 3, 0), i % 3 ? '#b9a88a' : '#a3937a', at(x, -0.5, z, i, i * 2)); }
    solid.tube(1.3, 1.9, 10, 10, '#ffffff', at(572, 6, 575)); solid.tube(0.2, 1.9, 2, 10, '#15694a', at(572, 12, 575));

    const hull = new Builder();
    hull.add(loft([[-5.5, 0.1, 1.7, 1.7, 0, 3.4], [-2, -0.2, 1.7, 2.05, 0, 3.4], [2, -0.1, 1.85, 1.8, 0, 3], [5, 0.5, 2.15, 0.8, 0, 2.6], [6.6, 1.4, 2.35, 0.12, 0, 2.2]], 12, 2), (x, y) => y < 0.35 ? '#24485a' : '#ffffff');
    const motor = new Builder(), sail = new Builder();
    for (const b of [motor, sail]) { b.pos.push(...hull.pos); b.nor.push(...hull.nor); b.col.push(...hull.col); }
    motor.box(5.4, 1.3, 2.9, '#ffffff', at(-0.6, 2.3, 0)); motor.box(4.2, 0.75, 3, '#2d4c5a', at(-0.2, 2.35, 0)); motor.box(3, 0.9, 2.3, '#f7f7f4', at(-1.1, 3.4, 0)); motor.box(3.4, 0.12, 2.7, '#ffffff', at(-1.1, 3.95, 0));
    sail.box(3.6, 0.8, 2, '#f2eadb', at(0, 2.1, 0)); sail.tube(0.07, 0.1, 15, 6, '#d5dadb', at(0.9, 9, 0)); sail.rod([0.9, 3.4, 0], [-4.4, 3.4, 0], 0.13, '#1667c9'); sail.rod([0.9, 16.3, 0], [6.4, 2.4, 0], 0.03, '#9aa3a6', 3); sail.rod([0.9, 16.3, 0], [-5.4, 1.8, 0], 0.03, '#9aa3a6', 3);
    const mat = new T.MeshLambertMaterial({ vertexColors: true }), rnd = dice(6), boats = [[], []];
    for (let x = -350; x < 560; x += 9 + rnd() * 5) {
      if (rnd() < 0.12) continue;
      const big = 0.8 + rnd() * 0.75; boats[rnd() < 0.58 ? 1 : 0].push({ x, z: 459 + 6.6 * big + rnd() * 2, ry: Math.PI / 2 + Math.PI + (rnd() - 0.5) * 0.12, s: big, p: rnd() * 7 });
    }
    for (let i = 0; i < 16; i++) boats[i % 3 ? 1 : 0].push({ x: -700 + rnd() * 1900, z: 640 + rnd() * 700, ry: rnd() * 7, s: 1.1 + rnd() * 1.2, p: rnd() * 7 });
    const fleets = boats.map((list, i) => { const m = new T.InstancedMesh((i ? sail : motor).build(), mat, list.length); m.frustumCulled = false; scene.add(m); return { m, list }; });
    const e = new T.Euler(), q = new T.Quaternion(), v = new T.Vector3(), s = new T.Vector3(), x = new T.Matrix4();
    return t => fleets.forEach(({ m, list }) => {
      list.forEach((b, i) => m.setMatrixAt(i, x.compose(v.set(b.x, Math.sin(t * 0.9 + b.p) * 0.12 - 0.2, b.z), q.setFromEuler(e.set(Math.sin(t * 0.8 + b.p) * 0.03, b.ry, 0, 'YXZ')), s.setScalar(b.s))));
      m.instanceMatrix.needsUpdate = true;
    });
  }

  function buildSigns(scene, track, solid) {
    // Braking boards before the slow corners.
    const tex = canvasTexture(384, 160, (g, w, h) => {
      g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#14252c'; g.font = '900 78px Archivo, "Arial Black", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      ['150', '100', '50'].forEach((s, i) => { g.fillText(s, i * 128 + 64, 66, 112); g.fillStyle = RED; for (let k = 0; k < 3 - i; k++) g.fillRect(i * 128 + 14, 118 + k * 13, 100, 8); g.fillStyle = '#14252c'; });
    });
    const pos = [], uv = [], v = new T.Vector3();
    track.corners.forEach(c => {
      if (c.radius > 62) return;
      [150, 100, 50].forEach((d, k) => {
        const s = c.from * track.ds - d, side = -c.dir, i = (Math.round(s / track.ds) + track.n) % track.n;
        const lat = side * Math.min(track.hw + 3, (side > 0 ? track.wallR : track.wallL)[i] - 1), p = track.place(s, lat), m = at(p.x, H(p.x, p.z), p.z, -p.h - Math.PI / 2);
        for (const [x, y] of [[-1, 0], [1, 0], [-1, 1], [1, 0], [1, 1], [-1, 1]]) { v.set(x * 0.62, 0.75 + y * 1.5, 0.06).applyMatrix4(m); pos.push(v.x, v.y, v.z); uv.push((k + (x + 1) / 2) / 3, y); }
        solid.box(1.3, 1.56, 0.08, '#d5d9da', m.clone().multiply(at(0, 1.5, 0))); solid.box(0.1, 1.2, 0.08, '#8d9498', m.clone().multiply(at(0, 0.4, -0.02)));
      });
    });
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    scene.add(new T.Mesh(g, new T.MeshBasicMaterial({ map: tex })));
  }

  /* ---------- Trees ---------- */

  function buildTrees(scene, track, field, busy, share) {
    const rnd = dice(14), lists = { pine: [], cypress: [], olive: [], palm: [] }, tint = { pine: [], cypress: [], olive: [], palm: [] }, shade = [];
    const flat = Math.atan2(-SUN.z, -SUN.x), reach = Math.hypot(SUN.x, SUN.z) / SUN.y;
    const plant = (kind, x, z, s) => {
      const y = H(x, z) - 0.15, v = 0.82 + rnd() * 0.36;
      lists[kind].push(at(x, y, z, rnd() * 7, 0, 0, s, s * (0.9 + rnd() * 0.25), s)); tint[kind].push(new T.Color(v, v * (0.96 + rnd() * 0.08), v * 0.95));
      const [r, h] = { pine: [3.7, 6.6], cypress: [1.5, 4.4], olive: [2.4, 2.4], palm: [2.4, 7.4] }[kind], far = h * s * reach, stretch = kind === 'cypress' ? 2.6 : 1.15;
      const px = x + Math.cos(flat) * far, pz = z + Math.sin(flat) * far, dx = H(px + 1, pz) - H(px - 1, pz), dz = H(px, pz + 1) - H(px, pz - 1);
      if (H(px, pz) > 1 && field(px, pz) > 1.5) shade.push(new T.Matrix4().makeBasis(new T.Vector3(2, dx, 0), new T.Vector3(-dx / 2, 1, -dz / 2).normalize(), new T.Vector3(0, dz, 2)).scale(new T.Vector3(0.5, 1, 0.5)).setPosition(px, H(px, pz) + 0.22, pz).multiply(at(0, 0, 0, -flat, 0, 0, r * s * 2 * stretch, 1, r * s * 2)));
    };
    const free = (x, z, gap) => field(x, z) > gap && H(x, z) > 3.2 && !busy.some(b => Math.hypot(b.x - x, b.z - z) < b.r + 3);
    // Cypress rows along the ridge, palms along the promenade.
    for (let s = 1215; s < 1500; s += 10) for (const side of [-1, 1]) { const i = Math.round(s / track.ds), p = track.place(s, side * ((side > 0 ? track.wallR : track.wallL)[i] + 5)); if (free(p.x, p.z, 3)) plant('cypress', p.x, p.z, 1 + rnd() * 0.35); }
    for (let x = -350; x < 820; x += 17) if (free(x, 440, 4)) plant('palm', x, 440 + rnd() * 2, 0.95 + rnd() * 0.3);
    const want = Math.round(1150 * share);
    for (let i = 0, tries = 0; i < want && tries < 30000; tries++) {
      const x = -980 + rnd() * 2060, z = -820 + rnd() * 1250, d = field(x, z);
      if (d < 7) continue;
      const wood = noise(x / 120 + 3, z / 120 + 8) * 0.7 + noise(x / 38, z / 38) * 0.3, near = smooth(260, 30, d);
      if (rnd() > smooth(0.38, 0.66, wood) * (0.25 + 0.75 * near) || !free(x, z, 7)) continue;
      const kind = z > -40 && rnd() < 0.55 ? 'olive' : rnd() < 0.2 ? 'cypress' : 'pine';
      plant(kind, x, z, 0.75 + rnd() * 0.6); i++;
    }
    // Each kind of tree in full, and with few faces for far away.
    const shapes = [1, 0].map(fine => {
      const shape = {};
      const blob = (b, r, x, y, z, sy, c) => b.add(new T.IcosahedronGeometry(fine ? r : r * 1.12, fine), (px, py) => py > r * 0.15 ? c[0] : py > -r * 0.45 ? c[1] : c[2], at(x, y, z, x * 3 + z, 0, 0, 1, sy, 1));
      { const b = shape.pine = new Builder(), c = ['#5f8a45', '#4b7540', '#365a36']; b.tube(0.16, 0.34, 5.6, fine ? 6 : 3, '#7a5138', at(0, 2.8, 0)); if (fine) b.rod([0, 4.2, 0], [1.4, 6.2, 0.5], 0.12, '#7a5138'); blob(b, 3, 0.2, 7, 0, 0.42, c); blob(b, 2.2, 1.9, 6.4, 0.9, 0.42, c); blob(b, 2.1, -1.8, 6.5, -0.7, 0.42, c); }
      { const b = shape.cypress = new Builder(); b.add(new T.LatheGeometry([[0, 0.3], [0.95, 1.3], [1.15, 3], [0.85, 6], [0.4, 8.6], [0, 10]].map(q => new T.Vector2(...q)), fine ? 8 : 5), (x, y) => y > 6 ? '#4a7048' : y > 3 ? '#3f6341' : '#345539'); if (fine) b.tube(0.15, 0.2, 0.8, 5, '#6b4a35', at(0, 0.3, 0)); }
      { const b = shape.olive = new Builder(), c = ['#a3b07c', '#8b9a68', '#6d7c52']; b.tube(0.22, 0.36, 1.7, fine ? 6 : 3, '#7c6a55', at(0, 0.8, 0)); blob(b, 1.7, 0, 2.7, 0, 0.8, c); blob(b, 1.25, 1.1, 2.3, 0.5, 0.8, c); blob(b, 1.2, -1, 2.4, -0.4, 0.8, c); }
      { const b = shape.palm = new Builder(); b.rod([0, 0, 0], [0.25, 7.6, 0], 0.2, '#9a7a58', fine ? 6 : 3);
        for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), q = i % 2 ? '#6b9348' : '#568040'; for (const [r0, y0, r1, y1, w] of [[0, 7.6, 1.5, 8.1, 0.5], [1.5, 8.1, 2.8, 7.3, 0.42]]) { const g = new T.BufferGeometry(), p = (r, y, k) => [0.25 + c * r - s * k, y, s * r + c * k]; g.setAttribute('position', new T.Float32BufferAttribute([...p(r0, y0, -w), ...p(r1, y1, -w * 0.5), ...p(r0, y0, w), ...p(r1, y1, -w * 0.5), ...p(r1, y1, w * 0.5), ...p(r0, y0, w)], 3)); g.computeVertexNormals(); b.add(g, q); } } }
      return shape;
    });
    const mat = new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }), groves = [];
    for (const k of Object.keys(lists)) if (lists[k].length) {
      const [fine, plain] = shapes.map(shape => shape[k].build()), cells = new Map(), p = new T.Vector3();
      lists[k].forEach((m, i) => { p.setFromMatrixPosition(m); const key = areaOf(p.x, p.z); if (!cells.has(key)) cells.set(key, [[], []]); cells.get(key)[0].push(m); cells.get(key)[1].push(tint[k][i]); });
      for (const [ms, ts] of cells.values()) { const grove = [instanced(fine, mat, ms, ts), instanced(plain, mat, ms, ts)]; scene.add(...grove); groves.push(grove); }
    }
    const soft = canvasTexture(64, 64, (g, w) => { const q = g.createRadialGradient(32, 32, 2, 32, 32, 32); q.addColorStop(0, 'rgba(20,34,30,.8)'); q.addColorStop(0.55, 'rgba(20,34,30,.62)'); q.addColorStop(1, 'rgba(20,34,30,0)'); g.fillStyle = q; g.fillRect(0, 0, w, w); });
    const sm = instanced(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ map: soft, transparent: true, opacity: 0.62, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -20 }), shade);
    sm.renderOrder = 1; scene.add(sm);
    // Shows each grove in full or simplified, by its distance.
    return eye => { for (const [fine, plain] of groves) { const s = fine.boundingSphere; fine.visible = !(plain.visible = eye.distanceTo(s.center) - s.radius > 170); } };
  }

  /* ---------- All of it ---------- */

  function buildWorld(scene, renderer, track, { trees = 1 } = {}) {
    scene.fog = new T.Fog(HAZE, FOG.near, FOG.far);
    const dome = buildSky(scene), sea = buildSea(scene), env = environment(renderer);
    const hemi = new T.HemisphereLight('#d3e9f7', '#a7a08d', 1.6), sun = new T.DirectionalLight('#fff0d4', 2.55);
    sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
    Object.assign(sun.shadow.camera, { left: -34, right: 34, top: 34, bottom: -34, near: 20, far: 260 });
    sun.shadow.camera.updateProjectionMatrix();
    scene.add(hemi, sun, sun.target);

    const field = fieldFor(track), tex = grassTexture(), busy = [], L = track.length, hw = track.hw;
    const c = track.corners, m = i => i * track.ds;
    buildLand(scene, track, field, tex);
    buildRoad(scene, track, tex);
    // Name boards along the start straight and in the big stopping zones, plain rails elsewhere.
    const inside = (s, a, b) => a <= b ? s >= a && s <= b : s >= a || s <= b;
    const zones = [[m(c[12].from) - 60, m(c[0].to) + 60], [m(c[4].from) - 120, m(c[5].to) + 70], [m(c[8].from) - 90, m(c[10].to) + 50]];
    const boards = s => zones.some(z => inside(s, ...z));
    buildBarriers(scene, track, boards);
    const solid = buildStands(scene, track, [
      [-90, -(hw + 7 + 3.5), 92, 13, true], [20, -(hw + 7 + 3.5), 92, 13, true], [150, -(hw + 7 + 3.5), 60, 10, false], [-250, -(hw + 7 + 3.5), 70, 10, false], [-480, -(hw + 7 + 3.5), 60, 9, false],
      [m(c[0].apex) - 26, -(hw + 34), 46, 12, true], [m(c[0].apex) + 34, -(hw + 34), 42, 12, true],
      [m(c[4].apex), -(hw + 34), 50, 11, true], [m(c[5].apex) - 14, hw + 34, 44, 12, true], [m(c[5].apex) + 34, hw + 34, 44, 12, false],
      [m(c[9].apex), hw + 34, 50, 11, true], [m(c[10].apex), hw + 34, 50, 10, false], [m(c[12].apex) + 6, -(hw + 34), 46, 11, false]
    ], busy);
    buildFence(scene, track, (s, side) => side < 0 && (inside(s, L - 300, 190) || inside(s, m(c[0].from) - 10, m(c[0].to) + 30)) || side > 0 && inside(s, m(c[5].from), m(c[5].to) + 50));
    buildPits(scene, track, solid, busy);
    const setLights = buildGantry(scene, track, solid);
    buildBridge(scene, track, solid, m(c[6].to) + 95, 'Lumaca', TEAL, '#ffffff');
    buildBridge(scene, track, solid, 1345, 'Bora', '#1667c9', '#ffffff');
    buildBridge(scene, track, solid, m(c[8].to) + 95, 'Salina', RED, '#ffffff');
    buildSigns(scene, track, solid);
    buildLandmarks(scene, track, solid, busy);
    buildTown(solid, field, busy);
    const bob = buildHarbour(scene, track, solid, busy);
    lay(scene, solid.build(), new T.MeshLambertMaterial({ vertexColors: true, side: T.DoubleSide }));
    const thin = buildTrees(scene, track, field, busy, trees);

    const focus = new T.Vector3();
    return {
      env, sun, setLights,
      // Keep the sky centred on the camera and the shadow area on the car.
      update(t, camera, target) {
        dome.position.copy(camera.position); sea.material.uniforms.time.value = t; bob(t); thin(camera.position);
        const grid = 68 / sun.shadow.mapSize.x * 4;
        focus.set(Math.round(target.x / grid) * grid, H(target.x, target.z), Math.round(target.z / grid) * grid);
        sun.target.position.copy(focus); sun.position.copy(focus).addScaledVector(SUN, 120);
      }
    };
  }

  GP.world = { buildWorld, noise, dice, SUN };
})(window);
