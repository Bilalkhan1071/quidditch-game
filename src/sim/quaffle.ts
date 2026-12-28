import { CONFIG } from '../config';
import { goalSide, collideWithHoops, distanceOutside, isInBounds } from './pitch';
import { callFoul, missPenalty } from './referee';
import { handlesQuaffle, isLive, other, type Quaffle, type Rider, type World } from './types';
import { add, addScaled, clamp, directionFrom, length, rightFrom, scale, sub, vec3, type Vec3 } from './vec3';

const Q = CONFIG.quaffle;
const A = CONFIG.actions;

export const createQuaffle = (pos: Vec3): Quaffle => ({
  pos, vel: vec3(), holder: null, heldFor: 0, flight: null, thrower: null, receiver: null, lastTeam: null,
  changedAt: 0, through: null, reserved: null, protectedFor: 0,
});

/** Where the Quaffle sits: under the arm, or raised in the hand while winding up a throw. */
export function carryPoint(r: Rider): Vec3 {
  const { pos, yaw, pitch } = r.flight;
  if (r.act.charging) return addScaled(addScaled(add(pos, vec3(0, 1.3, 0)), directionFrom(yaw, pitch), -0.4), rightFrom(yaw), 0.5);
  return addScaled(addScaled(add(pos, vec3(0, 0.35, 0)), directionFrom(yaw, pitch), 0.25), rightFrom(yaw), 0.4);
}

/** Put the Quaffle in a rider's hands. */
export function giveQuaffle(w: World, r: Rider): void {
  Object.assign(w.quaffle, {
    pos: carryPoint(r), vel: r.flight.vel, holder: r.id, heldFor: 0, flight: null, thrower: null, receiver: null,
    lastTeam: r.team, changedAt: w.time, through: null, reserved: null, protectedFor: 0,
  });
  r.act.charging = false;
}

/** Knock the Quaffle free. */
export function looseQuaffle(w: World, vel: Vec3): void {
  Object.assign(w.quaffle, {
    vel, holder: null, heldFor: 0, flight: null, thrower: null, receiver: null, changedAt: w.time, protectedFor: 0,
  });
}

/** Move the Quaffle for one tick: carried, waiting, or flying with catches and goals. */
export function stepQuaffle(w: World, dt: number): void {
  const q = w.quaffle;
  q.protectedFor = Math.max(0, q.protectedFor - dt);

  if (q.holder !== null) {
    const holder = w.riders[q.holder];
    const before = q.pos;
    q.pos = carryPoint(holder);
    q.vel = holder.flight.vel;
    q.heldFor += dt;
    if (!isLive(w)) return;
    // Haversacking: it must be thrown through, not carried.
    const ring = q.heldFor > dt * 1.5 ? ringCrossed(w, before, q.pos) : null;
    if (ring && w.pitch.hoops[ring.hoop].team !== holder.team) {
      if (w.phase === 'penalty') return missPenalty(w);
      if (callFoul(w, 'haversacking', holder, null)) return;
    }
    if (isInBounds(w.pitch, holder.flight.pos)) return;
    if (w.phase === 'penalty') missPenalty(w);
    else awardOut(w, true);
    return;
  }
  if (q.reserved) {
    q.reserved.left -= dt;
    if (q.reserved.left <= 0) q.reserved = null;
    if (isLive(w)) tryCatch(w);
    return;
  }

  const h = dt / Q.substeps;
  for (let i = 0; i < Q.substeps; i++) {
    const from = q.pos;
    fly(w, h);
    // During a celebration the ball is dead: it still falls, but nobody can play it.
    if (!isLive(w)) continue;
    if (tryCatch(w)) return;
    if (checkGoal(w, from)) return;
  }
  if (isLive(w) && distanceOutside(w.pitch, q.pos) > Q.radius) awardOut(w, false);
}

