# Fantasy Colosseum

Settle your fantasy league draft order in the arena.

Every manager gets a gladiator. They are paired off across the sand and fight until one
is left standing. The order they fall is the order you pick.
**First to die drafts last, last one standing takes 1.01.**

**Live:** https://fantasycolosseum.github.io/

---

## How it works

1. Enter 2 to 20 manager names.
2. Pick a bout length: 30, 60 or 90 seconds.
3. Optionally set a seed. The same seed replays the same battle exactly, so you can
   send the seed to the league and everyone can watch the identical fight.
4. Hit **Enter the Arena** and watch it happen live. The scoreboard fills in from the
   bottom up as gladiators fall.
5. When it is over, **Share the scoreboard** draws the final order as a poster-sized PNG
   (1080px wide, stamped with the seed, bout length and date) and saves it. On a phone
   it hands the image straight to the share sheet, so it goes to the league chat in one
   tap. There is a preview on the page too, for a press-and-hold save.

## How a bout runs

Fighters square off one on one at separate stations spread across the sand, so you can
follow your own gladiator instead of squinting at a six-body pile. Every exchange is a
real animation with a windup, a strike window and a recovery, and it resolves into one
of four outcomes: the swing goes wide, the defender catches it on the shield, the
defender turns the blade and knocks the attacker off balance, or it lands and draws
blood. A landed blow takes roughly a fifth of a fighter's health, so five or six good
hits settle a duel.

When a duel ends, the victor gets a moment to recover and then strides across the sand
to meet whoever comes free next. As the clock runs down the sands close in and every
blow hits harder, so the field never stalls.

## On fairness

This decides real stakes, so the simulation is deliberately even-handed:

- Every gladiator has identical health, reach, damage, swing rate, movement speed, and
  identical odds of landing, blocking and parrying.
- **Weapons are cosmetic only.** Whoever draws the trident has no advantage over
  whoever draws the sica. Otherwise the weapon roll would quietly be the draft.
- Nothing about a fighter is derived from their seat number, down to which corner they
  pace in while waiting. Pairings, stations and starting angles all come off the seeded
  RNG.
- Which fighter gets to act first within a tick rotates every tick, because acting
  first is worth a sliver of an advantage and it must not always fall to seat one.
- The closing ring and the rising "fury" damage multiplier apply to everyone equally.
  They exist so the bout fits the clock you picked.

Verified over 16,000 simulated bouts. Finishing position was tested against the null
distribution of a genuinely random draft order, generated the same way; the observed
spread sits inside it, and mean draft position is flat across every seat.

## Files

| File | What it is |
|---|---|
| `index.html` | The three screens: setup, arena, result |
| `styles.css` | All styling |
| `engine.js` | The simulation. No DOM or canvas references, so it also runs under node for the fairness tests |
| `app.js` | Canvas renderer, sound, and the UI wiring |
| `sim-test.js` | Headless pacing and fairness harness: `node sim-test.js pace`, `node sim-test.js fair 12 4000` |

No build step, no dependencies, no framework. Open `index.html` and it runs.
