/** Seeded random numbers, so any match can be replayed exactly in a test. */
export interface Rng {
  /** 0 up to 1. */
  next(): number;
  range(lo: number, hi: number): number;
  chance(p: number): boolean;
  /** Bell-shaped error, usually within about one unit of zero. */
  error(): number;
}

export function createRng(seed: number): Rng {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo, hi) => lo + next() * (hi - lo),
    chance: (p) => next() < p,
    error: () => (next() + next() + next()) * (2 / 3) - 1,
  };
}
