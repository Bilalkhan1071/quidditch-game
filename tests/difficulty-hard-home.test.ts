import { expect, it } from 'vitest';
import { playMatch } from '../scripts/match';

// One file per pairing, because Vitest runs files side by side.
// Single scores vary a lot, so fewer matches could fail by luck.
it('Hard beats Normal when playing at the home end', { timeout: 30_000 }, () => {
  const matches = Array.from({ length: 8 }, (_, i) => playMatch({ seed: i + 1, minutes: 5, noSnitch: true, levels: ['hard', 'normal'] }));
  const sum = (side: 'home' | 'away') => matches.reduce((s, m) => s + m[side], 0);
  expect(sum('home')).toBeGreaterThan(sum('away') * 1.2);
});
