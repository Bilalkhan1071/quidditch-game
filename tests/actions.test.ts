import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { aimOrigin } from '../src/sim/actions';
import type { World } from '../src/sim/types';
import { length, sub, vec3 } from '../src/sim/vec3';
import { hold, launch, openPlay, place, rider, run, types } from './helpers';

const A = CONFIG.actions;
const speed = (w: World) => length(w.quaffle.vel);

describe('the Quaffle', () => {
  it('falls slowly when dropped', () => {
    const w = openPlay();
    Object.assign(w.quaffle, { pos: vec3(0, 60, 0), vel: vec3() });
    run(w, 5);
    expect(-w.quaffle.vel.y).toBeCloseTo(CONFIG.quaffle.fallSpeed, 1);
    expect(w.quaffle.pos.y).toBeGreaterThan(35);
  });

  it('is caught by a rider it reaches', () => {
    const w = openPlay();
    const chaser = rider(w, 1, 'chaser');
    place(chaser, vec3(10, 20, 0));
    launch(w, vec3(0, 20.3, 0), vec3(30, 0, 0));
    expect(types(run(w, 0.6))).toContain('catch');
    expect(w.quaffle.holder).toBe(chaser.id);
  });
});

describe('Chaser', () => {
  const carrier = () => {
    const w = openPlay();
    const chaser = rider(w, 0, 'chaser');
    place(chaser, vec3(80, 28, 0));
    hold(w, chaser);
    return { w, chaser };
  };

  it('throws harder the longer the button is held', () => {
    const throwAfter = (seconds: number) => {
      const { w, chaser } = carrier();
      run(w, seconds, [[chaser, { main: true }]]);
      run(w, 0.02);
      return speed(w);
    };
    expect(throwAfter(0.05)).toBeLessThan(A.shotSpeedMin + 4);
    expect(throwAfter(A.chargeTime + 0.2)).toBeGreaterThan(A.shotSpeedMax - 1);
  });

  it('scores by aiming the reticle at a hoop from distance', () => {
    const { w, chaser } = carrier();
    const hoop = w.pitch.hoops[5].centre;
    const d = sub(hoop, aimOrigin(chaser));
    const aim = { aimYaw: Math.atan2(d.z, d.x), aimPitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) };
    run(w, 0.6, [[chaser, { ...aim, main: true }]]);
    expect(types(run(w, 2, [[chaser, aim]]))).toContain('goal');
  });

  it('keeps the Quaffle on a fake shot', () => {
    const { w, chaser } = carrier();
    run(w, 0.4, [[chaser, { main: true }]]);
    const seen = types(run(w, 0.1, [[chaser, { main: true, secondary: true }]]));
    seen.push(...types(run(w, 0.3)));
    expect(seen).toContain('fake');
    expect(seen).not.toContain('throw');
    expect(w.quaffle.holder).toBe(chaser.id);
  });

  it('passes to the teammate being aimed at, even a moving one', () => {
    const { w, chaser } = carrier();
    const near = rider(w, 0, 'chaser', 1);
    const target = rider(w, 0, 'chaser', 2);
    place(chaser, vec3(0, 28, 0));
    hold(w, chaser);
    place(near, vec3(20, 28, 25));
    place(target, vec3(15, 30, -12));
    target.flight.vel = vec3(CONFIG.flight.cruiseSpeed, 0, 0);
    const aim = Math.atan2(-12, 15);
    run(w, 0.05, [[chaser, { aimYaw: aim, secondary: true }], [target, { throttle: 1 }]]);
    expect(w.quaffle.receiver).toBe(target.id);
    run(w, 2.2, [[target, { throttle: 1 }]]);
    expect(w.quaffle.holder).toBe(target.id);
  });

  it('throws a Reverse Pass over the shoulder', () => {
    const { w, chaser } = carrier();
    const ahead = rider(w, 0, 'chaser', 1);
    const behind = rider(w, 0, 'chaser', 2);
    place(ahead, vec3(100, 28, 0));
    place(behind, vec3(60, 28, 3));
    const events = run(w, 1.2, [[chaser, { behind: true, secondary: true }]]);
    expect(events).toContainEqual({ type: 'throw', kind: 'reverse', rider: chaser.id });
    expect(w.quaffle.holder).toBe(behind.id);
  });

  it('does a Porskoff Ploy: climbs, then drops it to a teammate below', () => {
    const { w, chaser } = carrier();
    const ahead = rider(w, 0, 'chaser', 1);
    const below = rider(w, 0, 'chaser', 2);
    place(ahead, vec3(100, 28, 0));
    place(below, vec3(82, 14, 2));
    run(w, 0.5, [[chaser, { climb: 1 }]]);
    const events = run(w, 1, [[chaser, { climb: 1, secondary: true }]]);
    expect(events).toContainEqual({ type: 'throw', kind: 'ploy', rider: chaser.id });
    expect(w.quaffle.holder).toBe(below.id);
  });

  it('can steal from an opponent in reach, but not one who is barrel rolling', () => {
    const steals = (dodge: 0 | 1, gap: number) => {
      let count = 0;
      for (let seed = 1; seed <= 40; seed++) {
        const w = openPlay(seed);
        const victim = rider(w, 0, 'chaser');
        const thief = rider(w, 1, 'chaser');
        place(victim, vec3(0, 28, 0));
        place(thief, vec3(-gap, 28, 0));
        hold(w, victim);
        run(w, 0.02, [[victim, { dodge }]]);
        if (types(run(w, 0.1, [[thief, { main: true }], [victim, {}]])).includes('steal')) count++;
      }
      return count;
    };
    expect(steals(0, 2)).toBeGreaterThan(10);
    expect(steals(0, 2)).toBeLessThan(30);
    expect(steals(1, 2)).toBe(0);
    expect(steals(0, 6)).toBe(0);
  });

  it('barges an opponent alongside, but not one straight ahead', () => {
    const bargeAt = (x: number, z: number) => {
      const w = openPlay();
      const by = rider(w, 0, 'chaser');
      place(by, vec3(0, 28, 0));
      place(rider(w, 1, 'chaser'), vec3(x, 28, z));
      return types(run(w, 0.5, [[by, { secondary: true }]]));
    };
    expect(bargeAt(0, 3)).toContain('barge');
    expect(bargeAt(3, 0)).not.toContain('barge');
  });
});

