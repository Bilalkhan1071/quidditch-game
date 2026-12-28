import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { createBludger } from '../src/sim/bludger';
import type { Bludger, GameEvent, World } from '../src/sim/types';
import { add, length, scale, sub, vec3, type Vec3 } from '../src/sim/vec3';
import { createWorld } from '../src/sim/world';
import { hold, openPlay, place, rider, run, types } from './helpers';

const B = CONFIG.bludger;

function addBludger(w: World, pos: Vec3, vel: Vec3 = vec3()): Bludger {
  const b = { ...createBludger(pos), vel };
  w.bludgers.push(b);
  return b;
}
const knocks = (events: GameEvent[]) => events.filter((e) => e.type === 'knock');
const kept = (command: object, lead = 0) => {
  const w = openPlay();
  const target = rider(w, 1, 'chaser');
  place(target, vec3(0, 30, 0));
  addBludger(w, vec3(-14, 30.45, 0), vec3(B.huntSpeed, 0, 0));
  run(w, lead);
  return knocks(run(w, 0.8 - lead, [[target, command]])).length === 0;
};

describe('Bludgers', () => {
  it('there are two, and they wait for the release', () => {
    const w = createWorld();
    const before = structuredClone(w.bludgers.map((b) => b.pos));
    expect(before).toHaveLength(2);
    run(w, CONFIG.match.kickoffDelay - 0.2);
    expect(w.bludgers.map((b) => b.pos)).toEqual(before);
  });

  it.each([0, 1] as const)('go for the nearest player, whichever team (%i)', (team) => {
    const w = openPlay();
    const near = rider(w, team, 'chaser');
    place(near, vec3(20, 30, 0));
    place(rider(w, team === 0 ? 1 : 0, 'chaser'), vec3(-45, 30, 0));
    const b = addBludger(w, vec3(0, 30, 0));
    expect(knocks(run(w, 3))[0]).toMatchObject({ rider: near.id, by: null });
    expect(b.restLeft).toBeGreaterThan(0);
  });

  it('knock the Quaffle loose and take away control briefly, then the rider recovers', () => {
    const w = openPlay();
    const carrier = rider(w, 0, 'chaser');
    place(carrier, vec3(0, 30, 0));
    hold(w, carrier);
    addBludger(w, vec3(-6, 30.45, 0), vec3(B.huntSpeed, 0, 0));
    const events = run(w, 0.4);
    expect(types(events)).toContain('knock');
    expect(w.quaffle.holder).toBeNull();
    const yaw = carrier.flight.yaw;
    run(w, 0.5, [[carrier, { aimYaw: 2, throttle: 1, main: true }]]);
    expect(carrier.flight.yaw).toBeCloseTo(yaw, 1);
    run(w, B.stunTime);
    expect(carrier.stunLeft).toBe(0);
    run(w, 1, [[carrier, { aimYaw: 2, throttle: 1 }]]);
    expect(carrier.flight.yaw).toBeCloseTo(2, 1);
    expect(w.riders).toHaveLength(12);
  });

  it('can be avoided with a barrel roll or a Sloth Grip Roll, but not by doing nothing', () => {
    expect(kept({})).toBe(false);
    expect(kept({ dodge: 1 }, 0.35)).toBe(true);
    expect(kept({ sloth: true })).toBe(true);
  });

  it('learn to hit a rider who hangs under the broom for too long', () => {
    const w = openPlay();
    const target = rider(w, 1, 'chaser');
    place(target, vec3(0, 30, 0));
    addBludger(w, vec3(-50, 30, 0));
    expect(knocks(run(w, 12, [[target, { sloth: true }]])).length).toBeGreaterThan(0);
  });

  it('leave a rider alone just after hitting them', () => {
    const w = openPlay();
    const target = rider(w, 0, 'chaser');
    w.riders.forEach((r) => r !== target && place(r, vec3(-100, 4, 0)));
    place(target, vec3(60, 30, 0));
    addBludger(w, vec3(55, 30, 0));
    addBludger(w, vec3(65, 30, 0));
    const events = run(w, B.stunTime + B.stunSafe - 0.2);
    expect(knocks(events).filter((e) => 'rider' in e && e.rider === target.id)).toHaveLength(1);
  });

  it('do not rob a Keeper who is protected while restarting', () => {
    const w = openPlay();
    const keeper = rider(w, 1, 'keeper');
    place(keeper, vec3(100, 30, 0));
    hold(w, keeper);
    w.quaffle.protectedFor = 5;
    addBludger(w, vec3(94, 30.45, 0), vec3(B.huntSpeed, 0, 0));
    run(w, 0.6);
    expect(w.quaffle.holder).toBe(keeper.id);
  });

  it('stay inside the stadium', () => {
    const w = openPlay();
    const b = addBludger(w, vec3(0, 30, 40), vec3(0, 10, 45));
    b.struckLeft = 5;
    for (let i = 0; i < 40; i++) {
      run(w, 0.1);
      expect(Math.abs(b.pos.z)).toBeLessThan(w.pitch.halfWidth + CONFIG.pitch.runOff + 1);
      expect(b.pos.y).toBeGreaterThan(0);
    }
  });
});

