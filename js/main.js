/* Start-up, menu, main loop and cameras. */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem('porto-vento.' + k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem('porto-vento.' + k, JSON.stringify(v)); } catch (e) { /* private window: play on without saving */ } }
  };
  const fail = text => { $('go').textContent = 'Cannot start'; $('go').disabled = true; $('loadbar').hidden = true; $('helptext').textContent = text; };
  if (!window.THREE) return fail('The 3D library did not load. Check your connection, then reload the page.');

  const T = THREE, GP = window.GP, S = GP.sim, { clamp, lerp, wrapAngle } = GP.util, H = GP.groundHeight;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const phone = matchMedia('(pointer: coarse)').matches;
  const mode = name => matchMedia(`(display-mode: ${name})`).matches, backQuits = !('standalone' in navigator) && (mode('fullscreen') || mode('standalone'));
  const form = $('setup');
  const HELP = {
    full: 'Brakes for corners and helps you steer.',
    brake: 'Brakes for corners. Steering is yours.',
    off: 'You brake, steer and catch the slides.'
  };

  let renderer, scene, camera, track, world, cars, fx, marks, guide, hud, input, quality;
  let race = null, models = [], ghost = null, before = [], views = [];
  let screen = 'menu', view = Number(store.get('camera')) || 0, showLine = store.get('line') !== false, best = store.get('best');
  let lag = 0, last = 0, clock = 0, wrong = 0, resultIn = 0, frames = 0, driven = !!store.get('driven');
  const sound = new GP.Sound();
  sound.on = store.get('sound') !== false;

  /* ---------- Menu form ---------- */

  $('teams').querySelector('div').innerHTML = S.TEAMS.map((t, i) =>
    `<label title="${t.name}"><input type="radio" name="team" id="team-${t.id}" value="${t.id}" aria-label="${t.name}"${i ? '' : ' checked'}><span style="background:linear-gradient(115deg,${t.body} 68%,${t.trim} 68.5%)"></span></label>`).join('');
  const choice = () => { const f = new FormData(form), g = k => f.get(k); return { mode: g('mode'), team: g('team'), level: g('level'), laps: Number(g('laps')), help: g('help') }; };
  function restoreChoice(c) {
    if (!c) return;
    for (const k of ['mode', 'team', 'level', 'laps', 'help']) { const el = c[k] != null && form.querySelector(`input[name=${k}][value="${CSS.escape(String(c[k]))}"]`); if (el) el.checked = true; }
  }
  function menuChanged() {
    const c = choice();
    $('teamname').textContent = S.TEAMS.find(t => t.id === c.team).name;
    $('raceonly').hidden = c.mode === 'trial';
    $('helptext').textContent = HELP[c.help];
    if (!$('go').disabled) $('go').textContent = c.mode === 'trial' ? 'Start time trial' : 'Start race';
    store.set('setup', c);
    if (cars && screen === 'menu') showroom();
  }

  /* ---------- Setting up a race ---------- */

  function bindRace(r) {
    race = r;
    cars.clear(); fx.clear(); marks.clear();
    models = race.cars.map(c => cars.addCar(c.team));
    ghost = race.o.mode === 'trial' ? cars.addCar(race.o.team, true) : null;
    before = race.cars.map(c => ({ x: c.x, z: c.z, psi: c.psi }));
    views = race.cars.map(() => ({}));
    hud.begin(race);
    lag = 0; wrong = 0; resultIn = 0; rig.snap = true;
  }

  function start(options) {
    sound.start(); sound.hush(false); sound.cheer(options.mode === 'race' ? 0.03 : 0);
    bindRace(new S.Race(track, Object.assign({ seed: Math.random() * 1e9 | 0 }, options)));
    show('drive');
    if (options.mode === 'trial') hud.say(best ? 'Beat ' + GP.clock(best.time) : 'Lap starts at the line', '', 2.6);
    else if (!store.get('driven')) hud.say(`Hold ${goKey()} when the lights go out`, '', 5);
  }
  const goKey = () => document.documentElement.classList.contains('istouch') ? 'Go' : '↑';

  // Which layer of the page is on top.
  function show(name) {
    screen = name;
    $('menu').hidden = name !== 'menu'; $('pause').hidden = name !== 'pause'; $('result').hidden = name !== 'result';
    $('hud').hidden = name === 'menu' || name === 'result'; $('touch').hidden = !(name === 'drive' && document.documentElement.classList.contains('istouch'));
    input.active = name === 'drive'; input.release();
    if (name !== 'drive' && name !== 'result') sound.hush(true);
    if (name === 'pause') $('p-resume').focus({ preventScroll: true });
    if (name === 'result') $('r-again').focus({ preventScroll: true });
    if (name === 'drive') { document.activeElement && document.activeElement.blur(); window.focus(); }
    if (backQuits && name === 'drive' && !racing()) history.pushState({ racing: true }, '');
    if (backQuits && name === 'menu' && racing()) history.back();
    frameMenu();
  }

  // In the installed app, an Android phone's back gesture would close the game in the middle of a race. One extra step in
  // the history makes it pause the race instead, or go from the pause or result screen to the menu. Not on iPhones: their
  // back gesture only works when there is something to go back to, and a thumb that steers would set it off.
  const racing = () => !!(history.state && history.state.racing);
  if (backQuits) addEventListener('popstate', () => { if (racing()) return; if (screen === 'drive') pause(true); else if (screen !== 'menu') toMenu(); });

  // The car on show behind the menu, parked by the harbour wall.
  const SPOT = { s: -372, lat: -9.6 };
  function showroom() {
    const c = choice();
    bindRace(new S.Race(track, { mode: 'trial', team: c.team, seed: 1 }));
    race.put(race.player, SPOT.s, SPOT.lat, 0);
    race.player.steer = 0.16;
    ghost.group.visible = false; world.setLights(0);
  }

  function pause(on) {
    if (on && screen === 'drive') show('pause');
    else if (!on && screen === 'pause') { sound.start(); sound.hush(false); show('drive'); last = 0; }
  }
  function toMenu() { show('menu'); showroom(); menuChanged(); }

  function command(name) {
    const driving = screen === 'drive';
    if (name === 'pause') { if (driving) pause(true); else if (screen === 'pause') pause(false); else return false; }
    else if (name === 'sound') { sound.setOn(!sound.on); store.set('sound', sound.on); $('b-sound').classList.toggle('off', !sound.on); }
    else if (name === 'full') toggleFull();
    else if (!driving) return false;
    else if (name === 'camera') { view = (view + 1) % 3; store.set('camera', view); rig.snap = true; hud.say(['Chase camera', 'Onboard camera', 'Nose camera'][view], '', 1); }
    else if (name === 'line') setLine(!showLine);
    else if (name === 'reset' && race.state === 'green' && !race.player.finished) race.rescue(race.player);
    return true;
  }
  function setLine(on) { showLine = on; store.set('line', on); $('p-line').setAttribute('aria-pressed', on); $('p-line').textContent = 'Driving line: ' + (on ? 'on' : 'off'); }
  function toggleFull() {
    const d = document, el = d.documentElement;
    try {
      if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d);
      else { const p = (el.requestFullscreen || el.webkitRequestFullscreen || (() => {})).call(el); if (p && p.catch) p.catch(() => {}); }
    } catch (e) { /* not allowed in this frame */ }
  }

  /* ---------- What happened in the last physics step ---------- */

  function handle(e) {
    if (e.type === 'light') { $('lights').hidden = false; [...$('lights').children].forEach((l, i) => l.classList.toggle('on', i < e.on)); world.setLights(e.on); sound.beep(440, 0.14); }
    if (e.type === 'go') { [...$('lights').children].forEach(l => l.classList.remove('on')); setTimeout(() => { $('lights').hidden = true; }, 700); world.setLights(0); sound.beep(880, 0.4, 0.2); hud.say('Go!', 'good', 1.1); }
    if (e.type === 'rescue') hud.say('Back on track', '', 1.4);
    if (e.type === 'lap') {
      const record = e.valid && (!best || e.time < best.time);
      if (record) { best = { time: e.time, samples: e.samples, marks: e.marks, team: race.o.team }; store.set('best', best); }
      const left = race.o.laps - e.lap;
      if (race.o.mode === 'trial') {
        hud.say(GP.clock(e.time) + (record ? ', your best yet' : ''), record ? 'good' : '', 2.8);
        if (record) sound.chime([660, 880, 1175]);
      } else if (left === 1) hud.say('Final lap', 'bad', 2.2);
      else if (left > 1) hud.say(`Lap ${e.lap + 1}, ${GP.clock(e.time)}`, record ? 'good' : '', 2.2);
    }
    if (e.type === 'finish' && e.player) { hud.say(e.place === 1 ? 'You win!' : `${GP.ordinal(e.place)} place`, e.place <= 3 ? 'good' : '', 3); resultIn = 2.6; sound.cheer(e.place <= 3 ? 0.16 : 0.08); sound.chime(e.place <= 3 ? [523, 659, 784, 1047] : [523, 659]); }
  }

  /* ---------- Cameras ---------- */

  const rig = { yaw: 0, y: 0, back: 5.8, fov: 62, shake: 0, snap: true };
  const eye = new T.Vector3(), look = new T.Vector3(), up = new T.Vector3(0, 1, 0), m4 = new T.Matrix4();
  function setLens(fov) {
    // On a tall, narrow screen keep the road's edges in view by widening the angle.
    const wide = 2 * Math.atan(Math.tan(Math.max(fov - 10, 48) * Math.PI / 360) / camera.aspect) * 180 / Math.PI;
    camera.fov = camera.aspect < 1 ? Math.min(Math.max(fov, wide), 88) : fov;
    camera.updateProjectionMatrix();
  }

  function moveCamera(car, model, dt) {
    if (screen === 'menu') {
      // Above the panel the camera stays low and further back, to leave open sky behind the title.
      const t = calm ? 0 : clock, narrow = camera.aspect < 1.05, d = narrow ? 7.6 : 6.1, turn = car.psi + 0.62 + Math.sin(t * 0.16) * 0.1, g = H(car.x, car.z);
      eye.set(car.x + Math.cos(turn) * d, g + (narrow ? 1.1 : 1.85) + Math.sin(t * 0.11) * 0.15, car.z + Math.sin(turn) * d);
      camera.position.copy(eye); camera.up.copy(up); camera.lookAt(look.set(car.x + Math.cos(car.psi) * 0.2, g + 0.85, car.z)); setLens(44);
      return;
    }
    const v = Math.hypot(car.vx, car.vy), k = rig.snap ? 1 : 0, ease = r => k || 1 - Math.exp(-dt * r);
    rig.shake = Math.max(0, rig.shake - dt * 1.6);
    const jolt = calm ? 0 : rig.shake * 0.16 + car.rough * clamp(v / 40, 0, 1) * 0.018 + clamp((v - 62) / 40, 0, 1) * 0.007;
    const jx = (Math.random() - 0.5) * jolt, jy = (Math.random() - 0.5) * jolt;
    if (view === 0) {
      const slide = Math.atan2(car.vy, Math.max(car.vx, 6)), c = Math.cos, s = Math.sin;
      rig.yaw += wrapAngle(car.psi + slide * 0.45 - rig.yaw) * ease(lerp(6, 10.5, clamp(v / 85, 0, 1)));
      rig.back += (5.75 + clamp(car.ax, -45, 14) * 0.016 + v * 0.006 - rig.back) * ease(5);
      const x = car.x - c(rig.yaw) * rig.back, z = car.z - s(rig.yaw) * rig.back, ground = Math.max(H(x, z), H(car.x, car.z) - 0.3);
      rig.y += (ground + 2 - rig.y) * ease(9);
      eye.set(x + jx, rig.y + jy, z);
      const fx = car.x + c(rig.yaw) * 7, fz = car.z + s(rig.yaw) * 7;
      look.set(fx, lerp(H(car.x, car.z), H(fx, fz), 0.7) + 0.95, fz);
      rig.fov += (lerp(60, 77, clamp(v / 92, 0, 1) ** 1.4) + (car.boosting ? 4 : 0) - rig.fov) * ease(4);
      camera.up.copy(up);
    } else {
      m4.copy(model.group.matrixWorld);
      const nose = view === 2;
      eye.set(nose ? 1.3 : -0.24, (nose ? 0.78 : 1.13) + jy * 0.6, jx * 0.4).applyMatrix4(m4);
      look.set(24, nose ? 0.5 : 0.1, car.steer * 14).applyMatrix4(m4);
      camera.up.set(0, 1, 0).transformDirection(m4).lerp(up, 0.45).normalize();
      rig.fov += (lerp(68, 84, clamp(v / 92, 0, 1) ** 1.4) - rig.fov) * ease(4);
    }
    rig.snap = false;
    camera.position.copy(eye); camera.lookAt(look); setLens(rig.fov);
  }

  // In the menu, slide the picture so that the car sits beside the panel, not behind it.
  function frameMenu() {
    if (!camera) return;
    const w = innerWidth, h = innerHeight;
    if (screen !== 'menu') { camera.clearViewOffset(); return; }
    const box = $('menu').getBoundingClientRect(), side = w > 720 || w > h, panel = form.getBoundingClientRect();
    if (side) camera.setViewOffset(w, h, -Math.min(panel.right, w * 0.6) / 2, h * 0.02, w, h);
    else { const mid = (box.top + $('menu').firstElementChild.getBoundingClientRect().bottom + panel.top) / 2; camera.setViewOffset(w, h, 0, h / 2 - mid - h * 0.01, w, h); }
  }

  /* ---------- Main loop ---------- */

  function drawGhost(dt) {
    if (!ghost) return;
    const me = race.player, t = race.time - me.lapStart, n = best && best.samples ? best.samples.length / 3 : 0, f = t * 10, i = Math.floor(f);
    ghost.group.visible = screen !== 'menu' && me.lap > 0 && i >= 0 && i + 1 < n;
    if (!ghost.group.visible) return;
    const a = best.samples, k = f - i, p = i * 3, x = lerp(a[p], a[p + 3], k), z = lerp(a[p + 1], a[p + 4], k);
    cars.pose(ghost, { x, z, psi: a[p + 2] + wrapAngle(a[p + 5] - a[p + 2]) * k, vx: 0 }, dt, clock);
    ghost.group.visible = Math.hypot(x - me.x, z - me.z) > 3.2;     // do not cover the player's own car
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const real = last ? (now - last) / 1000 : 0.016, dt = clamp(real, 0.001, 0.1);
    last = now;
    if (!document.hidden && quality.frame(real)) resize();     // before drawing: a new size empties the canvas
    tick(dt);
  }

  function tick(dt) {
    clock += dt; frames++;
    const moving = screen === 'drive' || screen === 'result', me = race.player;
    if (moving) {
      const pad = input.gamepad();
      lag += dt;
      while (lag >= S.STEP) {
        race.cars.forEach((c, i) => { const b = before[i]; b.x = c.x; b.z = c.z; b.psi = c.psi; });
        race.step(input.read(me.vx, S.STEP, pad));
        lag -= S.STEP;
        for (const e of race.events.splice(0)) handle(e);
      }
      if (me.hit > 1) { sound.knock(me.hit); rig.shake = Math.min(1, rig.shake + me.hit * 0.07); }
      // Someone who has not found the pedal yet gets told which one it is.
      if (me.vx > 20 && !race.auto && race.o.mode === 'race' && !driven) store.set('driven', driven = true);
      if (race.state === 'green' && race.time > 2 && me.vx < 1 && me.throttle < 0.1 && !race.auto) hud.say(`Hold ${goKey()} to drive`, '', 0.4);
      wrong = me.wrong ? wrong + dt : 0;
      if (wrong > 0.8 && !me.finished) hud.say('Wrong way', 'bad', 0.4);
      if (resultIn > 0 && (resultIn -= dt) <= 0) { hud.result(race, me); show('result'); }
      if (screen === 'result' && frames % 30 === 0) hud.result(race, me);
    } else input.gamepad();

    // Blend the last two physics steps, so motion is smooth at any frame rate.
    const k = moving ? lag / S.STEP : 1;
    race.cars.forEach((c, i) => {
      const w = views[i], b = before[i], jump = Math.hypot(c.x - b.x, c.z - b.z) > 4;
      for (const p of ['vx', 'vy', 'ax', 'ay', 'rough', 'steer', 'throttle', 'brake', 'ground', 'boosting']) w[p] = c[p];
      w.x = jump || !moving ? c.x : lerp(b.x, c.x, k); w.z = jump || !moving ? c.z : lerp(b.z, c.z, k); w.psi = jump || !moving ? c.psi : b.psi + wrapAngle(c.psi - b.psi) * k;
      cars.pose(models[i], w, screen === 'pause' ? 0 : dt, clock);
      if (moving) GP.effects.carEffects(fx, marks, c, dt, Math.hypot(c.x - camera.position.x, c.z - camera.position.z) < 95);
      c.hit = 0;
    });
    cars.commit(); drawGhost(dt);
    const mine = race.cars.indexOf(me);
    if (screen !== 'pause') { moveCamera(views[mine], models[mine], dt); fx.update(dt); marks.update(); }
    guide.update(me, showLine && screen === 'drive' && !race.auto);
    world.update(clock, camera, views[mine]);
    fx.material.uniforms.scale.value = renderer.domElement.height * 0.5 / Math.tan(camera.fov * Math.PI / 360);
    if (moving) { sound.update(me, race.cars, screen === 'result'); if (frames % 2 === 0) hud.update(dt * 2, me, best); }
    renderer.render(scene, camera);
  }

  /* ---------- Picture size ---------- */

  // As sharp as the screen allows, up to about five million pixels, or two on a phone.
  const sharpest = () => Math.min(devicePixelRatio || 1, phone ? 1.75 : 2, Math.sqrt((phone ? 2e6 : 5e6) / Math.max(1, innerWidth * innerHeight)));
  function resize() {
    const page = document.documentElement.classList;
    page.toggle('compact', innerWidth <= 620 || innerHeight <= (page.contains('istouch') ? 650 : 520));
    quality.setMost(sharpest());
    renderer.setPixelRatio(quality.ratio); renderer.setSize(innerWidth, innerHeight, false);
    if (world.sun.castShadow !== quality.shadows) world.sun.castShadow = quality.shadows;
    camera.aspect = innerWidth / Math.max(1, innerHeight); camera.updateProjectionMatrix();
    frameMenu();
  }

  /* ---------- Start-up ---------- */

  const breathe = () => new Promise(r => setTimeout(r, 16));
  const wait = ms => new Promise(r => setTimeout(r, ms));
  async function boot(saved) {
    const stage = async (v, text) => { $('loadbar').value = v; $('go').textContent = text; await breathe(); };
    if (phone || 'ontouchstart' in window && !matchMedia('(pointer: fine)').matches) document.documentElement.classList.add('istouch');
    restoreChoice(saved && saved.setup || store.get('setup')); menuChanged();
    await stage(0.15, 'Building the circuit');
    try {
      renderer = new T.WebGLRenderer({ canvas: $('view'), antialias: true, powerPreference: 'high-performance' });
    } catch (e) { return fail('This game draws in 3D with WebGL, which this browser has switched off or does not support.'); }
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
    scene = new T.Scene(); camera = new T.PerspectiveCamera(60, 1, 0.25, 5200);
    // Signs are drawn with the page's typeface, so give it a moment to arrive.
    if (document.fonts && document.fonts.load) await Promise.race([Promise.all([document.fonts.load('italic 900 80px Archivo', 'Porto'), document.fonts.load('900 80px Archivo', '150')]).catch(() => {}), wait(2500)]);
    track = S.prepare(new GP.Track(GP.circuits.portoVento));
    await stage(0.35, 'Building the circuit');
    world = GP.world.buildWorld(scene, renderer, track, { trees: phone ? 0.6 : 1 });
    if (phone) world.sun.shadow.mapSize.set(1024, 1024);
    await stage(0.75, 'Rolling out the cars');
    cars = new GP.CarSet(scene, world.env);
    fx = new GP.effects.Particles(scene); marks = new GP.effects.Marks(scene); guide = new GP.effects.GuideLine(scene, track);
    hud = new GP.Hud(track); input = new GP.Input(command);
    quality = new GP.Quality(sharpest());
    showroom(); resize(); setLine(showLine); $('b-sound').classList.toggle('off', !sound.on);
    await stage(0.92, 'Warming the tyres');
    moveCamera(race.player, models[0], 0.016); world.update(0, camera, race.player);
    renderer.compile(scene, camera);

    $('b-full').hidden = mode('fullscreen') || !(document.fullscreenEnabled || document.webkitFullscreenEnabled);      // not offered on iPhones, inside some frames or in the installed app
    form.addEventListener('change', menuChanged);
    form.addEventListener('submit', e => { e.preventDefault(); if (!$('go').disabled) start(choice()); });
    addEventListener('keydown', e => { if (e.key === 'Enter' && screen === 'menu' && !/BUTTON|A/.test(document.activeElement.tagName)) { e.preventDefault(); start(choice()); } });
    const on = (id, f) => $(id).addEventListener('click', f);
    on('b-pause', () => command('pause')); on('b-camera', () => { command('camera'); $('b-camera').blur(); }); on('b-sound', () => { sound.start(); command('sound'); $('b-sound').blur(); }); on('b-full', () => { toggleFull(); $('b-full').blur(); });
    on('p-resume', () => pause(false)); on('p-restart', () => start(choice())); on('p-line', () => setLine(!showLine)); on('p-menu', toMenu);
    on('r-again', () => start(choice())); on('r-menu', toMenu);
    addEventListener('resize', resize);
    addEventListener('touchstart', () => { if (!document.documentElement.classList.contains('istouch')) { document.documentElement.classList.add('istouch'); resize(); if (screen === 'drive') $('touch').hidden = false; } }, { passive: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden) pause(true); });
    addEventListener('blur', () => { if (!document.hasFocus()) pause(true); });

    $('go').disabled = false; $('loadbar').hidden = true; show('menu'); menuChanged();
    $('view').classList.add('ready');
    if (saved && saved.race) { try { bindRace(S.Race.load(track, saved.race)); show('drive'); show('pause'); } catch (e) { toMenu(); } }
    requestAnimationFrame(frame);
  }

  // If the page is updated while someone is playing, carry their race over to the new version.
  const hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(() => ({ setup: choice(), race: race && (screen === 'drive' || screen === 'pause') && !race.player.finished ? race.save() : null }));
  if (hot && hot.ready) hot.ready(boot); else boot(hot && hot.data);

  // For tests and tinkering from the console.
  window.game = {
    get race() { return race; }, get screen() { return screen; }, get track() { return track; }, get renderer() { return renderer; }, get camera() { return camera; }, get quality() { return quality; }, get best() { return best; }, sound,
    start, tick, command, scene: () => scene, world: () => world, rig, setView(v) { view = v; rig.snap = true; }
  };
})();
