# Quidditch

A single-player 3D Quidditch game for desktop browsers. Phase 2 of 5: Chasers and Keepers, the Quaffle, goals and AI. Bludgers, Beaters, the Snitch and Seekers are still to come, so a match runs until you quit.

## Run it

```
npm install
npm run dev       # then open the address it prints
```

| Command | What it does |
|---|---|
| `npm test` | Rules, physics and settings tests, no browser needed |
| `npm run build` | Type-check and production build into `dist/` |
| `npm run preview` | Serve the production build |
| `npm run simulate -- 28 6 normal hard` | Play AI-only matches without graphics and print averages (matches, minutes, home level, away level, pitch size) |
| `npm run smoke` | Play the production build in headless Chrome and check it (needs Chrome and a build) |

Add `?debug` to the address to show the frame rate.

## Layout

- `src/config.ts`: every speed, timing and size
- `src/sim/`: rules and physics. Never imports Three.js or touches the page
- `src/sim/ai/`: decisions for every rider you are not controlling, using the same commands as you
- `src/render/`: Three.js drawing. Reads the simulation, never changes it
- `src/input/`: keys, mouse and pointer lock, turned into flight commands
- `src/ui/`: menus and in-flight display
- `src/game/`: connects the above, runs the fixed-step clock, saves settings
- `tests/`, `scripts/`: automated checks
