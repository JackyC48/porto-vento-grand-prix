/* The race display: timing tower, lap times, map, speed and messages. */
(function (root) {
  'use strict';
  const GP = root.GP;
  const { clamp } = GP.util;
  const { TEAMS, REV_LIMIT } = GP.sim;
  const $ = id => document.getElementById(id);
  const teamOf = c => TEAMS.find(t => t.id === c.team);
  const ROW = 26;

  function clock(t, places = 3) {
    if (!(t > 0)) return '–';
    const ms = Math.round(t * 10 ** places), m = Math.floor(ms / (60 * 10 ** places)), rest = ms / 10 ** places - m * 60;
    return m + ':' + rest.toFixed(places).padStart(places + 3, '0');
  }
  const ordinal = n => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

  class Hud {
    constructor(track) {
      this.track = track;
      $('revs').innerHTML = '<i></i>'.repeat(15);
      this.revs = [...$('revs').children];
      this.said = 0; this.text = {};
      this.drawMap();
    }

    // Only touch the page when a value has changed.
    put(id, value) { if (this.text[id] !== value) { this.text[id] = value; $(id).textContent = value; } }

    begin(race) {
      this.race = race; this.rows = new Map(); this.text = {};
      const solo = race.o.mode === 'trial';
      $('tower').style.visibility = $('spot').style.visibility = solo ? 'hidden' : '';
      $('order').replaceChildren(...race.cars.map(c => {
        const li = document.createElement('li'), pos = document.createElement('b'), bar = document.createElement('i'), code = document.createElement('span'), gap = document.createElement('small');
        bar.style.background = teamOf(c).body; code.textContent = c.code; li.classList.toggle('me', c.player);
        li.append(pos, bar, code, gap); this.rows.set(c.id, { li, pos, gap });
        return li;
      }));
      $('order').style.height = race.cars.length * ROW + 'px';
      $('placeof').textContent = 'of ' + race.cars.length;
      this.say('', '', 0);
    }

    say(text, tone = '', seconds = 2) {
      const m = $('message');
      if (text) { m.textContent = text; m.className = 'show ' + tone; } else m.className = '';
      this.said = seconds;
    }

    update(dt, me, best) {
      const { race } = this;
      if (this.said > 0 && (this.said -= dt) <= 0) $('message').className = '';

      // Speed, gear, revs, pedals and battery.
      this.put('kmh', String(Math.round(Math.abs(me.vx) * 3.6)));
      this.put('gear', me.reverse >= 0.99 || me.vx < -0.5 ? 'R' : race.state === 'lights' ? 'N' : String(me.gear));
      const lit = Math.round(clamp((me.rpm / REV_LIMIT - 0.58) / 0.4, 0, 1) * 15);
      if (lit !== this.lit) { this.lit = lit; this.revs.forEach((r, i) => r.classList.toggle('on', i < lit)); }
      $('gasbar').style.setProperty('--v', me.throttle * 100 + '%'); $('brakebar').style.setProperty('--v', me.brake * 100 + '%');
      $('battery').style.transform = `scaleX(${me.battery.toFixed(3)})`; $('t-boost').style.setProperty('--v', (me.battery * 100).toFixed(1) + '%');
      $('charge').classList.toggle('on', me.boosting);

      // Lap times.
      const running = race.state === 'green' && (me.lap > 0 || race.o.mode === 'race') && !me.finished;
      this.put('now', running ? clock(race.time - me.lapStart, 1) : race.state === 'lights' ? '0:00.0' : me.finished ? clock(me.finished) : 'Out lap');
      this.put('last', clock(me.last));
      this.put('best', clock(race.o.mode === 'trial' && best ? best.time : me.best));
      const mark = race.lap.marks.length - 1, d = running && best && mark > 0 && best.marks[mark] != null ? race.lap.marks[mark] - best.marks[mark] : null;
      $('delta').hidden = d === null || race.o.mode !== 'trial';
      if (d !== null) { this.put('delta', (d < 0 ? '−' : '+') + Math.abs(d).toFixed(2)); $('delta').classList.toggle('slow', d > 0); }

      if (race.o.mode === 'race') {
        const lap = `Lap ${clamp(me.lap, 1, race.o.laps)}/${race.o.laps}`;
        if (this.text.lap !== lap) { this.text.lap = lap; $('lapcount').innerHTML = lap.replace(/(\d+)\//, '<b>$1</b>/'); $('lapsmall').textContent = lap; }
        this.put('place', 'P' + me.place);
        const leader = race.ranking[0];
        race.ranking.forEach((c, i) => {
          const r = this.rows.get(c.id), y = `translateY(${i * ROW}px)`;
          if (r.y !== y) { r.y = y; r.li.style.transform = y; r.pos.textContent = i + 1; }
          const gap = i === 0 ? 'Leader' : c.finished ? '+' + (c.finished - leader.finished).toFixed(1) : c.gap > 0 && race.time > 2 ? '+' + c.gap.toFixed(1) : '';
          if (r.text !== gap) { r.text = gap; r.gap.textContent = gap; }
        });
      }
      this.moveDots(me);
    }

    // Track outline drawn once, cars on top.
    drawMap() {
      const cv = $('map'), t = this.track, dpr = 2, w = cv.width = 200 * dpr, h = cv.height = 138 * dpr;
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (let i = 0; i < t.n; i++) { x0 = Math.min(x0, t.x[i]); x1 = Math.max(x1, t.x[i]); z0 = Math.min(z0, t.z[i]); z1 = Math.max(z1, t.z[i]); }
      const k = Math.min((w - 36) / (x1 - x0), (h - 36) / (z1 - z0)), ox = (w - (x1 - x0) * k) / 2, oy = (h - (z1 - z0) * k) / 2;
      this.toMap = (x, z) => [ox + (x - x0) * k, oy + (z - z0) * k];
      const base = this.base = document.createElement('canvas'); base.width = w; base.height = h;
      const g = base.getContext('2d'); g.lineJoin = 'round';
      const outline = () => { g.beginPath(); for (let i = 0; i <= t.n; i += 4) { const p = this.toMap(t.x[i % t.n], t.z[i % t.n]); i ? g.lineTo(...p) : g.moveTo(...p); } g.closePath(); };
      outline(); g.strokeStyle = 'rgba(12,34,42,.85)'; g.lineWidth = 17; g.stroke();
      outline(); g.strokeStyle = '#ffffff'; g.lineWidth = 6; g.stroke();
      const a = this.toMap(t.x[0], t.z[0]); g.fillStyle = '#d8242f'; g.fillRect(a[0] - 3, a[1] - 11, 6, 22);
    }
    moveDots(me) {
      const g = $('map').getContext('2d');
      g.clearRect(0, 0, this.base.width, this.base.height); g.drawImage(this.base, 0, 0);
      const dot = (c, r) => { const [x, y] = this.toMap(c.x, c.z); g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = teamOf(c).body; g.fill(); g.lineWidth = r > 9 ? 4 : 2.5; g.strokeStyle = '#0f2a33'; g.stroke(); };
      for (const c of this.race.cars) if (c !== me) dot(c, 6.5);
      dot(me, 11);
    }

    // Final order. Cars still running show a dash until they reach the line.
    result(race, me) {
      const list = race.ranking, first = list[0], bests = list.map(c => c.best).filter(Boolean), top = Math.min(...bests);
      $('resulttitle').textContent = 'You finished ' + ordinal(me.place);
      $('resultline').textContent = `Best lap ${clock(me.best)}` + (me.best === top ? ', the fastest of the race.' : `. The fastest was ${clock(top)}.`);
      $('rows').replaceChildren(...list.map((c, i) => {
        const tr = document.createElement('tr'), cell = t => { const td = document.createElement('td'); td.textContent = t; tr.append(td); return td; };
        tr.classList.toggle('me', c.player);
        cell(i + 1);
        const bar = document.createElement('i'); bar.style.background = teamOf(c).body; cell(c.name).prepend(bar);
        cell(c.finished ? i ? '+' + (c.finished - first.finished).toFixed(1) + ' s' : clock(c.finished, 1) : '–');
        cell(clock(c.best)).classList.toggle('top', c.best > 0 && c.best === top);
        return tr;
      }));
    }
  }

  GP.Hud = Hud; GP.clock = clock; GP.ordinal = ordinal;
})(window);
