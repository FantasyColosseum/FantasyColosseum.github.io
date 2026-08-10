# Fantasy Colosseum

Settle your fantasy league draft order in the arena.

Every manager gets a gladiator. They fight until one is left standing. The order they
fall is the order you pick — **first to die drafts last, last one standing takes 1.01.**

**Live:** https://fantasycolosseum.github.io/

---

## How it works

1. Enter 2–20 manager names.
2. Pick a bout length — 30, 60 or 90 seconds.
3. Optionally set a seed. The same seed replays the same battle exactly, so you can
   send the seed to the league and everyone can watch the identical fight.
4. Hit **Enter the Arena** and watch it happen live. The scoreboard fills in from the
   bottom up as gladiators fall.

## On fairness

This decides real stakes, so the simulation is deliberately even-handed:

- Every gladiator has identical health, reach, damage, swing rate and movement speed.
- **Weapons are cosmetic only.** Whoever draws the trident has no advantage over
  whoever draws the sica — otherwise the weapon roll would quietly be the draft.
- Starting positions are shuffled through the same seeded RNG, so no seat on the
  circle is worth more than another.
- The closing ring and the rising "fury" damage multiplier apply to everyone equally;
  they exist so a 60-second bout actually takes about 60 seconds.

Verified over 6,000 simulated bouts across field sizes and durations — a chi-square
test on finishing position found no positional bias (χ² 3.7–11.6 against a 19.7
threshold at p = .05).

## Files

| File | What it is |
|---|---|
| `index.html` | The three screens: setup, arena, result |
| `styles.css` | All styling |
| `engine.js` | The simulation. No DOM or canvas references, so it also runs under node for the fairness tests |
| `app.js` | Canvas renderer, sound, and the UI wiring |

No build step, no dependencies, no framework. Open `index.html` and it runs.
