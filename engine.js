/* ══════════════════════════════════════════════════════════════════════════
   FANTASY COLOSSEUM — simulation core

   Deliberately free of any DOM or canvas reference so the same file runs in
   the browser and under node, which is how the fairness tests are run.

   FAIRNESS NOTE
   Every gladiator is mechanically identical: same health, same reach, same
   damage, same swing rate, same speed. Weapons differ in look and animation
   only. This matters — the thing decides a real draft order, so nobody's
   pick should depend on which weapon they happened to draw. What actually
   settles it is movement, who ends up next to whom, and the damage rolls.
   ══════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Colosseum = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* ---------- seeded RNG (mulberry32) --------------------------------- */
  function makeRng(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function seedFromString(s) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  /* ---------- cosmetic weapon set ------------------------------------- */
  var WEAPONS = [
    { id: "gladius",  name: "Gladius",  len: 15, blade: "#d8dce6", hilt: "#8a6a3a", kind: "sword" },
    { id: "spear",    name: "Spear",    len: 26, blade: "#cfd6e0", hilt: "#6b4f2a", kind: "pole"  },
    { id: "trident",  name: "Trident",  len: 25, blade: "#bcd3dd", hilt: "#5d6b74", kind: "trident" },
    { id: "axe",      name: "War Axe",  len: 17, blade: "#c9ced8", hilt: "#7a5730", kind: "axe"   },
    { id: "mace",     name: "Mace",     len: 16, blade: "#a9a29b", hilt: "#6d5230", kind: "mace"  },
    { id: "dagger",   name: "Sica",     len: 11, blade: "#e2e6ee", hilt: "#8b3f3f", kind: "sword" },
    { id: "flail",    name: "Flail",    len: 19, blade: "#9d9790", hilt: "#5f4526", kind: "mace"  },
    { id: "falx",     name: "Falx",     len: 18, blade: "#d2d8e2", hilt: "#7b4a2c", kind: "axe"   }
  ];

  /* ---------- tunables ------------------------------------------------ */
  var CFG = {
    hp: 100,
    reach: 36,          // identical for everyone
    swingEvery: 0.75,   // seconds between swings
    hitChance: 0.72,
    dmgMin: 9,
    dmgMax: 15,
    speed: 62,          // px/sec
    sep: 34,            // personal space
    ringStart: 0.94,    // fraction of arena radius
    ringEnd: 0.34,
    ringBurn: 26,       // damage/sec outside the ring
    furyEnd: 3.6        // damage multiplier at the final bell
  };

  var PALETTE = [
    "#c2453f", "#3f7fc2", "#4aa564", "#c9913a", "#8a5fc0", "#3fa9a0",
    "#c25f9b", "#7a8a3a", "#4f6bd0", "#b8663a", "#5aa3d0", "#9c4f6d",
    "#6f8f4f", "#a8563f", "#5f6f9c", "#8f7a3a", "#4f9c7a", "#a04f8f",
    "#3f8a6f", "#a9803f"
  ];

  function Sim(opts) {
    this.duration = opts.duration || 60;
    this.seedText = String(opts.seed || "");
    this.seed = seedFromString(this.seedText);
    this.rng = makeRng(this.seed);
    this.arenaR = opts.arenaR || 300;
    this.cx = opts.cx || 0;
    this.cy = opts.cy || 0;
    this.t = 0;
    /* Pace the violence to the running time the viewer picked. Who dies is
       emergent; how fast the field thins is tuned so a 60-second bout takes
       about 60 seconds instead of being over in fifteen. */
    this.dmgScale = (opts.dmgScale != null) ? opts.dmgScale
      : (7.4 / this.duration) * (1 + 0.045 * (opts.names.length - 8));
    this.events = [];        // {t, type, ...} consumed by the renderer
    this.deaths = [];        // ids, in the order they fell
    this.over = false;
    this.winner = null;

    var names = opts.names.slice();
    var n = names.length;
    var order = this._shuffle(names.map(function (_, i) { return i; }));

    this.fighters = names.map(function (name, i) {
      var slot = order.indexOf(i);
      var a = (slot / n) * Math.PI * 2 + this.rng() * 0.12;
      var r = this.arenaR * 0.7;
      return {
        id: i,
        name: name,
        color: PALETTE[i % PALETTE.length],
        weapon: WEAPONS[Math.floor(this.rng() * WEAPONS.length)],
        x: this.cx + Math.cos(a) * r,
        y: this.cy + Math.sin(a) * r,
        hp: CFG.hp,
        maxHp: CFG.hp,
        alive: true,
        rank: 0,
        cooldown: this.rng() * CFG.swingEvery,
        facing: a + Math.PI,
        swing: 0,          // 0..1 animation progress
        hurt: 0,
        target: null,
        kills: 0,
        wobble: this.rng() * Math.PI * 2
      };
    }, this);
  }

  Sim.prototype._shuffle = function (arr) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(this.rng() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  };

  Sim.prototype.aliveList = function () {
    return this.fighters.filter(function (f) { return f.alive; });
  };

  /* progress 0..1 through the bout */
  Sim.prototype.progress = function () {
    return Math.min(1, this.t / this.duration);
  };
  Sim.prototype.fury = function () {
    var p = this.progress();
    return 1 + (CFG.furyEnd - 1) * p * p;   // gentle early, brutal late
  };
  Sim.prototype.ringRadius = function () {
    var p = this.progress();
    return this.arenaR * (CFG.ringStart + (CFG.ringEnd - CFG.ringStart) * p);
  };

  Sim.prototype._kill = function (f, killer) {
    if (!f.alive) return;
    f.alive = false;
    f.rank = this.aliveList().length + 1;   // first to fall takes last pick
    this.deaths.push(f.id);
    this.events.push({ t: this.t, type: "death", id: f.id, rank: f.rank, by: killer ? killer.id : null });
    if (killer) killer.kills++;

    var left = this.aliveList();
    if (left.length <= 1) {
      this.over = true;
      if (left.length === 1) {
        left[0].rank = 1;
        this.winner = left[0].id;
        this.events.push({ t: this.t, type: "victory", id: left[0].id });
      }
    }
  };

  Sim.prototype.step = function (dt) {
    if (this.over) return;
    this.t += dt;
    var self = this;
    var alive = this.aliveList();
    var ring = this.ringRadius();
    var fury = this.fury();

    alive.forEach(function (f) {
      /* --- pick the nearest living opponent --- */
      var best = null, bestD = Infinity;
      alive.forEach(function (o) {
        if (o === f) return;
        var d = (o.x - f.x) * (o.x - f.x) + (o.y - f.y) * (o.y - f.y);
        if (d < bestD) { bestD = d; best = o; }
      });
      f.target = best ? best.id : null;
      if (!best) return;

      var dx = best.x - f.x, dy = best.y - f.y;
      var dist = Math.sqrt(bestD) || 0.001;
      f.facing = Math.atan2(dy, dx);

      /* --- move --- */
      var mvx = 0, mvy = 0;
      if (dist > CFG.reach * 0.8) {
        mvx += (dx / dist); mvy += (dy / dist);
      }
      /* keep some daylight between bodies */
      alive.forEach(function (o) {
        if (o === f) return;
        var ox = f.x - o.x, oy = f.y - o.y;
        var od = Math.sqrt(ox * ox + oy * oy) || 0.001;
        if (od < CFG.sep) { mvx += (ox / od) * (1 - od / CFG.sep) * 1.6; mvy += (oy / od) * (1 - od / CFG.sep) * 1.6; }
      });
      /* the sands close in */
      var rx = f.x - self.cx, ry = f.y - self.cy;
      var rd = Math.sqrt(rx * rx + ry * ry) || 0.001;
      if (rd > ring) {
        mvx -= (rx / rd) * 2.2; mvy -= (ry / rd) * 2.2;
        f.hp -= CFG.ringBurn * self.dmgScale * dt;
        if (f.hp <= 0) { self._kill(f, null); return; }
      }
      f.wobble += dt * 3;
      var ml = Math.sqrt(mvx * mvx + mvy * mvy);
      if (ml > 0.001) {
        var sp = CFG.speed * (0.9 + 0.2 * Math.sin(f.wobble));
        f.x += (mvx / ml) * sp * dt;
        f.y += (mvy / ml) * sp * dt;
      }

      /* --- swing --- */
      f.cooldown -= dt;
      if (f.swing > 0) f.swing = Math.max(0, f.swing - dt * 5);
      if (f.hurt > 0) f.hurt = Math.max(0, f.hurt - dt * 4);

      if (dist <= CFG.reach && f.cooldown <= 0) {
        f.cooldown = CFG.swingEvery * (0.85 + self.rng() * 0.3);
        f.swing = 1;
        if (self.rng() < CFG.hitChance) {
          var dmg = (CFG.dmgMin + self.rng() * (CFG.dmgMax - CFG.dmgMin)) * fury * self.dmgScale;
          best.hp -= dmg;
          best.hurt = 1;
          self.events.push({ t: self.t, type: "hit", from: f.id, to: best.id, dmg: dmg, x: best.x, y: best.y });
          if (best.hp <= 0) self._kill(best, f);
        } else {
          self.events.push({ t: self.t, type: "parry", from: f.id, to: best.id, x: best.x, y: best.y });
        }
      }
    });

    /* --- the emperor's verdict: never run past the bell --- */
    if (!this.over && this.t >= this.duration) {
      var left = this.aliveList().slice().sort(function (a, b) {
        return a.hp - b.hp || a.id - b.id;
      });
      while (left.length > 1) {
        var f = left.shift();
        this._kill(f, null);
      }
    }
  };

  Sim.prototype.draftOrder = function () {
    return this.fighters.slice().sort(function (a, b) { return a.rank - b.rank; })
      .map(function (f) { return { rank: f.rank, name: f.name, id: f.id, kills: f.kills }; });
  };

  Sim.WEAPONS = WEAPONS;
  Sim.CFG = CFG;
  Sim.PALETTE = PALETTE;
  Sim.makeRng = makeRng;
  Sim.seedFromString = seedFromString;
  return Sim;
});
