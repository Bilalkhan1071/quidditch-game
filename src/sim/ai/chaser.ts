import { CONFIG } from '../../config';
import { aimOrigin } from '../actions';
import { ellipseEdge, goalSide } from '../pitch';
import { isAstern, stoogers } from '../referee';
import { handlesQuaffle, other, type Rider, type RiderCommand, type World } from '../types';
import { add, addScaled, directionFrom, dot, length, scale, sub, vec3, type Vec3 } from '../vec3';
import type { Mind } from './brain';
import { anglesTo, distanceBetween, flyTo, hoopsInTheWay, interceptQuaffle, onPitch } from './steering';

export function chaserCommand(w: World, r: Rider, m: Mind): RiderCommand {
  const q = w.quaffle;
  if (q.holder === r.id) return carry(w, r, m);
  if (w.phase === 'goal') return defend(w, r, m, null);

  // Move to meet a pass meant for me; everyone else goes by what they have noticed.
  if (q.receiver === r.id) return flyTo(w.pitch, r, interceptQuaffle(r, q).point, { boost: true });
  const holder = m.seen.holder === null ? null : w.riders[m.seen.holder];
  const leaving = clearScoringArea(w, r);
  if (leaving) return leaving;
  if (holder && q.holder === holder.id) return holder.team === r.team ? support(w, r, holder) : defend(w, r, m, holder);
  if (q.reserved && q.reserved.team !== r.team) return defend(w, r, m, null);

  // Loose Quaffle: the two best placed Chasers go for it, and the third covers.
  const rank = teamChasers(w, r)
    .map((c) => ({ id: c.id, time: interceptQuaffle(c, q).time }))
    .sort((a, b) => a.time - b.time)
    .findIndex((c) => c.id === r.id);
  const receiver = q.receiver === null ? null : w.riders[q.receiver];
  if (receiver?.team === r.team) return support(w, r, receiver);
  if (rank === 0 || (rank === 1 && !q.reserved)) {
    const { point, time } = interceptQuaffle(r, q);
    const cmd = flyTo(w.pitch, r, point, { boost: m.level.chase && time > 0.7 });
    cmd.main = length(sub(q.pos, r.flight.pos)) < CONFIG.actions.reachRadius + 1 && !r.act.mainWas;
    return cmd;
  }
  return defend(w, r, m, null);
}

/** Two attackers in the scoring area is Stooging, so the one without the Quaffle leaves. */
function clearScoringArea(w: World, r: Rider): RiderCommand | null {
  const q = w.quaffle;
  if (q.lastTeam !== r.team || (q.holder === null && q.flight === null)) return null;
  const inside = stoogers(w, r.team);
  if (inside.length < 2 || !inside.includes(r)) return null;
  // If neither has the Quaffle, one stays.
  if (q.holder === null && inside[0] === r) return null;
  return flyTo(w.pitch, r, outsideScoringArea(w, r, r.flight.pos), { boost: true });
}

const teamChasers = (w: World, r: Rider): Rider[] => w.riders.filter((o) => o.team === r.team && o.role === 'chaser' && !o.benched);
const opponents = (w: World, r: Rider): Rider[] => w.riders.filter((o) => o.team !== r.team && !o.benched);