function fly(w: World, h: number): void {
  const q = w.quaffle;
  const vy = q.vel.y > -Q.fallSpeed
    ? Math.max(-Q.fallSpeed, q.vel.y - Q.gravity * h)
    : q.vel.y + (-Q.fallSpeed - q.vel.y) * Q.fallDrag * h * (q.flight ? 0 : 1);
  // Loose balls also lose sideways speed; throws fly true so aiming is dependable.
  const drag = q.flight ? 1 : Math.exp(-0.8 * h);
  let vel = vec3(q.vel.x * drag, vy, q.vel.z * drag);
  let pos = addScaled(q.pos, vel, h);
  const hit = collideWithHoops(w.pitch, pos, vel, Q.radius, Q.bounce);
  if (hit.vel !== vel && length(sub(hit.vel, vel)) > 0.5) {
    q.flight = null;
    q.receiver = null;
  }
  ({ pos, vel } = hit);
  if (pos.y < Q.radius) {
    pos = vec3(pos.x, Q.radius, pos.z);
    vel = vec3(vel.x * 0.8, Math.abs(vel.y) > 1 ? Math.abs(vel.y) * Q.bounce : 0, vel.z * 0.8);
    q.flight = null;
    q.receiver = null;
  }
  const ceiling = CONFIG.pitch.hardCeiling;
  if (pos.y > ceiling) {
    pos = vec3(pos.x, ceiling, pos.z);
    vel = vec3(vel.x, Math.min(0, vel.y), vel.z);
  }
  q.pos = pos;
  q.vel = vel;
}

/** How close the Quaffle must come for this rider to touch it, given what they are doing. */
function touchRadius(w: World, r: Rider): number {
  if (r.role === 'keeper') {
    if (r.act.starfishLeft > 0) return A.starfishRadius;
    if (r.act.diveLeft > 0) return A.diveRadius;
    return w.quaffle.receiver === r.id ? A.receiverRadius : A.keeperRadius;
  }
  if (r.act.reachLeft > 0) return A.reachRadius;
  return w.quaffle.receiver === r.id ? A.receiverRadius : A.catchRadius;
}

function tryCatch(w: World): boolean {
  const q = w.quaffle;
  let best: Rider | null = null;
  let bestShare = 1;
  // Start from a random rider so exact ties do not favour one team.
  const start = Math.floor(w.rng.next() * w.riders.length);
  for (let i = 0; i < w.riders.length; i++) {
    const r = w.riders[(start + i) % w.riders.length];
    if (r.act.noCatch > 0 || r.benched || !handlesQuaffle(r)) continue;
    // Only the Keeper may play a penalty once it is thrown.
    if (w.phase === 'penalty' && (r.role !== 'keeper' || r.team === w.penalty!.team)) continue;
    if (q.reserved && (r.team !== q.reserved.team || (q.reserved.keeperOnly && r.role !== 'keeper'))) continue;
    const share = length(sub(q.pos, r.flight.pos)) / touchRadius(w, r);
    if (share < bestShare) {
      best = r;
      bestShare = share;
    }
  }
  if (!best) return false;

  if (isFlacking(w, best) && callFoul(w, 'flacking', best, null)) return true;

  const isSave = best.role === 'keeper' && q.flight === 'shot' && q.lastTeam !== best.team;
  const { act, role } = best;
  const limit = role === 'chaser' ? A.chaserCatchSpeed : act.diveLeft > 0 ? A.diveCatchSpeed : A.keeperCatchSpeed;
  const tooFast = length(sub(q.vel, best.flight.vel)) > limit;
  if (isSave) w.events.push({ type: 'save', rider: best.id });
  if (tooFast || act.starfishLeft > 0) {
    punch(w, best);
  } else {
    if (!isSave) w.events.push({ type: 'catch', rider: best.id });
    giveQuaffle(w, best);
  }
  return true;
}

