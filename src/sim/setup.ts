import { CONFIG } from '../config';
import { createFlight } from './flight';
import { goalSide, inScoringArea, type Pitch, type TeamId } from './pitch';
import { createQuaffle, giveQuaffle } from './quaffle';
import type { Rider, Role, World } from './types';
import { vec3, type Vec3 } from './vec3';

/** Where each rider lines up before the Quaffle is released. */
export function startPosition(pitch: Pitch, team: TeamId, role: Role, slot: number): Vec3 {
  const side = goalSide(team);
  const y = pitch.hoops[0].centre.y;
  if (role === 'keeper') return vec3(side * (pitch.hoopX - CONFIG.ai.keeperStandOff), y, 0);
  if (role === 'seeker') return vec3(side * pitch.centreCircleRadius * 3, y * 1.4, 0);
  if (role === 'beater') {
    return vec3(side * pitch.centreCircleRadius * 3.2, y * 0.85, (slot === 0 ? -1 : 1) * pitch.halfWidth * 0.25);
  }
  const lane = slot - (CONFIG.match.chasers - 1) / 2;
  return vec3(side * pitch.centreCircleRadius * (lane === 0 ? 1.6 : 2.2), y * 0.7, lane * pitch.halfWidth * 0.4);
}

/** Put a rider somewhere, at rest, keeping their stamina. */
export function stand(r: Rider, pos: Vec3, yaw: number): void {
  const { stamina } = r.flight;
  r.flight = { ...createFlight(pos, yaw), stamina };
  r.stunLeft = 0;
}

export const keeperOf = (w: World, team: TeamId): Rider => w.riders.find((r) => r.team === team && r.role === 'keeper')!;

/** The conceding Keeper restarts play, from their hands or from a spot only they can collect. */
export function restartFromKeeper(w: World, team: TeamId): void {
  const keeper = keeperOf(w, team);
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
