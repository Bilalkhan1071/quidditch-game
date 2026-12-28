import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { inScoringArea } from '../src/sim/pitch';
import { vec3 } from '../src/sim/vec3';
import { createWorld } from '../src/sim/world';
import { hold, launch, openPlay, place, rider, run, types } from './helpers';

const R = CONFIG.pitch.hoopRadius;

describe('goal detection', () => {
  it.each([0, 1, 2, 3, 4, 5])('hoop %i scores 10 for the team attacking it', (i) => {
    const w = openPlay();
    const { centre, team } = w.pitch.hoops[i];
    const towards = Math.sign(centre.x);
    launch(w, vec3(centre.x - towards * 5, centre.y, centre.z), vec3(towards * 40, 0, 0));
    expect(types(run(w, 0.3))).toContain('goal');
    expect(w.score[team]).toBe(0);
    expect(w.score[team === 0 ? 1 : 0]).toBe(10);
  });

  const w0 = openPlay();
  const { centre: c } = w0.pitch.hoops[4];
  const goalFrom = (pos: { x: number; y: number; z: number }, vel: { x: number; y: number; z: number }) => {
    const w = openPlay();
    launch(w, pos, vel);
    return types(run(w, 0.5)).includes('goal');
  };

  it('counts at any speed, including faster than a hoop-width per tick', () => {
    expect(goalFrom(vec3(c.x - 2, c.y, c.z), vec3(6, 1, 0))).toBe(true);
    expect(goalFrom(vec3(c.x - 30, c.y, c.z), vec3(300, 0, 0))).toBe(true);
  });

  it('counts a goal scored from behind the hoops', () => {
    expect(goalFrom(vec3(c.x + 5, c.y, c.z), vec3(-40, 0, 0))).toBe(true);
  });

  it('does not count passing over, under or beside the ring', () => {
    for (const [y, z] of [[R + 1, 0], [-R - 1, 1], [0, R + 1], [0, -R - 1]]) {
      expect(goalFrom(vec3(c.x - 5, c.y + y, c.z + z), vec3(40, 0, 0))).toBe(false);
    }
  });

  it('bounces off the rim instead of scoring', () => {
    const w = openPlay();
    launch(w, vec3(c.x - 5, c.y + R, c.z), vec3(40, 0.5, 0));
    expect(types(run(w, 0.3))).not.toContain('goal');
    expect(w.quaffle.vel.x).toBeLessThan(0);
  });

  it('needs the whole Quaffle through: a catch in the ring is no goal', () => {
    const w = openPlay();
    const keeper = rider(w, 1, 'keeper');
    place(keeper, vec3(c.x + 1, c.y, c.z));
    launch(w, vec3(c.x - 5, c.y, c.z), vec3(30, 0, 0));
    const seen = types(run(w, 0.4));
    expect(seen).toContain('save');
    expect(seen).not.toContain('goal');
  });

  it('does not count carrying it through', () => {
    const w = openPlay();
    const chaser = rider(w, 0, 'chaser');
    place(chaser, vec3(c.x - 10, c.y, c.z));
    hold(w, chaser);
    const seen = types(run(w, 1.4, [[chaser, { throttle: 1 }]]));
    expect(chaser.flight.pos.x).toBeGreaterThan(c.x + 1);
    expect(seen).not.toContain('goal');
    expect(w.score).toEqual([0, 0]);
  });

  it('counts only once', () => {
    const w = openPlay();
    launch(w, vec3(c.x - 5, c.y, c.z), vec3(40, 0, 0));
    run(w, 2);
    expect(w.score).toEqual([10, 0]);
  });
});

