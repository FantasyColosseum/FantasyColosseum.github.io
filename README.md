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

## The stadium

The sand is ringed by a stone bowl. A podium wall with barred gates sits at the lip of
the arena, then three banked tiers of seating cut through by stairs, then an arcade of
arches along the rim with the awning masts above it. Rings further out are lifted up the
screen, so the far stands climb behind the fight and the near stands run off the bottom
of the frame.

There is an emperor's box cut into the first tier on the far side, banners hung over the
wall between the gates, braziers burning along the walkway and an awning slung between
the masts.

The stands are full, and the crowd is watching the actual fight. It bobs while nothing
is happening, rises and jumps for a landed blow, and roars for a kill. Let the bout go
quiet for a few seconds and the mood turns: the colour drains out of the stands, they
start swaying and jeering, and the odd piece of fruit comes over the wall. The HUD says
which way they are leaning. None of it touches the simulation — the crowd reacts to the
fight, it never influences it, so a seed still replays exactly.

All the masonry is baked into an offscreen canvas once per size. Only the crowd is
redrawn each frame.

## The kill cam

The blow that settles first pick against second used to go past in about three frames
at full speed. Now the bout stops on it.

When the last two are left, the closing seconds of their duel are recorded as they
happen — the simulation already advances in fixed 120Hz slices, so one frame per slice
is the fight itself and not a re-run of it. On the final death the camera cuts in for
six seconds: letterbox, the approach played fast and easing to a standstill on the
contact, a white flash and a held frame at the moment it lands, then the body going
down. The fall is authored rather than recorded, because the simulation stops the
instant health crosses zero and there is nothing after the contact to replay.

Two things make it readable. The camera rolls once, locked off at the angle of the
killing blow, until the line between the two fighters lies flat across the frame — the
world turns with it and the fighters are counter-rotated back upright, which is the
difference between rolling a camera and tipping the arena over. And the backdrop is
composed rather than literal: a shot tight enough to show a crest has nothing behind it
but sand, so the far bank of seating is lifted out of the baked stadium bitmap and hung
across the top of the frame, well out of focus. At that blur the mismatch in scale is
invisible, which is roughly what a long lens does anyway.

The fighters are drawn with far more detail than the wide shot can afford: segmented
armour, a helmet with an eye slit and cheek guards, a crest bristle by bristle, a
two-jointed arm, a shield with a boss and studs, and blood on the plate that tracks how
close they were to going down themselves. Only two of them are ever on screen.

Click, tap or press a key to skip straight to the draft order. About one bout in eight
at thirty seconds ends on the bell with no killing blow at all, and those get the
emperor's verdict instead: the thumb is held out level while he decides, and then it
turns.

It cannot reach the draft. It runs after the bout is decided, off a buffer of
positions, and the only thing random in it is which way the blood goes.

## On fairness

This decides real stakes, so the simulation is deliberately even-handed.

**The row you typed your name into cannot matter.** Before a bout starts, the managers
are dealt into arena slots by a shuffle. Whatever an arena slot might quietly be worth
— acting a fraction earlier in a tick, standing at one station rather than another — it
is not attached to the manager in row one. Inside the engine a fighter carries exactly
two things derived from their manager: the name and the pip colour. Neither is ever
read by the simulation; `name` is written once and read back only to print the result.
So seat number is not "measured to be harmless", it is structurally unable to reach the
fight.

**Your name cannot matter.** Nothing hashes it, sorts by it, or seeds anything from it.
The only text that reaches the generator is the seed.

**Everything else is identical.** Same health, reach, damage, swing rate, movement
speed, and the same odds of landing, blocking and parrying. **Weapons are cosmetic
only** — whoever draws the trident has no advantage over whoever draws the sica,
otherwise the weapon roll would quietly be the draft. The closing ring and the rising
"fury" damage multiplier apply to everyone equally; they exist so the bout fits the
clock you picked. Which fighter acts first within a tick rotates every tick.

**Ties at the bell are broken at random.** If the clock runs out, whoever is standing is
ranked by health remaining, worst off falling first. Two fighters can hold exactly the
same health — most often both untouched at a full hundred — and that needs a
tie-break. It used to fall to the lower seat number, which handed the earlier rows the
worse half of every tie, and ties cluster at full health, which is the top of the draft.
The survivors are now shuffled before the sort, so equal health resolves uniformly at
random.

**The randomness itself.** The bout runs on sfc32, a 128-bit generator, seeded through
cyrb128 so the whole seed string reaches it rather than being folded into one 32-bit
word first. A blank seed box draws eight characters from the browser's cryptographic
generator, not `Math.random`.

### What the tests show

`node sim-test.js fair <managers> <bouts> <seed-prefix> <seconds>` runs the bouts
headless and tallies each manager's finishing position **by their seat**, then checks
four things separately, because a bias can hide in one while the others look clean: the
chance of the first pick, the chance of the last, the average pick, and the shape of the
whole distribution.

| Field | Bouts | First-pick χ² | Full-table χ² | Slope of mean pick vs seat |
|---|---|---|---|---|
| 2 managers, 60s | 20,000 | 0.2 (df 1) | 0.4 (df 1) | +0.003 |
| 8 managers, 30s | 40,000 | 5.2 (df 7) | 48.9 (df 49) | −0.0004 |
| 12 managers, 60s | 12,000 | 8.0 (df 11) | 114.3 (df 121) | −0.002 |
| 20 managers, 30s | 6,000 | 26.8 (df 19) | 395.4 (df 361) | −0.005 |

A χ² near its degrees of freedom is what a fair draft looks like. The slope is the one
number that would expose "earlier rows draft better" if it were happening: across a
20-manager field the largest of these adds up to under a tenth of a single pick, and the
sign flips between fields, which is noise rather than an effect. Head to head over 20,000
bouts the split was 10,033 / 9,967. That is 78,000 bouts in all.

## Files

| File | What it is |
|---|---|
| `index.html` | The three screens: setup, arena, result |
| `styles.css` | All styling |
| `engine.js` | The simulation. No DOM or canvas references, so it also runs under node for the fairness tests |
| `app.js` | Canvas renderer, the stadium and its crowd, sound, and the UI wiring |
| `sim-test.js` | Headless pacing and fairness harness: `node sim-test.js pace`, `node sim-test.js fair 12 4000 A 60` |

No build step, no dependencies, no framework. Open `index.html` and it runs.