/** Attack: run at goal, pass under pressure, shoot in range. */
function carry(w: World, r: Rider, m: Mind): RiderCommand {
  const { pitch, quaffle: q, rng } = w;
  const L = m.level;
  const attack = -goalSide(r.team);
  const pos = r.flight.pos;
  const goalHoops = pitch.hoops.map((h, i) => ({ ...h, i })).filter((h) => h.team !== r.team);
  const keeper = w.riders.find((o) => o.team !== r.team && o.role === 'keeper')!;
  if (m.decide && !r.act.charging) {
    // Prefer the hoop furthest from the Keeper; weaker players judge this less well.
    const judged = goalHoops.map((h) => ({
      i: h.i, gap: length(sub(h.centre, keeper.flight.pos)) + rng.range(0, 14 * (1 - L.judgement) + 3),
    }));
    m.hoop = judged.reduce((a, b) => (b.gap > a.gap ? b : a)).i;
  }
  const hoop = pitch.hoops[m.hoop].centre;
  const distance = length(sub(hoop, pos));
  const behindGoal = (pos.x - hoop.x) * attack > -9;

  if (r.act.charging) {
    const { yaw, pitch: up } = anglesTo(aimOrigin(r), hoop);
    const cmd = flyTo(w.pitch, r, hoop);
    cmd.aimYaw = yaw + m.aimError.yaw;
    cmd.aimPitch = up + m.aimError.pitch;
    const ready = r.act.charge >= m.wantCharge || distance < 11;
    cmd.main = !ready || m.planFake;
    if (ready && m.planFake) {
      cmd.secondary = !r.act.secondaryWas;
      m.planFake = false;
    }
    return cmd;
  }

  // In a penalty everyone but the Keeper stands still, so there is nobody to avoid.
  const rivals = w.phase === 'penalty' ? [] : opponents(w, r).filter((o) => o.role === 'chaser');
  const nearest = Math.min(...rivals.map((o) => distanceBetween(o, r)));

  if (!behindGoal && distance < m.shotRange && q.heldFor > 0.35 && r.act.fakeCooldown === 0) {
    const cmd = flyTo(w.pitch, r, hoop);
    cmd.main = !r.act.mainWas;
    m.wantCharge = rng.range(0.35, 0.95);
    m.planFake = distance > 16 && rng.chance(L.fakeChance);
    m.aimError = { yaw: rng.error() * L.shotError, pitch: rng.error() * L.shotError };
    return cmd;
  }

  if (w.phase === 'play' && m.decide && q.heldFor > 0.6 && nearest < L.pressure) {
    const passed = tryPass(w, r, m);
    if (passed) return passed;
  }

  // Run for goal, bending away from whoever is in front.
  let target = behindGoal ? vec3(hoop.x - attack * 40, hoop.y, -Math.sign(pos.z || 1) * 15) : vec3(hoop.x - attack * 10, hoop.y, hoop.z);
  const forward = directionFrom(r.flight.yaw, r.flight.pitch);
  for (const o of rivals) {
    const d = sub(o.flight.pos, pos);
    const range = length(d);
    if (range > 18 || dot(d, forward) < range * 0.6) continue;
    const away = d.z > 0 || (d.z === 0 && r.id % 2 === 0) ? -1 : 1;
    target = addScaled(add(pos, scale(sub(target, pos), 25 / Math.max(25, distance))), vec3(0, 0.4, away), 14);
    break;
  }
  // Leaving the pitch gives the Quaffle away, so turn back in before momentum carries us over.
  const edge = ellipseEdge(pos, pitch.halfLength, pitch.halfWidth);
  const outward = Math.max(0, dot(r.flight.vel, edge.normal));
  const nearEdge = edge.distance > -4 - outward * 0.7;
  if (nearEdge) target = vec3(pos.x * 0.8 + attack * 10, target.y, 0);
  const cmd = flyTo(w.pitch, r, onPitch(pitch, target), { boost: !nearEdge });
  if (nearEdge && outward > 6) cmd.throttle = -1;
  if (m.decide && nearest < 4 && r.flight.dodgeCooldown === 0 && rng.chance(L.dodgeChance)) {
    cmd.dodge = pos.z > pitch.halfWidth * 0.5 ? (attack > 0 ? -1 : 1) : pos.z < -pitch.halfWidth * 0.5 ? (attack > 0 ? 1 : -1) : rng.chance(0.5) ? 1 : -1;
  }
  return cmd;
}

