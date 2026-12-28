import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { Brain } from '../src/sim/ai/brain';
import { createBludger } from '../src/sim/bludger';
import { callFoul } from '../src/sim/referee';
import { createSnitch } from '../src/sim/snitch';
import type { FoulName, GameEvent, Rider, World } from '../src/sim/types';
import { length, sub, vec3 } from '../src/sim/vec3';
import { stepWorld } from '../src/sim/world';
import { DT, hold, launch, openPlay, place, rider, run, types } from './helpers';

const R = CONFIG.referee;

function strict(fouls: World['fouls'] = 'full', seed = 1): World {
  const w = openPlay(seed);
  w.fouls = fouls;
  return w;
}
const called = (events: GameEvent[]): FoulName[] => events.flatMap((e) => (e.type === 'foul' ? [e.foul] : []));

describe('stooging', () => {
  const crowd = (w: World, count: number) => {
    const chasers = [0, 1, 2].map((slot) => rider(w, 0, 'chaser', slot));
    chasers.slice(0, count).forEach((c, i) => place(c, vec3(w.pitch.hoopX - 20, 30, i * 8 - 8)));
    hold(w, chasers[0]);
    return chasers;
  };

  it('is called when a second attacking Chaser stays in the scoring area', () => {
    const w = strict();
    const chasers = crowd(w, 2);
    const events = run(w, R.full.stoogingTime + 0.1);
    expect(called(events)).toEqual(['stooging']);
    // The one without the Quaffle is at fault, and the defenders get the penalty.
    expect(events).toContainEqual({ type: 'foul', foul: 'stooging', rider: chasers[1].id, victim: null });
    expect(w.penalty?.team).toBe(1);
  });

  it('is not called for one attacker, for leaving in time, or for defenders', () => {
    const one = strict();
    crowd(one, 1);
    expect(called(run(one, 3))).toEqual([]);

    const left = strict();
    const chasers = crowd(left, 2);
    const events = run(left, R.full.stoogingTime * 0.7);
    place(chasers[1], vec3(0, 30, 0));
    expect(called([...events, ...run(left, 2)])).toEqual([]);

    const defending = strict();
    crowd(defending, 3);
    hold(defending, rider(defending, 1, 'chaser'));
    expect(called(run(defending, 3))).toEqual([]);
  });

  it('allows longer with relaxed fouls', () => {
    const w = strict('relaxed');
    crowd(w, 2);
    expect(called(run(w, R.full.stoogingTime + 0.5))).toEqual([]);
    expect(called(run(w, R.relaxed.stoogingTime))).toEqual(['stooging']);
  });
});