describe('restarts', () => {
  const concede = () => {
    const w = openPlay();
    const { centre } = w.pitch.hoops[4];
    launch(w, vec3(centre.x - 5, centre.y, centre.z), vec3(40, 0, 0));
    return { w, keeper: rider(w, 1, 'keeper') };
  };

  it('gives the Quaffle to the conceding Keeper after the pause', () => {
    const { w, keeper } = concede();
    place(keeper, vec3(w.pitch.hoopX - 4, 20, 8));
    run(w, 1);
    expect(w.phase).toBe('goal');
    run(w, CONFIG.match.goalPause);
    expect(w.phase).toBe('play');
    expect(w.quaffle.holder).toBe(keeper.id);
  });

  it('protects the restarting Keeper from steals, then stops', () => {
    const { w, keeper } = concede();
    place(keeper, vec3(w.pitch.hoopX - 4, 20, 8));
    run(w, CONFIG.match.goalPause + 0.5);
    const thief = rider(w, 0, 'chaser');
    const attempt = () => {
      for (let i = 0; i < 12 && w.quaffle.holder === keeper.id; i++) {
        place(thief, vec3(keeper.flight.pos.x - 1.6, 20, 8));
        thief.act.reachCooldown = 0;
        run(w, 0.05, [[thief, { main: true }]]);
        run(w, 0.05);
      }
    };
    attempt();
    expect(w.quaffle.holder).toBe(keeper.id);
    w.quaffle.protectedFor = 0;
    attempt();
    expect(w.quaffle.holder).toBe(thief.id);
  });

  it('waits by the hoops if the Keeper has wandered off, and only they can take it', () => {
    const { w, keeper } = concede();
    run(w, CONFIG.match.goalPause + 0.5);
    expect(w.quaffle.reserved).toMatchObject({ team: 1, keeperOnly: true });
    expect(inScoringArea(w.pitch, 1, w.quaffle.pos)).toBe(true);
    const spot = w.quaffle.pos;
    for (const r of [rider(w, 0, 'chaser'), rider(w, 1, 'chaser')]) {
      place(r, spot);
      run(w, 0.1);
      expect(w.quaffle.holder).toBeNull();
      place(r, vec3(0, 4, 0));
    }
    place(keeper, spot);
    run(w, 0.1);
    expect(w.quaffle.holder).toBe(keeper.id);
  });

  it('gives the Quaffle to the other team when it is carried out', () => {
    const w = openPlay();
    const chaser = rider(w, 0, 'chaser');
    place(chaser, vec3(0, 20, w.pitch.halfWidth - 1), Math.PI / 2);
    hold(w, chaser);
    const events = run(w, 1, [[chaser, { throttle: 1 }]]);
    expect(events).toContainEqual({ type: 'out', to: 1, carried: true });
    expect(w.quaffle.reserved?.team).toBe(1);
    // The offender cannot take it back, but an opponent can.
    place(chaser, w.quaffle.pos);
    run(w, 0.2);
    expect(w.quaffle.holder).toBeNull();
    place(chaser, vec3(0, 4, 0));
    const rival = rider(w, 1, 'chaser');
    place(rival, w.quaffle.pos);
    run(w, 0.1);
    expect(w.quaffle.holder).toBe(rival.id);
  });

  it('does the same when it is thrown out', () => {
    const w = openPlay();
    launch(w, vec3(0, 20, 45), vec3(0, 0, 40), 1);
    expect(run(w, 1)).toContainEqual({ type: 'out', to: 0, carried: false });
  });

  it('frees an award nobody collects', () => {
    const w = openPlay();
    launch(w, vec3(0, 20, 45), vec3(0, 0, 40), 1);
    run(w, CONFIG.match.reservedTime + 1);
    expect(w.quaffle.reserved).toBeNull();
  });

  it('starts with a hover, then releases the Quaffle', () => {
    const w = createWorld();
    const chaser = rider(w, 0, 'chaser');
    const before = chaser.flight.pos;
    run(w, CONFIG.match.kickoffDelay - 0.2, [[chaser, { throttle: 1, boost: true }]]);
    expect(chaser.flight.pos).toEqual(before);
    expect(types(run(w, 0.5))).toContain('release');
    expect(w.phase).toBe('play');
  });
});