/** How free a teammate is: distance of the nearest opponent from the passing lane and the receiver. */
function openness(w: World, from: Vec3, mate: Rider): number {
  const lane = sub(mate.flight.pos, from);
  const len = Math.max(1, length(lane));
  let gap = 25;
  for (const o of opponents(w, mate)) {
    if (!handlesQuaffle(o)) continue;
    const d = sub(o.flight.pos, from);
    const t = Math.min(1, Math.max(0, dot(d, lane) / (len * len)));
    gap = Math.min(gap, length(sub(d, scale(lane, t))));
  }
  return gap;
}

/** Pass to the best placed teammate, or null if holding on is better. */
export function tryPass(w: World, r: Rider, m: Mind, minOpen: number = m.level.passOpen, minGain: number = m.level.passGain): RiderCommand | null {
  const { rng, pitch } = w;
  const attack = -goalSide(r.team);
  let best: Rider | null = null;
  let bestScore = 0;
  for (const mate of teamChasers(w, r)) {
    if (mate.id === r.id) continue;
    const distance = distanceBetween(mate, r);
    const open = openness(w, r.flight.pos, mate) + rng.range(-1, 1) * 6 * (1 - m.level.judgement);
    if (distance < 7 || distance > pitch.halfLength || open < minOpen) continue;
    const gain = (mate.flight.pos.x - r.flight.pos.x) * attack;
    // Never throw across a hoop line: that risks an own goal.
    if (gain < minGain || hoopsInTheWay(pitch, r.flight.pos, mate.flight.pos)) continue;
    const score = open + gain * 0.25 + 20;
    if (score > bestScore) {
      best = mate;
      bestScore = score;
    }
  }
  if (!best) return null;

  const { yaw, pitch: up } = anglesTo(aimOrigin(r), best.flight.pos);
  const cmd = flyTo(w.pitch, r, best.flight.pos);
  cmd.throttle = 1;
  cmd.secondary = true;
  cmd.aimYaw = yaw + rng.error() * m.level.passError;
  cmd.aimPitch = up + rng.error() * m.level.passError;
  const d = sub(best.flight.pos, r.flight.pos);
  if (rng.chance(m.level.trickChance)) {
    const forward = directionFrom(r.flight.yaw, 0);
    if (dot(d, forward) < -0.5 * length(d)) {
      cmd.behind = true;
      cmd.aimYaw = r.flight.yaw;
      cmd.aimPitch = r.flight.pitch;
    } else if (d.y < -5 && Math.hypot(d.x, d.z) < 12) {
      cmd.climb = 1;
    }
  }
  return cmd;
}

/** Off the ball: give the carrier options without crowding them or the scoring area. */
function support(w: World, r: Rider, carrier: Rider): RiderCommand {
  const { pitch } = w;
  const attack = -goalSide(r.team);
  const mates = teamChasers(w, r).filter((c) => c.id !== carrier.id);
  const index = mates.findIndex((c) => c.id === r.id);
  const c = carrier.flight.pos;

  // The carrier is climbing hard: slip underneath for a Porskoff Ploy.
  const nearest = mates.reduce((a, b) => (distanceBetween(b, carrier) < distanceBetween(a, carrier) ? b : a));
  if (carrier.flight.vel.y > 7 && nearest.id === r.id) {
    const under = add(addScaled(c, carrier.flight.vel, 0.5), vec3(attack * 3, -13, 0));
    return flyTo(w.pitch, r, onPitch(pitch, under), { boost: true });
  }

  const free = c.z > 0 ? -1 : 1;
  // First supporter runs ahead on the open side; the second trails on the other for a safe pass.
  let target = index === 0 || mates.length === 1
    ? vec3(c.x + attack * 20, c.y + 5, free * pitch.halfWidth * 0.5)
    : vec3(c.x - attack * 14, c.y - 7, c.z - free * 14);
  target = outsideScoringArea(w, r, target);
  return flyTo(w.pitch, r, onPitch(pitch, target, 0.85), { stop: true, face: c, boost: length(sub(target, r.flight.pos)) > 30 });
}

