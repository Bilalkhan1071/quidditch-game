import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { createFlight, idleCommand, speedOf, stepFlight, type FlightCommand, type FlightState } from '../src/sim/flight';
import { createPitch, distanceOutside } from '../src/sim/pitch';
import { vec3 } from '../src/sim/vec3';

const F = CONFIG.flight;
const DT = 1 / CONFIG.sim.hz;
const pitch = createPitch();

function fly(s: FlightState, seconds: number, cmd: Partial<FlightCommand>, each?: (s: FlightState) => void): FlightState {
  const full = { ...idleCommand(s.yaw, s.pitch), ...cmd };
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    stepFlight(s, full, pitch, DT);
    each?.(s);
  }
  return s;
}
const hovering = () => createFlight(vec3(-60, 40, 0));

describe('flight', () => {
  it('accelerates smoothly to cruise speed and no further', () => {
    const s = hovering();
    fly(s, 0.1, { throttle: 1 });
    expect(speedOf(s)).toBeLessThan(5);
    fly(s, 3, { throttle: 1 });
    expect(speedOf(s)).toBeCloseTo(F.cruiseSpeed, 1);
  });

  it('keeps momentum when coasting and stops when braking', () => {
    const s = fly(hovering(), 2, { throttle: 1 });
    const before = speedOf(s);
    fly(s, 1, {});
    expect(speedOf(s)).toBeLessThan(before);
    expect(speedOf(s)).toBeGreaterThan(before * 0.8);
    fly(s, 2, { throttle: -1 });
    expect(speedOf(s)).toBeLessThan(0.1);
  });

  it('turns to the aim without overshooting much, and banks into the turn', () => {
    const s = fly(hovering(), 1, { throttle: 1 });
    let maxYaw = 0;
    let maxBank = 0;
    fly(s, 2, { throttle: 1, aimYaw: 1.2 }, (f) => {
      maxYaw = Math.max(maxYaw, f.yaw);
      maxBank = Math.max(maxBank, f.bank);
    });
    expect(s.yaw).toBeCloseTo(1.2, 2);
    expect(maxYaw).toBeLessThan(1.3);
    expect(maxBank).toBeGreaterThan(0.4);
    expect(Math.atan2(s.vel.z, s.vel.x)).toBeCloseTo(1.2, 1);
  });

  it('takes the short way round when aiming across the back', () => {
    const s = createFlight(vec3(0, 40, 0), 3);
    fly(s, 0.2, { aimYaw: -3 });
    expect(s.yawRate).toBeGreaterThan(0);
  });

  it('strafes right and climbs in the expected directions', () => {
    const s = fly(hovering(), 1, { strafe: 1, climb: 1 });
    expect(s.vel.z).toBeGreaterThan(10);
    expect(s.vel.y).toBeGreaterThan(10);
  });

  it('boost is faster, drains stamina, then locks until it recovers', () => {
    const s = hovering();
    let top = 0;
    fly(s, 1 / F.staminaDrain + 0.1, { throttle: 1, boost: true }, (f) => (top = Math.max(top, speedOf(f))));
    expect(top).toBeGreaterThan(F.cruiseSpeed * 1.4);
    expect(top).toBeLessThanOrEqual(F.boostSpeed + 0.01);
    expect(s.exhausted).toBe(true);
    fly(s, 0.5, { throttle: 1, boost: true });
    expect(s.boosting).toBe(false);
    fly(s, F.staminaDelay + F.staminaUnlock / F.staminaRecharge, { throttle: -1 });
    expect(s.exhausted).toBe(false);
  });

  it('dodges sideways once, then waits for the cooldown', () => {
    const right = fly(hovering(), F.dodgeTime, { dodge: 1 });
    expect(right.pos.z).toBeGreaterThan(5);
    const s = hovering();
    let starts = 0;
    let was = 0;
    fly(s, F.dodgeCooldown * 0.95, { dodge: -1 }, (f) => {
      if (f.dodgeLeft > was) starts++;
      was = f.dodgeLeft;
    });
    expect(starts).toBe(1);
    expect(s.pos.z).toBeLessThan(-5);
  });

  it('swings under the broom and back, and is slower while hanging', () => {
    const s = fly(hovering(), 2, { throttle: 1, sloth: true });
    expect(s.sloth).toBe(1);
    expect(speedOf(s)).toBeLessThan(F.cruiseSpeed * 0.8);
    fly(s, 0.5, { throttle: 1 });
    expect(s.sloth).toBe(0);
  });

  it('never goes below the ground, past the ceiling, or beyond the barrier', () => {
    for (const aim of [{ aimPitch: -1.3 }, { aimPitch: 1.3, climb: 1 }, { aimYaw: 1.5 }, { aimYaw: 0.4 }, { aimYaw: 3.1 }]) {
      fly(hovering(), 20, { throttle: 1, boost: true, ...aim }, (f) => {
        expect(f.pos.y).toBeGreaterThanOrEqual(F.minHeight);
        expect(f.pos.y).toBeLessThanOrEqual(CONFIG.pitch.hardCeiling);
        expect(distanceOutside(pitch, f.pos)).toBeLessThan(CONFIG.pitch.runOff + 0.5);
      });
    }
  });

  it('gives the same result every time', () => {
    const run = () => fly(hovering(), 5, { throttle: 1, aimYaw: 2, strafe: -1, boost: true });
    expect(run()).toEqual(run());
  });
});