describe('Beaters', () => {
  /** A Beater at the centre facing +x, with a Bludger flying at them and an opponent to aim at. */
  const setUp = (victimAt = vec3(35, 30, 6)) => {
    const w = openPlay();
    const beater = rider(w, 0, 'beater');
    const victim = rider(w, 1, 'chaser');
    place(beater, vec3(0, 30, 0));
    place(victim, victimAt);
    const b = addBludger(w, vec3(9, 30.45, 0), vec3(-B.huntSpeed, 0, 0));
    return { w, beater, victim, b };
  };
  const aim = Math.atan2(6, 35);
  const bat = (events: GameEvent[]) => events.find((e) => e.type === 'bat');

  it('sends a well timed hit into the opponent being aimed at', () => {
    const { w, beater, victim } = setUp();
    run(w, 0.25, [[beater, { aimYaw: aim, main: true }]]);
    const events = run(w, 1.6, [[beater, { aimYaw: aim }]]);
    expect(bat(events)).toMatchObject({ rider: beater.id, back: false });
    expect(knocks(events)[0]).toEqual({ type: 'knock', rider: victim.id, by: beater.id });
  });

  it('misses if the swing comes too early, and gets hit', () => {
    const { w, beater, b } = setUp(vec3(-60, 30, 0));
    b.pos = vec3(20, 30.45, 0);
    run(w, 0.05, [[beater, { main: true }]]);
    const events = run(w, 1.4);
    expect(bat(events)).toBeUndefined();
    expect(knocks(events)[0]).toMatchObject({ rider: beater.id });
  });

  it('hits harder after a longer wind-up', () => {
    const speedAfter = (hold: number) => {
      const { w, beater, b } = setUp();
      b.pos = vec3(200, 30, 0);
      run(w, hold, [[beater, { aimYaw: aim, main: true }]]);
      b.pos = vec3(2, 30, 0);
      run(w, 0.04, [[beater, { aimYaw: aim }]]);
      return length(b.vel);
    };
    expect(speedAfter(0.7)).toBeGreaterThan(speedAfter(0.05) + 8);
  });

  it('does a Bludger Backbeat: the ball goes behind', () => {
    const { w, beater, victim } = setUp(vec3(-35, 30, 0));
    run(w, 0.15);
    const events = run(w, 1.6, [[beater, { secondary: true }]]);
    expect(bat(events)).toMatchObject({ back: true });
    expect(knocks(events)[0]).toEqual({ type: 'knock', rider: victim.id, by: beater.id });
  });

  it('does a Dopplebeater Defence when both swing together, for a harder hit', () => {
    const hit = (together: boolean) => {
      const { w, beater, b } = setUp();
      const partner = rider(w, 0, 'beater', 1);
      if (together) place(partner, vec3(0, 30, 3));
      const both = (command: object): [typeof beater, object][] => [[beater, command], [partner, command]];
      run(w, 0.25, both({ aimYaw: aim, main: true }));
      const events = run(w, 0.15, both({ aimYaw: aim }));
      return { double: (bat(events) as { double?: boolean } | undefined)?.double, speed: length(b.vel) };
    };
    const alone = hit(false);
    const pair = hit(true);
    expect(alone.double).toBe(false);
    expect(pair.double).toBe(true);
    expect(pair.speed).toBeGreaterThan(alone.speed * 1.2);
  });

  it('defends a teammate by drawing the Bludger away', () => {
    const { w, beater, b } = setUp();
    const mate = rider(w, 0, 'chaser');
    place(mate, vec3(20, 30, 20));
    b.pos = vec3(24, 30, 26);
    b.vel = vec3();
    b.target = mate.id;
    b.retarget = 1;
    const events = run(w, 0.1, [[beater, { secondary: true }]]);
    expect(events).toContainEqual({ type: 'guard', rider: beater.id, mate: mate.id });
    run(w, 0.5);
    expect(b.target).toBe(beater.id);
  });

  it('cannot touch the Quaffle', () => {
    const w = openPlay();
    const beater = rider(w, 0, 'beater');
    place(beater, vec3(0, 30, 0));
    Object.assign(w.quaffle, { pos: vec3(0, 30.2, 0), vel: vec3() });
    run(w, 0.3, [[beater, { main: true }]]);
    expect(w.quaffle.holder).toBeNull();
  });

  it('a hit aimed by angle flies where it is pointed', () => {
    const { w, beater, b, victim } = setUp();
    place(victim, vec3(0, 4, 40));
    b.pos = vec3(2, 31, 0);
    run(w, 0.05, [[beater, { aimYaw: 0.8, main: true }]]);
    run(w, 0.05, [[beater, { aimYaw: 0.8 }]]);
    const flown = sub(add(b.pos, scale(b.vel, 1)), b.pos);
    expect(Math.atan2(flown.z, flown.x)).toBeCloseTo(0.8, 1);
  });
});

describe('a hovering rider', () => {
  it.each([[5, 0, 0], [0, 6, 0], [-8, 2, 5], [0, -7, 3], [3, 0, -12]])('is always reached from (%i, %i, %i), never circled', (x, y, z) => {
    const w = openPlay();
    const target = rider(w, 0, 'chaser');
    place(target, vec3(60, 30, 0));
    addBludger(w, vec3(60 + x, 30 + y, z), vec3(0, 0, B.huntSpeed));
    expect(knocks(run(w, 4))[0]).toMatchObject({ rider: target.id });
  });
});
