import { CONFIG, type FlightConfig } from '../config';
import { createActions, holds, stepActions, stepContacts } from './actions';
import { createFlight, idleCommand, stepFlight } from './flight';
import { createPitch, goalSide, inScoringArea, type Pitch, type TeamId } from './pitch';
import { createQuaffle, giveQuaffle, stepQuaffle } from './quaffle';
import { createRng } from './rng';
import type { Rider, RiderCommand, Role, World } from './types';
import { vec3, type Vec3 } from './vec3';

const carrying: FlightConfig = {
  ...CONFIG.flight,
  cruiseSpeed: CONFIG.flight.cruiseSpeed * CONFIG.actions.carrySpeedFactor as FlightConfig['cruiseSpeed'],
  boostSpeed: CONFIG.flight.boostSpeed * CONFIG.actions.carrySpeedFactor as FlightConfig['boostSpeed'],
};

export const idle = (yaw = 0, pitch = 0): RiderCommand => ({
  ...idleCommand(yaw, pitch), main: false, secondary: false, behind: false,
});

/** Where each rider lines up before the Quaffle is released. */
function startPosition(pitch: Pitch, team: TeamId, role: Role, slot: number): Vec3 {
  const side = goalSide(team);
  const y = pitch.hoops[0].centre.y;
  if (role === 'keeper') return vec3(side * (pitch.hoopX - CONFIG.ai.keeperStandOff), y, 0);
  const lane = slot - (CONFIG.match.chasers - 1) / 2;
  return vec3(side * pitch.centreCircleRadius * (lane === 0 ? 1.6 : 2.2), y * 0.7, lane * pitch.halfWidth * 0.4);
}

/** A new match, with both teams hovering and the Quaffle at the centre. */
export function createWorld(scale: number = CONFIG.pitch.defaultScale, seed = 1): World {
  const pitch = createPitch(scale);
  const riders: Rider[] = [];
  for (const team of [0, 1] as const) {
    const roles: [Role, number][] = [['keeper', 0]];
    for (let slot = 0; slot < CONFIG.match.chasers; slot++) roles.push(['chaser', slot]);
    for (const [role, slot] of roles) {
      const flight = createFlight(startPosition(pitch, team, role, slot), team === 0 ? 0 : Math.PI);
      riders.push({ id: riders.length, team, role, slot, flight, act: createActions() });
    }
  }
  return {
    pitch, time: 0, phase: 'kickoff', phaseLeft: CONFIG.match.kickoffDelay, score: [0, 0], conceded: null,
    riders, quaffle: createQuaffle(vec3(0, pitch.hoops[0].centre.y * 0.45, 0)), events: [], rng: createRng(seed),
  };
}

/** Advance the whole world one tick. Riders without a command hover. */
export function stepWorld(w: World, commands: Map<number, RiderCommand>, dt: number): void {
  w.time += dt;
  w.events = [];
  stepPhase(w, dt);

  // Everyone acts before anyone moves. Mixing the two would let the first team reach
  // opponents who have not moved yet, which measurably favoured it.
  const orders = w.riders.map((r) => commands.get(r.id) ?? { ...idle(r.flight.yaw, r.flight.pitch), throttle: -1 });
  for (const r of w.riders) stepActions(w, r, orders[r.id], dt);
  for (const r of w.riders) {
    const cmd = orders[r.id];
    stepFlight(r.flight, restrict(w, r, cmd), w.pitch, dt, holds(w, r) ? carrying : CONFIG.flight);
  }
  stepContacts(w);
  if (w.phase !== 'kickoff') stepQuaffle(w, dt);
}

/** Limits that apply on top of normal flight. */
function restrict(w: World, r: Rider, cmd: RiderCommand): RiderCommand {
  if (w.phase === 'kickoff') return { ...idle(cmd.aimYaw, cmd.aimPitch), throttle: -1 };
  if (r.act.starfishLeft > 0) {
    // Hanging spread out from the broom: wide, but nearly still.
    const k = CONFIG.actions.starfishSpeedFactor;
    return { ...cmd, sloth: true, throttle: -1, boost: false, dodge: 0, strafe: cmd.strafe * k, climb: cmd.climb * k };
  }
  return cmd;
}

function stepPhase(w: World, dt: number): void {
  if (w.phase === 'play') return;
  w.phaseLeft -= dt;
  if (w.phaseLeft > 0) return;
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

/** The conceding Keeper restarts play, from their hands or from a spot only they can collect. */
function restartFromKeeper(w: World, team: TeamId): void {
  const keeper = w.riders.find((r) => r.team === team && r.role === 'keeper')!;
  const q = w.quaffle;
  if (inScoringArea(w.pitch, team, keeper.flight.pos)) {
    giveQuaffle(w, keeper);
  } else {
    Object.assign(q, createQuaffle(startPosition(w.pitch, team, 'keeper', 0)), {
      lastTeam: team, changedAt: w.time, reserved: { team, keeperOnly: true, left: CONFIG.match.reservedTime },
    });
  }
  q.protectedFor = CONFIG.match.restartProtection;
  w.events.push({ type: 'restart', team });
}

/** Stop a rider's half-finished actions, for example when control passes to someone else. */
export function cancelActions(r: Rider): void {
  r.act.charging = false;
  r.act.mainWas = r.act.secondaryWas = false;
}
