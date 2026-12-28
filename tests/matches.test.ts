import { describe, expect, it } from 'vitest';
import { playMatch } from '../scripts/match';
import { CONFIG } from '../src/config';
import { Brain } from '../src/sim/ai/brain';
import { isInBounds } from '../src/sim/pitch';
import { speedOf } from '../src/sim/flight';
import { createWorld, stepWorld } from '../src/sim/world';
import { DT } from './helpers';


describe('AI-only play', () => {
  it('gives Hard riders no extra speed, and never leaves anyone in a broken state', () => {
    const w = createWorld(2, 5);
    const brain = new Brain(['hard', 'hard']);
    const F = CONFIG.flight;
    let sustained = 0;
    for (let i = 0; i < 90 / DT; i++) {
      stepWorld(w, brain.commands(w, null, DT), DT);
      for (const r of w.riders) {
        expect(Number.isFinite(speedOf(r.flight))).toBe(true);
        // Lunges and dodges are brief; ordinary flight must respect the shared limit.
        const free = r.act.bargeLeft + r.act.diveLeft + r.flight.dodgeCooldown + r.act.diveCooldown + r.act.bargeCooldown === 0;
        if (free && speedOf(r.flight) > F.boostSpeed + F.diveBonus + F.strafeSpeed) sustained++;
      }
      if (w.phase === 'play' && w.quaffle.holder !== null) {
        expect(isInBounds(w.pitch, w.riders[w.quaffle.holder].flight.pos)).toBe(true);
      }
    }
    expect(sustained).toBe(0);
  });

  it('replays identically from the same seed', () => {
    const play = () => playMatch({ seed: 9, minutes: 1, levels: ['normal', 'hard'] });
    expect(play()).toEqual(play());
  });
});
