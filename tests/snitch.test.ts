import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { createSnitch } from '../src/sim/snitch';
import type { World } from '../src/sim/types';
import { length, sub, vec3 } from '../src/sim/vec3';
import { createWorld } from '../src/sim/world';
import { launch, openPlay, place, rider, run, types } from './helpers';

const S = CONFIG.snitch;

/** Open play with the Snitch out, still, and within a Seeker's reach. */
function withSnitch(show: 'glimpse' | 'sighting' = 'sighting', team: 0 | 1 = 0) {
  const w = openPlay();
  w.time = 400;
  w.snitch = { ...createSnitch(w.pitch, w.rng), pos: vec3(0, 30, 0), show, left: 30, shownAt: w.time };
  const seeker = rider(w, team, 'seeker');
  place(seeker, vec3(-1.2, 30, 0));
  return { w, seeker };
}
const grab = (w: World, seeker: ReturnType<typeof rider>) => run(w, 0.1, [[seeker, { main: true }]]);

describe('catching the Snitch', () => {
  it('is worth 150 and ends the match at once', () => {
    const { w, seeker } = withSnitch();
    expect(types(grab(w, seeker))).toContain('snitchCaught');
    expect(w.score).toEqual([150, 0]);
    expect(w.phase).toBe('over');
    expect(w.result).toMatchObject({ winner: 0, caughtBy: seeker.id });
    // Nothing counts afterwards, not even a goal already on its way, and the clock stops.
    const { centre } = w.pitch.hoops[4];
    launch(w, vec3(centre.x - 2, centre.y, centre.z), vec3(40, 0, 0));
    const { time } = w;
    run(w, 1);
    expect(w.score).toEqual([150, 0]);
    expect(w.time).toBe(time);
  });

  it('can be made by the losing team, who still lose', () => {
    const { w, seeker } = withSnitch('sighting', 1);
    w.score = [170, 10];
    grab(w, seeker);
    expect(w.score).toEqual([170, 160]);
    expect(w.result).toMatchObject({ winner: 0, caughtBy: seeker.id });
  });

  it('turns a deficit into a win when 150 is enough', () => {
    const { w, seeker } = withSnitch('sighting', 1);
    w.score = [140, 0];
    grab(w, seeker);
    expect(w.result?.winner).toBe(1);
  });

  it('is a draw when the totals are equal', () => {
    const { w, seeker } = withSnitch();
    w.score = [20, 170];
    grab(w, seeker);
    expect(w.score).toEqual([170, 170]);
    expect(w.result?.winner).toBeNull();
  });

  it('needs the reach: being close is not enough', () => {
    const { w } = withSnitch();
    run(w, 0.1);
    expect(w.result).toBeNull();
  });

  it('needs the right moment: a reach made too early misses', () => {
    const { w, seeker } = withSnitch();
    place(seeker, vec3(-20, 30, 0));
    run(w, CONFIG.actions.reachTime + 0.1, [[seeker, { main: true }]]);
    place(seeker, vec3(w.snitch!.pos.x - 1, w.snitch!.pos.y, w.snitch!.pos.z));
    run(w, 0.1, [[seeker, { main: true }]]);
    expect(w.result).toBeNull();
  });

  it('is only possible for Seekers', () => {
    const { w, seeker } = withSnitch();
    place(seeker, vec3(-60, 30, 0));
    for (const role of ['chaser', 'beater', 'keeper'] as const) {
      const r = rider(w, 0, role);
      place(r, w.snitch!.pos);
      run(w, 0.2, [[r, { main: true, secondary: true }]]);
      place(r, vec3(80, 4, 0));
    }
    expect(w.result).toBeNull();
  });

  it('is not possible during a glimpse', () => {
    const { w, seeker } = withSnitch('glimpse');
    grab(w, seeker);
    expect(w.result).toBeNull();
  });

  it('still counts while a goal is being celebrated', () => {
    const { w, seeker } = withSnitch();
    w.phase = 'goal';
    w.phaseLeft = 2;
    w.conceded = 1;
    grab(w, seeker);
    expect(w.result?.winner).toBe(0);
  });
});

