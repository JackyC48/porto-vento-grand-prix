/* Keyboard, touch and gamepad, all turned into the same four values: steer, throttle, brake, boost. */
(function (root) {
  'use strict';
  const GP = root.GP;
  const { clamp } = GP.util;
  const { keySteer, soften } = GP.sim;
  const KEYS = {
    ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brake', KeyS: 'brake', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
    Space: 'boost', ShiftLeft: 'boost', ShiftRight: 'boost'
  };

  class Input {
    // act(name) is called for one-off commands: camera, pause, sound, reset, line, full.
    constructor(act) {
      this.act = act; this.held = new Set(); this.wheel = 0;
      this.active = false;                     // true while driving: only then are the driving keys taken over
      this.touch = { id: null, from: 0, steer: 0, gas: false, brake: false, boost: false };
      this.pads = true; this.padWas = {};
      this.out = { steer: 0, throttle: 0, brake: 0, boost: false };

      addEventListener('keydown', e => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const k = KEYS[e.code];
        if (k && this.active) { this.held.add(e.code); e.preventDefault(); return; }
        const cmd = { KeyC: 'camera', KeyP: 'pause', Escape: 'pause', KeyM: 'sound', KeyR: 'reset', KeyL: 'line', KeyF: 'full' }[e.code];
        if (cmd && !e.repeat) { if (this.act(cmd)) e.preventDefault(); }
      });
      addEventListener('keyup', e => this.held.delete(e.code));
      addEventListener('blur', () => this.release());
      this.bindTouch();
    }

    release() { this.held.clear(); Object.assign(this.touch, { id: null, steer: 0, gas: false, brake: false, boost: false }); this.showTouch(); }

    bindTouch() {
      const pad = this.pad = document.getElementById('t-steer'), t = this.touch;
      this.knob = pad.querySelector('i');
      pad.addEventListener('pointerdown', e => { e.preventDefault(); t.id = e.pointerId; t.from = e.clientX; try { pad.setPointerCapture(e.pointerId); } catch (_) {} });
      pad.addEventListener('pointermove', e => { if (e.pointerId !== t.id) return; const reach = Math.min(pad.clientWidth / 2 - 32, 86); t.steer = clamp((e.clientX - t.from) / reach, -1, 1); this.showTouch(); });
      const end = e => { if (e.pointerId === t.id) { t.id = null; t.steer = 0; this.showTouch(); } };
      pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end);
      // One finger can slide from pedal to pedal, so look at what is under it.
      const pedals = { 't-gas': 'gas', 't-brake': 'brake', 't-boost': 'boost' }, box = document.getElementById('t-pedals'), on = new Map();
      const press = e => {
        e.preventDefault();
        const el = document.elementFromPoint(e.clientX, e.clientY), k = el && pedals[el.id];
        if (k) on.set(e.pointerId, k);
        for (const n of Object.values(pedals)) t[n] = [...on.values()].includes(n);
        this.showTouch();
      };
      box.addEventListener('pointerdown', e => { try { box.setPointerCapture(e.pointerId); } catch (_) {} press(e); });
      box.addEventListener('pointermove', e => { if (on.has(e.pointerId)) press(e); });
      const lift = e => { on.delete(e.pointerId); for (const n of Object.values(pedals)) t[n] = [...on.values()].includes(n); this.showTouch(); };
      for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) box.addEventListener(n, lift);
      for (const el of [pad, box]) el.addEventListener('contextmenu', e => e.preventDefault());
    }
    showTouch() {
      const t = this.touch;
      this.knob.style.transform = `translateX(${t.steer * Math.min(this.pad.clientWidth / 2 - 32, 86)}px)`;
      for (const [id, k] of [['t-gas', 'gas'], ['t-brake', 'brake'], ['t-boost', 'boost']]) document.getElementById(id).classList.toggle('down', t[k]);
    }

    gamepad() {
      if (!this.pads) return null;
      let list;
      try { list = navigator.getGamepads ? navigator.getGamepads() : []; } catch (e) { this.pads = false; return null; }   // blocked in some frames
      const p = [...list].find(g => g && g.connected && g.axes.length);
      if (!p) return null;
      const b = i => p.buttons[i] ? p.buttons[i].value : 0;
      for (const [i, cmd] of [[3, 'camera'], [9, 'pause'], [8, 'reset']]) { const down = b(i) > 0.5; if (down && !this.padWas[i]) this.act(cmd); this.padWas[i] = down; }
      const x = p.axes[0] || 0, dead = 0.1;
      return { steer: Math.abs(x) < dead ? 0 : (x - Math.sign(x) * dead) / (1 - dead), gas: b(7), brake: b(6), boost: b(0) > 0.5 || b(5) > 0.5 };
    }

    // Called once per physics step with the car's speed.
    read(speed, dt, pad) {
      const has = n => { for (const c of this.held) if (KEYS[c] === n) return true; return false; }, t = this.touch, o = this.out;
      const key = (has('right') ? 1 : 0) - (has('left') ? 1 : 0);
      this.wheel = keySteer(this.wheel, key, speed, dt);
      let steer = soften(this.wheel);
      if (t.id !== null) steer = soften(t.steer);
      if (pad && Math.abs(pad.steer) > 0.02) steer = soften(pad.steer);
      o.steer = steer;
      o.throttle = Math.max(has('gas') ? 1 : 0, t.gas ? 1 : 0, t.boost ? 1 : 0, pad ? pad.gas : 0);
      o.brake = Math.max(has('brake') ? 1 : 0, t.brake ? 1 : 0, pad ? pad.brake : 0);
      o.boost = has('boost') || t.boost || !!(pad && pad.boost);
      return o;
    }
  }

  GP.Input = Input;
})(window);
