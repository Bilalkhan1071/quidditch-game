import { CONFIG } from '../src/config';
import { giveQuaffle } from '../src/sim/quaffle';
import type { GameEvent, Rider, RiderCommand, Role, World } from '../src/sim/types';
import { vec3, type Vec3 } from '../src/sim/vec3';
import { createWorld, idle, stepWorld } from '../src/sim/world';

export const DT = 1 / CONFIG.sim.hz;

/** A match already in play, with every rider parked out of the way, the Quaffle loose at the centre and no Bludgers. */
export function openPlay(seed = 1): World {
  const w = createWorld(2, seed);
  w.phase = 'play';
  w.bludgers = [];
  // Fouls have their own tests; elsewhere they would only interrupt.
  w.fouls = 'off';
  w.riders.forEach((r, i) => (r.flight.pos = vec3(-40 + i * 12, 4, 40)));
  return w;
}

export const rider = (w: World, team: 0 | 1, role: Role, slot = 0): Rider =>
  w.riders.find((r) => r.team === team && r.role === role && r.slot === slot)!;

export function place(r: Rider, pos: Vec3, yaw = 0): void {
  Object.assign(r.flight, { pos, vel: vec3(), yaw, pitch: 0 });
}

export function hold(w: World, r: Rider): void {
  giveQuaffle(w, r);
  // Past the moment when nobody can steal.
  w.quaffle.heldFor = 5;
}

/** Run some time with fixed commands and collect every event. Riders without one hover. */
export function run(w: World, seconds: number, commands: [Rider, Partial<RiderCommand>][] = []): GameEvent[] {
  const events: GameEvent[] = [];
  const map = new Map(commands.map(([r, c]) => [r.id, { ...idle(r.flight.yaw, r.flight.pitch), throttle: -1, ...c }]));
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    stepWorld(w, map, DT);
    events.push(...w.events);
  }
  return events;
}

export const types = (events: GameEvent[]): string[] => events.map((e) => e.type);

/** Send the loose Quaffle on its way. */
export function launch(w: World, pos: Vec3, vel: Vec3, lastTeam: 0 | 1 = 0): void {
  Object.assign(w.quaffle, { pos, vel, holder: null, flight: 'shot', lastTeam });
}