describe('the Snitch itself', () => {
  it('stays hidden, then gives glimpses from minute 1 and sightings from minute 3', () => {
    const w = createWorld(2, 3);
    const seen: { at: number; catchable: boolean }[] = [];
    for (let t = 0; t < 420; t++) {
      for (const e of run(w, 1)) if (e.type === 'snitchSeen') seen.push({ at: w.time, catchable: e.catchable });
    }
    expect(seen[0].at).toBeGreaterThan(50);
    expect(seen[0].at).toBeLessThan(75);
    for (const s of seen) expect(s.catchable).toBe(s.at >= S.sightingsFrom);
    const first = seen.find((s) => s.catchable)!;
    expect(first.at).toBeLessThan(S.sightingsFrom + 40);
  });

  it('flees a Seeker, faster when fresh than when tired, and never leaves the pitch', () => {
    const topSpeed = (time: number) => {
      const { w, seeker } = withSnitch();
      w.time = time;
      let top = 0;
      for (let i = 0; i < 60; i++) {
        const s = w.snitch!;
        place(seeker, vec3(s.pos.x - 5, s.pos.y, s.pos.z));
        run(w, 0.05);
        top = Math.max(top, length(s.vel));
        expect(Math.hypot(s.pos.x / w.pitch.halfLength, s.pos.z / w.pitch.halfWidth)).toBeLessThan(1.05);
        expect(s.pos.y).toBeGreaterThanOrEqual(S.minHeight);
      }
      return top;
    };
    expect(topSpeed(S.sightingsFrom)).toBeGreaterThan(CONFIG.flight.boostSpeed);
    expect(topSpeed(S.tiredAt)).toBeLessThan(CONFIG.flight.boostSpeed);
  });
});

describe('Seekers', () => {
  const pair = () => {
    const w = openPlay();
    w.snitch = null;
    return { w, me: rider(w, 0, 'seeker'), rival: rider(w, 1, 'seeker') };
  };

  it('shoulder a rival who is alongside', () => {
    const { w, me, rival } = pair();
    place(me, vec3(0, 30, 0));
    place(rival, vec3(0, 30, 3));
    expect(types(run(w, 0.5, [[me, { secondary: true }]]))).toContain('barge');
    expect(rival.flight.pos.z).toBeGreaterThan(4);
  });

  it('crash a rival who follows a Wronski Feint into the ground, but not one who pulls up', () => {
    const dive = (pullUp: boolean) => {
      const { w, me, rival } = pair();
      place(me, vec3(0, 40, 0));
      place(rival, vec3(0, 40, 12));
      const events = run(w, 0.8, [[me, { secondary: true, aimPitch: -1.2, throttle: 1 }], [rival, { aimPitch: -1.2, throttle: 1 }]]);
      events.push(...run(w, 2.5, [[me, { aimPitch: 0.4, throttle: 1 }], [rival, { aimPitch: pullUp ? 0.4 : -1.2, throttle: 1 }]]));
      return events.filter((e) => e.type === 'crash');
    };
    const { rival, me } = pair();
    expect(dive(false)).toEqual([{ type: 'crash', rider: rival.id, by: me.id }]);
    expect(dive(true)).toEqual([]);
  });

  it('crash themselves if they never pull up', () => {
    const { w, me } = pair();
    place(me, vec3(0, 40, 0));
    expect(types(run(w, 3, [[me, { secondary: true, aimPitch: -1.2, throttle: 1 }]]))).toContain('crash');
    expect(me.stunLeft).toBeGreaterThan(0);
  });

  it('do not crash in an ordinary dive', () => {
    const { w, me } = pair();
    place(me, vec3(0, 40, 0));
    expect(types(run(w, 3, [[me, { aimPitch: -1.2, throttle: 1 }]]))).not.toContain('crash');
  });

  it('cannot touch the Quaffle', () => {
    const { w, me } = pair();
    place(me, vec3(0, 30, 0));
    Object.assign(w.quaffle, { pos: vec3(0, 30.2, 0), vel: vec3() });
    run(w, 0.3, [[me, { main: true }]]);
    expect(w.quaffle.holder).toBeNull();
  });

  it('line up seven a side', () => {
    const w = createWorld();
    for (const team of [0, 1]) {
      const roles = w.riders.filter((r) => r.team === team).map((r) => r.role).sort();
      expect(roles).toEqual(['beater', 'beater', 'chaser', 'chaser', 'chaser', 'keeper', 'seeker']);
    }
    expect(length(sub(w.riders[0].flight.pos, w.riders[7].flight.pos))).toBeGreaterThan(100);
  });
});
