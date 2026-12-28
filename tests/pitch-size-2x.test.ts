import { expect, it } from 'vitest';
import { playMatch } from '../scripts/match';

// One file per size, because Vitest runs files side by side.
it('AI-only play stays lively with believable scores on a 2x pitch', { timeout: 30_000 }, () => {
  const scale = 2;
  const all = [1, 2, 3].map((seed) => playMatch({ seed, minutes: 5, noSnitch: true, levels: ['normal', 'normal'], scale }));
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
