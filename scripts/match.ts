import { CONFIG, type Difficulty, type FoulSetting } from '../src/config';
import { Brain } from '../src/sim/ai/brain';
import { inScoringArea, type TeamId } from '../src/sim/pitch';
import { createWorld, stepWorld } from '../src/sim/world';

export interface MatchOptions {
  seed: number;
  minutes: number;
  levels: [Difficulty, Difficulty];
  scale?: number;
  /** Play on without the Snitch, to compare goals over a fixed time. */
  noSnitch?: boolean;
  fouls?: FoulSetting;
}

/** One AI-only match, summarised. Shared by the balancing script and the tests. */
export function playMatch({ seed, minutes, levels, scale, noSnitch, fouls }: MatchOptions) {
  const w = createWorld(scale, seed, levels[1], fouls);
  if (noSnitch) w.snitch = null;
  const brain = new Brain(levels);
  const dt = 1 / CONFIG.sim.hz;
  const count = {
    minutes: 0, finished: 0, home: 0, away: 0, homeCatch: 0, awayCatch: 0, catchLost: 0, sightings: 0, feints: 0, crashes: 0,
    fouls: 0, penaltyGoals: 0, blagging: 0, blatching: 0, blurting: 0, bumphing: 0, cobbing: 0, flacking: 0, haversacking: 0,
    snitchnip: 0, stooging: 0, shots: 0, saves: 0, passes: 0, tricks: 0, catches: 0, steals: 0, barges: 0, bats: 0, doubles: 0, backbeats: 0, homeKnocks: 0, awayKnocks: 0, wildKnocks: 0, fakes: 0,
    outs: 0, carriedOut: 0,
    homeShots: 0, awayShots: 0, homePasses: 0, awayPasses: 0, homeLost: 0, awayLost: 0, homeSaves: 0, awaySaves: 0, looseTime: 0, crowded: 0, longestIdle: 0,
  };
  let lastEvent = 0;
  let passing: TeamId | null = null;
  for (let i = 0; i < minutes * 60 * CONFIG.sim.hz && !w.result; i++) {
    const wasPenalty = w.phase === 'penalty';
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
      if (e.type === 'snitchSeen' && e.catchable) count.sightings++;
      if (e.type === 'foul') {
        count.fouls++;
        count[e.foul]++;
      }
      if (e.type === 'goal' && wasPenalty) count.penaltyGoals++;
      if (e.type === 'feint') count.feints++;
      if (e.type === 'crash') count.crashes++;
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
  count.minutes = w.time / 60;
  if (w.result) {
    const catcher = w.riders[w.result.caughtBy].team;
    count.finished = 1;
    count[catcher === 0 ? 'homeCatch' : 'awayCatch'] = 1;
    if (w.result.winner !== null && w.result.winner !== catcher) count.catchLost = 1;
  }
  return count;
}
