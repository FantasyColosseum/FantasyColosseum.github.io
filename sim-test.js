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

/* Seat m is the row a manager typed their name into. Nothing about the draft
   may depend on it: not the chance of the first pick, not the chance of the
   last, not the average pick, and not the shape of the distribution in
   between. Each is checked separately, because a bias can hide in one while
   the others look clean. */
function fairness(n, dur, trials) {
  const tally = Array.from({ length: n }, () => new Array(n).fill(0));
  const sum = new Array(n).fill(0);
  for (let i = 0; i < trials; i++) {
    const s = run(n, dur, (process.argv[5] || "F") + i + "x" + n);
    /* index by the manager's seat, which is the name they were given, not by
       the arena slot the engine dealt them into */
    s.fighters.forEach(f => {
      const seat = +f.name.slice(1);
      tally[seat][f.rank - 1]++;
      sum[seat] += f.rank;
    });
  }
  const exp = trials / n;
  let chi = 0;
  for (let seat = 0; seat < n; seat++)
    for (let r = 0; r < n; r++) chi += (tally[seat][r] - exp) ** 2 / exp;

  const firstPick = tally.map(row => row[0]);
  const lastPick = tally.map(row => row[n - 1]);
  const chiOf = col => col.reduce((a, v) => a + (v - exp) ** 2 / exp, 0);

  /* least-squares slope of mean pick against seat number: the single number
     that would show "earlier rows draft better" if it were happening */
  const mean = sum.map(v => v / trials);
  const mx = (n - 1) / 2, my = (n + 1) / 2;
  let num = 0, den = 0;
  for (let x = 0; x < n; x++) { num += (x - mx) * (mean[x] - my); den += (x - mx) ** 2; }

  return {
    chiTable: chi.toFixed(1), df: (n - 1) ** 2,
    chiFirst: chiOf(firstPick).toFixed(1),
    chiLast: chiOf(lastPick).toFixed(1),
    dfCol: n - 1,
    slope: (num / den).toFixed(5),
    mean: mean.map(v => v.toFixed(3)),
    firstPick
  };
}

const mode = process.argv[2] || "pace";
if (mode === "pace") {
  for (const [n, d] of [[8, 30], [8, 60], [10, 60], [12, 30], [12, 60], [12, 90], [16, 60], [20, 30], [20, 90], [4, 60], [2, 60]]) {
    const r = pacing(n, d, 25);
    console.log(`n=${String(n).padStart(2)} dur=${String(d).padStart(2)}  fills ${String(r.fill).padStart(3)}%  hit-bell ${r.bell}/25  duels ${r.duels}`);
  }
} else {
  const n = +(process.argv[3] || 12), trials = +(process.argv[4] || 600);
  const dur = +(process.argv[6] || 60);
  const r = fairness(n, dur, trials);
  console.log(`n=${n} dur=${dur} trials=${trials}   expected mean pick ${(n + 1) / 2}`);
  console.log(`  full table chi2  ${r.chiTable} (df ${r.df})`);
  console.log(`  first pick chi2  ${r.chiFirst} (df ${r.dfCol})  counts ${r.firstPick.join(",")}`);
  console.log(`  last pick  chi2  ${r.chiLast} (df ${r.dfCol})`);
  console.log(`  mean pick by seat ${r.mean.join(" ")}`);
  console.log(`  slope of mean pick vs seat ${r.slope}`);
}
