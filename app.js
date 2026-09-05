/* ══════════════════════════════════════════════════════════════════════════
   FANTASY COLOSSEUM: UI and renderer.
   The simulation itself lives in engine.js and knows nothing about drawing.
   Every pose here is read off the fighter's combat state, so what you watch
   is the actual fight rather than a loop playing over the top of it.
   ══════════════════════════════════════════════════════════════════════ */
(function () {
  "use strict";

  var Sim = window.Colosseum;
  var CFG = Sim.CFG;
  var $ = function (id) { return document.getElementById(id); };

  var ROMANS = ["Maximus", "Crixus", "Spartacus", "Flamma", "Priscus", "Verus", "Tetraites",
    "Commodus", "Hermes", "Carpophorus", "Gannicus", "Oenomaus", "Rufus", "Marcus",
    "Draba", "Varro", "Ashur", "Barca", "Duro", "Agron"];

  var SC = 1.9;             // fighter scale
  var MAX_BLOOD = 260;

  var state = {
    names: [], duration: 60, sim: null, raf: 0, last: 0, acc: 0,
    muted: false, particles: [], corpses: [], blood: [], floats: [],
    shakes: 0, seedText: "", lastEvent: 0
  };

  /* ══════════════ setup screen ══════════════ */
  function renderManagers() {
    var host = $("managers");
    host.innerHTML = "";
    state.names.forEach(function (nm, i) {
      var row = document.createElement("div");
      row.className = "mgr";
      var pip = document.createElement("span");
      pip.className = "pip";
      pip.style.background = Sim.PALETTE[i % Sim.PALETTE.length];
      var inp = document.createElement("input");
      inp.type = "text";
      inp.value = nm;
      inp.maxLength = 22;
      inp.placeholder = "Manager " + (i + 1);
      inp.addEventListener("input", function () { state.names[i] = inp.value; });
      row.appendChild(pip); row.appendChild(inp);
      host.appendChild(row);
    });
    $("mgr-count").textContent = state.names.length;
  }

  function setCount(n) {
    n = Math.max(2, Math.min(20, n));
    while (state.names.length < n) state.names.push("");
    while (state.names.length > n) state.names.pop();
    renderManagers();
  }

  function finalNames() {
    return state.names.map(function (nm, i) {
      nm = (nm || "").trim();
      return nm || ROMANS[i % ROMANS.length];
    });
  }

  /* ══════════════ seeds ══════════════
     A fresh fight should be unguessable, not merely varied, so the seed comes
     off the platform's cryptographic generator and only falls back to
     Math.random on a browser old enough to lack one. Eight characters from a
     32-symbol alphabet is 40 bits, and the alphabet drops the characters that
     get misread when somebody types a seed into the league chat: no 0 or O,
     no 1 or I. A byte masked to five bits is uniform over the 32, with no
     leftover range to skew the draw. */
  var SEED_CHARS = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  function freshSeed() {
    var out = "", i, c = window.crypto || window.msCrypto;
    if (c && c.getRandomValues) {
      var buf = new Uint8Array(8);
      c.getRandomValues(buf);
      for (i = 0; i < 8; i++) out += SEED_CHARS.charAt(buf[i] & 31);
    } else {
      for (i = 0; i < 8; i++) out += SEED_CHARS.charAt((Math.random() * 32) | 0);
    }
    return out;
  }

  /* ══════════════ audio (tiny synth, no files) ══════════════ */
  var actx = null, soundBudget = 0;
  function ac() {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    return actx;
  }
  function blip(freq, dur, type, gain, slideTo) {
    if (state.muted) return;
    try {
      var a = ac(), o = a.createOscillator(), g = a.createGain();
      o.type = type || "square";
      o.frequency.setValueAtTime(freq, a.currentTime);
      if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, a.currentTime + dur);
      g.gain.setValueAtTime(gain == null ? 0.05 : gain, a.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
      o.connect(g); g.connect(a.destination);
      o.start(); o.stop(a.currentTime + dur);
    } catch (e) { /* audio is a nicety */ }
  }
  function noise(dur, gain, hp) {
    if (state.muted) return;
    try {
      var a = ac();
      var len = Math.floor(a.sampleRate * dur);
      var buf = a.createBuffer(1, len, a.sampleRate);
      var d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
      var src = a.createBufferSource(); src.buffer = buf;
      var f = a.createBiquadFilter(); f.type = hp ? "highpass" : "lowpass";
      f.frequency.value = hp || 900;
      var g = a.createGain(); g.gain.value = gain;
      src.connect(f); f.connect(g); g.connect(a.destination);
      src.start();
    } catch (e) { /* nicety */ }
  }
  function budgeted() { return soundBudget-- > 0; }

  /* ══════════════ arena ══════════════ */
  var cv, ctx, DPR = 1;

  function fitCanvas() {
    var stage = cv.parentElement;
    DPR = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.floor(stage.clientWidth * DPR);
    cv.height = Math.floor(stage.clientHeight * DPR);
  }

  function begin() {
    var names = finalNames();
    state.names = names.slice();
    var seed = ($("seed").value || "").trim();
    state.seedText = seed || freshSeed();

    $("setup").classList.add("hidden");
    $("result").classList.add("hidden");
    $("arena").classList.remove("hidden");

    cv = $("cv"); ctx = cv.getContext("2d");
    fitCanvas();

    var R = Math.min(cv.width, cv.height) / DPR * 0.42;
    state.sim = new Sim({
      names: names, duration: state.duration, seed: state.seedText,
      arenaR: R, cx: 0, cy: 0
    });
    state.particles = []; state.corpses = []; state.blood = []; state.floats = [];
    state.shakes = 0; state.lastEvent = 0;
    camReset();

    Stadium.reset();
    Stadium.bed(true);
    moodWas = "";

    $("hud-seed").textContent = "seed " + state.seedText;
    buildBoard();
    announce("Let them fight");
    Stadium.cheer(0.8);
    blip(180, 0.5, "sawtooth", 0.07);

    state.last = performance.now();
    state.acc = 0;
    cancelAnimationFrame(state.raf);
    state.raf = requestAnimationFrame(loop);
  }

  function buildBoard() {
    var list = $("board-list");
    list.innerHTML = "";
    var n = state.sim.fighters.length;
    for (var r = 1; r <= n; r++) {
      var li = document.createElement("li");
      li.className = "pending";
      li.id = "slot-" + r;
      li.innerHTML = '<span class="pick">' + r + '.</span>' +
        '<span class="pip" style="background:transparent"></span>' +
        '<span class="who">…</span>';
      list.appendChild(li);
    }
    $("alive-n").textContent = n;
  }

  function fillSlot(rank, fighter, champ) {
    var li = $("slot-" + rank);
    if (!li) return;
    li.className = champ ? "champ" : "settled just-fell";
    li.querySelector(".pip").style.background = fighter.color;
    li.querySelector(".who").textContent = fighter.name;
    li.scrollIntoView({ block: "nearest" });
  }

  var announceTimer = 0;
  function announce(text, colour) {
    if (CAM && CAM.playing) return;
    var el = $("announce");
    el.textContent = text;
    el.style.color = colour || "var(--gold-lt)";
    el.classList.add("show");
    clearTimeout(announceTimer);
    announceTimer = setTimeout(function () { el.classList.remove("show"); }, 1700);
  }

  /* ══════════════ effects ══════════════ */
  function spark(x, y, colour, n, spread, speed, life) {
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2;
      var v = (0.35 + Math.random() * 0.65) * (speed || 150);
      state.particles.push({
        x: x, y: y,
        vx: Math.cos(a) * v * (spread || 1),
        vy: Math.sin(a) * v * (spread || 1) - 30,
        life: (life || 0.5) * (0.6 + Math.random() * 0.7), age: 0,
        c: colour, r: 0.8 + Math.random() * 2, g: 260
      });
    }
  }

  function bloodSpray(x, y, ux, uy, amount) {
    for (var i = 0; i < amount; i++) {
      var sp = 60 + Math.random() * 190;
      var jitter = (Math.random() - 0.5) * 1.5;
      var dx = ux * Math.cos(jitter) - uy * Math.sin(jitter);
      var dy = ux * Math.sin(jitter) + uy * Math.cos(jitter);
      state.particles.push({
        x: x, y: y, vx: dx * sp, vy: dy * sp - 40,
        life: 0.4 + Math.random() * 0.55, age: 0,
        c: Math.random() < 0.25 ? "#d4443c" : "#8f1f1a",
        r: 1 + Math.random() * 2.4, g: 420, wet: true
      });
    }
  }

  function bloodStain(x, y, r, colour) {
    state.blood.push({
      x: x + (Math.random() - 0.5) * 10,
      y: y + (Math.random() - 0.5) * 6,
      r: r * (0.7 + Math.random() * 0.7),
      a: 0.30 + Math.random() * 0.22,
      c: colour || "#6d1512"
    });
    if (state.blood.length > MAX_BLOOD) state.blood.splice(0, state.blood.length - MAX_BLOOD);
  }

  function floatText(x, y, txt, colour, size) {
    state.floats.push({ x: x, y: y, txt: txt, c: colour, size: size || 11, age: 0, life: 0.85 });
  }

  function drainEvents() {
    var sim = state.sim;
    for (var i = state.lastEvent; i < sim.events.length; i++) {
      var e = sim.events[i], f;

      if (e.type === "hit") {
        var big = e.crit;
        bloodSpray(e.x, e.y, e.ux, e.uy, big ? 22 : 12);
        bloodStain(e.x, e.y + 6, big ? 8 : 5);
        floatText(e.x, e.y - 14, Math.round(e.dmg), big ? "#ffd9a1" : "#f0a6a0", big ? 14 : 11);
        state.shakes = Math.min(1.3, state.shakes + (big ? 0.75 : 0.34));
        Stadium.act();
        Stadium.cheer(big ? 0.58 : 0.27);
        if (budgeted()) {
          blip(big ? 66 : 96, big ? 0.24 : 0.13, "sawtooth", big ? 0.09 : 0.055, big ? 40 : 60);
          noise(big ? 0.16 : 0.08, big ? 0.06 : 0.035, 0);
        }

      } else if (e.type === "block") {
        spark(e.x, e.y, "#ffe9b0", 9, 1, 190, 0.34);
        spark(e.x, e.y, "#fff6d8", 4, 0.6, 120, 0.22);
        state.shakes = Math.min(1.3, state.shakes + 0.12);
        Stadium.act();
        Stadium.cheer(0.09);
        if (budgeted()) {
          blip(1180, 0.09, "square", 0.028, 620);
          noise(0.05, 0.02, 2600);
        }

      } else if (e.type === "parry") {
        spark(e.x, e.y, "#fff2c9", 14, 1.15, 240, 0.42);
        state.shakes = Math.min(1.3, state.shakes + 0.18);
        Stadium.act();
        Stadium.cheer(0.21);
        if (budgeted()) {
          blip(1720, 0.16, "triangle", 0.035, 900);
          blip(2350, 0.1, "triangle", 0.02);
        }

      } else if (e.type === "miss") {
        /* a swing at thin air is what starts the jeering */
        Stadium.boo(0.05);
        if (budgeted()) noise(0.07, 0.012, 1800);

      } else if (e.type === "death") {
        f = sim.fighters[e.id];
        bloodSpray(f.x, f.y, (Math.random() - 0.5), (Math.random() - 0.5), 34);
        bloodStain(f.x, f.y + 7, 15);
        bloodStain(f.x, f.y + 9, 11);
        state.corpses.push({ x: f.x, y: f.y, c: f.color, rot: (Math.random() - 0.5) * 0.9 });
        state.shakes = Math.min(1.4, state.shakes + 0.9);
        Stadium.act();
        Stadium.cheer(1);
        fillSlot(e.rank, f, false);
        announce(f.name + " falls. Pick " + e.rank, "#e0857f");
        blip(88, 0.4, "sawtooth", 0.075, 44);
        noise(0.3, 0.05, 0);
        $("alive-n").textContent = sim.aliveList().length;

      } else if (e.type === "victory") {
        var w = sim.fighters[e.id];
        Stadium.act();
        Stadium.cheer(1);
        setTimeout(function () { Stadium.cheer(0.9); }, 420);
        fillSlot(1, w, true);
        if (!camWillPlay()) {
          announce(w.name + " stands alone", "#f0cd7d");
          blip(523, 0.6, "triangle", 0.08);
          setTimeout(function () { blip(784, 0.7, "triangle", 0.07); }, 180);
        }
      }
    }
    state.lastEvent = sim.events.length;
  }

  /* ══════════════ drawing ══════════════ */
  function ellipse(x, y, rx, ry) {
    ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  }
  function box(x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
  }

  /* ══════════════════════════════════════════════════════════════════════
     THE STADIUM

     A stone bowl around the sand: a podium wall with barred gates at the
     lip of the arena, three banked tiers of seating, and an arcade of
     arches along the rim. Rings further out are lifted up the screen, so
     the far stands climb behind the fight and the near stands run off the
     bottom of the frame the way they do from a seat in the front row.

     Every ring of masonry is baked once into an offscreen canvas. The only
     thing redrawn each frame is the crowd, and the crowd moves because of
     what is happening on the sand: it rises for blood, roars for a kill,
     and turns on a bout that has gone quiet.
     ══════════════════════════════════════════════════════════════════ */

  var SQ = 0.82;              // how much the arena ellipse is squashed
  var TAPER = 0.14;           // outer rings flatten, which buys room to climb
  var LIFT = 0.16;            // how fast the bowl climbs as it goes out
  var WALLH = 0.05;           // height of the podium wall, in units of R
  var CYF = 0.545;            // the sand sits low, leaving room for the far stands
  var TAU = Math.PI * 2;

  function centerY(h) { return h * CYF; }

  /* every ring, as a multiple of the arena radius */
  var M = {
    sand: 1.000, pod: 1.078, walk: 1.098,
    t1a: 1.098, t1b: 1.200, d1: 1.218,
    t2a: 1.218, t2b: 1.310, d2: 1.328,
    t3a: 1.328, t3b: 1.392, gut: 1.404,
    arc: 1.440, cor: 1.450
  };

  /* Drawn outermost first, each one a full ellipse the next paints over.
     The seating stone is pale on purpose: the crowd is a dark speckle on
     top of it, and if the stone is not bright the people vanish into it. */
  var BANDS = [
    [M.cor,  "#191410"],   // outer shell
    [M.arc,  "#6d5a3f"],   // arcade facade
    [M.gut,  "#1d1811"],   // shadow under the arcade
    [M.t3b,  "#b39b71"],   // third tier
    [M.d2,   "#4d4030"],   // dividing wall
    [M.t2b,  "#bba377"],   // second tier
    [M.d1,   "#4d4030"],   // dividing wall
    [M.t1b,  "#c3aa7d"],   // first tier
    [M.walk, "#5d4e3a"],   // walkway behind the podium
    [M.pod,  "#8a7554"]    // the podium wall itself
  ];

  /* Eight tones rather than one brown mass: mostly working browns, with two
     pale ones for the togas that catch the light in a real crowd shot. The
     crowd is drawn in bucket order so the fill colour is set eight times a
     frame instead of two thousand. */
  var CALM = [[58,46,36],[43,35,29],[74,57,42],[35,31,28],
              [88,68,49],[52,44,38],[66,52,40],[124,108,84]];
  var HOT  = [[118,84,44],[94,64,34],[138,100,54],[78,56,32],
              [160,120,66],[106,78,44],[128,92,48],[186,158,106]];
  var COLD = [[43,41,39],[32,31,30],[54,50,46],[27,26,25],
              [63,57,51],[40,38,36],[47,44,41],[96,92,86]];
  var NTONE = CALM.length;
  var HEADS = ["#c9ad86", "#a8875f", "#e0cba4"];

  var Stadium = (function () {
    var R = 0, W = 0, H = 0, bg = null, shade = null, people = [], aisles = [];
    var clock = 0, hype = 0.12, mood = 0, quiet = 0;
    var lastRoar = -9, lastBoo = -9;
    var NA = 16, AW = 0.026;          // aisles and their half width, in radians
    var BOX = { th: -Math.PI / 2, half: 0.115 };   // the emperor's box, dead centre of the far side

    function lift(m) { return m <= 1.0005 ? 0 : R * (WALLH + LIFT * (m - 1)); }
    function sq(m) { return SQ - TAPER * (m - 1); }
    function ryOf(m) { return R * m * sq(m) + lift(m); }
    function ptx(m, th) { return R * m * Math.cos(th); }
    function pty(m, th) { return -lift(m) + ryOf(m) * Math.sin(th); }

    function ringPath(g, m) {
      g.beginPath();
      g.ellipse(0, -lift(m), R * m, ryOf(m), 0, 0, TAU);
    }
    function bandPath(g, mOut, mIn) {
      g.beginPath();
      g.ellipse(0, -lift(mOut), R * mOut, ryOf(mOut), 0, 0, TAU);
      g.ellipse(0, -lift(mIn), R * mIn, ryOf(mIn), 0, 0, TAU);
    }
    function angleGap(a, b) {
      return Math.abs(((a - b + Math.PI * 3) % TAU) - Math.PI);
    }
    function inAisle(th) {
      for (var i = 0; i < aisles.length; i++) {
        if (angleGap(th, aisles[i]) > Math.PI - AW * 1.35) return true;
      }
      return false;
    }
    function inBox(th, m) {
      return m < M.d1 && angleGap(th, BOX.th) > Math.PI - BOX.half;
    }

    /* ── the masonry, drawn once ─────────────────────────────── */
    function bake() {
      bg = document.createElement("canvas");
      bg.width = Math.max(1, Math.floor(W * DPR));
      bg.height = Math.max(1, Math.floor(H * DPR));
      var g = bg.getContext("2d");
      g.setTransform(DPR, 0, 0, DPR, 0, 0);
      g.translate(W / 2, centerY(H));

      var i, j, th, m;

      BANDS.forEach(function (b) {
        ringPath(g, b[0]);
        g.fillStyle = b[1];
        g.fill();
      });

      /* rows of seats: each step gets a shadow under it and a lit edge */
      [[M.t1a, M.t1b], [M.t2a, M.t2b], [M.t3a, M.t3b]].forEach(function (t) {
        for (m = t[0] + 0.012; m < t[1]; m += 0.0155) {
          g.lineWidth = 2.2; g.strokeStyle = "rgba(58,44,28,.30)";
          ringPath(g, m); g.stroke();
          g.lineWidth = 1; g.strokeStyle = "rgba(255,246,224,.15)";
          ringPath(g, m + 0.003); g.stroke();
        }
      });

      /* the light catching the front lip of each tier */
      g.strokeStyle = "rgba(255,244,214,.30)"; g.lineWidth = 1.8;
      [M.t1b, M.t2b, M.t3b].forEach(function (mm) { ringPath(g, mm); g.stroke(); });

      /* stairs down through the stands */
      for (i = 0; i < NA; i++) {
        th = aisles[i];
        var a0 = th - AW, a1 = th + AW;
        g.beginPath();
        g.moveTo(ptx(M.t1a, a0), pty(M.t1a, a0));
        g.lineTo(ptx(M.t3b, a0), pty(M.t3b, a0));
        g.lineTo(ptx(M.t3b, a1), pty(M.t3b, a1));
        g.lineTo(ptx(M.t1a, a1), pty(M.t1a, a1));
        g.closePath();
        g.fillStyle = "#cdb88f"; g.fill();
        g.strokeStyle = "rgba(70,52,32,.45)"; g.lineWidth = 1;
        for (m = M.t1a; m < M.t3b; m += 0.011) {
          g.beginPath();
          g.moveTo(ptx(m, a0), pty(m, a0));
          g.lineTo(ptx(m, a1), pty(m, a1));
          g.stroke();
        }
      }

      /* the arcade: arches along the far rim, where you can see into them */
      var N = 46, aw = Math.max(3, R * 0.019), ah = Math.max(6, R * 0.042);
      for (j = 0; j < N; j++) {
        th = j / N * TAU;
        var s = Math.sin(th);
        if (s > 0.55) continue;
        g.globalAlpha = s < 0.15 ? 1 : (0.55 - s) / 0.40;
        var x = ptx(1.410, th), y = pty(1.410, th);
        g.fillStyle = "#181309";
        g.beginPath();
        g.moveTo(x - aw / 2, y);
        g.lineTo(x - aw / 2, y - ah * 0.5);
        g.quadraticCurveTo(x, y - ah * 1.02, x + aw / 2, y - ah * 0.5);
        g.lineTo(x + aw / 2, y);
        g.closePath();
        g.fill();
        g.strokeStyle = "rgba(232,213,176,.30)"; g.lineWidth = 1.2;
        g.stroke();
        g.globalAlpha = 1;
      }

      /* cornice, and the masts that carry the awning */
      g.strokeStyle = "rgba(214,190,148,.35)"; g.lineWidth = 2;
      ringPath(g, M.arc); g.stroke();
      for (j = 0; j < N; j += 2) {
        th = j / N * TAU;
        if (Math.sin(th) > -0.12) continue;
        var mx = ptx(M.cor, th), my = pty(M.cor, th);
        g.strokeStyle = "#4a3d2c"; g.lineWidth = 1.6;
        g.beginPath(); g.moveTo(mx, my); g.lineTo(mx, my - R * 0.05); g.stroke();
        g.fillStyle = "#8d6a2c";
        g.beginPath();
        g.moveTo(mx, my - R * 0.05);
        g.lineTo(mx + R * 0.018, my - R * 0.043);
        g.lineTo(mx, my - R * 0.036);
        g.closePath(); g.fill();
      }

      /* the awning, slung between the masts over the far stands */
      g.fillStyle = "rgba(226,206,166,.10)";
      for (j = 0; j < N; j += 2) {
        th = j / N * TAU;
        var th2 = (j + 2) / N * TAU;
        if (Math.sin(th) > -0.15 || Math.sin(th2) > -0.15) continue;
        g.beginPath();
        g.moveTo(ptx(M.cor, th), pty(M.cor, th) - R * 0.048);
        g.lineTo(ptx(M.cor, th2), pty(M.cor, th2) - R * 0.048);
        g.lineTo(ptx(M.t3a, th2), pty(M.t3a, th2));
        g.lineTo(ptx(M.t3a, th), pty(M.t3a, th));
        g.closePath();
        g.fill();
      }

      /* ── the emperor's box ───────────────────────────────────
         Cut into the first tier on the far side, where the best seats in a
         real amphitheatre were: a railed platform under a canopy, with the
         only people in the building who are sitting down. */
      var b0 = BOX.th - BOX.half, b1 = BOX.th + BOX.half;
      g.beginPath();
      g.moveTo(ptx(M.t1a, b0), pty(M.t1a, b0));
      g.lineTo(ptx(M.d1, b0), pty(M.d1, b0));
      g.lineTo(ptx(M.d1, b1), pty(M.d1, b1));
      g.lineTo(ptx(M.t1a, b1), pty(M.t1a, b1));
      g.closePath();
      g.fillStyle = "#3a2438"; g.fill();
      g.strokeStyle = "#d9a441"; g.lineWidth = 1.6; g.stroke();
      /* canopy */
      g.beginPath();
      g.moveTo(ptx(M.d1 - 0.004, b0 + 0.008), pty(M.d1 - 0.004, b0 + 0.008));
      g.lineTo(ptx(M.d1 - 0.004, b1 - 0.008), pty(M.d1 - 0.004, b1 - 0.008));
      g.lineTo(ptx(M.t1a + 0.03, b1 - 0.02), pty(M.t1a + 0.03, b1 - 0.02) - R * 0.03);
      g.lineTo(ptx(M.t1a + 0.03, b0 + 0.02), pty(M.t1a + 0.03, b0 + 0.02) - R * 0.03);
      g.closePath();
      g.fillStyle = "rgba(122,40,52,.85)"; g.fill();
      g.strokeStyle = "rgba(217,164,65,.7)"; g.lineWidth = 1.2; g.stroke();
      /* the party in the box, seated and unimpressed */
      for (j = 0; j < 7; j++) {
        var bt = b0 + (b1 - b0) * (j + 0.5) / 7;
        var bm = M.t1a + 0.052 + (j % 2) * 0.016;
        var bxp = ptx(bm, bt), byp = pty(bm, bt);
        g.fillStyle = j === 3 ? "#e6d0a0" : "#c8b18a";
        g.fillRect(bxp - 1.4, byp - 6, 2.8, 5);
        g.fillStyle = "#d9c0a0";
        g.fillRect(bxp - 1, byp - 8.4, 2, 2.4);
      }

      /* ── the podium wall ─────────────────────────────────────
         The barrier the fighters cannot climb. Light falls from above and
         behind, so the inner face is in shadow and the outer coping is not. */
      var wg = g.createLinearGradient(0, -ryOf(M.pod), 0, ryOf(M.pod));
      wg.addColorStop(0, "#d3bd93");
      wg.addColorStop(0.42, "#a38d66");
      wg.addColorStop(1, "#65563d");
      bandPath(g, M.pod, M.sand);
      g.fillStyle = wg; g.fill("evenodd");

      g.save();
      bandPath(g, M.pod, M.sand);
      g.clip("evenodd");
      g.strokeStyle = "rgba(28,20,12,.30)"; g.lineWidth = 1;
      for (j = 0; j < 96; j++) {
        th = j / 96 * TAU;
        g.beginPath();
        g.moveTo(ptx(0.995, th), pty(0.995, th));
        g.lineTo(ptx(M.pod + 0.005, th), pty(M.pod + 0.005, th));
        g.stroke();
      }
      ringPath(g, 1.030); g.stroke();
      g.restore();

      /* gates: barred openings onto the sand, the way the fighters came in */
      var GN = 6, gw = 0.030;
      for (j = 0; j < GN; j++) {
        th = j / GN * TAU + 0.26;
        var g0 = th - gw, g1 = th + gw;
        g.beginPath();
        g.moveTo(ptx(1.001, g0), pty(1.001, g0));
        g.lineTo(ptx(M.pod - 0.012, g0), pty(M.pod - 0.012, g0));
        g.lineTo(ptx(M.pod - 0.012, g1), pty(M.pod - 0.012, g1));
        g.lineTo(ptx(1.001, g1), pty(1.001, g1));
        g.closePath();
        g.fillStyle = "#120d09"; g.fill();
        g.strokeStyle = "rgba(214,190,148,.55)"; g.lineWidth = 1.2; g.stroke();
        /* the bars */
        g.strokeStyle = "rgba(190,168,128,.5)"; g.lineWidth = 0.9;
        for (var bq = 1; bq < 4; bq++) {
          var bt = g0 + (g1 - g0) * bq / 4;
          g.beginPath();
          g.moveTo(ptx(1.004, bt), pty(1.004, bt));
          g.lineTo(ptx(M.pod - 0.015, bt), pty(M.pod - 0.015, bt));
          g.stroke();
        }
      }

      /* banners hung over the wall between the gates */
      var BANNER = ["#7a2626", "#2b4666", "#5c2a5c", "#6b5320"];
      for (j = 0; j < GN * 2; j++) {
        th = j / (GN * 2) * TAU + 0.26 + Math.PI / GN;
        var n0 = th - 0.0115, n1 = th + 0.0115;
        g.beginPath();
        g.moveTo(ptx(1.008, n0), pty(1.008, n0));
        g.lineTo(ptx(M.pod - 0.002, n0), pty(M.pod - 0.002, n0));
        g.lineTo(ptx(M.pod - 0.002, n1), pty(M.pod - 0.002, n1));
        g.lineTo(ptx(1.008, n1), pty(1.008, n1));
        g.closePath();
        g.fillStyle = BANNER[j % BANNER.length]; g.fill();
        g.strokeStyle = "rgba(217,164,65,.45)"; g.lineWidth = 0.8; g.stroke();
        /* gold fringe along the bottom edge, where it hangs over the sand */
        g.beginPath();
        g.moveTo(ptx(1.010, n0), pty(1.010, n0));
        g.lineTo(ptx(1.010, n1), pty(1.010, n1));
        g.strokeStyle = "rgba(226,190,110,.75)"; g.lineWidth = 1.4; g.stroke();
      }

      /* coping along the top of the wall, shadow along the bottom */
      ringPath(g, M.pod);
      g.strokeStyle = "#f0dcb2"; g.lineWidth = 3.4; g.stroke();
      ringPath(g, M.pod + 0.006);
      g.strokeStyle = "rgba(30,22,14,.55)"; g.lineWidth = 1.6; g.stroke();
      ringPath(g, M.pod - 0.006);
      g.strokeStyle = "rgba(60,44,26,.4)"; g.lineWidth = 1.2; g.stroke();
      ringPath(g, M.sand);
      g.strokeStyle = "rgba(24,16,9,.6)"; g.lineWidth = 2.4; g.stroke();

      /* braziers along the walkway, burning through the whole bout */
      var brR = (M.pod + M.walk) / 2;
      for (j = 0; j < 14; j++) {
        th = j / 14 * TAU + 0.09;
        var fx2 = ptx(brR, th), fy2 = pty(brR, th);
        var fg = g.createRadialGradient(fx2, fy2, 0, fx2, fy2, R * 0.055);
        fg.addColorStop(0, "rgba(255,186,92,.55)");
        fg.addColorStop(0.4, "rgba(226,126,44,.18)");
        fg.addColorStop(1, "rgba(226,126,44,0)");
        g.fillStyle = fg;
        g.beginPath(); g.arc(fx2, fy2, R * 0.055, 0, TAU); g.fill();
        g.fillStyle = "#2a2019";
        g.fillRect(fx2 - 1.6, fy2 - 1, 3.2, 3);
        g.fillStyle = "#ffca7a";
        g.fillRect(fx2 - 1.1, fy2 - 2.6, 2.2, 2.2);
      }

      /* ── the sand ───────────────────────────────────────────── */
      var sgd = g.createRadialGradient(0, -R * 0.2, R * 0.1, 0, 0, R);
      sgd.addColorStop(0, "#cbb489");
      sgd.addColorStop(0.72, "#b89e73");
      sgd.addColorStop(1, "#8f7a58");
      ringPath(g, M.sand);
      g.fillStyle = sgd; g.fill();

      /* the wall throwing its shadow across the edge of the sand */
      g.save();
      ringPath(g, M.sand); g.clip();
      ringPath(g, 0.962);
      g.strokeStyle = "rgba(30,20,10,.26)"; g.lineWidth = R * 0.085; g.stroke();
      ringPath(g, 0.995);
      g.strokeStyle = "rgba(30,20,10,.24)"; g.lineWidth = R * 0.035; g.stroke();
      g.restore();

      /* ── the light in the bowl ───────────────────────────────
         Drawn on its own layer and laid over the crowd, not under it, so
         the near stands sit in shadow and the far ones catch the sun. */
      shade = document.createElement("canvas");
      shade.width = bg.width; shade.height = bg.height;
      var s = shade.getContext("2d");
      s.setTransform(DPR, 0, 0, DPR, 0, 0);
      s.translate(W / 2, centerY(H));
      bandPath(s, M.cor, M.sand);
      s.clip("evenodd");
      var top = -lift(M.cor) - ryOf(M.cor), bot = -lift(M.cor) + ryOf(M.cor);
      var lg = s.createLinearGradient(0, top, 0, bot);
      lg.addColorStop(0.00, "rgba(255,238,204,.20)");
      lg.addColorStop(0.30, "rgba(255,238,204,.05)");
      lg.addColorStop(0.55, "rgba(18,12,6,.10)");
      lg.addColorStop(0.80, "rgba(14,9,5,.26)");
      lg.addColorStop(1.00, "rgba(10,7,4,.40)");
      s.fillStyle = lg;
      s.fillRect(-W, top - 10, W * 2, (bot - top) + 20);
    }

    /* ── who is in the seats ─────────────────────────────────── */
    function seat() {
      var rng = Sim.makeRng(90210);
      people = [];
      var gap = Math.max(13, R * 0.040);
      [[M.t1a, M.t1b], [M.t2a, M.t2b], [M.t3a, M.t3b]].forEach(function (t) {
        var m0 = t[0] + 0.020, m1 = t[1] - 0.026;
        var rows = Math.max(1, Math.round((m1 - m0) / 0.029));
        for (var r = 0; r < rows; r++) {
          var m = m0 + (r + 0.5) * (m1 - m0) / rows;
          var n = Math.max(24, Math.floor(TAU * R * m * 0.92 / gap));
          for (var i = 0; i < n; i++) {
            var th = (i + (rng() - 0.5) * 0.6) / n * TAU;
            if (inAisle(th) || inBox(th, m)) continue;
            people.push({
              x: ptx(m, th), y: pty(m, th),
              ph: rng() * TAU, e: 0.6 + rng() * 0.85,
              c: (rng() * NTONE) | 0,
              hd: (rng() * HEADS.length) | 0
            });
          }
        }
      });
      /* At this size a figure is taller than the gap between rows, so it
         laps over the row behind it and draw order starts to matter: whoever
         sits lower on screen must be painted later. That is true on both
         sides of the bowl at once — on the far side the nearer row is the
         inner one, on the near side it is the outer — so screen y is the only
         key that gets both right.

         Sorting strictly by y would mean setting the fill colour once per
         person. Instead they go into bands about a figure tall and sort by
         tone inside a band: overlap can only be wrong between two people at
         practically the same height, where it does not read, and the whole
         crowd still draws in a couple of hundred fill changes. */
      var bandH = Math.max(8, R * 0.05);
      people.forEach(function (p) { p.bnd = Math.round(p.y / bandH); });
      people.sort(function (a, b) {
        return (a.bnd - b.bnd) || (a.c - b.c) || (a.hd - b.hd);
      });
    }

    function ensure(w, h, r) {
      if (bg && w === W && h === H && r === R) return;
      W = w; H = h; R = r;
      aisles = [];
      for (var i = 0; i < NA; i++) aisles.push(i / NA * TAU + 0.13);
      seat();
      bake();
    }

    /* ── crowd sound: a bed that swells, a roar, a jeer ──────── */
    var bedSrc = null, bedGain = null;

    function crowdNoise(dur, gain, cf, q, rise) {
      if (state.muted) return;
      try {
        var a = ac(), len = Math.floor(a.sampleRate * dur);
        var buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
        for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
        var src = a.createBufferSource(); src.buffer = buf;
        var f = a.createBiquadFilter(); f.type = "bandpass";
        f.frequency.value = cf; f.Q.value = q;
        var gn = a.createGain(), t0 = a.currentTime;
        gn.gain.setValueAtTime(0.0001, t0);
        gn.gain.exponentialRampToValueAtTime(Math.max(0.0005, gain), t0 + rise);
        gn.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        src.connect(f); f.connect(gn); gn.connect(a.destination);
        src.start(); src.stop(t0 + dur);
      } catch (e) { /* sound is a nicety */ }
    }
    function roar(v) {
      crowdNoise(0.95, 0.05 + 0.10 * v, 620, 0.75, 0.12);
      crowdNoise(0.75, 0.02 + 0.05 * v, 1500, 0.6, 0.2);
    }
    function jeer(v) {
      crowdNoise(1.4, 0.05 + 0.07 * v, 215, 1.2, 0.38);
      blip(116, 1.0, "sawtooth", 0.02 * (0.5 + v), 78);
    }
    function bed(on) {
      if (!on) {
        if (bedSrc) { try { bedSrc.stop(); } catch (e) { } }
        bedSrc = null; bedGain = null;
        return;
      }
      if (bedSrc) return;
      try {
        var a = ac(), len = Math.floor(a.sampleRate * 2.6);
        var buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0), v = 0;
        for (var i = 0; i < len; i++) {
          v = v * 0.945 + (Math.random() * 2 - 1) * 0.055;
          d[i] = Math.max(-1, Math.min(1, v * 3.4));
        }
        bedSrc = a.createBufferSource(); bedSrc.buffer = buf; bedSrc.loop = true;
        var f = a.createBiquadFilter(); f.type = "bandpass";
        f.frequency.value = 470; f.Q.value = 0.5;
        bedGain = a.createGain(); bedGain.gain.value = 0.004;
        bedSrc.connect(f); f.connect(bedGain); bedGain.connect(a.destination);
        bedSrc.start();
      } catch (e) { bedSrc = null; bedGain = null; }
    }
    function setBed(v) {
      if (!bedGain) return;
      try { bedGain.gain.setTargetAtTime(v, ac().currentTime, 0.22); } catch (e) { }
    }

    /* something soft, thrown from the cheap seats */
    function pelt() {
      if (!people.length) return;
      var p = people[(Math.random() * people.length) | 0];
      var dx = -p.x, dy = -p.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
      var sp = 150 + Math.random() * 130;
      state.particles.push({
        x: p.x, y: p.y - 6,
        vx: dx / d * sp, vy: dy / d * sp * 0.5 - 130,
        life: 1.4, age: 0, g: 320,
        c: Math.random() < 0.5 ? "#79883a" : "#8d6b2c",
        r: 1.8 + Math.random() * 1.6,
        wet: true, stain: "#4a4520"
      });
    }

    /* ── mood ────────────────────────────────────────────────── */
    function cheer(a) {
      hype = Math.min(1, hype + a * 0.9);
      mood = Math.min(1, mood + a * 1.15);
      if (a >= 0.26 && clock - lastRoar > 0.4) { lastRoar = clock; roar(Math.min(1, hype)); }
    }
    function boo(a) {
      hype = Math.min(1, hype + a * 0.55);
      mood = Math.max(-1, mood - a * 1.2);
    }
    function act() { quiet = 0; }

    function update(dt) {
      clock += dt;
      quiet += dt;

      /* a bout that stops giving them anything turns the stands against it */
      if (quiet > 2.8) {
        mood -= dt * 0.62;
        hype = Math.min(0.9, hype + dt * 0.22);
      }
      hype = Math.max(0.10, hype - dt * (0.5 + hype * 0.4));
      mood -= mood * Math.min(1, dt * 0.8);
      if (mood > 1) mood = 1;
      if (mood < -1) mood = -1;

      setBed(state.muted ? 0 : 0.005 + hype * 0.05 + Math.max(0, mood) * 0.022);

      if (mood < -0.34 && clock - lastBoo > 2.1) { lastBoo = clock; jeer(Math.min(1, -mood)); }
      if (mood < -0.55 && Math.random() < dt * 1.7) pelt();
    }

    /* ── the crowd itself ────────────────────────────────────── */
    var tone = new Array(NTONE);
    function mix(dst) {
      var up = Math.max(0, mood) * (0.35 + hype * 0.65);
      var dn = Math.max(0, -mood) * 0.85;
      for (var i = 0; i < NTONE; i++) {
        var a = CALM[i], b = up > dn ? HOT[i] : COLD[i], k = Math.max(up, dn);
        dst[i] = "rgb(" +
          ((a[0] + (b[0] - a[0]) * k) | 0) + "," +
          ((a[1] + (b[1] - a[1]) * k) | 0) + "," +
          ((a[2] + (b[2] - a[2]) * k) | 0) + ")";
      }
    }

    function draw(g) {
      if (!people.length) return;
      mix(tone);
      var cheerK = Math.max(0, mood), booK = Math.max(0, -mood);
      var bw = Math.max(5, R * 0.0240);        // shoulders
      var bh = Math.max(7.4, R * 0.0350);      // body
      var hw = Math.max(3.8, R * 0.0180);      // head
      var hx = (bw - hw) / 2;
      var amp = (0.55 + hype * 2.4) * 1.45;
      var jk = cheerK * hype * 11, sk = booK * 5;
      var cur = -1, i, p, b, y, x;

      /* bodies */
      for (i = 0; i < people.length; i++) {
        p = people[i];
        if (p.c !== cur) { cur = p.c; g.fillStyle = tone[cur]; }
        b = Math.sin(clock * 3.1 + p.ph) * amp * p.e;
        y = p.y - bh - b;
        if (jk > 0.05) y -= Math.max(0, Math.sin(clock * 7 + p.ph)) * jk * p.e;
        x = p.x + (sk > 0.05 ? Math.sin(clock * 4.3 + p.ph) * sk * p.e : 0);
        p.dx = x; p.dy = y;
        g.fillRect(x, y, bw, bh);
      }

      /* heads, riding on the position the body just worked out */
      cur = -1;
      for (i = 0; i < people.length; i++) {
        p = people[i];
        if (p.hd !== cur) { cur = p.hd; g.fillStyle = HEADS[cur]; }
        g.fillRect(p.dx + hx, p.dy - hw + 0.4, hw, hw);
      }

      /* arms up, and the odd bright thing waved about, once they are loud */
      if (cheerK * hype > 0.24) {
        g.fillStyle = "rgba(240,224,186,.6)";
        for (i = 0; i < people.length; i += 3) {
          p = people[i];
          if (Math.sin(clock * 7 + p.ph) < 0.3) continue;
          g.fillRect(p.dx - 1.4, p.dy - hw - bh * 0.7, 2.2, bh * 0.85);
          g.fillRect(p.dx + bw - 0.8, p.dy - hw - bh * 0.55, 2.2, bh * 0.75);
        }
        var flashes = (cheerK * hype * 30) | 0;
        g.fillStyle = "rgba(255,244,214,.9)";
        for (i = 0; i < flashes; i++) {
          p = people[(Math.random() * people.length) | 0];
          g.fillRect(p.dx - 0.6, p.dy - hw - 2.4, 2.4, 2.4);
        }
      }
    }

    return {
      ensure: ensure,
      image: function () { return bg; },
      shade: function () { return shade; },
      draw: draw, update: update,
      cheer: cheer, boo: boo, act: act, bed: bed,
      mood: function () { return mood; },
      hype: function () { return hype; },
      reset: function () { hype = 0.12; mood = 0; quiet = 0; clock = 0; }
    };
  })();

  function drawArena(sim, w, h, dt) {
    var R = sim.arenaR;
    Stadium.ensure(w, h, R);
    Stadium.update(dt);

    var img = Stadium.image(), sh = Stadium.shade();
    if (img) ctx.drawImage(img, 0, 0, w, h);

    ctx.save();
    ctx.translate(w / 2, centerY(h));
    Stadium.draw(ctx);
    ctx.restore();
    if (sh) ctx.drawImage(sh, 0, 0, w, h);

    ctx.save();
    ctx.translate(w / 2, centerY(h));

    /* where the fights are happening */
    ctx.save();
    sim.duels.forEach(function (d) {
      var grd = ctx.createRadialGradient(d.x, d.y, 4, d.x, d.y, 62);
      grd.addColorStop(0, "rgba(90,70,44,.20)");
      grd.addColorStop(1, "rgba(90,70,44,0)");
      ellipse(d.x, d.y, 62, 50);
      ctx.fillStyle = grd; ctx.fill();
    });
    ctx.restore();

    /* dried blood */
    ctx.save();
    state.blood.forEach(function (b) {
      ctx.globalAlpha = b.a;
      ctx.fillStyle = b.c || "#6d1512";
      ellipse(b.x, b.y, b.r, b.r * 0.52);
      ctx.fill();
    });
    ctx.restore();

    /* closing ring */
    var ring = sim.ringRadius();
    if (ring < R - 1) {
      ellipse(0, 0, ring, ring * 0.82);
      ctx.strokeStyle = "rgba(163,49,43,.55)";
      ctx.lineWidth = 2;
      ctx.setLineDash([9, 7]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.save();
      ctx.globalAlpha = 0.16;
      ctx.beginPath();
      ctx.ellipse(0, 0, R, R * 0.82, 0, 0, Math.PI * 2);
      ctx.ellipse(0, 0, ring, ring * 0.82, 0, 0, Math.PI * 2, true);
      ctx.fillStyle = "#7c1d19"; ctx.fill();
      ctx.restore();
    }

    /* the fallen */
    state.corpses.forEach(function (c) {
      ctx.save();
      ctx.translate(c.x, c.y + 4);
      ctx.rotate(c.rot);
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = "#3a2c1d";
      ellipse(0, 4, 15, 6); ctx.fill();
      ctx.globalAlpha = 0.8;
      ctx.fillStyle = c.c;
      box(-11, -3, 22, 8, 4); ctx.fill();
      ctx.fillStyle = "#c3ab8a";
      ellipse(-13, 0, 4.6, 4.2); ctx.fill();
      ctx.restore();
    });
    ctx.restore();
  }

  /* ── pose: read straight off the combat state ─────────────── */
  var REST = -0.55, BACK = -2.4, THRU = 1.0;
  function ease(k) { return 1 - Math.pow(1 - k, 3); }
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

  function poseOf(f) {
    var a = REST, lean = 0, shield = 0, k, trail = 0;
    if (f.st === "windup") {
      k = clamp01(f.stT / CFG.windup);
      a = REST + (BACK - REST) * ease(k);
      lean = -2.2 * k;
    } else if (f.st === "strike") {
      k = clamp01(f.stT / CFG.strikeT);
      a = BACK + (THRU - BACK) * (1 - Math.pow(1 - k, 4));
      lean = 4 * k;
      trail = 1 - k;
    } else if (f.st === "recover") {
      k = clamp01(f.stT / CFG.recover);
      a = THRU + (REST - THRU) * ease(k);
      lean = 4 * (1 - k);
    } else if (f.st === "block") {
      k = clamp01(f.stT / CFG.blockHold);
      a = -1.52;
      shield = 1 - k * 0.35;
      lean = -1.8 * (1 - k * 0.5);
    } else if (f.st === "parry") {
      k = clamp01(f.stT / CFG.blockHold);
      a = -2.0 + Math.sin(k * Math.PI) * 0.75;
      shield = 0.65;
      lean = -1.6;
    } else if (f.st === "hurt") {
      k = clamp01(f.stT / CFG.stagger);
      a = REST + 1.1 * (1 - k);
      lean = -4 * (1 - k);
    } else {
      /* on guard: weapon breathes with the footwork */
      a = REST + Math.sin(f.bob * 0.9) * 0.09;
      shield = 0.25;
    }
    return { a: a, lean: lean, shield: shield, trail: trail };
  }

  function drawWeapon(f, ang, trail) {
    var W = f.weapon;

    if (trail > 0.02) {
      ctx.save();
      ctx.globalAlpha = 0.26 * trail;
      ctx.strokeStyle = "#f4f0e4";
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(0, 0, W.len * 0.92, ang - 1.5 * trail, ang);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.rotate(ang);
    ctx.lineCap = "round";
    ctx.strokeStyle = W.hilt; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(W.len * 0.55, 0); ctx.stroke();
    ctx.strokeStyle = W.blade; ctx.lineWidth = 2.6;
    if (W.kind === "sword" || W.kind === "pole") {
      ctx.beginPath(); ctx.moveTo(W.len * 0.5, 0); ctx.lineTo(W.len, 0); ctx.stroke();
    } else if (W.kind === "trident") {
      ctx.beginPath();
      ctx.moveTo(W.len * 0.5, 0); ctx.lineTo(W.len, 0);
      ctx.moveTo(W.len * 0.78, -4); ctx.lineTo(W.len, -4);
      ctx.moveTo(W.len * 0.78, 4); ctx.lineTo(W.len, 4);
      ctx.stroke();
    } else if (W.kind === "axe") {
      ctx.beginPath(); ctx.moveTo(W.len * 0.5, 0); ctx.lineTo(W.len * 0.8, 0); ctx.stroke();
      ctx.fillStyle = W.blade;
      ctx.beginPath();
      ctx.moveTo(W.len * 0.74, -1); ctx.lineTo(W.len, -6);
      ctx.lineTo(W.len + 2, 0); ctx.lineTo(W.len, 6); ctx.closePath(); ctx.fill();
    } else {
      ctx.beginPath(); ctx.moveTo(W.len * 0.5, 0); ctx.lineTo(W.len * 0.85, 0); ctx.stroke();
      ctx.fillStyle = W.blade;
      ctx.beginPath(); ctx.arc(W.len, 0, 4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  function drawShield(f, raise) {
    /* held low on guard, swung across the body to catch a blow */
    var x = 5 + raise * 7, y = 7 - raise * 6.5;
    var rx = 4.4 + raise * 1.6, ry = 6.4 + raise * 1.4;
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = "#7a6039";
    ellipse(0, 0, rx, ry); ctx.fill();
    ctx.strokeStyle = "#3f3018"; ctx.lineWidth = 1.1; ctx.stroke();
    ctx.fillStyle = "#a8895a";
    ellipse(0, 0, rx * 0.34, ry * 0.3); ctx.fill();
    ctx.restore();
  }

  function drawFighter(f) {
    var p = poseOf(f);
    var fx = Math.cos(f.facing), fy = Math.sin(f.facing);

    ctx.save();
    ctx.translate(f.x + fx * p.lean, f.y + fy * p.lean * 0.8);
    ctx.scale(SC, SC);

    /* shadow */
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = "#3a2e1f";
    ellipse(0, 11, 9.5, 3.8); ctx.fill();
    ctx.globalAlpha = 1;

    var hurt = f.flash > 0;

    /* weapon arm behind the body */
    ctx.save();
    ctx.rotate(f.facing);
    drawWeapon(f, p.a, p.trail);
    ctx.restore();

    /* legs, striding when they move */
    var step = Math.sin(f.stride) * 2.4;
    ctx.fillStyle = "#6d5a3f";
    box(-3.6 + step * 0.35, 5, 3, 6 - Math.abs(step) * 0.25, 1.2); ctx.fill();
    box(0.9 - step * 0.35, 5, 3, 6 - Math.abs(step) * 0.25, 1.2); ctx.fill();

    /* torso */
    ctx.fillStyle = hurt ? "#ffd9d5" : f.color;
    box(-5, -6, 10, 12, 3); ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,.42)"; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = "rgba(0,0,0,.18)";
    ctx.fillRect(-5, -1.4, 10, 1.6);

    /* head, helmet, crest */
    ctx.fillStyle = hurt ? "#fff" : "#d9c7a8";
    ellipse(0, -10, 4.1, 4.1); ctx.fill();
    ctx.fillStyle = "#4a4038";
    ctx.beginPath();
    ctx.arc(0, -10.4, 4.3, Math.PI, Math.PI * 2); ctx.fill();
    ctx.fillStyle = f.color;
    ctx.beginPath();
    ctx.moveTo(-1.6, -14.2); ctx.lineTo(1.6, -14.2); ctx.lineTo(0, -19.4); ctx.closePath(); ctx.fill();

    /* shield arm in front */
    ctx.save();
    ctx.rotate(f.facing);
    drawShield(f, p.shield);
    ctx.restore();

    /* Name and health ride together, and the pair is staggered by which side
       of the duel the fighter holds, so two labels never sit on each other. */
    var ny = f.side > 0 ? -29 : -40;

    var pct = Math.max(0, f.hp / f.maxHp);
    ctx.fillStyle = "rgba(0,0,0,.58)"; ctx.fillRect(-11, ny + 3.4, 22, 3.4);
    ctx.fillStyle = pct > 0.5 ? "#6fbf73" : pct > 0.22 ? "#d9a441" : "#c0392b";
    ctx.fillRect(-11, ny + 3.4, 22 * pct, 3.4);

    ctx.font = "600 6.2px Inter, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,.82)";
    ctx.strokeText(f.name, 0, ny);
    ctx.fillStyle = "#f2ece1";
    ctx.fillText(f.name, 0, ny);

    ctx.restore();
  }

  function drawParticles(dt) {
    for (var i = state.particles.length - 1; i >= 0; i--) {
      var p = state.particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        if (p.wet && Math.random() < 0.5) bloodStain(p.x, p.y, 2.4, p.stain);
        state.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt; p.y += p.vy * dt * 0.85; p.vy += p.g * dt;
      ctx.globalAlpha = 1 - p.age / p.life;
      ctx.fillStyle = p.c;
      ellipse(p.x, p.y, p.r, p.r); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawFloats(dt) {
    ctx.textAlign = "center";
    for (var i = state.floats.length - 1; i >= 0; i--) {
      var t = state.floats[i];
      t.age += dt;
      if (t.age >= t.life) { state.floats.splice(i, 1); continue; }
      var k = t.age / t.life;
      ctx.globalAlpha = 1 - k * k;
      ctx.font = "700 " + t.size + "px Cinzel, Georgia, serif";
      ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,.75)";
      ctx.strokeText(t.txt, t.x, t.y - k * 22);
      ctx.fillStyle = t.c;
      ctx.fillText(t.txt, t.x, t.y - k * 22);
    }
    ctx.globalAlpha = 1;
  }

  /* ══════════════════════════════════════════════════════════════════════
     THE KILL CAM

     The blow that settles first pick against second goes past in about
     three frames at full speed, which is no way to treat the one moment of
     the bout anybody will argue about afterwards. So the closing seconds of
     the final duel are recorded as they happen — the simulation already
     advances in fixed 120Hz slices, so one frame per slice is the fight
     itself and not a re-run of it — and then played back slow, close, and
     with far more of a fighter drawn than the wide shot can afford.

     The fall is authored rather than recorded. The simulation stops the
     instant health crosses zero, so there is nothing after the contact to
     replay, and a body going down wants hand timing anyway.

     None of this can reach the draft. It runs after the bout is decided,
     off a buffer of positions, and the only thing random in it is which way
     the blood goes.
     ══════════════════════════════════════════════════════════════════ */

  var KC = {
    total:   6.00,
    cutIn:   0.42,   // letterbox slides in over this
    contact: 3.05,   // the blow lands
    stop:    0.34,   // hit-stop, held on the frame of impact
    fallEnd: 4.95,   // body down and still by here
    pre:     1.20    // seconds of run-up replayed
  };
  /* the same slot, when the clock beat them to it */
  var VC = { thumbIn: 1.45, thumbTurn: 2.35, fallAt: 2.80, fallEnd: 4.70 };

  var CAM = {
    cap: 340, buf: null, head: 0, len: 0, on: false, ids: null,
    playing: false, pending: 0, done: false,
    mode: "kill", t: 0, frames: null, roll: 0,
    back: null, vig: null, backW: 0, backH: 0,
    killT: 0, hit: null, loser: -1, victor: -1,
    a: null, b: null, blur: 0, flash: 0, shake: 0, roared: false
  };

  function camSlotF() {
    return { x: 0, y: 0, facing: 0, st: "", stT: 0, hp: 0, bob: 0, stride: 0 };
  }
  function camCopy(d, f) {
    d.x = f.x; d.y = f.y; d.facing = f.facing; d.st = f.st; d.stT = f.stT;
    d.hp = f.hp; d.bob = f.bob; d.stride = f.stride;
  }
  function camReset() {
    CAM.on = false; CAM.len = 0; CAM.head = 0; CAM.ids = null;
    CAM.playing = false; CAM.pending = 0; CAM.done = false;
    CAM.frames = null; CAM.flash = 0; CAM.shake = 0; CAM.roared = false;
    CAM.back = null; CAM.vig = null;
  }

  /* Recording only starts when two are left, which is exactly the duel the
     camera wants and keeps the buffer to two fighters instead of twenty. */
  function camRecord(sim) {
    if (!CAM.buf) {
      CAM.buf = [];
      for (var i = 0; i < CAM.cap; i++) CAM.buf.push({ t: 0, a: camSlotF(), b: camSlotF() });
    }
    if (!CAM.on) {
      var al = sim.aliveList();
      if (al.length !== 2) return;
      CAM.on = true; CAM.ids = [al[0].id, al[1].id]; CAM.len = 0; CAM.head = 0;
    }
    var s = CAM.buf[CAM.head];
    s.t = sim.t;
    camCopy(s.a, sim.fighters[CAM.ids[0]]);
    camCopy(s.b, sim.fighters[CAM.ids[1]]);
    CAM.head = (CAM.head + 1) % CAM.cap;
    if (CAM.len < CAM.cap) CAM.len++;
  }

  function camLinearise() {
    var out = [], start = (CAM.head - CAM.len + CAM.cap * 2) % CAM.cap;
    for (var i = 0; i < CAM.len; i++) out.push(CAM.buf[(start + i) % CAM.cap]);
    return out;
  }

  /* the recorded pair, interpolated to a moment in simulation time */
  function camAt(t, which, out) {
    var fr = CAM.frames, n = fr.length;
    if (!n) return out;
    var lo = 0, hi = n - 1;
    if (t <= fr[0].t) { camCopy(out, fr[0][which]); return out; }
    if (t >= fr[hi].t) { camCopy(out, fr[hi][which]); return out; }
    while (hi - lo > 1) {
      var mid = (lo + hi) >> 1;
      if (fr[mid].t <= t) lo = mid; else hi = mid;
    }
    var A = fr[lo][which], B = fr[hi][which];
    var span = fr[hi].t - fr[lo].t || 1e-6;
    var k = (t - fr[lo].t) / span;
    out.x = A.x + (B.x - A.x) * k;
    out.y = A.y + (B.y - A.y) * k;
    /* facing is an angle: go the short way round */
    var da = ((B.facing - A.facing + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    out.facing = A.facing + da * k;
    out.hp = A.hp + (B.hp - A.hp) * k;
    out.bob = A.bob; out.stride = A.stride;
    /* pose state is not a number, so it snaps rather than blends */
    out.st = A.st; out.stT = A.stT + (k * span);
    return out;
  }

  function camBegin(sim) {
    if (!CAM.on || CAM.len < 8) return false;
    var deaths = sim.events.filter(function (e) { return e.type === "death"; });
    var last = deaths[deaths.length - 1];
    if (!last) return false;

    CAM.frames = camLinearise();
    CAM.loser = last.id;
    CAM.victor = sim.winner != null ? sim.winner : (CAM.ids[0] === last.id ? CAM.ids[1] : CAM.ids[0]);
    CAM.killT = last.t;
    CAM.mode = (last.by != null) ? "kill" : "verdict";
    CAM.hit = null;
    for (var i = sim.events.length - 1; i >= 0; i--) {
      var e = sim.events[i];
      if (e.type === "hit" && e.to === last.id) { CAM.hit = e; break; }
    }
    /* Two fighters standing one behind the other read as a single smudge,
       and where they happen to be standing when it ends is pure chance. So
       the camera is rolled once, at the moment of contact, until the line
       between them lies flat across the frame. The world turns with it and
       the fighters are counter-rotated back upright, which is the difference
       between rolling a camera and tipping the arena over. Locked off for
       the whole shot, so nothing swims. */
    var kf = CAM.frames[CAM.frames.length - 1];
    for (var f2 = 0; f2 < CAM.frames.length; f2++) {
      if (CAM.frames[f2].t >= CAM.killT) { kf = CAM.frames[f2]; break; }
    }
    CAM.roll = -Math.atan2(kf.b.y - kf.a.y, kf.b.x - kf.a.x);

    CAM.a = camSlotF(); CAM.b = camSlotF();
    CAM.t = 0; CAM.playing = true; CAM.done = true;
    CAM.blur = 0; CAM.flash = 0; CAM.shake = 0; CAM.roared = false;
    document.addEventListener("keydown", camSkip);
    cv.parentElement.addEventListener("click", camSkip);
    $("arena").classList.add("cinema");
    return true;
  }

  function camSkip() { if (CAM.playing) camEnd(); }
  function camWillPlay() { return !!(CAM.on && CAM.len > 8 && !CAM.done); }

  function camEnd() {
    CAM.playing = false;
    document.removeEventListener("keydown", camSkip);
    if (cv && cv.parentElement) cv.parentElement.removeEventListener("click", camSkip);
    $("arena").classList.remove("cinema");
    cancelAnimationFrame(state.raf);
    showResult();
  }

  /* ── the shot ──────────────────────────────────────────────── */
  function key(t, pts) {
    for (var i = 0; i < pts.length - 1; i++) {
      if (t <= pts[i + 1][0]) {
        var a = pts[i], b = pts[i + 1];
        var k = (t - a[0]) / ((b[0] - a[0]) || 1e-6);
        k = k < 0 ? 0 : k > 1 ? 1 : k;
        k = k * k * (3 - 2 * k);
        return a[1] + (b[1] - a[1]) * k;
      }
    }
    return pts[pts.length - 1][1];
  }

  /* how far into the replay we are, in simulation seconds. Time runs fast
     at the top of the shot and eases to a standstill on the contact, so the
     approach reads quick and the blow itself crawls. */
  function camSimTime(ct) {
    var u = Math.min(1, ct / KC.contact);
    var k = 1 - Math.pow(1 - u, 2.4);
    return CAM.killT - KC.pre * (1 - k);
  }

  function camFallK() {
    if (CAM.mode === "verdict") {
      return key(CAM.t, [[VC.fallAt, 0], [VC.fallAt + 0.42, 0.75], [VC.fallEnd, 1]]);
    }
    var s = KC.contact + KC.stop;
    return key(CAM.t, [[s, 0], [s + 0.40, 0.72], [KC.fallEnd, 1]]);
  }

  function camUpdate(dt) {
    CAM.t += dt;
    CAM.flash = Math.max(0, CAM.flash - dt * 5.5);
    CAM.shake = Math.max(0, CAM.shake - dt * 3.2);

    if (CAM.mode === "kill") {
      /* the replay itself, then the frozen frame, then the authored fall */
      var st = CAM.t <= KC.contact ? camSimTime(CAM.t) : CAM.killT;
      camAt(st, "a", CAM.a);
      camAt(st, "b", CAM.b);

      if (!CAM.roared && CAM.t >= KC.contact) {
        CAM.roared = true;
        CAM.flash = 1; CAM.shake = 1.4;
        var h = CAM.hit;
        if (h) {
          var was = state.particles.length;
          bloodSpray(h.x, h.y, h.ux, h.uy, 52);
          for (var q = was; q < state.particles.length; q++) {
            state.particles[q].r *= 0.42;
            state.particles[q].vx *= 0.62;
            state.particles[q].vy *= 0.62;
          }
        }
        var loP = CAM.loser === CAM.ids[0] ? CAM.a : CAM.b;
        bloodStain(loP.x, loP.y + 6, 16);
        blip(58, 0.5, "sawtooth", 0.10, 34);
        noise(0.32, 0.07, 0);
        Stadium.cheer(1);
      }
    } else {
      var last = CAM.frames[CAM.frames.length - 1];
      camCopy(CAM.a, last.a); camCopy(CAM.b, last.b);
      CAM.a.bob += dt * 1.2; CAM.b.bob += dt * 1.2;
      CAM.a.st = CAM.b.st = "ready";
      if (!CAM.roared && CAM.t >= VC.fallAt) {
        CAM.roared = true;
        CAM.shake = 0.9;
        blip(70, 0.55, "sawtooth", 0.085, 38);
        noise(0.3, 0.06, 0);
        Stadium.cheer(1);
      }
    }
    Stadium.update(dt * 0.5);
  }

  function camView(w, h) {
    var lo = CAM.loser === CAM.ids[0] ? CAM.a : CAM.b;
    var vi = CAM.loser === CAM.ids[0] ? CAM.b : CAM.a;
    var bias = CAM.mode === "kill"
      ? key(CAM.t, [[KC.contact - 0.3, 0.5], [KC.contact + 0.5, 0.68], [KC.fallEnd, 0.62]])
      : key(CAM.t, [[VC.fallAt, 0.5], [VC.fallEnd, 0.66]]);
    /* A tight close-up puts nothing but sand behind them, and two gladiators
       in a brown void could be anywhere. Staying wider keeps the podium wall
       and the near stands in the top of the frame, which is most of what
       makes the shot read as a colosseum. The card at the end pulls back
       further still and hands the building back. */
    /* The pair sit low in the frame and the camera keeps just enough height
       above them for the podium wall and the first bank of seats to show
       along the top edge. Any tighter and the background is nothing but
       sand, which could be anywhere; any wider and the fighters are specks.
       The sand's far edge is 0.82R above centre, so the zoom is pinned to
       whatever still clears it. */
    var z = CAM.mode === "kill"
      ? key(CAM.t, [[0, 2.90], [KC.contact - 0.45, 2.68], [KC.contact, 3.10],
                    [KC.contact + KC.stop, 2.84], [KC.fallEnd, 2.52], [KC.total, 2.05]])
      : key(CAM.t, [[0, 2.70], [VC.thumbIn, 2.45], [VC.fallAt, 2.68],
                    [VC.fallEnd, 2.40], [KC.total, 2.00]]);
    var drift = Math.sin(CAM.t * 0.9) * 2 + Math.sin(CAM.t * 2.3) * 0.8;
    return {
      z: z,
      fx: vi.x + (lo.x - vi.x) * bias + drift * 0.4,
      fy: vi.y + (lo.y - vi.y) * bias - 4 + Math.cos(CAM.t * 1.1) * 1.4,
      sx: (Math.random() - 0.5) * 16 * CAM.shake,
      sy: (Math.random() - 0.5) * 16 * CAM.shake
    };
  }

  /* ── a fighter, with the detail the wide shot cannot afford ── */
  function heroPose(p, fall) {
    var base = poseOf(p);
    if (fall <= 0) return base;
    /* everything goes slack on the way down */
    base.a = base.a + (0.9 - base.a) * fall;
    base.shield = base.shield * (1 - fall);
    base.lean = base.lean * (1 - fall);
    base.trail = 0;
    return base;
  }

  function drawHero(p, colour, weapon, fall, gone) {
    var ps = heroPose(p, fall);
    var fx = Math.cos(p.facing), fy = Math.sin(p.facing);
    var pct = Math.max(0, p.hp / CFG.hp);
    var wear = 1 - pct;

    ctx.save();
    ctx.translate(p.x + fx * ps.lean, p.y + fy * ps.lean * 0.8);
    ctx.rotate(-CAM.roll);

    /* shadow stays on the ground and spreads as the body meets it */
    ctx.globalAlpha = 0.34;
    ctx.fillStyle = "#2e2418";
    ellipse(0, 21, 19 + fall * 11, 7 + fall * 2); ctx.fill();
    ctx.globalAlpha = 1;

    ctx.scale(SC, SC);
    if (fall > 0) {
      ctx.translate(0, 9 * fall);
      ctx.rotate(fall * 1.45 * (p.facing > 0 ? 1 : -1));
      ctx.translate(0, -9 * fall);
    }

    var hurt = p.st === "hurt";
    var skin = "#d3ba97", skinDk = "#a98c67";
    var leather = "#6d5a3f", leatherDk = "#4a3c28";
    var bronze = "#9a7a42", bronzeDk = "#6b5228";
    var steel = "#b9bfc8", steelDk = "#7b8189";

    /* ── weapon arm, behind the body ── */
    ctx.save();
    ctx.rotate(p.facing + CAM.roll);
    drawHeroArm(ps.a, skin, steelDk);
    drawHeroWeapon(weapon, ps.a, ps.trail);
    ctx.restore();

    /* ── legs: greave, sandal, the strapping up the calf ── */
    var step = Math.sin(p.stride) * 2.6 * (1 - fall);
    [[-3.9 + step * 0.35, 1], [1.0 - step * 0.35, 0]].forEach(function (L, i) {
      var lx = L[0], len = 7 - Math.abs(step) * 0.22;
      ctx.fillStyle = i ? skinDk : skin;
      box(lx, 5, 3.2, len, 1.3); ctx.fill();
      ctx.fillStyle = i ? bronzeDk : bronze;         // greave
      box(lx - 0.2, 7.4, 3.6, len * 0.62, 1.4); ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,.35)"; ctx.lineWidth = 0.4; ctx.stroke();
      ctx.fillStyle = leatherDk;
      ctx.fillRect(lx - 0.4, 5 + len, 4, 1.5);       // sandal
      ctx.fillStyle = "rgba(0,0,0,.25)";
      ctx.fillRect(lx, 6.2, 3.2, 0.5);
    });

    /* ── skirt: hanging straps that swing a beat behind the body ── */
    var sway = Math.sin(p.bob * 0.9) * 0.7 + step * 0.25;
    ctx.fillStyle = leather;
    for (var s = 0; s < 5; s++) {
      var sx = -5.2 + s * 2.2;
      box(sx + sway * (0.3 + s * 0.06), 3.4, 1.8, 5.6, 0.8); ctx.fill();
    }
    ctx.fillStyle = "rgba(0,0,0,.22)";
    ctx.fillRect(-5.4, 3.4, 11, 0.9);

    /* ── torso: cuirass, belt, shoulder plate ── */
    ctx.fillStyle = hurt ? "#ffdcd6" : colour;
    box(-5.4, -6.6, 10.8, 11, 3.2); ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,.42)"; ctx.lineWidth = 0.9; ctx.stroke();
    /* the muscled line of the breastplate */
    ctx.strokeStyle = "rgba(255,255,255,.20)"; ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(-3.4, -4.4); ctx.quadraticCurveTo(0, -2.2, 3.4, -4.4);
    ctx.stroke();
    ctx.fillStyle = "rgba(0,0,0,.20)";
    ctx.fillRect(-5.4, -1.2, 10.8, 1.7);            // banding
    ctx.fillStyle = leatherDk;
    ctx.fillRect(-5.6, 2.0, 11.2, 1.7);             // belt
    ctx.fillStyle = "#c9a24a";
    ctx.fillRect(-1.1, 2.0, 2.2, 1.7);              // buckle
    /* pauldron */
    ctx.fillStyle = bronze;
    ctx.beginPath();
    ctx.arc(3.6, -5.6, 3.0, Math.PI * 0.95, Math.PI * 2.1); ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,.42)"; ctx.lineWidth = 0.6; ctx.stroke();

    /* wear: blood on the armour, more of it the closer to done they are */
    if (wear > 0.02) {
      ctx.fillStyle = "rgba(86,16,13,.62)";
      var marks = [[-3.2, -3.4, 0.9], [1.8, 0.4, 1.1], [-1.4, 1.2, 0.7],
                   [3.0, -2.0, 0.8], [-4.0, 0.2, 0.6]];
      for (var m = 0; m < marks.length; m++) {
        if (wear < (m + 1) / (marks.length + 1)) break;
        ellipse(marks[m][0], marks[m][1], marks[m][2], marks[m][2] * 1.5); ctx.fill();
      }
    }

    /* ── head and helmet ── */
    ctx.fillStyle = hurt ? "#fff" : skin;
    ellipse(0, -10.6, 4.2, 4.3); ctx.fill();
    ctx.fillStyle = "#4e453b";                       // dome
    ctx.beginPath();
    ctx.arc(0, -10.9, 4.6, Math.PI * 1.02, Math.PI * 2.0); ctx.fill();
    ctx.fillStyle = "#5c5248";
    ctx.fillRect(-4.7, -11.3, 9.4, 1.5);             // brow band
    ctx.strokeStyle = "rgba(0,0,0,.45)"; ctx.lineWidth = 0.5;
    ctx.beginPath();
    ctx.arc(0, -10.9, 4.6, Math.PI * 1.02, Math.PI * 2.0); ctx.stroke();
    ctx.fillStyle = "#15120f";
    ctx.fillRect(-3.0, -10.2, 6.0, 1.5);             // eye slit
    ctx.fillStyle = "#4e453b";
    ctx.fillRect(-0.5, -10.2, 1.0, 1.5);             // nasal
    ctx.fillStyle = "#443b33";                       // cheek guards
    box(-4.6, -9.8, 2.0, 3.4, 0.9); ctx.fill();
    box(2.6, -9.8, 2.0, 3.4, 0.9); ctx.fill();
    /* crest, in the manager's colour, bristle by bristle */
    ctx.strokeStyle = colour; ctx.lineWidth = 0.42;
    for (var c = 0; c < 11; c++) {
      var t2 = c / 10, cx2 = -1.3 + t2 * 2.6;
      var top = -14.9 - Math.sin(t2 * Math.PI) * 2.6;
      ctx.beginPath();
      ctx.moveTo(cx2, -13.7);
      ctx.quadraticCurveTo(cx2 - 0.4, (top - 13.7) / 2, cx2 - 0.8, top);
      ctx.stroke();
    }
    ctx.fillStyle = "#3a332c";
    box(-1.7, -14.3, 3.4, 1.2, 0.5); ctx.fill();     // crest box

    /* ── shield arm, in front ── */
    ctx.save();
    ctx.rotate(p.facing + CAM.roll);
    drawHeroShield(ps.shield, colour, fall);
    ctx.restore();

    ctx.restore();

    if (!gone) {
      /* a name and a health bar, but quietly: this is a close-up, not a HUD */
      ctx.save();
      ctx.rotate(-CAM.roll);
      ctx.globalAlpha = 0.9 * (1 - fall) * key(CAM.t, [[1.5, 1], [2.1, 0]]);
      ctx.font = "600 5.6px Inter, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.lineWidth = 2.2; ctx.strokeStyle = "rgba(0,0,0,.8)";
      ctx.strokeText(p.name || "", p.x, p.y - 36);
      ctx.fillStyle = "#f2ece1";
      ctx.fillText(p.name || "", p.x, p.y - 36);
      ctx.restore();
    }
  }

  function drawHeroArm(ang, skin, steelDk) {
    /* shoulder to hand in two segments, so the elbow bends into the swing */
    var hx = Math.cos(ang) * 4.6, hy = Math.sin(ang) * 4.6;
    var sx = 1.6, sy = -3.6;
    var mx = (sx + hx) / 2 - Math.sin(ang) * 1.6;
    var my = (sy + hy) / 2 + Math.cos(ang) * 1.6;
    ctx.strokeStyle = skin; ctx.lineCap = "round";
    ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(mx, my); ctx.stroke();
    ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(mx, my); ctx.lineTo(hx, hy); ctx.stroke();
    ctx.strokeStyle = steelDk; ctx.lineWidth = 1.1;       // vambrace
    ctx.beginPath(); ctx.moveTo(mx, my); ctx.lineTo(hx * 0.86, hy * 0.86); ctx.stroke();
  }

  function drawHeroWeapon(W, ang, trail) {
    if (trail > 0.02) {
      ctx.save();
      ctx.globalAlpha = 0.30 * trail;
      ctx.strokeStyle = "#f6f2e6"; ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.arc(0, 0, W.len * 0.92, ang - 1.6 * trail, ang);
      ctx.stroke();
      ctx.restore();
    }
    ctx.save();
    ctx.rotate(ang);
    ctx.lineCap = "round";
    ctx.strokeStyle = "#2b2118"; ctx.lineWidth = 3.0;     // grip wrap
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(W.len * 0.30, 0); ctx.stroke();
    ctx.strokeStyle = W.hilt; ctx.lineWidth = 2.6;
    ctx.beginPath(); ctx.moveTo(W.len * 0.28, 0); ctx.lineTo(W.len * 0.55, 0); ctx.stroke();
    ctx.fillStyle = "#c9a24a";
    ctx.fillRect(W.len * 0.5, -2.4, 1.4, 4.8);            // guard
    ctx.strokeStyle = W.blade; ctx.lineWidth = 3.0;
    if (W.kind === "sword" || W.kind === "pole") {
      ctx.beginPath(); ctx.moveTo(W.len * 0.54, 0); ctx.lineTo(W.len, 0); ctx.stroke();
    } else if (W.kind === "trident") {
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(W.len * 0.54, 0); ctx.lineTo(W.len, 0);
      ctx.moveTo(W.len * 0.76, -4.4); ctx.lineTo(W.len, -4.4);
      ctx.moveTo(W.len * 0.76, 4.4); ctx.lineTo(W.len, 4.4);
      ctx.moveTo(W.len * 0.76, -4.4); ctx.lineTo(W.len * 0.76, 4.4);
      ctx.stroke();
    } else if (W.kind === "axe") {
      ctx.beginPath(); ctx.moveTo(W.len * 0.54, 0); ctx.lineTo(W.len * 0.8, 0); ctx.stroke();
      ctx.fillStyle = W.blade;
      ctx.beginPath();
      ctx.moveTo(W.len * 0.72, -1.4); ctx.lineTo(W.len, -7);
      ctx.lineTo(W.len + 2.6, 0); ctx.lineTo(W.len, 7); ctx.closePath(); ctx.fill();
    } else {
      ctx.beginPath(); ctx.moveTo(W.len * 0.54, 0); ctx.lineTo(W.len * 0.84, 0); ctx.stroke();
      ctx.fillStyle = W.blade;
      ctx.beginPath(); ctx.arc(W.len, 0, 4.6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "rgba(0,0,0,.25)";
      ctx.beginPath(); ctx.arc(W.len + 1.2, 1.2, 2.4, 0, Math.PI * 2); ctx.fill();
    }
    /* the light along the edge, and a dark one under it */
    ctx.strokeStyle = "rgba(0,0,0,.32)"; ctx.lineWidth = 0.7;
    ctx.beginPath(); ctx.moveTo(W.len * 0.56, 1.4); ctx.lineTo(W.len * 0.96, 1.4); ctx.stroke();
    ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.lineWidth = 0.8;
    ctx.beginPath(); ctx.moveTo(W.len * 0.58, -1.1); ctx.lineTo(W.len * 0.94, -1.1); ctx.stroke();
    ctx.restore();
  }

  function drawHeroShield(raise, colour, fall) {
    var x = 7.4 + raise * 6.5 - fall * 4, y = 7.0 - raise * 7 + fall * 5;
    var rx = 4.9 + raise * 1.7, ry = 6.9 + raise * 1.6;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(fall * 0.9);
    ctx.fillStyle = "#6b5637";
    ellipse(0, 0, rx, ry); ctx.fill();
    ctx.fillStyle = colour;                                 // painted field
    ctx.globalAlpha = 0.40;
    ellipse(0, 0, rx * 0.74, ry * 0.74); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = "rgba(0,0,0,.40)"; ctx.lineWidth = 0.5;
    ellipse(0, 0, rx, ry); ctx.stroke();
    ctx.strokeStyle = "#a98436"; ctx.lineWidth = 0.9;       // rim
    ellipse(0, 0, rx, ry); ctx.stroke();
    ctx.fillStyle = "#b9bfc8";                              // boss
    ellipse(0, 0, rx * 0.30, rx * 0.30); ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,.35)"; ctx.lineWidth = 0.7;
    ellipse(0, 0, rx * 0.30, rx * 0.30); ctx.stroke();
    ctx.fillStyle = "#8d7248";                              // studs
    for (var i = 0; i < 6; i++) {
      var a = i / 6 * Math.PI * 2 + 0.4;
      ellipse(Math.cos(a) * rx * 0.62, Math.sin(a) * ry * 0.62, 0.9, 0.9); ctx.fill();
    }
    ctx.restore();
  }

  /* ── the emperor's thumb, for the bouts the clock decides ──
     Built from overlapping primitives — a fist, three knuckles down one
     edge, a wrist, a thumb — and filled twice: once fat and dark, once at
     size in gold. That gives one clean silhouette with an outline and no
     interior seams, which is what makes the gesture read at a glance. A
     rounded rectangle with a stub on it does not look like a hand. */
  function thumbParts(g) {
    return [
      function () { g.beginPath(); rrect(g, -32, -44, 56, 50, 15); },   // fist
      function () { g.beginPath(); g.arc(-31, -32, 9.5, 0, TAU); },     // knuckles
      function () { g.beginPath(); g.arc(-31, -17, 9.5, 0, TAU); },
      function () { g.beginPath(); g.arc(-30, -2, 9, 0, TAU); },
      function () { g.beginPath(); rrect(g, 16, -40, 32, 32, 11); },    // wrist
      function () { g.beginPath(); rrect(g, -5, -4, 27, 50, 13.5); }    // thumb
    ];
  }

  function drawThumb(w, h) {
    var inK = key(CAM.t, [[VC.thumbIn - 0.55, 0], [VC.thumbIn, 1]]);
    if (inK <= 0.001) return;
    /* held out level while he decides, then turned */
    var turn = key(CAM.t, [[VC.thumbIn + 0.35, 0], [VC.thumbTurn, 1]]);
    var outK = key(CAM.t, [[VC.fallEnd - 0.2, 1], [VC.fallEnd + 0.5, 0]]);
    var alpha = inK * outK;
    if (alpha <= 0.001) return;

    var S = (h / 900) * 1.75;
    var cx = w * 0.5, cy = h * 0.30 - (1 - inK) * h * 0.10;
    var ink = "#2a1c0c";

    ctx.save();
    ctx.globalAlpha = alpha;

    var sg = ctx.createRadialGradient(cx, cy, 8, cx, cy, 165 * S);
    sg.addColorStop(0, "rgba(8,5,3,.60)");
    sg.addColorStop(1, "rgba(8,5,3,0)");
    ctx.fillStyle = sg;
    ctx.beginPath(); ctx.arc(cx, cy, 165 * S, 0, TAU); ctx.fill();

    ctx.translate(cx, cy);
    ctx.scale(S, S);
    ctx.rotate((1 - turn) * -Math.PI / 2);

    var parts = thumbParts(ctx);
    ctx.lineJoin = "round"; ctx.lineCap = "round";
    ctx.strokeStyle = ink; ctx.lineWidth = 7; ctx.fillStyle = ink;
    parts.forEach(function (part) { part(); ctx.fill(); ctx.stroke(); });

    ctx.fillStyle = "#e8c887";
    parts.forEach(function (part, i) { if (i === 5) return; part(); ctx.fill(); });
    ctx.fillStyle = "#f2dca6";
    parts[5](); ctx.fill();

    ctx.fillStyle = "#8f2b2b";                       // the cuff
    ctx.beginPath(); rrect(ctx, 30, -38, 18, 28, 8); ctx.fill();
    ctx.strokeStyle = ink; ctx.lineWidth = 2.4; ctx.stroke();

    ctx.strokeStyle = "rgba(42,28,12,.5)"; ctx.lineWidth = 2.2;
    [-24.5, -9.5].forEach(function (y) {             // the curled fingers
      ctx.beginPath(); ctx.moveTo(-38, y); ctx.lineTo(-10, y); ctx.stroke();
    });
    ctx.strokeStyle = ink; ctx.lineWidth = 2.6;      // thumb clear of the palm
    ctx.beginPath(); ctx.arc(-5, 2, 10, -0.35, 1.5); ctx.stroke();

    ctx.restore();
  }

  var CAM_ANCHOR = 0.66;

  /* Nothing in the backdrop moves, so it is built once when the camera cuts
     in rather than every frame. Blurring a full canvas per frame cost about
     two thirds of the budget; baked, it is one drawImage.

     The wall is drawn flat rather than sampled out of the stadium bitmap.
     Lifting a strip off the bitmap brought the ellipse with it, so the
     courses curved away into the sand at both ends and the whole thing read
     as a vault. From down on the sand looking across at the far side it is
     level: a podium wall with its gates, a coping, the banks of seating
     stacked above it, and the arcade along the top. */
  function camBuildBackdrop(w, h) {
    var c = document.createElement("canvas");
    c.width = Math.max(1, Math.floor(w * DPR));
    c.height = Math.max(1, Math.floor(h * DPR));
    var g = c.getContext("2d");
    g.setTransform(DPR, 0, 0, DPR, 0, 0);

    var horizon = h * 0.50;          // where the wall stands out of the sand
    var wallH   = h * 0.135;
    var wallTop = horizon - wallH;
    var rng = Sim.makeRng(4242);

    var sand = g.createLinearGradient(0, horizon, 0, h);
    sand.addColorStop(0, "#ab9471");
    sand.addColorStop(0.34, "#a08a66");
    sand.addColorStop(1, "#5d4e39");
    g.fillStyle = sand;
    g.fillRect(0, horizon - 2, w, h - horizon + 2);

    /* A packed stand at this distance is a mottled mass, not marks on a
       page. Tidy dark specks on pale stone with clean gaps between them
       blurred into rows of type, so each band starts as a dark crowd and the
       bodies are laid over it overlapping, in tones either side of that,
       with the stone showing only as the thin lip at the front of a step. */
    function tier(y0, y1, stone, rows) {
      g.fillStyle = stone;
      g.fillRect(0, y0, w, y1 - y0);
      var step = (y1 - y0) / rows;
      var TONES = ["#3a2d21", "#2a2018", "#4a3928", "#584734", "#1f1811",
                   "#665238", "#7d6849", "#332820"];
      for (var r = 0; r < rows; r++) {
        var ry = y0 + r * step;
        g.fillStyle = "#382c20";
        g.fillRect(0, ry + step * 0.16, w, step * 0.80);
        var pitch = 7 + rng() * 3;
        for (var px = -10; px < w + 10; px += pitch) {
          var pw = pitch * (1.5 + rng() * 1.1);
          var ph = step * (0.62 + rng() * 0.34);
          var py = ry + step * 0.98 - ph + (rng() - 0.5) * step * 0.16;
          g.fillStyle = TONES[(rng() * TONES.length) | 0];
          g.fillRect(px + (rng() - 0.5) * 3, py, pw, ph);
          if (rng() < 0.34) {                       // a head catching the light
            g.fillStyle = rng() < 0.5 ? "#9a8464" : "#867053";
            g.fillRect(px + pw * 0.24, py, pw * 0.5, ph * 0.32);
          }
        }
        g.fillStyle = "rgba(226,208,172,.16)";      // the lit lip of the step
        g.fillRect(0, ry + step - 2, w, 2);
        g.fillStyle = "rgba(30,22,14,.20)";
        g.fillRect(0, ry + step, w, 1.5);
      }
    }
    var t1t = wallTop - h * 0.135, t2t = t1t - h * 0.155;
    tier(t1t, wallTop, "#93805c", 3);
    g.fillStyle = "#463a29";                        // dividing wall
    g.fillRect(0, t1t - h * 0.022, w, h * 0.022);
    g.fillStyle = "rgba(255,244,214,.22)";
    g.fillRect(0, t1t - h * 0.022, w, 2);
    tier(t2t, t1t - h * 0.022, "#877554", 3);

    /* the arcade along the top */
    var arcB = t2t, arcT = Math.max(0, t2t - h * 0.10);
    g.fillStyle = "#6a5739";
    g.fillRect(0, arcT, w, arcB - arcT);
    var aw = w / 14;
    for (var a = 0; a < 15; a++) {
      var ax2 = a * aw + aw * 0.22, awd = aw * 0.56, ah2 = (arcB - arcT) * 0.72;
      g.fillStyle = "#1c1509";
      g.beginPath();
      g.moveTo(ax2, arcB - 4);
      g.lineTo(ax2, arcB - 4 - ah2 * 0.55);
      g.quadraticCurveTo(ax2 + awd / 2, arcB - 4 - ah2 * 1.12, ax2 + awd, arcB - 4 - ah2 * 0.55);
      g.lineTo(ax2 + awd, arcB - 4);
      g.closePath(); g.fill();
    }
    g.fillStyle = "#241d15";
    g.fillRect(0, 0, w, arcT + 2);
    g.fillStyle = "rgba(226,205,166,.30)";
    g.fillRect(0, arcT, w, 3);

    /* the podium wall, with its gates */
    var wg = g.createLinearGradient(0, wallTop, 0, horizon);
    wg.addColorStop(0, "#a48d66");
    wg.addColorStop(0.55, "#8b7654");
    wg.addColorStop(1, "#65563d");
    g.fillStyle = wg;
    g.fillRect(0, wallTop, w, wallH);

    var courses = 4, ch = wallH / courses;
    g.strokeStyle = "rgba(64,46,26,.32)"; g.lineWidth = 1.6;
    for (var cc = 1; cc < courses; cc++) {
      g.beginPath(); g.moveTo(0, wallTop + cc * ch); g.lineTo(w, wallTop + cc * ch); g.stroke();
    }
    var bw = w / 22;
    for (var row = 0; row < courses; row++) {
      var off = (row % 2) * bw * 0.5;
      for (var bx = off; bx < w; bx += bw) {
        g.beginPath();
        g.moveTo(bx, wallTop + row * ch);
        g.lineTo(bx, wallTop + (row + 1) * ch);
        g.stroke();
      }
    }
    var gw = w / 5;
    for (var gi = 0; gi < 5; gi++) {
      var gx = gi * gw + gw * 0.34, gwd = gw * 0.32, gh = wallH * 0.66;
      g.fillStyle = "#150f09";
      g.beginPath();
      g.moveTo(gx, horizon);
      g.lineTo(gx, horizon - gh * 0.58);
      g.quadraticCurveTo(gx + gwd / 2, horizon - gh * 1.16, gx + gwd, horizon - gh * 0.58);
      g.lineTo(gx + gwd, horizon);
      g.closePath(); g.fill();
      g.strokeStyle = "rgba(226,205,166,.34)"; g.lineWidth = 2; g.stroke();
    }
    g.fillStyle = "#c2ab84";                        // coping along the top
    g.fillRect(0, wallTop - 4, w, 7);
    g.fillStyle = "rgba(40,28,14,.5)";
    g.fillRect(0, wallTop + 3, w, 2);

    var fs = g.createLinearGradient(0, horizon - 3, 0, horizon + h * 0.10);
    fs.addColorStop(0, "rgba(26,17,8,.62)");
    fs.addColorStop(1, "rgba(26,17,8,0)");
    g.fillStyle = fs;
    g.fillRect(0, horizon - 3, w, h * 0.11);

    /* throw the whole thing out of focus and drop it back */
    var blur = document.createElement("canvas");
    blur.width = c.width; blur.height = c.height;
    var bg2 = blur.getContext("2d");
    bg2.setTransform(DPR, 0, 0, DPR, 0, 0);
    try { bg2.filter = "blur(5px)"; } catch (e) { }
    bg2.drawImage(c, 0, 0, w, h);
    try { bg2.filter = "none"; } catch (e) { }

    var out = document.createElement("canvas");
    out.width = c.width; out.height = c.height;
    var o = out.getContext("2d");
    o.setTransform(DPR, 0, 0, DPR, 0, 0);
    o.drawImage(blur, 0, 0, w, h);

    var dg = o.createLinearGradient(0, 0, 0, h * 0.64);
    dg.addColorStop(0, "rgba(11,8,5,.72)");
    dg.addColorStop(0.55, "rgba(11,8,5,.46)");
    dg.addColorStop(horizon / (h * 0.64), "rgba(11,8,5,.40)");
    dg.addColorStop(1, "rgba(11,8,5,0)");
    o.fillStyle = dg;
    o.fillRect(0, 0, w, h * 0.64);

    var ay = h * CAM_ANCHOR;
    var kg = o.createRadialGradient(w / 2, ay - h * 0.03, 10, w / 2, ay, Math.min(w, h) * 0.46);
    kg.addColorStop(0, "rgba(255,228,182,.20)");
    kg.addColorStop(0.5, "rgba(255,216,164,.07)");
    kg.addColorStop(1, "rgba(255,228,182,0)");
    o.fillStyle = kg;
    o.fillRect(0, 0, w, h);

    CAM.back = out;

    var v = document.createElement("canvas");
    v.width = c.width; v.height = c.height;
    var vg2 = v.getContext("2d");
    vg2.setTransform(DPR, 0, 0, DPR, 0, 0);
    var vgr = vg2.createRadialGradient(w / 2, h * 0.52, Math.min(w, h) * 0.30,
                                       w / 2, h * 0.52, Math.max(w, h) * 0.74);
    vgr.addColorStop(0, "rgba(0,0,0,0)");
    vgr.addColorStop(1, "rgba(0,0,0,.58)");
    vg2.fillStyle = vgr;
    vg2.fillRect(0, 0, w, h);
    CAM.vig = v;
  }

  function camDraw() {
    var w = cv.width / DPR, h = cv.height / DPR;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, w, h);

    var view = camView(w, h);
    var fall = camFallK();
    var loserIsA = CAM.loser === CAM.ids[0];
    var lo = loserIsA ? CAM.a : CAM.b;
    var vi = loserIsA ? CAM.b : CAM.a;
    var loF = state.sim.fighters[CAM.loser];
    var viF = state.sim.fighters[CAM.victor];
    lo.name = loF.name; vi.name = viF.name;

    if (!CAM.back || CAM.backW !== w || CAM.backH !== h) {
      camBuildBackdrop(w, h);
      CAM.backW = w; CAM.backH = h;
    }
    ctx.drawImage(CAM.back, 0, 0, w, h);

    var ax = w / 2 + view.sx, ay = h * CAM_ANCHOR + view.sy;

    ctx.save();
    ctx.translate(ax, ay);
    ctx.scale(view.z, view.z);
    ctx.rotate(CAM.roll);
    ctx.translate(-view.fx, -view.fy);

    /* what the bout left on the sand */
    ctx.save();
    state.blood.forEach(function (b) {
      ctx.globalAlpha = b.a * 0.4;
      ctx.fillStyle = b.c || "#6d1512";
      ellipse(b.x, b.y, b.r, b.r * 0.52); ctx.fill();
    });
    ctx.restore();
    state.corpses.forEach(function (c) {
      ctx.save();
      ctx.translate(c.x, c.y + 4); ctx.rotate(c.rot);
      ctx.globalAlpha = 0.42;
      ctx.fillStyle = "#3a2c1d"; ellipse(0, 4, 15, 6); ctx.fill();
      ctx.globalAlpha = 0.6;
      ctx.fillStyle = c.c; box(-11, -3, 22, 8, 4); ctx.fill();
      ctx.restore();
    });

    /* whoever is going down goes behind whoever is still up */
    var order = (fall > 0.08 || lo.y <= vi.y)
      ? [[lo, loF, fall, true], [vi, viF, 0, false]]
      : [[vi, viF, 0, false], [lo, loF, fall, true]];
    order.forEach(function (o) {
      drawHero(o[0], o[1].color, o[1].weapon, o[2], o[3] && fall > 0.85);
    });

    drawParticles(CAM.mode === "kill" && CAM.t < KC.contact ? 0.004 : 0.010);
    ctx.restore();

    /* dust hanging in the light */
    ctx.fillStyle = "rgba(255,234,200,.9)";
    for (var dm = 0; dm < 70; dm++) {
      var dx = ((dm * 149) % 100) / 100 * w;
      var dy = h * 0.30 + (((dm * 71) % 100) / 100) * h * 0.62
             - ((CAM.t * (7 + (dm % 5) * 4)) % (h * 0.6));
      if (dy < h * 0.26) dy += h * 0.62;
      ctx.globalAlpha = 0.05 + 0.13 * (0.5 + 0.5 * Math.sin(CAM.t * 1.6 + dm));
      ctx.fillRect(dx + Math.sin(CAM.t * 0.7 + dm) * 6, dy, 1.6, 1.6);
    }
    ctx.globalAlpha = 1;

    /* ── the frame around it ── */
    if (CAM.flash > 0.01) {
      ctx.fillStyle = "rgba(255,248,232," + (CAM.flash * 0.72) + ")";
      ctx.fillRect(0, 0, w, h);
    }
    if (CAM.mode === "verdict") drawThumb(w, h);

    var bar = key(CAM.t, [[0, 0], [KC.cutIn, 1]]) * h * 0.105;
    ctx.fillStyle = "#080705";
    ctx.fillRect(0, 0, w, bar);
    ctx.fillRect(0, h - bar, w, bar);

    if (CAM.vig) ctx.drawImage(CAM.vig, 0, 0, w, h);

    camTitles(w, h, bar, viF, loF);
  }

  function camTitles(w, h, bar, viF, loF) {
    var eyebrow = CAM.mode === "kill" ? "THE KILLING BLOW" : "THE CLOCK RUNS OUT";
    var a1 = key(CAM.t, [[0.18, 0], [0.6, 1], [1.7, 1], [2.2, 0]]);
    if (a1 > 0.01) {
      ctx.save();
      ctx.globalAlpha = a1;
      ctx.textAlign = "center";
      ctx.fillStyle = "#d9a441";
      ctx.font = "700 " + Math.max(12, Math.round(w * 0.0135)) + "px Cinzel, Georgia, serif";
      tracked(ctx, eyebrow, w / 2, bar + h * 0.085, Math.max(3, w * 0.0042));
      ctx.globalAlpha = a1 * 0.85;
      ctx.fillStyle = "#a1968a";
      ctx.font = "600 " + Math.max(10, Math.round(w * 0.0098)) + "px Inter, system-ui, sans-serif";
      ctx.fillText(loF.name + "  falls to  " + viF.name, w / 2, bar + h * 0.125);
      ctx.restore();
    }

    var cardAt = CAM.mode === "kill" ? KC.fallEnd : VC.fallEnd + 0.25;
    var a2 = key(CAM.t, [[cardAt, 0], [cardAt + 0.45, 1]]);
    if (a2 > 0.01) {
      ctx.save();
      /* a scrim under the card, or the name sits in the fallen man's ribs */
      var sc = ctx.createLinearGradient(0, h - bar - h * 0.34, 0, h - bar);
      sc.addColorStop(0, "rgba(8,6,4,0)");
      sc.addColorStop(1, "rgba(8,6,4,.82)");
      ctx.globalAlpha = a2;
      ctx.fillStyle = sc;
      ctx.fillRect(0, h - bar - h * 0.34, w, h * 0.34);
      ctx.textAlign = "center";
      ctx.fillStyle = "#a1968a";
      ctx.font = "600 " + Math.max(10, Math.round(w * 0.0095)) + "px Inter, system-ui, sans-serif";
      tracked(ctx, "THE SANDS ARE STILL", w / 2, h - bar - h * 0.135, Math.max(3, w * 0.0038));
      ctx.fillStyle = "#f0cd7d";
      ctx.font = "700 " + Math.max(24, Math.round(w * 0.034)) + "px Cinzel, Georgia, serif";
      ctx.fillText(viF.name, w / 2, h - bar - h * 0.082);
      ctx.fillStyle = "#a1968a";
      ctx.font = "400 " + Math.max(11, Math.round(w * 0.011)) + "px Inter, system-ui, sans-serif";
      ctx.fillText("takes the first overall pick", w / 2, h - bar - h * 0.048);
      ctx.restore();
    }

    var a3 = key(CAM.t, [[0.9, 0], [1.4, 0.55], [KC.total - 0.6, 0.55], [KC.total, 0]]);
    if (a3 > 0.01) {
      ctx.save();
      ctx.globalAlpha = a3;
      ctx.textAlign = "right";
      ctx.fillStyle = "#8d8377";
      ctx.font = "400 11px Inter, system-ui, sans-serif";
      ctx.fillText("click to skip", w - 18, h - bar - 14);
      ctx.restore();
    }
  }

  /* ══════════════ main loop ══════════════
     The simulation advances in fixed slices, never in raw frame deltas. A
     seed is only worth anything if it reproduces the same battle, and it
     would not if a slow frame on someone's laptop fed the sim a different
     dt than a smooth frame did. Drawing runs at whatever rate the display
     gives us; only the fight is locked to the clock below. */
  var FIXED = 1 / 120;
  var MAX_STEPS = 40;

  /* The stands get a line in the HUD, because a crowd you can hear turning
     on the fight should be readable at a glance too. */
  var moodWas = "";
  function showCrowdMood() {
    var m = Stadium.mood(), hy = Stadium.hype(), txt, col;
    if (m > 0.34)       { txt = "the crowd is roaring";  col = "#f0cd7d"; }
    else if (m > 0.10)  { txt = "the crowd is cheering"; col = "#d9a441"; }
    else if (m < -0.34) { txt = "the crowd is booing";   col = "#c0564f"; }
    else if (m < -0.10) { txt = "the crowd is restless"; col = "#9a7d6a"; }
    else                { txt = hy > 0.3 ? "the crowd is up" : "the crowd is watching";
                          col = "#a1968a"; }
    if (txt === moodWas) return;
    moodWas = txt;
    var el = $("crowd-mood");
    if (el) { el.textContent = txt; el.style.color = col; }
  }

  function loop(now) {
    var dt = Math.min(0.25, (now - state.last) / 1000);
    state.last = now;
    var sim = state.sim;
    soundBudget = 4;

    if (CAM.playing) {
      camUpdate(dt);
      camDraw();
      if (CAM.t >= KC.total) { camEnd(); return; }
      state.raf = requestAnimationFrame(loop);
      return;
    }

    if (!sim.over) {
      state.acc += dt;
      var steps = 0;
      while (state.acc >= FIXED && !sim.over && steps < MAX_STEPS) {
        sim.step(FIXED);
        camRecord(sim);
        state.acc -= FIXED;
        steps++;
      }
      if (steps >= MAX_STEPS) state.acc = 0;
    }
    drainEvents();

    var w = cv.width / DPR, h = cv.height / DPR;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (state.shakes > 0) {
      state.shakes = Math.max(0, state.shakes - dt * 3.2);
      ctx.translate((Math.random() - 0.5) * 9 * state.shakes,
                    (Math.random() - 0.5) * 9 * state.shakes);
    }

    drawArena(sim, w, h, dt);

    ctx.save();
    ctx.translate(w / 2, centerY(h));
    sim.aliveList()
      .slice().sort(function (a, b) { return a.y - b.y; })
      .forEach(drawFighter);
    drawParticles(dt);
    drawFloats(dt);
    ctx.restore();

    var left = Math.max(0, sim.duration - sim.t);
    $("clock").textContent = Math.floor(left / 60) + ":" +
      String(Math.floor(left % 60)).padStart(2, "0");
    showCrowdMood();

    if (sim.over) {
      /* a beat for the body to settle before the camera moves in */
      CAM.pending += dt;
      if (CAM.pending < 0.85) { state.raf = requestAnimationFrame(loop); return; }
      if (!CAM.done && camBegin(sim)) { state.raf = requestAnimationFrame(loop); return; }
      setTimeout(showResult, 700);
      return;
    }
    state.raf = requestAnimationFrame(loop);
  }

  /* ══════════════ result ══════════════ */
  function showResult() {
    Stadium.bed(false);
    var sim = state.sim;
    var order = sim.draftOrder();
    $("champion").textContent = order[0].name;
    var list = $("final-list");
    list.innerHTML = "";
    order.forEach(function (o) {
      var f = sim.fighters[o.id];
      var li = document.createElement("li");
      if (o.rank === 1) li.className = "champ";
      li.innerHTML = '<span class="pick">' + o.rank + '.</span>' +
        '<span class="pip" style="background:' + f.color + '"></span>' +
        '<span class="who"></span>' +
        '<span class="pick">' + o.kills + (o.kills === 1 ? " kill" : " kills") + '</span>';
      li.querySelector(".who").textContent = o.name;
      list.appendChild(li);
    });
    $("result-seed").textContent = "Seed " + state.seedText + " · " + state.duration +
      "-second bout · re-run with this seed to reproduce it exactly.";
    $("share-out").classList.add("hidden");
    $("share-img").removeAttribute("src");
    $("arena").classList.add("hidden");
    $("result").classList.remove("hidden");
  }

  /* ══════════════ shareable scoreboard ══════════════
     Drawn on its own canvas at poster resolution rather than screenshotting
     the page, so it survives being forwarded around a league group chat. */

  function rrect(c, x, y, w, h, r) {
    c.beginPath();
    if (c.roundRect) { c.roundRect(x, y, w, h, r); return; }
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  /* Canvas letter-spacing is not everywhere yet, and the tracked small caps
     are half the look, so space it by hand. */
  function tracked(c, text, cx, y, spacing) {
    var chars = String(text).split("");
    var total = 0, i;
    for (i = 0; i < chars.length; i++) total += c.measureText(chars[i]).width + spacing;
    total -= spacing;
    var x = cx - total / 2;
    var prev = c.textAlign;
    c.textAlign = "left";
    for (i = 0; i < chars.length; i++) {
      c.fillText(chars[i], x, y);
      x += c.measureText(chars[i]).width + spacing;
    }
    c.textAlign = prev;
  }

  function fitFont(c, text, weight, family, start, maxW) {
    var size = start;
    do {
      c.font = weight + " " + size + "px " + family;
      if (c.measureText(text).width <= maxW) break;
      size -= 2;
    } while (size > 20);
    return size;
  }

  var DISPLAY = '"Cinzel", Georgia, serif';
  var BODY = '"Inter", system-ui, -apple-system, sans-serif';

  function buildShareCard() {
    var sim = state.sim;
    var order = sim.draftOrder();
    var n = order.length;

    var W = 1080;
    var rowH = n <= 12 ? 62 : n <= 16 ? 52 : 44;
    var headTop = 356, footH = 132, pad = 92;
    var H = headTop + n * rowH + (n - 1) * 6 + footH;

    var c = document.createElement("canvas");
    c.width = W; c.height = H;
    var g = c.getContext("2d");

    /* backdrop */
    g.fillStyle = "#12100e";
    g.fillRect(0, 0, W, H);
    var glow = g.createRadialGradient(W / 2, 40, 20, W / 2, 40, 760);
    glow.addColorStop(0, "rgba(217,164,65,.20)");
    glow.addColorStop(1, "rgba(217,164,65,0)");
    g.fillStyle = glow; g.fillRect(0, 0, W, H);

    g.strokeStyle = "rgba(217,164,65,.30)"; g.lineWidth = 2;
    rrect(g, 22, 22, W - 44, H - 44, 20); g.stroke();
    g.strokeStyle = "rgba(217,164,65,.14)"; g.lineWidth = 1;
    rrect(g, 34, 34, W - 68, H - 68, 14); g.stroke();

    /* the little gladius from the favicon */
    g.save();
    g.translate(W / 2, 92);
    g.fillStyle = "#d9a441";
    g.beginPath();
    g.moveTo(0, -26); g.lineTo(11, 8); g.lineTo(0, 16); g.lineTo(-11, 8);
    g.closePath(); g.fill();
    g.fillRect(-4, 12, 8, 42);
    g.fillRect(-20, 22, 40, 8);
    g.restore();

    g.textAlign = "center";
    g.fillStyle = "#d9a441";
    g.font = "700 27px " + DISPLAY;
    tracked(g, "FANTASY COLOSSEUM", W / 2, 178, 7);

    g.fillStyle = "#a1968a";
    g.font = "600 16px " + BODY;
    tracked(g, "THE SANDS ARE STILL", W / 2, 218, 5);

    var champ = order[0];
    var size = fitFont(g, champ.name, "700", DISPLAY, 82, W - 260);
    g.fillStyle = "#f0cd7d";
    g.font = "700 " + size + "px " + DISPLAY;
    g.fillText(champ.name, W / 2, 292);

    g.fillStyle = "#a1968a";
    g.font = "400 21px " + BODY;
    g.fillText("takes the first overall pick", W / 2, 326);

    /* the order */
    var rowW = W - pad * 2;
    var y = headTop;
    order.forEach(function (o) {
      var f = sim.fighters[o.id];
      var champRow = o.rank === 1;

      if (champRow) {
        var lg = g.createLinearGradient(pad, 0, pad + rowW, 0);
        lg.addColorStop(0, "rgba(217,164,65,.26)");
        lg.addColorStop(1, "rgba(217,164,65,.05)");
        g.fillStyle = lg;
        rrect(g, pad, y, rowW, rowH, 12); g.fill();
        g.strokeStyle = "#d9a441"; g.lineWidth = 1.5;
        rrect(g, pad, y, rowW, rowH, 12); g.stroke();
      } else {
        g.fillStyle = "rgba(255,255,255,.035)";
        rrect(g, pad, y, rowW, rowH, 12); g.fill();
      }

      var mid = y + rowH / 2;
      g.textBaseline = "middle";

      g.textAlign = "right";
      g.fillStyle = champRow ? "#e8c887" : "#8d8377";
      g.font = "600 " + (rowH > 50 ? 22 : 19) + "px " + BODY;
      g.fillText(o.rank + ".", pad + 62, mid);

      g.fillStyle = f.color;
      rrect(g, pad + 82, mid - 7, 14, 14, 4); g.fill();

      g.textAlign = "left";
      g.fillStyle = champRow ? "#f5e2b6" : "#efe7da";
      g.font = "600 " + (rowH > 50 ? 27 : 22) + "px " + BODY;
      g.fillText(o.name, pad + 112, mid);

      g.textAlign = "right";
      g.fillStyle = "#8d8377";
      g.font = "400 " + (rowH > 50 ? 19 : 17) + "px " + BODY;
      g.fillText(o.kills + (o.kills === 1 ? " kill" : " kills"), pad + rowW - 22, mid);

      g.textBaseline = "alphabetic";
      y += rowH + 6;
    });

    /* footer */
    var fy = H - footH + 46;
    g.textAlign = "center";
    g.strokeStyle = "rgba(217,164,65,.18)"; g.lineWidth = 1;
    g.beginPath(); g.moveTo(pad, fy - 34); g.lineTo(W - pad, fy - 34); g.stroke();

    var when = new Date().toLocaleDateString(undefined,
      { year: "numeric", month: "long", day: "numeric" });
    g.fillStyle = "#a1968a";
    g.font = "400 19px " + BODY;
    g.fillText("Seed " + state.seedText + "  ·  " + state.duration +
      "-second bout  ·  " + when, W / 2, fy);
    g.fillStyle = "#7d7368";
    g.font = "400 17px " + BODY;
    g.fillText("fantasycolosseum.github.io", W / 2, fy + 30);

    return c;
  }

  function shareScoreboard() {
    var btn = $("share");
    var label = btn.textContent;
    btn.disabled = true;
    btn.textContent = "Drawing it up";

    var ready = (document.fonts && document.fonts.load)
      ? Promise.all([
          document.fonts.load('700 82px "Cinzel"'),
          document.fonts.load('600 27px "Inter"'),
          document.fonts.load('400 19px "Inter"')
        ]).catch(function () { })
      : Promise.resolve();

    ready.then(function () {
      var canvas = buildShareCard();
      var name = "fantasy-colosseum-draft-" +
        String(state.seedText).replace(/[^a-z0-9]/gi, "") + ".png";

      $("share-img").src = canvas.toDataURL("image/png");
      $("share-out").classList.remove("hidden");

      canvas.toBlob(function (blob) {
        if (!blob) { done("Could not draw it"); return; }
        var file = null;
        try { file = new File([blob], name, { type: "image/png" }); } catch (e) { }

        if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
          navigator.share({ files: [file], title: "Fantasy Colosseum draft order" })
            .then(function () { done(label); })
            .catch(function () { download(blob, name); done("Saved"); });
          return;
        }
        download(blob, name);
        done("Saved");
      }, "image/png");
    });

    function download(blob, name) {
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    }
    function done(txt) {
      btn.disabled = false;
      btn.textContent = txt;
      if (txt !== label) setTimeout(function () { btn.textContent = label; }, 2200);
    }
  }

  function copyOrder() {
    var order = state.sim.draftOrder();
    var txt = "Fantasy Colosseum draft order\n" +
      "seed " + state.seedText + " · " + state.duration + "s\n\n" +
      order.map(function (o) { return o.rank + ". " + o.name; }).join("\n");
    navigator.clipboard.writeText(txt).then(function () {
      var b = $("copy"); var old = b.textContent;
      b.textContent = "Copied";
      setTimeout(function () { b.textContent = old; }, 1400);
    });
  }

  /* ══════════════ wiring ══════════════ */
  function init() {
    setCount(12);

    $("add-mgr").addEventListener("click", function () { setCount(state.names.length + 1); });
    $("remove-mgr").addEventListener("click", function () { setCount(state.names.length - 1); });

    Array.prototype.forEach.call($("duration").children, function (b) {
      b.addEventListener("click", function () {
        Array.prototype.forEach.call($("duration").children, function (o) {
          o.classList.remove("on"); o.setAttribute("aria-checked", "false");
        });
        b.classList.add("on"); b.setAttribute("aria-checked", "true");
        state.duration = +b.dataset.v;
      });
    });

    $("begin").addEventListener("click", begin);
    $("rematch").addEventListener("click", function () {
      $("seed").value = "";
      begin();
    });
    $("back").addEventListener("click", function () {
      cancelAnimationFrame(state.raf);
      Stadium.bed(false);
      $("result").classList.add("hidden");
      $("arena").classList.add("hidden");
      $("setup").classList.remove("hidden");
      renderManagers();
    });
    $("bail").addEventListener("click", function () {
      cancelAnimationFrame(state.raf);
      Stadium.bed(false);
      $("arena").classList.add("hidden");
      $("setup").classList.remove("hidden");
    });
    $("copy").addEventListener("click", copyOrder);
    $("share").addEventListener("click", shareScoreboard);
    $("mute").addEventListener("click", function () {
      state.muted = !state.muted;
      if (!state.muted) Stadium.bed(true);
      $("mute").textContent = state.muted ? "♪̸" : "♪";
      $("mute").style.color = state.muted ? "var(--muted)" : "";
    });

    window.addEventListener("resize", function () {
      if (!$("arena").classList.contains("hidden") && cv) fitCanvas();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
