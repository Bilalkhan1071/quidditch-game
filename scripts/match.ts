import { CONFIG, type Difficulty } from '../src/config';
import { Brain } from '../src/sim/ai/brain';
import { inScoringArea, type TeamId } from '../src/sim/pitch';
import { createWorld, stepWorld } from '../src/sim/world';

export interface MatchOptions {
  seed: number;
  minutes: number;
  levels: [Difficulty, Difficulty];
  scale?: number;
}

/** One AI-only match, summarised. Shared by the balancing script and the tests. */
export function playMatch({ seed, minutes, levels, scale }: MatchOptions) {
  const w = createWorld(scale, seed, CONFIG.bludger.pace[levels[1]]);
  const brain = new Brain(levels);
  const dt = 1 / CONFIG.sim.hz;
  const count = {
    home: 0, away: 0, shots: 0, saves: 0, passes: 0, tricks: 0, catches: 0, steals: 0, barges: 0, bats: 0, doubles: 0, backbeats: 0, homeKnocks: 0, awayKnocks: 0, wildKnocks: 0, fakes: 0,
    outs: 0, carriedOut: 0,
    homeShots: 0, awayShots: 0, homePasses: 0, awayPasses: 0, homeLost: 0, awayLost: 0, homeSaves: 0, awaySaves: 0, looseTime: 0, crowded: 0, longestIdle: 0,
  };
  let lastEvent = 0;
  let passing: TeamId | null = null;
  for (let i = 0; i < minutes * 60 * CONFIG.sim.hz; i++) {
    stepWorld(w, brain.commands(w, null, dt), dt);
    for (const e of w.events) {
      lastEvent = w.time;
      if (e.type === 'throw') {
        const home = w.riders[e.rider].team === 0;
        passing = e.kind === 'shot' ? null : w.riders[e.rider].team;
        if (e.kind === 'shot') {
          count.shots++;
          count[home ? 'homeShots' : 'awayShots']++;
        } else {
          count.passes++;
          count[home ? 'homePasses' : 'awayPasses']++;
        }
        if (e.kind === 'reverse' || e.kind === 'ploy') count.tricks++;
      }
      if (e.type === 'save') {
        count.saves++;
        count[w.riders[e.rider].team === 0 ? 'homeSaves' : 'awaySaves']++;
      }
      // A pass is lost if the next touch is an opponent's, or it goes out.
      const lost = e.type === 'out' ? passing !== null && e.to !== passing
        : e.type === 'catch' ? passing !== null && w.riders[e.rider].team !== passing : false;
      if (lost) count[passing === 0 ? 'homeLost' : 'awayLost']++;
      if (e.type === 'out' || e.type === 'catch') passing = null;
      if (e.type === 'catch') count.catches++;
      if (e.type === 'steal') count.steals++;
      if (e.type === 'barge') count.barges++;
      if (e.type === 'fake') count.fakes++;
      if (e.type === 'bat') {
        count.bats++;
        if (e.double) count.doubles++;
        if (e.back) count.backbeats++;
      }
      if (e.type === 'knock') {
        count[w.riders[e.rider].team === 0 ? 'homeKnocks' : 'awayKnocks']++;
        if (e.by === null) count.wildKnocks++;
      }
      if (e.type === 'out') {
        count.outs++;
        if (e.carried) count.carriedOut++;
      }
    }
    count.longestIdle = Math.max(count.longestIdle, w.time - lastEvent);
    if (w.quaffle.holder === null) count.looseTime += dt;
    for (const team of [0, 1] as const) {
      const inside = w.riders.filter((r) => r.role === 'chaser' && r.team !== team && inScoringArea(w.pitch, team, r.flight.pos));
      if (inside.length > 1) count.crowded += dt;
    }
  }
  [count.home, count.away] = w.score;
  return count;
}
