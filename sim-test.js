/* Headless checks: does a bout fill its clock, and is any seat biased? */
const Sim = require("./engine.js");

function run(n, dur, seed) {
  const names = Array.from({ length: n }, (_, i) => "F" + i);
  const s = new Sim({ names, duration: dur, seed, arenaR: 300, cx: 0, cy: 0 });
  const DT = 1 / 120;
  let guard = 0;
  while (!s.over && guard < dur * 240) { s.step(DT); guard++; }
  return s;
}

function pacing(n, dur, trials) {
  let fill = 0, bell = 0, duels = 0;
  for (let i = 0; i < trials; i++) {
    const s = run(n, dur, "P" + n + "_" + dur + "_" + i);
    fill += Math.min(1, s.t / dur);
    if (s.t >= dur - 1e-6) bell++;
    duels += s.events.filter(e => e.type === "duel").length;
  }
  return {
    fill: Math.round((fill / trials) * 100),
    bell,
    duels: (duels / trials).toFixed(1)
  };
}

function fairness(n, dur, trials) {
  const tally = Array.from({ length: n }, () => new Array(n).fill(0));
  for (let i = 0; i < trials; i++) {
    const s = run(n, dur, (process.argv[5]||"F") + i + "x" + n);
    s.fighters.forEach(f => { tally[f.id][f.rank - 1]++; });
  }
  const exp = trials / n;
  let chi = 0;
  for (let id = 0; id < n; id++) {
    let c = 0;
    for (let r = 0; r < n; r++) c += (tally[id][r] - exp) ** 2 / exp;
    chi += c;
  }
  // chi-square over the whole table, (n-1)^2 df
  let firstPick = new Array(n).fill(0);
  for (let id = 0; id < n; id++) firstPick[id] = tally[id][0];
  const e2 = trials / n;
  const chiFirst = firstPick.reduce((a, v) => a + (v - e2) ** 2 / e2, 0);
  return { chiTable: chi.toFixed(1), df: (n - 1) ** 2, chiFirst: chiFirst.toFixed(1), dfFirst: n - 1, firstPick };
}

const mode = process.argv[2] || "pace";
if (mode === "pace") {
  for (const [n, d] of [[8, 30], [8, 60], [10, 60], [12, 30], [12, 60], [12, 90], [16, 60], [20, 30], [20, 90], [4, 60], [2, 60]]) {
    const r = pacing(n, d, 25);
    console.log(`n=${String(n).padStart(2)} dur=${String(d).padStart(2)}  fills ${String(r.fill).padStart(3)}%  hit-bell ${r.bell}/25  duels ${r.duels}`);
  }
} else {
  const n = +(process.argv[3] || 12), trials = +(process.argv[4] || 600);
  const r = fairness(n, 60, trials);
  console.log(`n=${n} trials=${trials}`);
  console.log(`  full table chi2 ${r.chiTable} (df ${r.df})`);
  console.log(`  first pick chi2 ${r.chiFirst} (df ${r.dfFirst})  counts ${r.firstPick.join(",")}`);
}