/** Only one attacker may be in the scoring area, so supporters wait at its edge. */
function outsideScoringArea(w: World, r: Rider, p: Vec3): Vec3 {
  const goalX = goalSide(other(r.team)) * w.pitch.hoopX;
  const d = Math.hypot(p.x - goalX, p.z);
  const need = w.pitch.scoringAreaRadius + 6;
  if (d >= need) return p;
  const attack = -goalSide(r.team);
  const x = goalX - attack * Math.sqrt(Math.max(0, need * need - p.z * p.z));
  return vec3(x, p.y, p.z);
}

/** Without the Quaffle: one Chaser presses, one blocks the way to goal, one marks. */
function defend(w: World, r: Rider, m: Mind, holder: Rider | null): RiderCommand {
  const { pitch, quaffle: q, rng } = w;
  const home = vec3(goalSide(r.team) * pitch.hoopX, pitch.hoops[0].centre.y, 0);
  const threat = holder?.flight.pos ?? q.pos;
  const mine = teamChasers(w, r).sort((a, b) => length(sub(a.flight.pos, threat)) - length(sub(b.flight.pos, threat)));
  const rank = mine.findIndex((c) => c.id === r.id);

  if (holder && rank === 0 && q.protectedFor === 0 && holder.role === 'chaser') {
    const { standOff, chase } = m.level;
    if (standOff > 0 && w.time < m.nextSteal) {
      // Shadow the carrier from the side instead of closing in or blocking the way.
      const side = r.flight.pos.z >= threat.z ? 1 : -1;
      return flyTo(w.pitch, r, onPitch(pitch, add(threat, vec3(0, 0, side * standOff)), 0.97), { stop: true, face: threat });
    }
    const ahead = addScaled(threat, holder.flight.vel, Math.min(1, distanceBetween(r, holder) / 45));
    const cmd = flyTo(w.pitch, r, onPitch(pitch, ahead, 0.97), { boost: chase });
    const gap = distanceBetween(r, holder);
    if (w.time > m.nextSteal && gap < CONFIG.actions.bargeRange) {
      // Straight behind, a grab is Blagging: usually move alongside first.
      const wait = isAstern(w, r, holder) && !(m.decide && rng.chance(m.level.foulChance));
      if (wait) {
        cmd.strafe = r.id % 2 ? 1 : -1;
      } else if (gap < CONFIG.actions.stealReach) {
        cmd.main = true;
        m.nextSteal = w.time + m.level.stealEvery * rng.range(0.8, 1.3);
      } else if (m.decide && r.act.bargeCooldown === 0 && r.act.elbows < (rng.chance(m.level.foulChance) ? 9 : 1.2) && rng.chance(m.level.bargeChance)) {
        cmd.secondary = true;
      }
    }
    return cmd;
  }

  if (rank <= 1) {
    let between = addScaled(threat, sub(home, threat), 0.4);
    // Weaker defenders leave the direct line open rather than standing in it.
    if (m.level.standOff > 0) between = add(between, vec3(0, 0, (r.flight.pos.z >= between.z ? 1 : -1) * m.level.standOff));
    return flyTo(w.pitch, r, onPitch(pitch, between, 0.85), { stop: true, face: threat, boost: m.level.chase && holder !== null });
  }
  // Mark the opposing Chaser nearest our hoops, staying on the goal side.
  const marks = opponents(w, r).filter((o) => o.role === 'chaser' && o.id !== holder?.id);
  if (marks.length === 0) return flyTo(w.pitch, r, home, { stop: true, face: threat });
  const mark = marks.reduce((a, b) => (length(sub(b.flight.pos, home)) < length(sub(a.flight.pos, home)) ? b : a));
  const spot = addScaled(mark.flight.pos, sub(home, mark.flight.pos), 0.2);
  return flyTo(w.pitch, r, onPitch(pitch, spot, 0.85), { stop: true, face: threat });
}
