import { expect, it } from 'vitest';
import { playMatch } from '../scripts/match';

// One file per pairing, because Vitest runs files side by side.
// Sixteen matches, because single scores vary a lot: fewer can fail by luck.
it('normal beats easy over several AI-only matches', { timeout: 30_000 }, () => {
  const matches = Array.from({ length: 16 }, (_, i) => playMatch({ seed: i + 1, minutes: 5, levels: ['easy', 'normal'] }));
  const sum = (side: 'home' | 'away') => matches.reduce((s, m) => s + m[side], 0);
  expect(sum('away')).toBeGreaterThan(sum('home') * 1.2);
});
