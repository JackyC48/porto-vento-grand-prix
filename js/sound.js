/* All sound is made on the fly with Web Audio: no files to load. */
(function (root) {
  'use strict';
  const GP = root.GP;
  const { clamp, lerp } = GP.util;

  const VOLUME = 1.5;

  class Sound {
    constructor() { this.on = true; this.ctx = null; }

    // Browsers only allow sound after a click or key press, so this is called from one.
    start() {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {}); return; }
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return;
      try { this.ctx = new AC(); } catch (e) { return; }
      const c = this.ctx;
      this.master = c.createGain(); this.master.gain.value = 0;
      const limit = c.createDynamicsCompressor(); limit.threshold.value = -14; limit.ratio.value = 8;
      this.master.connect(limit).connect(c.destination);

      // White noise, shared by wind, tyres, gravel and knocks.
      const len = c.sampleRate * 2, buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noise = buf;
      const hiss = (type, freq, q) => {
        const s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
        s.buffer = buf; s.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = 0;
        s.connect(f).connect(g).connect(this.master); s.start(0, Math.random() * 2);
        return { f, g, s };
      };
      this.wind = hiss('lowpass', 500, 0.4);
      this.tyres = hiss('bandpass', 1050, 7);
      this.gravel = hiss('bandpass', 420, 0.8);
      this.crowd = hiss('bandpass', 700, 0.5);
      // Kerb rumble: noise chopped at the rate the wheels cross the blocks.
      this.kerb = hiss('lowpass', 170, 1.2);
      this.chop = c.createOscillator(); this.chopGain = c.createGain(); this.chop.type = 'square'; this.chop.frequency.value = 30; this.chopGain.gain.value = 0;
      this.chop.connect(this.chopGain).connect(this.kerb.g.gain); this.chop.start();

      this.me = this.engine(1); this.others = [this.engine(0.8), this.engine(0.8), this.engine(0.8)];
      this.setOn(this.on);
      if (c.state === 'suspended') c.resume().catch(() => {});
    }

    // A V6 turbo: firing note plus overtones, a rough low half-note, and a filter that opens with the throttle.
    engine(level) {
      const c = this.ctx, out = c.createGain(), pan = c.createStereoPanner ? c.createStereoPanner() : c.createGain(), f = c.createBiquadFilter(), shape = c.createWaveShaper();
      const real = new Float32Array([0, 0.5, 0.85, 0.5, 0.55, 0.28, 0.36, 0.16, 0.2, 0.09, 0.12, 0.05]), imag = new Float32Array(real.length).map((_, i) => i ? 0.35 / i : 0);
      const wave = c.createPeriodicWave(real, imag), a = c.createOscillator(), b = c.createOscillator(), whine = c.createOscillator(), wg = c.createGain(), bg = c.createGain();
      a.setPeriodicWave(wave); b.type = 'sawtooth'; whine.type = 'sine';
      bg.gain.value = 0.3; wg.gain.value = 0.02;
      const curve = new Float32Array(257); for (let i = 0; i < 257; i++) curve[i] = Math.tanh((i / 128 - 1) * 2.1);
      shape.curve = curve; f.type = 'lowpass'; f.frequency.value = 900; f.Q.value = 0.9; out.gain.value = 0;
      a.connect(shape); b.connect(bg).connect(shape); shape.connect(f); whine.connect(wg).connect(f); f.connect(out).connect(pan).connect(this.master);
      for (const o of [a, b, whine]) o.start();
      return { a, b, whine, wg, f, out, pan, level };
    }

    setEngine(e, rpm, throttle, volume, pitch = 1, side = 0) {
      if (!Number.isFinite(rpm + throttle + volume + pitch + side)) return;
      const t = this.ctx.currentTime, k = 0.025, note = rpm / 60 * 1.5 * pitch;
      e.a.frequency.setTargetAtTime(note, t, k); e.b.frequency.setTargetAtTime(note * 0.5, t, k); e.whine.frequency.setTargetAtTime(note * 6.2, t, k);
      e.f.frequency.setTargetAtTime(lerp(700, 5200, throttle * 0.75 + rpm / 12000 * 0.25), t, 0.04);
      e.wg.gain.setTargetAtTime(0.012 + 0.03 * (1 - throttle), t, 0.05);
      e.out.gain.setTargetAtTime(volume * (0.45 + 0.55 * throttle) * e.level, t, 0.04);
      if (e.pan.pan) e.pan.pan.setTargetAtTime(clamp(side, -0.9, 0.9), t, 0.05);
    }

    // Called every frame. quiet lowers everything in menus.
    update(me, cars, quiet) {
      if (!this.ctx || !me) return;
      const t = this.ctx.currentTime, set = (g, v) => { if (Number.isFinite(v)) g.setTargetAtTime(v, t, 0.05); }, v = Math.hypot(me.vx, me.vy), q = quiet ? 0.25 : 1;
      this.setEngine(this.me, me.rpm, me.shift > 0 ? 0.1 : me.throttle, 0.2 * q);
      set(this.wind.g.gain, 0.16 * clamp(v / 90, 0, 1) ** 2 * q); set(this.wind.f.frequency, 300 + v * 9);
      const slide = me.ground === 'road' ? clamp((me.slip - 1.05) * 0.8, 0, 1) * clamp(v / 15, 0, 1) + me.lock * 0.16 + me.spin * 0.2 * clamp(1 - v / 40, 0, 1) : 0;
      set(this.tyres.g.gain, clamp(slide, 0, 1) * 0.2 * q); set(this.tyres.f.frequency, 880 + v * 5 + slide * 160);
      set(this.gravel.g.gain, me.ground !== 'road' ? 0.36 * clamp(v / 30, 0, 1) * q : 0); set(this.gravel.f.frequency, me.ground === 'gravel' ? 620 : 300);
      const kerb = me.rough >= 1 && me.ground === 'road' ? clamp(v / 25, 0, 1) * q : 0;
      set(this.kerb.g.gain, kerb * 0.5); set(this.chopGain.gain, kerb * 0.5); set(this.chop.frequency, clamp(v / 2, 8, 46));
      // The three nearest cars, with a drop in pitch as they go by.
      const near = cars.filter(c => c !== me).map(c => { const dx = c.x - me.x, dz = c.z - me.z; return { c, dx, dz, d: Math.hypot(dx, dz) || 1 }; }).sort((a, b) => a.d - b.d);
      this.others.forEach((e, i) => {
        const n = near[i];
        if (!n || n.d > 160) { e.out.gain.setTargetAtTime(0, t, 0.1); return; }
        const ux = n.dx / n.d, uz = n.dz / n.d, w = c => [Math.cos(c.psi) * c.vx, Math.sin(c.psi) * c.vx], a = w(n.c), b = w(me);
        const away = (a[0] - b[0]) * ux + (a[1] - b[1]) * uz, side = -Math.sin(me.psi) * ux + Math.cos(me.psi) * uz;
        this.setEngine(e, n.c.rpm * (0.985 + (n.c.id % 5) * 0.008), n.c.throttle, 0.2 * q / (1 + n.d * n.d / 260), clamp(1 - away / 340, 0.7, 1.35), side * 0.8);
      });
    }

    beep(freq, length = 0.16, volume = 0.16, type = 'sine') {
      if (!this.ctx) return;
      const c = this.ctx, t = c.currentTime, o = c.createOscillator(), g = c.createGain();
      o.type = type; o.frequency.value = freq; g.gain.setValueAtTime(volume, t); g.gain.exponentialRampToValueAtTime(0.0006, t + length);
      o.connect(g).connect(this.master); o.start(t); o.stop(t + length + 0.02);
    }
    chime(notes) { notes.forEach((f, i) => setTimeout(() => this.beep(f, 0.3, 0.1, 'triangle'), i * 90)); }

    knock(force) {
      if (!this.ctx) return;
      const c = this.ctx, t = c.currentTime, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), v = clamp(force / 14, 0.08, 0.8);
      s.buffer = this.noise; f.type = 'lowpass'; f.frequency.value = 500 + force * 60; g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      s.connect(f).connect(g).connect(this.master); s.start(t, Math.random()); s.stop(t + 0.3);
      this.beep(70, 0.22, v * 0.6);
    }

    cheer(level) { if (this.ctx) this.crowd.g.gain.setTargetAtTime(level, this.ctx.currentTime, 0.5); }
    setOn(on) { this.on = on; if (this.ctx) this.master.gain.setTargetAtTime(on ? VOLUME : 0, this.ctx.currentTime, 0.05); }
    hush(quiet) { if (this.ctx) this.master.gain.setTargetAtTime(quiet || !this.on ? 0 : VOLUME, this.ctx.currentTime, 0.08); }
  }

  GP.Sound = Sound;
})(window);
