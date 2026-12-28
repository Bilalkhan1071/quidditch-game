import { expect, it } from 'vitest';
import { playMatch } from '../scripts/match';

// One file per group of seeds, because Vitest runs files side by side.
it('full AI matches finish in a reasonable time (group 1)', { timeout: 40_000 }, () => {
  const matches = Array.from({ length: 6 }, (_, i) => playMatch({ seed: 1 * 100 + i, minutes: 15, levels: ['normal', 'normal'] }));
  for (const m of matches) {
    expect(m.finished).toBe(1);
    expect(m.minutes).toBeGreaterThan(3);
    expect(m.minutes).toBeLessThan(10);
  }
  const average = matches.reduce((s, m) => s + m.minutes, 0) / matches.length;
  expect(average).toBeGreaterThan(4.5);
  expect(average).toBeLessThan(8);
});
