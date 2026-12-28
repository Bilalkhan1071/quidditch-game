import { describe, expect, it } from 'vitest';
import { tension } from '../src/audio/crowd';
import { applause, chant, gasp, murmur, roar } from '../src/audio/voices';
import { createRng } from '../src/sim/rng';
import { vec3 } from '../src/sim/vec3';
import { hold, openPlay, place, rider } from './helpers';

describe('crowd recordings', () => {
  const random = createRng(1).next;
  const clips = { murmur: murmur(random), roar: roar(random), applause: applause(random), ooh: gasp(random, 'ooh'), aww: gasp(random, 'aww'), herons: chant(random, 0), foxes: chant(random, 1) };

  it.each(Object.entries(clips))('%s is audible, clean and not clipped', (_, clip) => {
    let sum = 0;
    let peak = 0;
    let offset = 0;
    for (const v of clip) {
      sum += v * v;
      offset += v;
      peak = Math.max(peak, Math.abs(v));
    }
    expect(Math.sqrt(sum / clip.length)).toBeGreaterThan(0.08);
    expect(peak).toBeLessThanOrEqual(1);
    expect(Math.abs(offset / clip.length)).toBeLessThan(0.02);
  });

  it('loops without a click at the seam', () => {
    for (const clip of [clips.murmur, clips.roar]) {
      let typical = 0;
      for (let i = 1; i < clip.length; i++) typical += Math.abs(clip[i] - clip[i - 1]);
      expect(Math.abs(clip[0] - clip[clip.length - 1])).toBeLessThan((typical / clip.length) * 8);
    }
  });
});

describe('crowd tension', () => {
  it('builds as a Chaser nears the hoops, whichever team it is', () => {
    for (const team of [0, 1] as const) {
      const at = (x: number) => {
        const w = openPlay();
        w.snitch = null;
        const c = rider(w, team, 'chaser');
        place(c, vec3(team === 0 ? x : -x, 30, 0));
        hold(w, c);
        return tension(w);
      };
      expect(at(-60)).toBe(0);
      expect(at(110)).toBeGreaterThan(at(40));
    }
  });

  it('is high for a Snitch sighting', () => {
    const w = openPlay();
    w.snitch!.show = 'sighting';
    expect(tension(w)).toBeGreaterThan(0.7);
  });
});
