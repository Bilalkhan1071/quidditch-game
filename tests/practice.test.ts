import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/config';
import { Brain } from '../src/sim/ai/brain';
import { createPractice } from '../src/sim/practice';
import type { Role } from '../src/sim/types';
import { stepWorld } from '../src/sim/world';
import { DT, types } from './helpers';

/** Let a Hard AI play the drill in the player's place. */
function playDrill(role: Role, team: 0 | 1, seconds: number) {
  const w = createPractice(role, team, 2, 4, 'easy');
  const rivals = new Brain(['easy', 'easy']);
  const player = new Brain(['hard', 'hard']);
  const seen: string[] = [];
  let t = 0;
  for (; t < seconds && w.phase !== 'over'; t += DT) {
    const commands = rivals.commands(w, w.player, DT);
    commands.set(w.player!, player.commands(w, null, DT).get(w.player!)!);
    stepWorld(w, commands, DT);
    seen.push(...types(w.events));
  }
  return { w, seen, t };
}

describe('practice', () => {
  it.each(['chaser', 'keeper', 'beater', 'seeker'] as const)('%s drill can be completed, and only by doing the job', (role) => {
    const { w, seen } = playDrill(role, 0, 400);
    expect(w.phase).toBe('over');
    expect(w.practice!.done).toBe(CONFIG.practice.goals[role]);
    expect(w.result).toBeNull();
    const act = { chaser: 'goal', keeper: 'drill', beater: 'knock', seeker: 'snitchCaught' }[role];
    expect(seen.filter((e) => e === act).length).toBeGreaterThanOrEqual(CONFIG.practice.goals[role]);
  });

  it('works from the other end too', () => {
    expect(playDrill('chaser', 1, 300).w.phase).toBe('over');
  });

  it('never counts progress if the player does nothing', () => {
    for (const role of ['chaser', 'beater', 'seeker'] as const) {
      const w = createPractice(role, 0, 2, 4, 'easy');
      const rivals = new Brain(['easy', 'easy']);
      for (let i = 0; i < 40 / DT; i++) stepWorld(w, rivals.commands(w, w.player, DT), DT);
      expect(w.practice!.done).toBe(0);
    }
  });
});