/** A Keeper reaching through a hoop from behind to stop the Quaffle going in. */
function isFlacking(w: World, r: Rider): boolean {
  if (r.role !== 'keeper') return false;
  const q = w.quaffle;
  if (r.flight.pos.x * goalSide(r.team) <= w.pitch.hoopX) return false;
  return w.pitch.hoops.some(({ centre, team }) => team === r.team
    && Math.hypot(q.pos.y - centre.y, q.pos.z - centre.z) < CONFIG.pitch.hoopRadius
    // Strictly, anywhere at the mouth of the hoop; relaxed, only once it is part way through.
    && (w.fouls === 'full' ? Math.abs(q.pos.x - centre.x) < CONFIG.referee.hoopMouth : q.through !== null));
}

/** Knock the Quaffle away from the rider's own hoops. */
function punch(w: World, r: Rider): void {
  const upfield = -goalSide(r.team);
  const side = w.quaffle.pos.z >= r.flight.pos.z ? 1 : -1;
  const vel = vec3(upfield * A.punchSpeed * w.rng.range(0.6, 1), w.rng.range(1, 5), side * w.rng.range(3, 11));
  looseQuaffle(w, vel);
  w.quaffle.lastTeam = r.team;
  w.quaffle.through = null;
  r.act.noCatch = 0.35;
  w.events.push({ type: 'punch', rider: r.id });
}

/** The hoop a straight move passes through, if any. */
function ringCrossed(w: World, from: Vec3, to: Vec3): Quaffle['through'] {
  for (let hoop = 0; hoop < w.pitch.hoops.length; hoop++) {
    const { centre } = w.pitch.hoops[hoop];
    const a = from.x - centre.x;
    const b = to.x - centre.x;
    if (a === 0 || a * b > 0) continue;
    const t = a / (a - b);
    const y = from.y + (to.y - from.y) * t - centre.y;
    const z = from.z + (to.z - from.z) * t - centre.z;
    if (Math.hypot(y, z) < CONFIG.pitch.hoopRadius) return { hoop, direction: a < 0 ? 1 : -1 };
  }
  return null;
}

/**
 * A goal needs the whole Quaffle to pass through the ring. The centre must cross the plane
 * inside the ring, then travel one more radius without coming back or being caught.
 */
function checkGoal(w: World, from: Vec3): boolean {
  const q = w.quaffle;
  q.through = ringCrossed(w, from, q.pos) ?? q.through;
  if (!q.through) return false;
  const { hoop, direction } = q.through;
  const { centre, team: defending } = w.pitch.hoops[hoop];
  const beyond = (q.pos.x - centre.x) * direction;
  if (beyond < 0) q.through = null;
  if (beyond < Q.radius) return false;

  // Own goals count too: the hoop decides who scores, not the thrower.
  const team = other(defending);
  w.score[team] += CONFIG.match.goalPoints;
  w.phase = 'goal';
  w.phaseLeft = CONFIG.match.goalPause;
  w.conceded = defending;
  w.events.push({ type: 'goal', team, scorer: q.thrower });
  looseQuaffle(w, scale(q.vel, 0.4));
  q.through = null;
  return true;
}

/** The Quaffle left the pitch: it waits just inside the line for the other team. */
function awardOut(w: World, carried: boolean): void {
  const q = w.quaffle;
  const to = other(q.lastTeam ?? 0);
  const { halfLength, halfWidth, hoops } = w.pitch;
  const k = Math.hypot(q.pos.x / halfLength, q.pos.z / halfWidth);
  const pull = 0.94 / Math.max(k, 0.94);
  if (q.holder !== null) w.riders[q.holder].act.charging = false;
  looseQuaffle(w, vec3());
  q.pos = vec3(q.pos.x * pull, clamp(q.pos.y, 4, hoops[0].centre.y), q.pos.z * pull);
  q.through = null;
  q.reserved = { team: to, keeperOnly: false, left: CONFIG.match.reservedTime };
  w.events.push({ type: 'out', to, carried });
}
