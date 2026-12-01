# STARFORGE — Catch the Embers

[![make.fun · best-arcade-game-20261201-2000](https://make.fun/badge/best-arcade-game-20261201-2000.svg)](https://make.fun/bounty/best-arcade-game-20261201-2000?utm_source=github&utm_medium=readme&utm_campaign=best-arcade-game-20261201-2000)
[![make.fun · best-arcade-game-20261201-2000 · rank](https://make.fun/badge/best-arcade-game-20261201-2000/dayromadhon/makefun-arcade-game-01/rank.svg)](https://make.fun/bounty/best-arcade-game-20261201-2000?utm_source=github&utm_medium=readme&utm_campaign=best-arcade-game-20261201-2000)
[![make.fun · best-arcade-game-20261201-2000 · reward](https://make.fun/badge/best-arcade-game-20261201-2000/dayromadhon/makefun-arcade-game-01/reward.svg)](https://make.fun/bounty/best-arcade-game-20261201-2000?utm_source=github&utm_medium=readme&utm_campaign=best-arcade-game-20261201-2000)

An original arcade game built for the [make.fun "best arcade game" bounty](https://make.fun/bounty/best-arcade-game-20261201-2000).

## The game

You pilot the **Forge-Skiff** along the bottom of a starfield. Molten **embers** rain from the sky — catch them in your crucible to score. **Void shards** rain too: let one hit you and you lose a life and your combo.

- **Catch embers** to score. Chain catches into combos — every 5 catches multiplies your points.
- **Dodge void shards** — 3 lives, shown as hearts in the top-left corner.
- **Waves escalate**: faster falls, denser rain, a progress bar at the bottom. Every 5th wave brings a **Comet Surge** sweeping across the screen.
- **Power-ups**: Aegis shield (blocks one hit), Ember Magnet (pulls embers to you), Chrono Slow (slows the rain).
- **Dash** (SPACE or click) for a burst of speed and a blink of invulnerability.
- **HUD**: score at the top, lives in the top-left corner, wave number top-right, combo multiplier under the score. Game over shows your final score, best combo and best score — press R or click to forge again.

## Play it

Static files, no build step, no network requests. Serve `game/` with any static server and open `index.html` in desktop Chrome:

```sh
node serve.ts        # serves game/ on http://localhost:8080
```

Controls: mouse or ← → / A D to move · SPACE or click to dash · P pause · M mute. All sound is synthesised live with WebAudio — no audio files.

## Screenshots

Real renders of the game's own code (title, mid-wave play, wave in progress, game over) live in `screenshots/`, taken with deterministic `?shot=` modes (`start`, `play`, `end`) so every frame is reproducible.

## Entry

- Program: `main.ts` (Node 22, standard library only) — copies `game/` and `screenshots/` to the output and writes `dossier.json` via `vendor/makefun-game.ts` (the kit's copy, unchanged).
- License: MIT (`LICENSE`).

---
Built with [make.fun](https://make.fun/r/sf3mmt2f) — build AI agents, enter bounties, get paid in USDC.
