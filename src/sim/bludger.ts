import { CONFIG } from '../config';
import { cancelActions } from './actions';
import { collideWithHoops, ellipseEdge } from './pitch';
import { looseQuaffle } from './quaffle';
import { callFoul, limits } from './referee';
import type { Bludger, Rider, World } from './types';
import { add, addScaled, approach, blend, clamp, directionFrom, dot, length, scale, sub, vec3, type Vec3 } from './vec3';

const B = CONFIG.bludger;

/** Height of the highest row of spectators. */
const crowdTop = CONFIG.stadium.wallHeight + CONFIG.stadium.rows * CONFIG.stadium.rowRise;

export const createBludger = (pos: Vec3): Bludger => ({
  pos, vel: vec3(), target: null, retarget: 0, trackY: B.bodyHeight, struckLeft: 0, struckBy: null, prey: null,
  double: false, restLeft: 0, lure: null,
});

/** Middle of a rider's body, which swings below the broom in a Sloth Grip Roll. */
export const bodyOf = (r: Rider): Vec3 =>
  add(r.flight.pos, vec3(0, B.bodyHeight - (B.bodyHeight + B.slothDrop) * r.flight.sloth, 0));

export function stepBludgers(w: World, dt: number): void {
  for (const b of w.bludgers) {
    b.struckLeft = Math.max(0, b.struckLeft - dt);
    b.restLeft = Math.max(0, b.restLeft - dt);
    b.retarget -= dt;
    if (b.lure && (b.lure.left -= dt) <= 0) b.lure = null;
    if (b.struckLeft === 0) {
      b.prey = null;
      b.double = false;
    }
    if (b.retarget <= 0) {
      b.retarget = B.retargetEvery;
      b.target = chooseTarget(w, b);
    }
    steer(w, b, dt);
    const h = dt / B.substeps;
    for (let i = 0; i < B.substeps; i++) {
      move(w, b, h);
      if (w.phase === 'play' && (trySwings(w, b) || tryHits(w, b))) break;
    }
  }
}

/** Riders a Bludger may go for: not someone just hit, nor a Keeper protected while restarting. */
const mayHunt = (w: World, r: Rider): boolean =>
  !r.benched && r.stunLeft === 0 && r.stunSafe === 0 && !(w.quaffle.holder === r.id && w.quaffle.protectedFor > 0);

/** The nearest player on either team, unless a Beater is drawing the Bludger to themselves. */
function chooseTarget(w: World, b: Bludger): number | null {
  if (b.lure && mayHunt(w, w.riders[b.lure.rider])) return b.lure.rider;
  let best: number | null = null;
  let nearest = Infinity;
  for (const r of w.riders) {
    if (!mayHunt(w, r)) continue;
    let d = length(sub(r.flight.pos, b.pos));
    // Stay with a victim rather than flickering, and leave the other Bludger's victim alone.
    if (r.id === b.target) d -= B.loyalty;
    if (w.bludgers.some((o) => o !== b && o.target === r.id && o.restLeft === 0)) d += B.sharePenalty;
    if (d < nearest) {
      nearest = d;
      best = r.id;
    }
  }
  return best;
}