describe('the other fouls', () => {
  it('blagging: reaching for a carrier from straight behind, but not from the side', () => {
    const grab = (x: number, z: number) => {
      const w = strict();
      const victim = rider(w, 1, 'chaser');
      const thief = rider(w, 0, 'chaser');
      place(victim, vec3(0, 30, 0));
      place(thief, vec3(x, 30, z));
      hold(w, victim);
      return called(run(w, 0.1, [[thief, { main: true }]]));
    };
    expect(grab(-2, 0)).toEqual(['blagging']);
    expect(grab(0, 2)).toEqual([]);
  });

  it('blatching: ramming an opponent at speed, but not a slow bump', () => {
    const ram = (speed: number) => {
      const w = strict();
      const by = rider(w, 0, 'chaser');
      place(by, vec3(-8, 30, 0));
      place(rider(w, 1, 'chaser'), vec3(0, 30, 0), Math.PI / 2);
      by.flight.vel = vec3(speed, 0, 0);
      return called(run(w, 0.8, [[by, { throttle: speed > 15 ? 1 : 0 }]]));
    };
    expect(ram(25)).toEqual(['blatching']);
    expect(ram(12)).toEqual([]);
  });

  it('blurting: leaning on an opponent alongside to push them off course', () => {
    const lean = (strafe: number) => {
      const w = strict();
      const by = rider(w, 0, 'chaser');
      const victim = rider(w, 1, 'chaser');
      place(by, vec3(0, 30, 0));
      place(victim, vec3(0, 30, 1.4));
      return called(run(w, 1.5, [[by, { strafe, throttle: 1 }], [victim, { throttle: 1 }]]));
    };
    expect(lean(1)).toEqual(['blurting']);
    expect(lean(0)).toEqual([]);
  });

  it('bumphing: batting a Bludger straight into the crowd', () => {
    const bat = (aimYaw: number) => {
      const w = strict();
      const beater = rider(w, 0, 'beater');
      w.riders.forEach((r) => place(r, vec3(0, 4, -40)));
      place(beater, vec3(0, 15, 30));
      w.bludgers = [{ ...createBludger(vec3(1, 15.5, 31)), restLeft: 5 }];
      const events = run(w, 0.7, [[beater, { aimYaw, main: true }]]);
      w.bludgers[0].pos = vec3(1, 15.5, 31);
      return called([...events, ...run(w, 1.2, [[beater, { aimYaw }]])]);
    };
    expect(bat(Math.PI / 2)).toEqual(['bumphing']);
    expect(bat(0)).toEqual([]);
  });

  it('cobbing: too many shoulder barges in a short time, though one or two are fair', () => {
    const w = strict();
    const by = rider(w, 0, 'chaser');
    const victim = rider(w, 1, 'chaser');
    const barge = () => {
      place(by, vec3(0, 30, 0));
      place(victim, vec3(0, 30, 2.5));
      by.act.bargeCooldown = 0;
      const events = run(w, 0.4, [[by, { secondary: true }]]);
      run(w, 0.1);
      return events;
    };
    const first = [...barge(), ...barge()];
    expect(types(first).filter((t) => t === 'barge')).toHaveLength(2);
    expect(called(first)).toEqual([]);
    expect(called(barge())).toEqual(['cobbing']);
  });

  it('flacking: a Keeper stopping the Quaffle through the hoop from behind, but not from in front', () => {
    const block = (side: number) => {
      const w = strict();
      const { centre } = w.pitch.hoops[4];
      place(rider(w, 1, 'keeper'), vec3(centre.x + side * 1.2, centre.y, centre.z), Math.PI);
      launch(w, vec3(centre.x - 8, centre.y, centre.z), vec3(30, 0, 0));
      return called(run(w, 0.5));
    };
    expect(block(1)).toEqual(['flacking']);
    expect(block(-1)).toEqual([]);
  });

  it('haversacking: carrying the Quaffle through a hoop, which does not score', () => {
    const w = strict('relaxed');
    const chaser = rider(w, 0, 'chaser');
    const { centre } = w.pitch.hoops[4];
    place(chaser, vec3(centre.x - 10, centre.y, centre.z));
    hold(w, chaser);
    expect(called(run(w, 1.4, [[chaser, { throttle: 1 }]]))).toEqual(['haversacking']);
    expect(w.score).toEqual([0, 0]);
  });

  it('snitchnip: anyone but a Seeker reaching the Snitch', () => {
    for (const role of ['chaser', 'seeker'] as const) {
      const w = strict('relaxed');
      w.time = 400;
      w.snitch = { ...createSnitch(w.pitch, w.rng), pos: vec3(0, 30, 0), show: 'sighting', left: 30, shownAt: 400 };
      const r = rider(w, 0, role);
      place(r, vec3(-1, 30, 0));
      expect(called(run(w, 0.1, [[r, { main: true }]]))).toEqual(role === 'chaser' ? ['snitchnip'] : []);
      expect(w.result === null).toBe(role === 'chaser');
    }
  });
});

