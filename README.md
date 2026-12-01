# NEON VOID

[![make.fun](https://img.shields.io/badge/make.fun-best--arcade--game-orange)](https://make.fun/c/best-arcade-game-20261201-2000)

A neon arcade asteroid shooter, built for the make.fun
*best-arcade-game-20261201-2000* competition. Pilot the last ship in the void:
blast asteroids apart (big ones split into smaller ones), chain hits into a combo
multiplier, grab shield / spread-shot / rapid-fire power-ups, and survive wave
after wave under a parallax starfield. Every sprite is vector-drawn neon, every
sound is a tiny WebAudio synth — no assets, no network, just `game/index.html`.

## Play

Open `game/index.html` in a desktop browser, or serve the folder with any static
server and visit it.

- **Fly:** arrow keys / WASD, or steer with the mouse
- **Fire:** Space / Z, or mouse click
- **Pause:** P · **Mute:** M · **Start / retry:** Enter
- **Scoring:** 50 / 100 / 200 per asteroid by size, times the combo multiplier
  (up to x5); +500 per wave cleared. Lose a life on impact — 3 lives, then
  the void takes you.

## Shots

Deterministic scenes for the screenshots, rendered from a seeded simulation:

- `?shot=start` — title screen
- `?shot=play` — mid-wave combat with score popups
- `?shot=combo` — a x3 combo burst with a power-up in play
- `?shot=end` — game over with the final score

## Hand in

`main.ts` (Node 22) copies `game/` and `screenshots/` to the output directory
and builds `dossier.json` with the vendored make.fun library:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```
