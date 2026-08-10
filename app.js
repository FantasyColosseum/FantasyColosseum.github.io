/* ══════════════════════════════════════════════════════════════════════════
   FANTASY COLOSSEUM — UI and renderer.
   The simulation itself lives in engine.js and knows nothing about drawing.
   ══════════════════════════════════════════════════════════════════════ */
(function () {
  "use strict";

  var Sim = window.Colosseum;
  var $ = function (id) { return document.getElementById(id); };

  var ROMANS = ["Maximus", "Crixus", "Spartacus", "Flamma", "Priscus", "Verus", "Tetraites",
    "Commodus", "Hermes", "Carpophorus", "Gannicus", "Oenomaus", "Rufus", "Marcus",
    "Draba", "Varro", "Ashur", "Barca", "Duro", "Agron"];

  var state = {
    names: [], duration: 60, sim: null, raf: 0, last: 0,
    muted: false, particles: [], corpses: [], shakes: 0, seedText: ""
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
  var actx = null;
  function blip(freq, dur, type, gain) {
    if (state.muted) return;
    try {
      if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
      var o = actx.createOscillator(), g = actx.createGain();
      o.type = type || "square";
      o.frequency.value = freq;
      g.gain.setValueAtTime(gain == null ? 0.05 : gain, actx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + dur);
      o.connect(g); g.connect(actx.destination);
      o.start(); o.stop(actx.currentTime + dur);
    } catch (e) { /* audio is a nicety */ }
  }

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

    var R = Math.min(cv.width, cv.height) / DPR * 0.40;
    state.sim = new Sim({
      names: names, duration: state.duration, seed: state.seedText,
      arenaR: R, cx: 0, cy: 0
    });
    state.particles = []; state.corpses = []; state.shakes = 0;
    state.lastEvent = 0;

    $("hud-seed").textContent = "seed " + state.seedText;
    buildBoard();
    announce("Let them fight");
    blip(180, 0.5, "sawtooth", 0.07);

    state.last = performance.now();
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
        '<span class="who">—</span>';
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

  function drainEvents() {
    var sim = state.sim;
    for (var i = state.lastEvent; i < sim.events.length; i++) {
      var e = sim.events[i];
      if (e.type === "hit") {
        spark(e.x, e.y, "#b8302a", 6);
        if (Math.random() < 0.4) blip(120 + Math.random() * 90, 0.05, "square", 0.03);
      } else if (e.type === "parry") {
        spark(e.x, e.y, "#e9d9a8", 3);
        if (Math.random() < 0.3) blip(700 + Math.random() * 500, 0.04, "triangle", 0.02);
      } else if (e.type === "death") {
        var f = sim.fighters[e.id];
        state.corpses.push({ x: f.x, y: f.y, c: f.color, a: 1 });
        spark(f.x, f.y, "#8f2420", 22);
        state.shakes = 1;
        fillSlot(e.rank, f, false);
        announce(f.name + " falls — pick " + e.rank, "#e0857f");
        blip(90, 0.35, "sawtooth", 0.07);
        $("alive-n").textContent = sim.aliveList().length;
      } else if (e.type === "victory") {
        var w = sim.fighters[e.id];
        fillSlot(1, w, true);
        announce(w.name + " stands alone", "#f0cd7d");
        blip(520, 0.6, "triangle", 0.08);
        setTimeout(function () { blip(780, 0.7, "triangle", 0.07); }, 180);
      }
    }
    state.lastEvent = sim.events.length;
  }

  function spark(x, y, colour, n) {
    for (var i = 0; i < n; i++) {
      state.particles.push({
        x: x, y: y,
        vx: (Math.random() - 0.5) * 130,
        vy: (Math.random() - 0.5) * 130 - 25,
        life: 0.45 + Math.random() * 0.5, age: 0, c: colour,
        r: 1 + Math.random() * 2.2
      });
    }
  }

  /* ── drawing ─────────────────────────────────── */
  function drawArena(sim, w, h) {
    var R = sim.arenaR;
    ctx.save();
    ctx.translate(w / 2, h / 2);

    /* stone tiers */
    for (var k = 4; k >= 1; k--) {
      ctx.beginPath();
      ctx.ellipse(0, 0, R * (1 + k * 0.085), R * (1 + k * 0.085) * 0.82, 0, 0, Math.PI * 2);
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
      var px = Math.cos(a) * rr, py = Math.sin(a) * rr * 0.82;
      ctx.fillStyle = ["#4a3a2a", "#5c4632", "#3d3128", "#6b5238"][i % 4] || "#4a3a2a";
      ctx.fillRect(px, py, 2.4, 2.4);
    }
    ctx.restore();

    /* sand */
    var g = ctx.createRadialGradient(0, -R * 0.2, R * 0.1, 0, 0, R);
    g.addColorStop(0, "#cbb489");
    g.addColorStop(0.72, "#b89e73");
    g.addColorStop(1, "#8f7a58");
    ctx.beginPath();
    ctx.ellipse(0, 0, R, R * 0.82, 0, 0, Math.PI * 2);
    ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = 3; ctx.strokeStyle = "#6d5c42"; ctx.stroke();

    /* closing ring */
    var ring = sim.ringRadius();
    ctx.beginPath();
    ctx.ellipse(0, 0, ring, ring * 0.82, 0, 0, Math.PI * 2);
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

    /* corpses */
    state.corpses.forEach(function (c) {
      ctx.save();
      ctx.globalAlpha = 0.4;
      ctx.translate(c.x, c.y);
      ctx.fillStyle = "#5a1a17";
      ctx.beginPath(); ctx.ellipse(0, 3, 13, 6, 0, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 0.65;
      ctx.fillStyle = c.c;
      ctx.fillRect(-7, -1, 14, 5);
      ctx.restore();
    });
    ctx.restore();
  }

  function drawWeapon(f, sw) {
    var W = f.weapon;
    var swing = Math.sin(sw * Math.PI) * 1.15;
    ctx.save();
    ctx.rotate(-0.55 + swing);
    ctx.strokeStyle = W.hilt; ctx.lineWidth = 2.4; ctx.lineCap = "round";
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

  function drawFighter(f) {
    ctx.save();
    ctx.translate(f.x, f.y);
    ctx.scale(1.75, 1.75);

    /* shadow */
    ctx.globalAlpha = 0.32;
    ctx.fillStyle = "#3a2e1f";
    ctx.beginPath(); ctx.ellipse(0, 11, 10, 4, 0, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;

    ctx.save();
    ctx.rotate(f.facing);
    drawWeapon(f, f.swing);
    /* shield on the off arm */
    ctx.fillStyle = "#6b5433";
    ctx.beginPath(); ctx.ellipse(3, 8, 4.5, 6.5, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#3a2c1a"; ctx.lineWidth = 1; ctx.stroke();
    ctx.restore();

    /* body */
    var flash = f.hurt > 0;
    ctx.fillStyle = flash ? "#ffd9d5" : f.color;
    ctx.beginPath(); ctx.roundRect(-5, -6, 10, 13, 3); ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,.4)"; ctx.lineWidth = 1; ctx.stroke();
    /* head + plume */
    ctx.fillStyle = flash ? "#fff" : "#d9c7a8";
    ctx.beginPath(); ctx.arc(0, -10, 4.2, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = f.color;
    ctx.beginPath();
    ctx.moveTo(-1.6, -14); ctx.lineTo(1.6, -14); ctx.lineTo(0, -19); ctx.closePath(); ctx.fill();

    /* health */
    var pct = Math.max(0, f.hp / f.maxHp);
    ctx.fillStyle = "rgba(0,0,0,.55)"; ctx.fillRect(-11, -26, 22, 3.4);
    ctx.fillStyle = pct > 0.5 ? "#6fbf73" : pct > 0.22 ? "#d9a441" : "#c0392b";
    ctx.fillRect(-11, -26, 22 * pct, 3.4);

    /* name */
    ctx.font = "600 6.4px Inter, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.lineWidth = 3; ctx.strokeStyle = "rgba(0,0,0,.8)";
    ctx.strokeText(f.name, 0, -30);
    ctx.fillStyle = "#f2ece1";
    ctx.fillText(f.name, 0, -30);

    ctx.restore();
  }

  function drawParticles(dt) {
    for (var i = state.particles.length - 1; i >= 0; i--) {
      var p = state.particles[i];
      p.age += dt;
      if (p.age >= p.life) { state.particles.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 210 * dt;
      ctx.globalAlpha = 1 - p.age / p.life;
      ctx.fillStyle = p.c;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  /* ── main loop ───────────────────────────────── */
  function loop(now) {
    var dt = Math.min(0.05, (now - state.last) / 1000);
    state.last = now;
    var sim = state.sim;

    if (!sim.over) sim.step(dt);
    drainEvents();

    var w = cv.width / DPR, h = cv.height / DPR;
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (state.shakes > 0) {
      state.shakes = Math.max(0, state.shakes - dt * 3.4);
      ctx.translate((Math.random() - 0.5) * 8 * state.shakes, (Math.random() - 0.5) * 8 * state.shakes);
    }

    drawArena(sim, w, h);

    ctx.save();
    ctx.translate(w / 2, h / 2);
    sim.aliveList()
      .slice().sort(function (a, b) { return a.y - b.y; })
      .forEach(drawFighter);
    drawParticles(dt);
    ctx.restore();

    var left = Math.max(0, sim.duration - sim.t);
    $("clock").textContent = Math.floor(left / 60) + ":" + String(Math.floor(left % 60)).padStart(2, "0");

    if (sim.over) {
      setTimeout(showResult, 1500);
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
    $("arena").classList.add("hidden");
    $("result").classList.remove("hidden");
  }

  function copyOrder() {
    var order = state.sim.draftOrder();
    var txt = "Fantasy Colosseum — draft order\n" +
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