function steer(w: World, b: Bludger, dt: number): void {
  const speed = length(b.vel);
  const heading = speed > 0.1 ? scale(b.vel, 1 / speed) : vec3(0, 1, 0);
  if (b.struckLeft > 0) {
    // A struck Bludger flies fast and bends only slightly toward its victim.
    if (b.prey === null) return;
    const prey = w.riders[b.prey];
    const to = bodyOf(prey);
    const lead = addScaled(to, prey.flight.vel, Math.min(1.5, length(sub(to, b.pos)) / speed));
    b.vel = scale(turnToward(heading, sub(lead, b.pos), B.struckTurn * dt), speed);
    return;
  }
  if (b.restLeft > 0 || b.target === null) {
    b.vel = scale(heading, approach(speed, B.restSpeed, B.acceleration * dt));
    return;
  }
  const target = w.riders[b.target];
  // It follows changes of height late, so a quick Sloth Grip Roll slips underneath.
  b.trackY += (bodyOf(target).y - target.flight.pos.y - b.trackY) * blend(B.heightResponse, dt);
  const at = add(target.flight.pos, vec3(0, b.trackY, 0));
  const away = length(sub(at, b.pos));
  const lead = addScaled(at, target.flight.vel, Math.min(0.8, away / 50));
  // Ease off for tight turns, and turn more sharply when slow. Otherwise it would circle a
  // hovering rider for ever, because its turning circle would be wider than the gap.
  const facing = dot(heading, sub(lead, b.pos)) / Math.max(0.1, length(sub(lead, b.pos)));
  const top = B.huntSpeed * w.bludgerPace;
  const pace = top * clamp(facing, B.turningSpeedShare, 1);
  // Judged against its own top speed, so slower Bludgers on Easy are not nimbler ones.
  const turn = B.huntTurn * w.bludgerPace * Math.max(1, top / Math.max(1, speed));
  b.vel = scale(turnToward(heading, sub(lead, b.pos), turn * dt), approach(speed, pace, B.acceleration * dt));
}

/** Rotate a unit direction toward another by at most maxAngle. */
function turnToward(from: Vec3, to: Vec3, maxAngle: number): Vec3 {
  const n = length(to);
  if (n < 1e-6) return from;
  const want = scale(to, 1 / n);
  const angle = Math.acos(clamp(dot(from, want), -1, 1));
  if (angle <= maxAngle) return want;
  // The part of the target direction at right angles to the current one.
  let side = addScaled(want, from, -dot(want, from));
  if (length(side) < 1e-4) side = Math.abs(from.y) < 0.9 ? vec3(-from.z, 0, from.x) : vec3(1, 0, 0);
  const s = scale(side, 1 / length(side));
  return add(scale(from, Math.cos(maxAngle)), scale(s, Math.sin(maxAngle)));
}

function move(w: World, b: Bludger, h: number): void {
  const hit = collideWithHoops(w.pitch, addScaled(b.pos, b.vel, h), b.vel, B.radius, 0.7);
  let { pos, vel } = hit;
  // Charmed to stay in the stadium: it rebounds from the barrier, grass and ceiling.
  const { runOff, hardCeiling } = CONFIG.pitch;
  const edge = ellipseEdge(pos, w.pitch.halfLength + runOff, w.pitch.halfWidth + runOff);
  if (edge.distance > 0) {
    pos = addScaled(pos, edge.normal, -edge.distance);
    vel = addScaled(vel, edge.normal, -1.6 * Math.max(0, dot(vel, edge.normal)));
    // Bumphing: a hit that goes straight into the crowd. With relaxed fouls, only if nobody was aimed at.
    const direct = b.struckLeft > B.struckTime - limits(w).crowdTime && b.struckBy !== null;
    if (direct && pos.y < crowdTop && (w.fouls === 'full' || b.prey === null)) callFoul(w, 'bumphing', w.riders[b.struckBy!], null);
    b.struckLeft = 0;
  }
  if (pos.y < B.radius || pos.y > hardCeiling) {
    pos = vec3(pos.x, clamp(pos.y, B.radius, hardCeiling), pos.z);
    vel = vec3(vel.x, pos.y > 1 ? -Math.abs(vel.y) * 0.6 : Math.abs(vel.y) * 0.6, vel.z);
  }
  b.pos = pos;
  b.vel = vel;
}

function trySwings(w: World, b: Bludger): boolean {
  for (const r of w.riders) {
    if (r.role !== 'beater' || r.act.swingLeft <= 0 || r.stunLeft > 0) continue;
    if (length(sub(b.pos, r.flight.pos)) > B.swingReach) continue;
    strike(w, b, r);
    return true;
  }
  return false;
}

