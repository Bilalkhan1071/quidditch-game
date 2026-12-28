import { CONFIG, type Difficulty, type FlightConfig } from '../config';
import { cancelActions, createActions, holds, stepActions, stepContacts } from './actions';
import { createBludger, stepBludgers } from './bludger';
import { createFlight, idleCommand, stepFlight } from './flight';
import { createPitch } from './pitch';
import { stepPractice } from './practice';
import { createQuaffle, stepQuaffle } from './quaffle';
import { endPenalty, maySteer, setUpPenalty, stepPenalty, stepReferee } from './referee';
import { createRng } from './rng';
import { restartFromKeeper, startPosition } from './setup';
import { createSnitch, stepFeints, stepSnitch } from './snitch';
import type { Rider, RiderCommand, Role, World } from './types';
import { vec3 } from './vec3';

const carrying: FlightConfig = {
  ...CONFIG.flight,
  cruiseSpeed: CONFIG.flight.cruiseSpeed * CONFIG.actions.carrySpeedFactor as FlightConfig['cruiseSpeed'],
  boostSpeed: CONFIG.flight.boostSpeed * CONFIG.actions.carrySpeedFactor as FlightConfig['boostSpeed'],
};

export const idle = (yaw = 0, pitch = 0): RiderCommand => ({
  ...idleCommand(yaw, pitch), main: false, secondary: false, behind: false,
});

/** A new match, with both teams hovering and the Quaffle at the centre. */
export function createWorld(scale: number = CONFIG.pitch.defaultScale, seed = 1, level: Difficulty = 'normal', fouls: World['fouls'] = 'relaxed'): World {
  const pitch = createPitch(scale);
  const rng = createRng(seed);
  const riders: Rider[] = [];
  for (const team of [0, 1] as const) {
    const roles: [Role, number][] = [['keeper', 0]];
    for (let slot = 0; slot < CONFIG.match.chasers; slot++) roles.push(['chaser', slot]);
    for (let slot = 0; slot < CONFIG.match.beaters; slot++) roles.push(['beater', slot]);
    roles.push(['seeker', 0]);
    for (const [role, slot] of roles) {
      const flight = createFlight(startPosition(pitch, team, role, slot), team === 0 ? 0 : Math.PI);
      riders.push({ id: riders.length, team, role, slot, flight, act: createActions(), stunLeft: 0, stunSafe: 0, benched: false });
    }
  }
  const bludgers = Array.from({ length: CONFIG.bludger.count }, (_, i) =>
    createBludger(vec3(0, CONFIG.bludger.radius, (i - (CONFIG.bludger.count - 1) / 2) * pitch.centreCircleRadius)));
  return {
    pitch, time: 0, bludgers, bludgerPace: CONFIG.bludger.pace[level],
    snitch: createSnitch(pitch, rng), snitchPace: CONFIG.snitch.pace[level], result: null,
    fouls, foulsFrom: 0, penalty: null, stooging: [0, 0], player: null, practice: null, phase: 'kickoff', phaseLeft: CONFIG.match.kickoffDelay, score: [0, 0], conceded: null,
    riders, quaffle: createQuaffle(vec3(0, pitch.hoops[0].centre.y * 0.45, 0)), events: [], rng,
  };
}

/** Advance the whole world one tick. Riders without a command hover. */
export function stepWorld(w: World, commands: Map<number, RiderCommand>, dt: number): void {
  w.events = [];
  // The clock stops with the catch; riders just drift to a hover.
  if (w.phase !== 'over') w.time += dt;
  stepPhase(w, dt);

  // Everyone acts before anyone moves. Mixing the two would let the first team reach
  // opponents who have not moved yet, which measurably favoured it.
  const orders = w.riders.map((r) => {
    stepStun(r, dt);
    // Knocked by a Bludger: no steering and no buttons until they recover.
    if (r.stunLeft > 0) return idle(r.flight.yaw, r.flight.pitch);
    return commands.get(r.id) ?? { ...idle(r.flight.yaw, r.flight.pitch), throttle: -1 };
  });
  for (const r of w.riders) if (!r.benched && maySteer(w, r)) stepActions(w, r, orders[r.id], dt);
  for (const r of w.riders) {
    if (r.benched) continue;
    const cmd = orders[r.id];
    stepFlight(r.flight, restrict(w, r, cmd), w.pitch, dt, holds(w, r) ? carrying : CONFIG.flight);
  }
  stepContacts(w);
  if (w.phase === 'kickoff' || w.phase === 'over' || w.phase === 'foul') return;
  if (w.phase === 'penalty') {
    // Bludgers and the Snitch wait while the penalty is taken.
    stepQuaffle(w, dt);
    if (w.phase === 'penalty') stepPenalty(w, dt);
    else if (w.penalty) endPenalty(w);
    return;
  }
  // Before the Quaffle, so a catch ends the match ahead of any goal in the same instant.
  stepSnitch(w, dt);
  if (w.result) return;
  stepFeints(w);
  stepQuaffle(w, dt);
  stepBludgers(w, dt);
  stepReferee(w, dt);
  if (w.practice) stepPractice(w, dt);
}

function stepStun(r: Rider, dt: number): void {
  r.stunSafe = Math.max(0, r.stunSafe - dt);
  if (r.stunLeft === 0) return;
  r.stunLeft = Math.max(0, r.stunLeft - dt);
  if (r.stunLeft === 0) {
    r.stunSafe = CONFIG.bludger.stunSafe;
    // A button still held down should not count as a fresh press.
    cancelActions(r);
  }
}

/** Limits that apply on top of normal flight. */
function restrict(w: World, r: Rider, cmd: RiderCommand): RiderCommand {
  if (w.phase === 'kickoff' || w.phase === 'over' || w.phase === 'foul' || !maySteer(w, r)) return { ...idle(cmd.aimYaw, cmd.aimPitch), throttle: -1 };
  if (r.act.starfishLeft > 0) {
    // Hanging spread out from the broom: wide, but nearly still.
    const k = CONFIG.actions.starfishSpeedFactor;
    return { ...cmd, sloth: true, throttle: -1, boost: false, dodge: 0, strafe: cmd.strafe * k, climb: cmd.climb * k };
  }
  return cmd;
}

function stepPhase(w: World, dt: number): void {
  // Practice sets up its own attempts, and penalties end themselves.
  if (w.phase === 'play' || w.phase === 'over' || w.phase === 'penalty' || w.practice) return;
  w.phaseLeft -= dt;
  if (w.phaseLeft > 0) return;
  if (w.phase === 'foul') {
    setUpPenalty(w);
    return;
  }
  const wasGoal = w.phase === 'goal';
  w.phase = 'play';
  w.phaseLeft = 0;
  if (!wasGoal) {
    const { kickoffToss, kickoffDrift: d } = CONFIG.match;
    w.quaffle.vel = vec3(w.rng.range(-d, d), kickoffToss, w.rng.range(-d, d));
    w.quaffle.changedAt = w.time;
    w.events.push({ type: 'release' });
    return;
  }
  restartFromKeeper(w, w.conceded!);
  w.conceded = null;
}