describe('penalties', () => {
  const award = (seed = 1) => {
    const w = strict('full', seed);
    const by = rider(w, 1, 'chaser');
    const victim = rider(w, 0, 'chaser', 2);
    hold(w, victim);
    callFoul(w, 'blagging', by, victim);
    return { w, victim, keeper: rider(w, 1, 'keeper') };
  };
  const setUp = (seed = 1) => {
    const a = award(seed);
    a.w.bludgers = [createBludger(vec3(0, 28, 6))];
    run(a.w, R.announce + 0.05);
    return { ...a, taker: a.w.riders[a.w.penalty!.taker] };
  };

  it('stop play, then put the fouled Chaser in the central circle with the Quaffle', () => {
    const { w, victim } = award();
    expect(w.phase).toBe('foul');
    expect(w.quaffle.holder).toBeNull();
    run(w, R.announce + 0.05);
    expect(w.phase).toBe('penalty');
    expect(w.penalty).toMatchObject({ team: 0, taker: victim.id });
    expect(w.quaffle.holder).toBe(victim.id);
    expect(Math.hypot(victim.flight.pos.x, victim.flight.pos.z)).toBeLessThan(w.pitch.centreCircleRadius);
  });

  it('go to the player if they are a Chaser on that side', () => {
    const w = strict();
    const me = rider(w, 0, 'chaser', 0);
    w.player = me.id;
    callFoul(w, 'blatching', rider(w, 1, 'chaser'), rider(w, 0, 'seeker'));
    expect(w.penalty?.taker).toBe(me.id);
  });

  it('are between only the Chaser and the Keeper: nobody else moves, nor do the Bludgers', () => {
    const { w, taker, keeper } = setUp();
    const free = new Set([taker.id, keeper.id]);
    const before = w.riders.map((r) => r.flight.pos);
    const bludger = w.bludgers[0].pos;
    run(w, 1.5, w.riders.map((r): [Rider, object] => [r, { throttle: 1, main: true, aimYaw: r.flight.yaw }]));
    w.riders.forEach((r, i) => {
      const moved = length(sub(r.flight.pos, before[i]));
      if (free.has(r.id)) expect(moved).toBeGreaterThan(3);
      else expect(moved).toBeLessThan(0.5);
    });
    expect(w.bludgers[0].pos).toEqual(bludger);
  });

  it('score 10 when the shot goes in, then the Keeper restarts', () => {
    const { w, keeper } = setUp();
    const { centre } = w.pitch.hoops[3];
    place(keeper, vec3(w.pitch.hoopX - 4, centre.y, 9));
    launch(w, vec3(centre.x - 6, centre.y, centre.z), vec3(40, 0, 0));
    const events = run(w, 0.4);
    expect(types(events)).toContain('goal');
    expect(w.score).toEqual([10, 0]);
    expect(w.penalty).toBeNull();
    run(w, CONFIG.match.goalPause);
    expect(w.phase).toBe('play');
    expect(w.quaffle.holder).toBe(keeper.id);
  });

  it('end with a save, and the Keeper has the Quaffle', () => {
    const { w, keeper } = setUp();
    launch(w, vec3(keeper.flight.pos.x - 8, keeper.flight.pos.y, 0), vec3(30, 0, 0));
    const events = run(w, 0.5);
    expect(types(events)).toEqual(expect.arrayContaining(['save', 'penaltyMissed']));
    expect(w.phase).toBe('play');
    expect(w.quaffle.holder).toBe(keeper.id);
    expect(w.score).toEqual([0, 0]);
  });

  it('allow one throw only, and run out of time', () => {
    const { w, taker } = setUp();
    launch(w, vec3(0, 25, 0), vec3(0, 20, 5));
    place(taker, vec3(0, 26, 0));
    run(w, 0.3);
    expect(w.quaffle.holder).not.toBe(taker.id);
    expect(types(run(w, R.penaltyFlight))).toContain('penaltyMissed');

    const slow = setUp();
    expect(types(run(slow.w, R.penaltyTime + 0.2))).toContain('penaltyMissed');
    expect(slow.w.phase).toBe('play');
  });

  it('are played out properly by AI, some scored and some not', () => {
    let goals = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const { w } = setUp(seed);
      const brain = new Brain(['normal', 'normal']);
      for (let i = 0; i < 25 / DT && w.penalty; i++) stepWorld(w, brain.commands(w, null, DT), DT);
      expect(w.penalty).toBeNull();
      goals += w.score[0] / 10;
    }
    expect(goals).toBeGreaterThan(3);
    expect(goals).toBeLessThan(19);
  });
});