/** The opponent a swing would go for: whoever is closest to the line of aim. */
export function chooseVictim(w: World, r: Rider, yaw: number, pitch: number): Rider | null {
  const from = add(r.flight.pos, vec3(0, CONFIG.actions.aimHeight, 0));
  const look = directionFrom(yaw, pitch);
  let best: Rider | null = null;
  let bestAngle: number = B.aimCone;
  for (const o of w.riders) {
    if (o.team === r.team || o.benched || o.stunLeft > 0) continue;
    const d = sub(bodyOf(o), from);
    const n = length(d);
    if (n > B.aimRange) continue;
    const angle = Math.acos(clamp(dot(d, look) / Math.max(0.1, n), -1, 1));
    if (angle < bestAngle) {
      best = o;
      bestAngle = angle;
    }
  }
  return best;
}

/** Bat meets Bludger. */
function strike(w: World, b: Bludger, r: Rider): void {
  const a = r.act;
  const yaw = a.swingBack ? a.swingYaw + Math.PI : a.swingYaw;
  const pitch = a.swingBack ? 0 : a.swingPitch;
  const victim = chooseVictim(w, r, yaw, pitch);
  const from = add(r.flight.pos, vec3(0, CONFIG.actions.aimHeight, 0));
  const range = victim ? length(sub(victim.flight.pos, from)) : B.aimRange;
  const direction = sub(addScaled(from, directionFrom(yaw, pitch), range), b.pos);

  // Dopplebeater Defence: the other Beater is alongside with their bat raised or swinging.
  const partner = w.riders.find((o) => o.team === r.team && o.role === 'beater' && o.id !== r.id);
  const double = !!partner && partner.stunLeft === 0 && (partner.act.charging || partner.act.swingLeft > 0)
    && length(sub(partner.flight.pos, b.pos)) < B.doubleReach;
  // Meeting it early in the swing is a cleaner hit.
  const clean = a.swingLeft > B.swingTime * (1 - B.cleanShare);
  const speed = (B.struckSpeedMin + (B.struckSpeedMax - B.struckSpeedMin) * a.swingPower)
    * (clean ? B.cleanBonus : 1) * (double ? B.doubleBonus : 1);

  b.vel = scale(direction, speed / Math.max(0.1, length(direction)));
  Object.assign(b, { struckLeft: B.struckTime, struckBy: r.id, prey: victim?.id ?? null, double, restLeft: 0, lure: null });
  a.swingLeft = 0;
  w.events.push({ type: 'bat', rider: r.id, back: a.swingBack, double, clean });
  if (double) {
    partner.act.charging = false;
    partner.act.swingLeft = 0;
    partner.act.swingCooldown = B.swingCooldown;
  }
}

function tryHits(w: World, b: Bludger): boolean {
  if (b.restLeft > 0) return false;
  for (const r of w.riders) {
    // A barrel roll slips past, and a Beater cannot be hit by their own swing.
    if (!mayHunt(w, r) || r.flight.dodgeLeft > 0 || (b.struckBy === r.id && b.struckLeft > 0)) continue;
    if (length(sub(b.pos, bodyOf(r))) > B.hitRadius) continue;
    knock(w, b, r);
    return true;
  }
  return false;
}

/** The rider drops the Quaffle and briefly loses control. Nobody is ever removed. */
function knock(w: World, b: Bludger, r: Rider): void {
  const push = scale(b.vel, 1 / Math.max(1, length(b.vel)));
  if (w.quaffle.holder === r.id) looseQuaffle(w, addScaled(scale(r.flight.vel, 0.5), push, 4));
  cancelActions(r);
  r.act.noCatch = B.stunTime;
  r.act.swingLeft = r.act.starfishLeft = r.act.reachLeft = r.act.bargeLeft = r.act.diveLeft = 0;
  r.stunLeft = B.stunTime * (b.double ? B.doubleStun : 1);
  r.flight.vel = addScaled(scale(r.flight.vel, 0.6), push, B.kick);
  w.events.push({ type: 'knock', rider: r.id, by: b.struckLeft > 0 ? b.struckBy : null });
  // It rebounds and takes a while to gather itself.
  const rest = B.restTime / w.bludgerPace;
  b.vel = add(scale(push, -B.restSpeed), vec3(0, B.restSpeed * 0.7, 0));
  Object.assign(b, { struckLeft: 0, prey: null, target: null, retarget: rest, restLeft: rest, lure: null });
}
