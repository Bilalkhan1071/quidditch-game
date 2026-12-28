import { describe, expect, it } from 'vitest';
import { playMatch } from '../scripts/match';
import { CONFIG } from '../src/config';
import { Brain } from '../src/sim/ai/brain';
import { isInBounds } from '../src/sim/pitch';
import { speedOf } from '../src/sim/flight';
import { createWorld, stepWorld } from '../src/sim/world';
import { DT } from './helpers';


describe('AI-only play', () => {
  it.each([1, 2, 3])('stays lively with believable scores on a %ix pitch', (scale) => {
    const all = [1, 2, 3].map((seed) => playMatch({ seed, minutes: 5, levels: ['normal', 'normal'], scale }));
    const sum = (k: 'saves' | 'shots') => all.reduce((s, m) => s + m[k], 0);
    for (const m of all) {
      expect(m.home + m.away).toBeGreaterThan(20);
      expect(m.home + m.away).toBeLessThan(400);
      expect(m.longestIdle).toBeLessThan(25);
      // Every side feels the Bludgers, without anyone being hit constantly.
      expect(m.homeKnocks + m.awayKnocks).toBeGreaterThan(8);
      expect(m.homeKnocks + m.awayKnocks).toBeLessThan(80);
    }
    const saveShare = sum('saves') / sum('shots');
    expect(saveShare).toBeGreaterThan(0.12);
    expect(saveShare).toBeLessThan(0.6);
  });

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
