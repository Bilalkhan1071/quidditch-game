import { expect, it } from 'vitest';
import { beginnerAttacks } from '../scripts/beginner';

it('Easy lets a beginner keep the Quaffle and score often', () => {
  const r = beginnerAttacks('easy', 60);
  expect(r.robbed + r.bludgered).toBeLessThan(12);
  expect(r.goals).toBeGreaterThan(24);
});

it('Normal is clearly harder than Easy for the same beginner', () => {
  expect(beginnerAttacks('normal', 40).goals).toBeLessThan(beginnerAttacks('easy', 40).goals / 2);
});
