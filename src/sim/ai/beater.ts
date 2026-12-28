import { CONFIG } from '../../config';
import { aimOrigin } from '../actions';
import { bodyOf } from '../bludger';
import { distanceOutside, goalSide } from '../pitch';
import type { Bludger, Rider, RiderCommand, World } from '../types';
import { add, addScaled, dot, length, sub, vec3, wrapAngle } from '../vec3';
import type { Mind } from './brain';
import { anglesTo, distanceBetween, flyTo, onPitch } from './steering';

const B = CONFIG.bludger;

export function beaterCommand(w: World, r: Rider, m: Mind): RiderCommand {
  const partner = w.riders.find((o) => o.team === r.team && o.role === 'beater' && o.id !== r.id)!;
  const joined = join(w, r, m, partner);
  if (joined) return joined;

  const bludger = pickBludger(w, r, partner);
  if (!bludger || w.time < m.nextBat) return escort(w, r);

  const gap = sub(bludger.pos, r.flight.pos);
  const distance = length(gap);
  const closing = -dot(sub(bludger.vel, r.flight.vel), gap) / Math.max(0.1, distance);
  const arrives = distance < B.swingReach ? 0 : closing > 1 ? (distance - B.swingReach) / closing : 9;
  const meet = addScaled(bludger.pos, bludger.vel, Math.min(1, distance / 50));
  const cmd = flyTo(w.pitch, r, onPitch(w.pitch, meet, 0.95), { boost: m.level.chase && distance > 20 });

  if (r.act.charging) {
    cmd.main = arrives > 0.04 && r.act.charge < 3;
    if (!cmd.main) {
      aimAtVictim(w, r, m, cmd);
      m.nextBat = w.time + m.level.batEvery * w.rng.range(0.7, 1.3);
    }
  } else if (arrives < B.windUp * 0.9 && r.act.swingCooldown === 0) {
    cmd.main = true;
  }
  return cmd;
}

/** Dopplebeater Defence: fly to a partner who is winding up, and raise a bat too. */
function join(w: World, r: Rider, m: Mind, partner: Rider): RiderCommand | null {
  if (!partner.act.charging) {
    m.joins = null;
    return null;
  }
  if (m.joins === null) m.joins = distanceBetween(r, partner) < B.joinRange && w.rng.chance(m.level.teamwork);
  if (!m.joins) return null;
  const side = r.flight.pos.z >= partner.flight.pos.z ? 1 : -1;
  const cmd = flyTo(w.pitch, r, add(partner.flight.pos, vec3(0, 0, side * 2.5)), { stop: true, face: add(partner.flight.pos, partner.flight.vel) });
  cmd.main = true;
  return cmd;
}

/** Threats to teammates come first, above all to whoever has the Quaffle. */
function pickBludger(w: World, r: Rider, partner: Rider): Bludger | null {
  let best: Bludger | null = null;
  let bestScore = Infinity;
  for (const b of w.bludgers) {
    const distance = length(sub(b.pos, r.flight.pos));
    const hunted = b.prey ?? b.target;
    let score = distance;
    if (hunted !== null && b.restLeft === 0) {
      const friend = w.riders[hunted].team === r.team;
      score += friend ? (w.quaffle.holder === hunted ? -45 : -20) : 20;
    }
    // Let the partner deal with the one nearer to them.
    if (length(sub(b.pos, partner.flight.pos)) < distance) score += 40;
    if (score < bestScore) {
      best = b;
      bestScore = score;
    }
  }
  return best;
}

/** Stay near the action with the Quaffle, on our own side of it. */
function escort(w: World, r: Rider): RiderCommand {
  const q = w.quaffle;
  const lane = (r.slot === 0 ? -1 : 1) * 14;
  const spot = vec3(q.pos.x + goalSide(r.team) * 10, q.pos.y + 4, q.pos.z * 0.6 + lane);
  return flyTo(w.pitch, r, onPitch(w.pitch, spot, 0.85), { stop: true, face: q.pos });
}

/** Send it at the opponent who matters most: the Quaffle carrier if within reach, otherwise a Chaser. */
function aimAtVictim(w: World, r: Rider, m: Mind, cmd: RiderCommand): void {
  let victim: Rider | null = null;
  let bestScore = Infinity;
  for (const o of w.riders) {
    if (o.team === r.team || o.benched || o.stunLeft > 0) continue;
    let score = distanceBetween(o, r);
    if (w.quaffle.holder === o.id) score -= m.level.batFocus;
    if (o.role === 'chaser') score -= 10;
    // A miss near the edge would go into the crowd.
    if (distanceOutside(w.pitch, o.flight.pos) > -14) score += 40;
    if (score < bestScore) {
      victim = o;
      bestScore = score;
    }
  }
  if (!victim) return;
  const away = distanceBetween(victim, r) / B.struckSpeedMin;
  const { yaw, pitch } = anglesTo(aimOrigin(r), addScaled(bodyOf(victim), victim.flight.vel, Math.min(1, away)));
  const error = m.level.batError;
  cmd.aimYaw = yaw + w.rng.error() * error;
  cmd.aimPitch = pitch + w.rng.error() * error;
  if (Math.abs(wrapAngle(yaw - r.flight.yaw)) > 2.2) {
    // Bludger Backbeat: keep flying forward and hit it over the shoulder.
    cmd.behind = true;
    cmd.aimYaw = yaw + Math.PI + w.rng.error() * error;
    cmd.aimPitch = 0;
  }
}
