/* ══════════════════════════════════════════════════════════════════════════
   FANTASY COLOSSEUM: simulation core

   Deliberately free of any DOM or canvas reference so the same file runs in
   the browser and under node, which is how the fairness tests are run.

   FAIRNESS NOTE
   Every gladiator is mechanically identical: same health, same reach, same
   damage, same swing rate, same speed, same odds of landing, blocking and
   parrying. Weapons differ in look and animation only. This matters, because
   the thing decides a real draft order, so nobody's pick should depend on
   which weapon they happened to draw. What settles it is the pairing draw
   and the dice inside each duel.

   SHAPE OF A BOUT
   Fighters are paired off into one-on-one duels at separate stations on the
   sand, so a viewer can follow their own gladiator instead of squinting at a
   six-body pile. When a duel ends the winner catches their breath and is
   matched against the next fighter who comes free. First to fall drafts last.
   ══════════════════════════════════════════════════════════════════════ */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Colosseum = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var TAU = Math.PI * 2;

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

  /* ---------- the generator the fight actually runs on -----------------
     mulberry32 above keeps a 32-bit state, which is fine for scattering
     crowd flecks but is a poor thing to hang a draft on: it can only ever
     produce four billion distinct fights, and a seed string collapses into
     it through a single 32-bit hash. The bout uses sfc32 with a 128-bit
     state, seeded through cyrb128 so the whole seed string reaches the
     generator instead of being folded down to one word first. */
  function cyrb128(str) {
    var h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762, i, k;
    for (i = 0; i < str.length; i++) {
      k = str.charCodeAt(i);
      h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
      h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
      h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
      h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
    }
    h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
    h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
    h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
    h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
    return [(h1 ^ h2 ^ h3 ^ h4) >>> 0, (h2 ^ h1) >>> 0, (h3 ^ h1) >>> 0, (h4 ^ h1) >>> 0];
  }
  function sfc32(a, b, c, d) {
    return function () {
      a |= 0; b |= 0; c |= 0; d |= 0;
      var t = (((a + b) | 0) + d) | 0;
      d = (d + 1) | 0;
      a = b ^ (b >>> 9);
      b = (c + (c << 3)) | 0;
      c = (c << 21) | (c >>> 11);
      c = (c + t) | 0;
      return (t >>> 0) / 4294967296;
    };
  }
  function rngFromString(s) {
    var w = cyrb128(String(s));
    var r = sfc32(w[0], w[1], w[2], w[3]);
    for (var i = 0; i < 16; i++) r();   // let the state mix before it is used
    return r;
  }

  /* ---------- cosmetic weapon set ------------------------------------- */
  var WEAPONS = [
    { id: "gladius", name: "Gladius", len: 16, blade: "#d8dce6", hilt: "#8a6a3a", kind: "sword" },
    { id: "spear",   name: "Spear",   len: 27, blade: "#cfd6e0", hilt: "#6b4f2a", kind: "pole" },
    { id: "trident", name: "Trident", len: 26, blade: "#bcd3dd", hilt: "#5d6b74", kind: "trident" },
    { id: "axe",     name: "War Axe", len: 18, blade: "#c9ced8", hilt: "#7a5730", kind: "axe" },
    { id: "mace",    name: "Mace",    len: 17, blade: "#a9a29b", hilt: "#6d5230", kind: "mace" },
    { id: "dagger",  name: "Sica",    len: 13, blade: "#e2e6ee", hilt: "#8b3f3f", kind: "sword" },
    { id: "flail",   name: "Flail",   len: 20, blade: "#9d9790", hilt: "#5f4526", kind: "mace" },
    { id: "falx",    name: "Falx",    len: 19, blade: "#d2d8e2", hilt: "#7b4a2c", kind: "axe" }
  ];

  /* ---------- tunables -------------------------------------------------
     Timings are in seconds. A swing is a real animation: windup, strike
     window, recovery. That is what makes an exchange readable instead of a
     blur of overlapping hits.                                            */
  var CFG = {
    hp: 100,
    reach: 58,          // how far a swing carries
    guardGap: 54,       // distance the two duellists like to hold
    speed: 60,          // px/sec while squaring off
    travel: 124,        // px/sec striding to the next station
    lunge: 128,         // px/sec forward during the strike window

    swingEvery: 1.05,   // default cycle; each bout recomputes its own tempo
    swingMin: 0.80,
    swingMax: 3.00,
    windup: 0.26,
    strikeT: 0.16,
    recover: 0.34,
    contactAt: 0.42,    // fraction into the strike window that the blow lands
    blockHold: 0.30,
    stagger: 0.30,
    staggerCrit: 0.46,

    missChance: 0.10,   // the swing sails wide
    parryChance: 0.14,  // defender turns the blade and the attacker recoils
    blockChance: 0.28,  // defender catches it on the shield
    openGuard: 0.45,    // defence multiplier while mid-swing, i.e. exposed

    dmgMin: 17,
    dmgMax: 27,
    critChance: 0.10,
    critMul: 1.75,
    knock: 11,

    secondWind: 18,     // health back for surviving a duel
    furyEnd: 2.2,       // damage multiplier by the closing bell
    ringFrom: 0.55,     // bout progress at which the sands start closing
    ringEnd: 0.56,      // final ring as a fraction of the arena
    ringBurn: 34,

    baseScale: 0.95,    // damage scale that gives blows real weight
    furyAvg: 1.4,       // rough average of the fury ramp across a bout
    minScale: 0.45,     // never let blows become taps
    /* Fitted, not derived. The closed-form duel estimate below runs about
       twice as long as a real one, because a staggered fighter has their
       guard open and eats the follow-up. This constant absorbs that. */
    pace: 0.50
  };

  var PALETTE = [
    "#c2453f", "#3f7fc2", "#4aa564", "#c9913a", "#8a5fc0", "#3fa9a0",
    "#c25f9b", "#7a8a3a", "#4f6bd0", "#b8663a", "#5aa3d0", "#9c4f6d",
    "#6f8f4f", "#a8563f", "#5f6f9c", "#8f7a3a", "#4f9c7a", "#a04f8f",
    "#3f8a6f", "#a9803f"
  ];

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function smoothstep(a, b, x) {
    var t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  }

  /* ══════════════════════════════════════════════════════════════════ */
  function Sim(opts) {
    this.duration = opts.duration || 60;
    this.seedText = String(opts.seed || "");
    this.seed = seedFromString(this.seedText);
    this.rng = rngFromString(this.seedText);
    this.arenaR = opts.arenaR || 300;
    this.cx = opts.cx || 0;
    this.cy = opts.cy || 0;
    this.t = 0;
    this.events = [];
    this.deaths = [];
    this.over = false;
    this.winner = null;

    var names = opts.names.slice();
    var n = names.length;

    /* Pace the bout to the running time the viewer picked. A field of n
       resolves in about log2(n) rounds, and a round runs longer than its
       average duel because it waits on the slowest one.

       The knob here is TEMPO, not damage. Blows stay heavy at every setting;
       a 90-second bout simply has the two circle each other longer between
       exchanges instead of trading feeble taps. Damage only moves when the
       tempo runs into its limits, so a heads-up 1v1 does not turn into two
       men swinging once a minute. */
    var rounds = Math.max(1, Math.ceil(Math.log(n) / Math.LN2));
    /* Crossing the sand between duels is dead time. It costs the same number
       of seconds whatever the bout length, so it has to come off the top
       before the tempo is worked out or a 30-second bout runs past the bell. */
    var usable = Math.max(8, this.duration - rounds * 1.5);
    var targetDuel = usable / (rounds * CFG.pace);
    var connects = (1 - CFG.missChance) * (1 - CFG.parryChance - CFG.blockChance);
    var hitsToKill = CFG.hp / (((CFG.dmgMin + CFG.dmgMax) / 2) * CFG.baseScale * CFG.furyAvg);
    var rawSwing = Math.max(0.05, targetDuel * connects / hitsToKill);

    this.swingEvery = clamp(rawSwing, CFG.swingMin, CFG.swingMax);
    this.dmgScale = (opts.dmgScale != null) ? opts.dmgScale
      : Math.max(CFG.minScale, CFG.baseScale * this.swingEvery / rawSwing);

    /* Managers are dealt into arena slots at random before anything else
       happens. Seat number already had no say in the fight, but this makes
       that structural rather than a property to be re-argued every time the
       engine changes: whatever an arena slot might quietly be worth, it is
       not attached to the manager who typed their name into row one. The
       name and the colour ride along with the manager, so the pip beside a
       name on the setup screen is still that manager's gladiator. */
    var seats = [];
    for (var q = 0; q < n; q++) seats.push(q);
    this._shuffle(seats);

    this.fighters = seats.map(function (mgr, i) {
      /* Nothing about a fighter may be derived from their seat number, or
         seat number quietly becomes a factor in the draft. Even the corner
         they pace in while waiting is drawn from the RNG. */
      var a = this.rng() * TAU;
      return {
        id: i,
        name: names[mgr],
        color: PALETTE[mgr % PALETTE.length],
        weapon: WEAPONS[Math.floor(this.rng() * WEAPONS.length)],
        x: this.cx + Math.cos(a) * this.arenaR * 0.86,
        y: this.cy + Math.sin(a) * this.arenaR * 0.86 * 0.82,
        hp: CFG.hp,
        maxHp: CFG.hp,
        alive: true,
        rank: 0,
        kills: 0,
        duel: null,
        foe: null,
        side: (i % 2) ? 1 : -1,
        st: "wait",        // wait|ready|windup|strike|recover|block|parry|hurt
        stT: 0,
        cd: 0.3 + this.rng() * 0.5,
        pending: false,
        facing: a + Math.PI,
        stride: this.rng() * TAU,
        orbit: this.rng() < 0.5 ? 1 : -1,
        bob: this.rng() * TAU,
        phase: this.rng() * TAU,
        waitA: a,
        flash: 0
      };
    }, this);

    this.slots = this._makeSlots(Math.max(1, Math.floor(n / 2)));
    this.duels = [];
    this.freeQueue = [];

    var pool = this._shuffle(this.fighters.map(function (f) { return f.id; }));
    while (pool.length >= 2) this._startDuel(pool.shift(), pool.shift());
    while (pool.length) this.freeQueue.push(pool.shift());
  }

  Sim.prototype._shuffle = function (arr) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(this.rng() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  };

  /* Duel stations. A sunflower spiral rather than concentric rings, because
     rings put an inner station directly above an outer one and the two fights
     end up drawn on top of each other. The golden angle never repeats, so the
     stations spread evenly however many there are. */
  Sim.prototype._makeSlots = function (k) {
    var R = this.arenaR, out = [], i;
    if (k <= 1) return [{ x: 0, y: 0, busy: false }];
    if (k === 2) {
      return [
        { x: -R * 0.40, y: 0, busy: false },
        { x: R * 0.40, y: 0, busy: false }
      ];
    }
    var golden = Math.PI * (3 - Math.sqrt(5));
    for (i = 0; i < k; i++) {
      var r = R * 0.76 * Math.sqrt((i + 0.55) / k);
      var a = i * golden + 0.8;
      out.push({
        x: Math.cos(a) * r,
        y: Math.sin(a) * r * 0.82,
        busy: false
      });
    }
    return out;
  };

  /* Take the free station furthest from the fights already running, so the
     sand fills evenly instead of clumping on one side. */
  Sim.prototype._takeSlot = function () {
    var busy = this.duels.map(function (d) { return d.slot; });
    var best = null, bestScore = -1;
    for (var i = 0; i < this.slots.length; i++) {
      var s = this.slots[i];
      if (s.busy) continue;
      var score = Infinity;
      for (var j = 0; j < busy.length; j++) {
        var dx = s.x - busy[j].x, dy = s.y - busy[j].y;
        score = Math.min(score, dx * dx + dy * dy);
      }
      if (score === Infinity) score = 1e9 - i;
      if (score > bestScore) { bestScore = score; best = s; }
    }
    if (!best) best = this.slots[0];
    best.busy = true;
    return best;
  };

  Sim.prototype._startDuel = function (aId, bId) {
    var a = this.fighters[aId], b = this.fighters[bId];
    var slot = this._takeSlot();
    /* The pair squares off across a line that drifts slowly rather than
       orbiting freely. Two gladiators stacked one above the other read as a
       single smudge on screen; side by side, you can tell whose is whose. */
    var d = {
      a: aId, b: bId, slot: slot, x: slot.x, y: slot.y, t: 0,
      tilt: (this.rng() - 0.5) * 0.7,
      spinRate: 0.28 + this.rng() * 0.3,
      spinPhase: this.rng() * TAU,
      spin: 0
    };
    this.duels.push(d);
    [a, b].forEach(function (f, k) {
      f.duel = d;
      f.foe = k === 0 ? bId : aId;
      f.side = k === 0 ? -1 : 1;
      f.st = "ready";
      f.stT = 0;
      f.cd = 0.25 + this.rng() * 0.55;
    }, this);
    if (this.t <= 0) {
      /* opening pairings: nobody is watching yet, so place them */
      a.x = d.x - 44; a.y = d.y;
      b.x = d.x + 44; b.y = d.y;
    }
    /* later on they walk to the station themselves, which is the whole point
       of a victor striding across the sand to meet the next challenger */
    this.events.push({ t: this.t, type: "duel", a: aId, b: bId, x: d.x, y: d.y });
  };

  Sim.prototype._matchmake = function () {
    while (this.freeQueue.length >= 2) {
      var i = Math.floor(this.rng() * this.freeQueue.length);
      var aId = this.freeQueue.splice(i, 1)[0];
      var j = Math.floor(this.rng() * this.freeQueue.length);
      var bId = this.freeQueue.splice(j, 1)[0];
      this._startDuel(aId, bId);
    }
  };

  Sim.prototype.aliveList = function () {
    return this.fighters.filter(function (f) { return f.alive; });
  };
  Sim.prototype.progress = function () { return Math.min(1, this.t / this.duration); };
  Sim.prototype.fury = function () {
    var p = this.progress();
    return 1 + (CFG.furyEnd - 1) * p * p;
  };
  Sim.prototype.ringRadius = function () {
    var k = smoothstep(CFG.ringFrom, 1, this.progress());
    return this.arenaR * (1 - (1 - CFG.ringEnd) * k);
  };

  Sim.prototype._endDuel = function (d) {
    var i = this.duels.indexOf(d);
    if (i >= 0) this.duels.splice(i, 1);
    d.slot.busy = false;
  };

  Sim.prototype._kill = function (f, killer) {
    if (!f.alive) return;
    f.alive = false;
    f.st = "dead";
    f.rank = this.aliveList().length + 1;   // first to fall takes the last pick
    this.deaths.push(f.id);
    this.events.push({
      t: this.t, type: "death", id: f.id, rank: f.rank,
      by: killer ? killer.id : null, x: f.x, y: f.y
    });
    if (killer) killer.kills++;

    var d = f.duel;
    if (d) {
      this._endDuel(d);
      var otherId = d.a === f.id ? d.b : d.a;
      var other = this.fighters[otherId];
      f.duel = null; f.foe = null;
      if (other && other.alive) {
        other.duel = null;
        other.foe = null;
        other.st = "wait";
        other.stT = 0;
        other.hp = Math.min(other.maxHp, other.hp + CFG.secondWind * this.dmgScale);
        this.freeQueue.push(otherId);
      }
    }

    var left = this.aliveList();
    if (left.length <= 1) {
      this.over = true;
      if (left.length === 1) {
        left[0].rank = 1;
        left[0].st = "wait";
        this.winner = left[0].id;
        this.events.push({ t: this.t, type: "victory", id: left[0].id, x: left[0].x, y: left[0].y });
      }
      return;
    }
    this._matchmake();
  };

  /* ---------- one exchange -------------------------------------------- */
  Sim.prototype._resolve = function (att, def) {
    if (!att.alive || !def || !def.alive) return;
    var dx = def.x - att.x, dy = def.y - att.y;
    var dist = Math.sqrt(dx * dx + dy * dy) || 0.001;
    var ux = dx / dist, uy = dy / dist;
    var hx = att.x + ux * dist * 0.62, hy = att.y + uy * dist * 0.62;

    if (dist > CFG.reach * 1.4 || this.rng() < CFG.missChance) {
      this.events.push({ t: this.t, type: "miss", from: att.id, to: def.id, x: hx, y: hy });
      return;
    }

    /* A defender caught mid-swing has their guard down. Same rule both ways. */
    var open = (def.st === "strike" || def.st === "recover" || def.st === "hurt");
    var guard = open ? CFG.openGuard : 1;
    var roll = this.rng();

    if (roll < CFG.parryChance * guard) {
      def.st = "parry"; def.stT = 0;
      att.st = "hurt"; att.stT = 0; att.pending = false;
      att.cd = 0.12;
      this.events.push({ t: this.t, type: "parry", from: att.id, to: def.id, x: hx, y: hy });
      return;
    }
    if (roll < (CFG.parryChance + CFG.blockChance) * guard) {
      def.st = "block"; def.stT = 0;
      def.x -= ux * CFG.knock * 0.35; def.y -= uy * CFG.knock * 0.35;
      this.events.push({ t: this.t, type: "block", from: att.id, to: def.id, x: hx, y: hy });
      return;
    }

    var crit = this.rng() < CFG.critChance;
    var dmg = (CFG.dmgMin + this.rng() * (CFG.dmgMax - CFG.dmgMin)) * this.fury() * this.dmgScale;
    if (crit) dmg *= CFG.critMul;
    def.hp -= dmg;
    def.st = "hurt";
    def.stT = crit ? -(CFG.staggerCrit - CFG.stagger) : 0;
    def.pending = false;
    def.flash = 1;
    def.x += ux * CFG.knock * (crit ? 1.5 : 1);
    def.y += uy * CFG.knock * (crit ? 1.5 : 1);
    this.events.push({
      t: this.t, type: "hit", from: att.id, to: def.id, dmg: dmg, crit: crit,
      x: hx, y: hy, ux: ux, uy: uy
    });
    if (def.hp <= 0) this._kill(def, att);
  };

  /* ---------- per-fighter tick ---------------------------------------- */
  Sim.prototype._tickFighter = function (f, dt) {
    var foe = (f.foe != null) ? this.fighters[f.foe] : null;
    if (foe && !foe.alive) foe = null;

    f.flash = Math.max(0, f.flash - dt * 3.5);

    var tx, ty, sp = CFG.speed, holding = false;
    if (foe && f.duel) {
      var dx = foe.x - f.x, dy = foe.y - f.y;
      var dist = Math.sqrt(dx * dx + dy * dy) || 0.001;
      f.facing = Math.atan2(dy, dx);

      if (f.st === "strike") {
        tx = f.x + (dx / dist) * 40; ty = f.y + (dy / dist) * 40;
        sp = CFG.lunge;
      } else if (f.st === "windup" || f.st === "recover" || f.st === "block" || f.st === "parry") {
        tx = f.x; ty = f.y; sp = 0; holding = true;
      } else if (f.st === "hurt") {
        tx = f.x - (dx / dist) * 20; ty = f.y - (dy / dist) * 20; sp = CFG.speed * 0.55;
      } else {
        /* on guard: hold your side of the line, breathing in and out of range */
        f.bob += dt * 1.7;
        var half = CFG.guardGap * 0.5 * (1 + Math.sin(f.bob) * 0.13);
        var ang = f.duel.spin;
        tx = f.duel.x + Math.cos(ang) * f.side * half;
        ty = f.duel.y + Math.sin(ang) * f.side * half * 0.82
           + Math.sin(f.bob * 0.7 + f.phase) * 3;
        /* still crossing the sand to meet them: look where you are going */
        var togo = Math.sqrt((tx - f.x) * (tx - f.x) + (ty - f.y) * (ty - f.y));
        if (togo > 70) {
          f.facing = Math.atan2(ty - f.y, tx - f.x);
          sp = CFG.travel;
        }
      }
    } else {
      /* waiting for a partner: pace the edge of the sand */
      f.bob += dt * 1.1;
      var wr = this.arenaR * 0.88;
      var wa = f.waitA + Math.sin(f.bob) * 0.05;
      tx = this.cx + Math.cos(wa) * wr;
      ty = this.cy + Math.sin(wa) * wr * 0.82;
      f.facing = Math.atan2(this.cy - f.y, this.cx - f.x);
      sp = CFG.speed * 0.5;
    }

    /* shove away from anyone not in this duel */
    var ax = 0, ay = 0;
    for (var i = 0; i < this.fighters.length; i++) {
      var o = this.fighters[i];
      if (o === f || !o.alive) continue;
      var ox = f.x - o.x, oy = f.y - o.y;
      var od = Math.sqrt(ox * ox + oy * oy) || 0.001;
      var mine = (o.id === f.foe);
      var lim = mine ? 26 : 88;
      if (od < lim) {
        var push = (1 - od / lim) * (mine ? 1.2 : 3.0);
        ax += (ox / od) * push; ay += (oy / od) * push;
      }
    }

    var vx, vy;
    if (holding) {
      vx = ax * CFG.speed * 0.9; vy = ay * CFG.speed * 0.9;
    } else {
      var gx = tx - f.x, gy = ty - f.y;
      var gl = Math.sqrt(gx * gx + gy * gy) || 0.001;
      vx = (gx / gl) * sp + ax * CFG.speed * 0.9;
      vy = (gy / gl) * sp + ay * CFG.speed * 0.9;
    }
    f.x += vx * dt;
    f.y += vy * dt * 0.9;
    f.stride += Math.sqrt(vx * vx + vy * vy) * dt * 0.09;

    /* the sands close in */
    var ring = this.ringRadius();
    var rx = f.x - this.cx, ry = (f.y - this.cy) / 0.82;
    var rd = Math.sqrt(rx * rx + ry * ry) || 0.001;
    if (rd > ring) {
      var pull = Math.min(1, (rd - ring) / 30);
      f.x -= (rx / rd) * CFG.speed * 1.4 * pull * dt;
      f.y -= (ry / rd) * 0.82 * CFG.speed * 1.4 * pull * dt;
      f.hp -= CFG.ringBurn * this.dmgScale * dt;
      if (f.hp <= 0) { this._kill(f, null); return; }
    }

    /* swing state machine */
    switch (f.st) {
      case "ready":
        f.cd -= dt;
        if (foe) {
          var d2 = Math.sqrt((foe.x - f.x) * (foe.x - f.x) + (foe.y - f.y) * (foe.y - f.y));
          if (d2 <= CFG.reach && f.cd <= 0) {
            f.st = "windup"; f.stT = 0;
            this.events.push({ t: this.t, type: "windup", id: f.id });
          }
        }
        break;
      case "windup":
        f.stT += dt;
        if (f.stT >= CFG.windup) {
          f.st = "strike"; f.stT = 0; f.pending = true;
          this.events.push({ t: this.t, type: "swing", id: f.id, x: f.x, y: f.y });
        }
        break;
      case "strike":
        f.stT += dt;
        if (f.pending && f.stT >= CFG.strikeT * CFG.contactAt) {
          f.pending = false;
          this._resolve(f, foe);
        }
        if (f.st === "strike" && f.stT >= CFG.strikeT) { f.st = "recover"; f.stT = 0; }
        break;
      case "recover":
        f.stT += dt;
        if (f.stT >= CFG.recover) {
          f.st = "ready"; f.stT = 0;
          f.cd = Math.max(0.06, this.swingEvery * (0.82 + this.rng() * 0.4)
            - (CFG.windup + CFG.strikeT + CFG.recover));
        }
        break;
      case "block":
      case "parry":
        f.stT += dt;
        if (f.stT >= CFG.blockHold) { f.st = "ready"; f.stT = 0; f.cd = Math.min(f.cd, 0.18); }
        break;
      case "hurt":
        f.stT += dt;
        if (f.stT >= CFG.stagger) { f.st = "ready"; f.stT = 0; }
        break;
      case "wait":
        if (f.duel) { f.st = "ready"; f.stT = 0; }
        break;
    }
  };

  Sim.prototype.step = function (dt) {
    if (this.over) return;
    this.t += dt;

    /* Rotate who ticks first. Acting earlier in a tick is worth a sliver of
       an advantage, and it must not always fall to the same seat. */
    var order = this.aliveList();
    var off = (this._tickN = (this._tickN || 0) + 1) % order.length;
    for (var i = 0; i < order.length; i++) {
      var f = order[(i + off) % order.length];
      if (f.alive) this._tickFighter(f, dt);
      if (this.over) return;
    }

    /* stations drift with the fight: the line of engagement turns slowly, the
       sands push everyone inward, and the last duel finishes centre stage */
    var ring = this.ringRadius();
    for (var q = 0; q < this.duels.length; q++) {
      var d = this.duels[q];
      d.t += dt;
      d.spin = d.tilt + Math.sin(this.t * d.spinRate + d.spinPhase) * 0.42;
      if (this.duels.length === 1) {
        d.x += (this.cx - d.x) * Math.min(1, dt * 0.6);
        d.y += (this.cy - d.y) * Math.min(1, dt * 0.6);
      } else {
        var rr = Math.sqrt(d.x * d.x + (d.y / 0.82) * (d.y / 0.82)) || 0.001;
        var lim = ring * 0.74;
        if (rr > lim) {
          var pullK = Math.min(1, dt * 1.4);
          d.x += (d.x * (lim / rr) - d.x) * pullK;
          d.y += (d.y * (lim / rr) - d.y) * pullK;
        }
      }
    }

    /* The emperor's verdict: never run past the bell. Whoever is standing is
       ranked by the health they have left, worst off falling first.

       Two survivors can hold exactly the same health — most often both
       untouched at a full hundred — and something has to separate them. It
       must not be seat number: that would hand the earlier rows the worse
       half of every tie, and ties cluster at full health, which is the top
       of the draft. So the survivors are shuffled first and then sorted on
       health alone. The sort is stable, so equal health keeps the shuffled
       order, which is uniformly random. */
    if (!this.over && this.t >= this.duration) {
      var left = this._shuffle(this.aliveList());
      left.sort(function (a, b) { return a.hp - b.hp; });
      while (left.length > 1 && !this.over) this._kill(left.shift(), null);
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
  Sim.rngFromString = rngFromString;
  Sim.seedFromString = seedFromString;
  return Sim;
});
