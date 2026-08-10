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
    state.seedText = seed || (Math.random().toString(36).slice(2, 8).toUpperCase());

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

    $("hud-seed").textContent = "seed " + state.seedText;
    buildBoard();
    announce("Let them fight");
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

  function bloodStain(x, y, r) {
    state.blood.push({
      x: x + (Math.random() - 0.5) * 10,
      y: y + (Math.random() - 0.5) * 6,
      r: r * (0.7 + Math.random() * 0.7),
      a: 0.30 + Math.random() * 0.22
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
        if (budgeted()) {
          blip(big ? 66 : 96, big ? 0.24 : 0.13, "sawtooth", big ? 0.09 : 0.055, big ? 40 : 60);
          noise(big ? 0.16 : 0.08, big ? 0.06 : 0.035, 0);
        }

      } else if (e.type === "block") {
        spark(e.x, e.y, "#ffe9b0", 9, 1, 190, 0.34);
        spark(e.x, e.y, "#fff6d8", 4, 0.6, 120, 0.22);
        state.shakes = Math.min(1.3, state.shakes + 0.12);
        if (budgeted()) {
          blip(1180, 0.09, "square", 0.028, 620);
          noise(0.05, 0.02, 2600);
        }

      } else if (e.type === "parry") {
        spark(e.x, e.y, "#fff2c9", 14, 1.15, 240, 0.42);
        state.shakes = Math.min(1.3, state.shakes + 0.18);
        if (budgeted()) {
          blip(1720, 0.16, "triangle", 0.035, 900);
          blip(2350, 0.1, "triangle", 0.02);
        }

      } else if (e.type === "miss") {
        if (budgeted()) noise(0.07, 0.012, 1800);

      } else if (e.type === "death") {
        f = sim.fighters[e.id];
        bloodSpray(f.x, f.y, (Math.random() - 0.5), (Math.random() - 0.5), 34);
        bloodStain(f.x, f.y + 7, 15);
        bloodStain(f.x, f.y + 9, 11);
        state.corpses.push({ x: f.x, y: f.y, c: f.color, rot: (Math.random() - 0.5) * 0.9 });
        state.shakes = Math.min(1.4, state.shakes + 0.9);
        fillSlot(e.rank, f, false);
        announce(f.name + " falls. Pick " + e.rank, "#e0857f");
        blip(88, 0.4, "sawtooth", 0.075, 44);
        noise(0.3, 0.05, 0);
        $("alive-n").textContent = sim.aliveList().length;

      } else if (e.type === "victory") {
        var w = sim.fighters[e.id];
        fillSlot(1, w, true);
        announce(w.name + " stands alone", "#f0cd7d");
        blip(523, 0.6, "triangle", 0.08);
        setTimeout(function () { blip(784, 0.7, "triangle", 0.07); }, 180);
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

  function drawArena(sim, w, h) {
    var R = sim.arenaR;
    ctx.save();
    ctx.translate(w / 2, h / 2);

    /* stone tiers */
    for (var k = 4; k >= 1; k--) {
      ellipse(0, 0, R * (1 + k * 0.085), R * (1 + k * 0.085) * 0.82);
      ctx.fillStyle = k % 2 ? "#221c16" : "#2a231a";
      ctx.fill();
    }
    /* crowd flecks */
    ctx.save();
    ctx.globalAlpha = 0.5;
    var rng = Sim.makeRng(1337);
    for (var i = 0; i < 420; i++) {
      var a = rng() * Math.PI * 2;
      var rr = R * (1.06 + rng() * 0.3);
      ctx.fillStyle = ["#4a3a2a", "#5c4632", "#3d3128", "#6b5238"][i % 4];
      ctx.fillRect(Math.cos(a) * rr, Math.sin(a) * rr * 0.82, 2.4, 2.4);
    }
    ctx.restore();

    /* sand */
    var g = ctx.createRadialGradient(0, -R * 0.2, R * 0.1, 0, 0, R);
    g.addColorStop(0, "#cbb489");
    g.addColorStop(0.72, "#b89e73");
    g.addColorStop(1, "#8f7a58");
    ellipse(0, 0, R, R * 0.82);
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = "#6d5c42"; ctx.stroke();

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
      ctx.fillStyle = "#6d1512";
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
        if (p.wet && Math.random() < 0.5) bloodStain(p.x, p.y, 2.4);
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

  /* ══════════════ main loop ══════════════
     The simulation advances in fixed slices, never in raw frame deltas. A
     seed is only worth anything if it reproduces the same battle, and it
     would not if a slow frame on someone's laptop fed the sim a different
     dt than a smooth frame did. Drawing runs at whatever rate the display
     gives us; only the fight is locked to the clock below. */
  var FIXED = 1 / 120;
  var MAX_STEPS = 40;

  function loop(now) {
    var dt = Math.min(0.25, (now - state.last) / 1000);
    state.last = now;
    var sim = state.sim;
    soundBudget = 4;

    if (!sim.over) {
      state.acc += dt;
      var steps = 0;
      while (state.acc >= FIXED && !sim.over && steps < MAX_STEPS) {
        sim.step(FIXED);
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

    drawArena(sim, w, h);

    ctx.save();
    ctx.translate(w / 2, h / 2);
    sim.aliveList()
      .slice().sort(function (a, b) { return a.y - b.y; })
      .forEach(drawFighter);
    drawParticles(dt);
    drawFloats(dt);
    ctx.restore();

    var left = Math.max(0, sim.duration - sim.t);
    $("clock").textContent = Math.floor(left / 60) + ":" +
      String(Math.floor(left % 60)).padStart(2, "0");

    if (sim.over) {
      setTimeout(showResult, 1600);
      return;
    }
    state.raf = requestAnimationFrame(loop);
  }

  /* ══════════════ result ══════════════ */
  function showResult() {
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
      $("result").classList.add("hidden");
      $("arena").classList.add("hidden");
      $("setup").classList.remove("hidden");
      renderManagers();
    });
    $("bail").addEventListener("click", function () {
      cancelAnimationFrame(state.raf);
      $("arena").classList.add("hidden");
      $("setup").classList.remove("hidden");
    });
    $("copy").addEventListener("click", copyOrder);
    $("share").addEventListener("click", shareScoreboard);
    $("mute").addEventListener("click", function () {
      state.muted = !state.muted;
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