describe('Keeper', () => {
  const shotPast = (offset: number, command: object, shotSpeed = 35) => {
    const w = openPlay();
    const keeper = rider(w, 1, 'keeper');
    const { centre } = w.pitch.hoops[4];
    place(keeper, vec3(centre.x - 4, centre.y, offset), Math.PI);
    launch(w, vec3(centre.x - 18, centre.y + 0.2, 0), vec3(shotSpeed, 0, 0));
    return { w, keeper, seen: types(run(w, 0.9, [[keeper, command]])) };
  };

  it('dives across to save a shot that would otherwise go in', () => {
    expect(shotPast(5, {}).seen).toContain('goal');
    const { seen, w, keeper } = shotPast(5, { main: true });
    expect(seen).toContain('save');
    expect(w.quaffle.holder).toBe(keeper.id);
  });

  it('punches away what is too fast to hold', () => {
    const { seen, w } = shotPast(0.5, {}, 47);
    expect(seen).toEqual(expect.arrayContaining(['save', 'punch']));
    expect(seen).not.toContain('goal');
    expect(w.quaffle.vel.x).toBeLessThan(0);
  });

  it('blocks a wider area with Starfish and Stick, but cannot hold the ball or keep it up', () => {
    expect(shotPast(2.6, {}).seen).toContain('goal');
    const { seen, w, keeper } = shotPast(2.6, { secondary: true });
    expect(seen).toContain('punch');
    expect(w.quaffle.holder).not.toBe(keeper.id);
    run(w, A.starfishTime, [[keeper, { secondary: true }]]);
    expect(keeper.act.starfishLeft).toBe(0);
  });
});
