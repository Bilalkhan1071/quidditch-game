# Quidditch

![A Chaser scores through a hoop, then a Seeker chases and catches the Golden Snitch](docs/gameplay.gif)

A single-player 3D Quidditch game for desktop browsers. Seven a side, with you in any position and AI in the other thirteen. Goals are worth 10, and catching the Golden Snitch is worth 150 and ends the match.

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
| `npm run simulate -- 28 15 normal hard` | Play AI-only matches without graphics and print averages (matches, most minutes, home level, away level, pitch size, `full` or `relaxed` fouls) |
| `npm run smoke` | Play the production build in headless Chrome and check it (needs Chrome and a build) |

Add `?debug` to the address to show the frame rate.

## Playing

The start menu has a guide to each position and foul, and a short practice drill for each position. On a trackpad, **Z** and **X** do the same as the left and right mouse buttons. Every key can be changed under Controls and settings.

## Layout

- `src/config.ts`: every speed, timing and size
- `src/sim/`: rules and physics. Never imports Three.js or touches the page
- `src/sim/ai/`: decisions for every rider you are not controlling, using the same commands as you
- `src/render/`: Three.js drawing. Reads the simulation, never changes it
- `src/input/`: keys, mouse and pointer lock, turned into flight commands
- `src/audio/`: every sound, made in code, including the voices of the crowd
- `src/ui/`: menus and in-flight display
- `src/game/`: connects the above, runs the fixed-step clock, saves settings
- `tests/`, `scripts/`: automated checks
