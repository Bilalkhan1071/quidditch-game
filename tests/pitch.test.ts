import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { createFlight, idleCommand, stepFlight } from '../src/sim/flight';
import { createPitch, distanceOutside, inScoringArea, isInBounds } from '../src/sim/pitch';
import { vec3 } from '../src/sim/vec3';

const DT = 1 / CONFIG.sim.hz;

describe('pitch', () => {
  it('is 500 x 180 ft times the scale', () => {
    expect(createPitch(1).halfLength * 2).toBeCloseTo(152.4);
    expect(createPitch(2).halfLength * 2).toBeCloseTo(304.8);
    expect(createPitch(2).halfWidth * 2).toBeCloseTo(109.73, 1);
  });

  it.each(CONFIG.pitch.scaleOptions)('keeps three separate in-bounds hoops at each end at scale %s', (scale) => {
    const p = createPitch(scale);
    for (const team of [0, 1]) {
      const hoops = p.hoops.filter((h) => h.team === team);
      expect(hoops).toHaveLength(3);
      for (const h of hoops) {
        expect(Math.sign(h.centre.x)).toBe(team === 0 ? -1 : 1);
        expect(isInBounds(p, h.centre)).toBe(true);
        expect(inScoringArea(p, h.team, h.centre)).toBe(true);
      }
      expect(hoops[1].centre.z - hoops[0].centre.z).toBeGreaterThan(CONFIG.pitch.hoopRadius * 2 + 0.5);
    }
  });

  it('measures the oval boundary, not a rectangle', () => {
    const p = createPitch();
    expect(isInBounds(p, vec3(p.halfLength - 1, 50, 0))).toBe(true);
    expect(isInBounds(p, vec3(p.halfLength - 1, 50, p.halfWidth - 1))).toBe(false);
    expect(distanceOutside(p, vec3(0, 0, p.halfWidth + 3))).toBeCloseTo(3, 0);
    expect(distanceOutside(p, vec3(0, 0, 0))).toBeLessThan(0);
  });

  it('separates the two scoring areas', () => {
    const p = createPitch();
    const nearTeam1 = vec3(p.hoopX - 10, 20, 5);
    expect(inScoringArea(p, 1, nearTeam1)).toBe(true);
    expect(inScoringArea(p, 0, nearTeam1)).toBe(false);
    expect(inScoringArea(p, 1, vec3(0, 20, 0))).toBe(false);
  });
});

describe('hoop collisions', () => {
  const p = createPitch();
  const hoop = p.hoops.find((h) => h.team === 1 && h.centre.z === 0)!.centre;
  const flyAt = (y: number, z: number, seconds = 2.5) => {
    const s = createFlight(vec3(hoop.x - 25, y, z));
    for (let i = 0; i < seconds / DT; i++) stepFlight(s, { ...idleCommand(), throttle: 1 }, p, DT);
    return s;
  };

  it('lets a rider through the middle of a hoop', () => {
    expect(flyAt(hoop.y, 0).pos.x).toBeGreaterThan(hoop.x + 2);
  });

  it('blocks a rider who hits the pole head on', () => {
    expect(flyAt(hoop.y - 10, 0).pos.x).toBeLessThan(hoop.x);
  });

  it('deflects a rider off the rim', () => {
    const s = flyAt(hoop.y, CONFIG.pitch.hoopRadius + 0.2);
    const gap = Math.hypot(s.pos.y - hoop.y, s.pos.z) - CONFIG.pitch.hoopRadius;
    expect(s.pos.x < hoop.x || Math.abs(gap) > 0.5).toBe(true);
  });
});
