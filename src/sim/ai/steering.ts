import { CONFIG } from '../../config';
import type { Pitch } from '../pitch';
import type { Quaffle, Rider, RiderCommand } from '../types';
import { addScaled, clamp, directionFrom, dot, length, rightFrom, sub, vec3, wrapAngle, type Vec3 } from '../vec3';
import { idle } from '../world';

const F = CONFIG.flight;

export function anglesTo(from: Vec3, to: Vec3): { yaw: number; pitch: number } {
  const d = sub(to, from);
  return { yaw: Math.atan2(d.z, d.x), pitch: Math.atan2(d.y, Math.hypot(d.x, d.z)) };
}

export const distanceBetween = (a: Rider, b: Rider): number => length(sub(a.flight.pos, b.flight.pos));

/** Keep a destination safely on the pitch. */
export function onPitch(pitch: Pitch, p: Vec3, margin = 0.9): Vec3 {
  const k = Math.hypot(p.x / pitch.halfLength, p.z / pitch.halfWidth) / margin;
  const s = k > 1 ? 1 / k : 1;
  return vec3(p.x * s, clamp(p.y, 4, CONFIG.pitch.softCeiling - 10), p.z * s);
}

/** The hoop line a straight path would hit: its x and where the path meets it, or null if the way is clear. */
export function hoopsInTheWay(pitch: Pitch, from: Vec3, to: Vec3): Vec3 | null {
  const margin = CONFIG.pitch.hoopRadius + 1.5;
  for (const x of [-pitch.hoopX, pitch.hoopX]) {
    if ((from.x - x) * (to.x - x) >= 0) continue;
    const at = addScaled(from, sub(to, from), (x - from.x) / (to.x - from.x));
    if (Math.abs(at.z) < CONFIG.pitch.hoopSpacing + margin && at.y < pitch.hoops[0].centre.y + margin) return at;
  }
  return null;
}

/** Fly nose-first to a place, slowing in time to stop there if asked. */
export function flyTo(pitch: Pitch, r: Rider, target: Vec3, options: { stop?: boolean; boost?: boolean; face?: Vec3 } = {}): RiderCommand {
  const f = r.flight;
  const blocked = hoopsInTheWay(pitch, f.pos, target);
  if (blocked) {
    // Go over the top rather than through.
    target = vec3(blocked.x + Math.sign(target.x - f.pos.x) * 3, pitch.hoops[0].centre.y + CONFIG.pitch.hoopRadius + 4, blocked.z);
    options = {};
  }
  const distance = length(sub(target, f.pos));
  if (options.stop && distance < 9) return hoverTo(pitch, r, target, options.face ?? addScaled(target, directionFrom(f.yaw, 0), 20));
  const aim = anglesTo(f.pos, target);
  const { yaw } = aim;
  const cmd = idle(yaw, aim.pitch);
  const off = Math.abs(wrapAngle(yaw - f.yaw));
  const speed = length(f.vel);
  // Slow down for tight turns rather than circling the target.
  const turnRoom = (speed / F.turnRate) * 2 * Math.sin(Math.min(off, Math.PI / 2));
  const tooFast = options.stop && speed * speed > F.brake * (distance - 5);
  cmd.throttle = (off > 0.5 && turnRoom > distance) || tooFast ? -1 : 1;
  cmd.boost = !!options.boost && off < 0.5 && distance > 12 && !tooFast;
  return cmd;
}

/** Small adjustments while facing something: strafe and climb instead of turning away. */
export function hoverTo(pitch: Pitch, r: Rider, target: Vec3, face: Vec3): RiderCommand {
  const f = r.flight;
  if (hoopsInTheWay(pitch, f.pos, target)) return flyTo(pitch, r, target);
  const e = sub(target, f.pos);
  const aim = anglesTo(f.pos, face);
  const cmd = idle(aim.yaw, clamp(aim.pitch, -0.6, 0.6));
  const right = rightFrom(f.yaw);
  const forward = directionFrom(f.yaw, 0);
  cmd.strafe = clamp((dot(e, right) - dot(f.vel, right) * 0.2) / 1.5, -1, 1);
  cmd.climb = clamp((e.y - f.vel.y * 0.2) / 1.5, -1, 1);
  const ahead = dot(e, forward);
  if (ahead < -5) {
    // Brooms do not fly backwards, so turn round to get there.
    cmd.aimYaw = Math.atan2(e.z, e.x);
    cmd.aimPitch = 0;
  }
  cmd.throttle = ahead > 1 && dot(f.vel, forward) < ahead * 1.5 ? 1 : -1;
  return cmd;
}

/** Predicted position of a loose Quaffle. */
export function quaffleAt(q: Quaffle, t: number): Vec3 {
  const p = addScaled(q.pos, q.vel, t);
  if (q.reserved) return q.pos;
  const drop = (CONFIG.quaffle.gravity * t * t) / 2;
  return vec3(p.x, Math.max(1, p.y - drop), p.z);
}

/** Where and when this rider could meet the Quaffle at a given speed. */
export function interceptQuaffle(r: Rider, q: Quaffle, speed: number = F.cruiseSpeed): { point: Vec3; time: number } {
  for (let t = 0; t < 4; t += 0.1) {
    const point = quaffleAt(q, t);
    if (length(sub(point, r.flight.pos)) <= speed * t + 1) return { point, time: t };
  }
  const point = quaffleAt(q, 1);
  return { point, time: length(sub(point, r.flight.pos)) / speed + 1 };
}

/** Sidestep a hoop pole that is directly in the way. */
export function avoidPoles(r: Rider, cmd: RiderCommand, pitch: Pitch): void {
  const f = r.flight;
  const forward = directionFrom(f.yaw, 0);
  const right = rightFrom(f.yaw);
  for (const { centre } of pitch.hoops) {
    if (f.pos.y > centre.y + CONFIG.pitch.hoopRadius + 1) continue;
    const d = vec3(centre.x - f.pos.x, 0, centre.z - f.pos.z);
    const ahead = dot(d, forward);
    const aside = dot(d, right);
    if (ahead > 0 && ahead < 14 && Math.abs(aside) < 1.5) cmd.strafe = aside > 0 ? -1 : 1;
  }
}
