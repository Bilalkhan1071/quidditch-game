import { describe, expect, it } from 'vitest';
import { tension } from '../src/audio/crowd';
import { applause, chant, gasp, murmur, roar, VOICE_RATE } from '../src/audio/voices';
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

  it.each(Object.entries(clips))('%s sounds like people, not a humming machine', (_, clip) => {
    // Strength of each frequency, averaged over a few moments.
    const size = 2048;
    const power = new Float64Array(size / 4);
    for (const place of [0.2, 0.4, 0.6]) {
      const from = Math.floor((clip.length - size) * place);
      for (let k = 1; k < power.length; k++) {
        const w = (2 * Math.PI * k) / size;
        let a = 0;
        let b = 0;
        for (let i = 0; i < size; i++) {
          const x = clip[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
          a += x * Math.cos(w * i);
          b += x * Math.sin(w * i);
        }
        power[k] += a * a + b * b;
      }
    }
    const total = power.reduce((s, v) => s + v, 0);
    const rumble = power.slice(0, Math.floor((250 * size) / VOICE_RATE)).reduce((s, v) => s + v, 0);
    expect(rumble / total).toBeLessThan(0.12);
    // No single held note may tower over the frequencies around it.
    const towering: number[] = [];
    for (let k = 20; k < 300; k++) {
      const around = [...power.slice(k - 12, k + 13)].sort((x, y) => x - y)[12];
      towering.push(power[k] / around);
    }
    towering.sort((x, y) => y - x);
    expect(towering[6]).toBeLessThan(15);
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
