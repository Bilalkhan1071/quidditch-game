import { CONFIG } from '../../config';
import { aimOrigin } from '../actions';
import { goalSide, inScoringArea } from '../pitch';
import { handlesQuaffle, type Rider, type RiderCommand, type World } from '../types';
import { clamp, directionFrom, length, sub, vec3, type Vec3 } from '../vec3';
import type { Mind } from './brain';
import { tryPass } from './chaser';
import { anglesTo, flyTo, hoverTo, interceptQuaffle, quaffleAt } from './steering';

export function keeperCommand(w: World, r: Rider, m: Mind): RiderCommand {
  const { quaffle: q, pitch } = w;
  const side = goalSide(r.team);
  const guardX = side * (pitch.hoopX - CONFIG.ai.keeperStandOff);
  const hoopY = pitch.hoops[0].centre.y;
  if (w.phase === 'goal') return flyTo(w.pitch, r, vec3(guardX, hoopY, 0), { stop: true, face: vec3(0, hoopY, 0) });
  if (q.holder === r.id) return distribute(w, r, m, vec3(guardX, hoopY, 0));

  const shot = readShot(w, r, m);
  if (shot) return save(w, r, m, shot);

  // Collect a loose or awarded Quaffle nearby, if nobody else will be there first.
  const mayTake = !q.reserved || q.reserved.team === r.team;
  if (q.holder === null && mayTake && q.receiver === null && m.seen.holder === null) {
    const { point, time } = interceptQuaffle(r, q);
    const near = inScoringArea(pitch, r.team, point) || q.reserved?.keeperOnly;
    const rivalTime = Math.min(...w.riders.filter((o) => o.team !== r.team && handlesQuaffle(o) && !q.reserved).map((o) => interceptQuaffle(o, q).time), 9);
    if (near && time < rivalTime + 0.3) {
      const cmd = flyTo(w.pitch, r, point, { boost: time > 0.7 });
      cmd.main = !r.act.mainWas && length(sub(q.pos, r.flight.pos)) < CONFIG.actions.diveRadius + 1.5;
      return cmd;
    }
  }

  // Otherwise shade across the hoops toward the Quaffle.
  const span = CONFIG.pitch.hoopSpacing;
  const holder = q.holder === null ? null : w.riders[q.holder];
  const toGoal = Math.abs(side * pitch.hoopX - q.pos.x);
  const drift = m.level.keeperDrift;
  const advance = drift === 0 && holder?.role === 'chaser' && holder.team !== r.team && toGoal < pitch.scoringAreaRadius * 2
    ? clamp(toGoal * CONFIG.ai.keeperAdvanceShare, CONFIG.ai.keeperStandOff, CONFIG.ai.keeperAdvance) : CONFIG.ai.keeperStandOff;
  const standX = side * (pitch.hoopX - advance);
  // Stand on the line from the Quaffle to the middle hoop, and match its height a little.
  const share = clamp(advance / Math.max(1, toGoal), 0, 1);
  let z = drift > 0 ? Math.sin(w.time * 0.7 + r.id) * drift : clamp(q.pos.z * share, -span, span);
  const y = hoopY + clamp((q.pos.y - hoopY) * share, -4, 4);
  if (holder && holder.team !== r.team && holder.act.charging && drift === 0) {
    // Lean toward the hoop the shooter faces. A fake shot exploits exactly this.
    if (m.decide) m.bites = w.rng.chance(m.level.biteChance);
    const look = directionFrom(holder.flight.yaw, holder.flight.pitch);
    const t = (standX - holder.flight.pos.x) / (look.x || 1e-9);
    if (t > 0) z = clamp(holder.flight.pos.z + look.z * t, -span, span) * (m.bites ? 1 : 0.55);
    if (Math.abs(holder.flight.pos.x - guardX) < 13 && r.act.starfishCooldown === 0 && m.level.starfish) {
      const cmd = hoverTo(w.pitch, r, vec3(guardX, holder.flight.pos.y, z), q.pos);
      cmd.secondary = true;
      return cmd;
    }
  }
  const cmd = flyTo(w.pitch, r, vec3(standX, y, z), { stop: true, face: q.pos });
  if (r.act.starfishLeft > 0) cmd.secondary = true;
  return cmd;
}

/** If a shot is coming at the hoops and has been noticed, where will it cross the Keeper's line? */
function readShot(w: World, r: Rider, m: Mind): { point: Vec3; time: number } | null {
  const q = w.quaffle;
  if (q.holder !== null || q.reserved || m.seen.changedAt !== q.changedAt) return null;
  const time = (r.flight.pos.x - q.pos.x) / (q.vel.x || 1e-9);
  if (time <= 0 || time > 3 || Math.abs(q.vel.x) < 8) return null;
  if (m.readShot !== q.changedAt) {
    m.readShot = q.changedAt;
    m.misread = { y: w.rng.error() * m.level.keeperError, z: w.rng.error() * m.level.keeperError };
    m.willDive = w.rng.chance(m.level.diveChance);
  }
  const p = quaffleAt(q, time);
  // Ignore shots that will clearly miss every hoop.
  const goalLine = quaffleAt(q, (goalSide(r.team) * w.pitch.hoopX - q.pos.x) / q.vel.x);
  const span = CONFIG.pitch.hoopSpacing + CONFIG.pitch.hoopRadius * 2;
  if (Math.abs(goalLine.z) > span || Math.abs(goalLine.y - w.pitch.hoops[0].centre.y) > CONFIG.pitch.hoopRadius * 2.5) return null;
  return { point: vec3(r.flight.pos.x, p.y + m.misread.y, p.z + m.misread.z), time };
}

function save(w: World, r: Rider, m: Mind, shot: { point: Vec3; time: number }): RiderCommand {
  const cmd = hoverTo(w.pitch, r, shot.point, w.quaffle.pos);
  const gap = length(sub(shot.point, r.flight.pos));
  const need = gap - CONFIG.actions.keeperRadius * 0.7;
  // Dive when it is about to arrive and simply drifting across will not be enough.
  if (m.willDive && need > 0 && shot.time < CONFIG.actions.diveTime && r.act.diveCooldown === 0) cmd.main = !r.act.mainWas;
  return cmd;
}

/** Restart or clear: find a free Chaser, and throw long if nobody is free for a while. */
function distribute(w: World, r: Rider, m: Mind, post: Vec3): RiderCommand {
  const q = w.quaffle;
  const upfield = vec3(0, post.y, 0);
  if (r.act.charging) {
    const { yaw, pitch } = anglesTo(aimOrigin(r), upfield);
    const cmd = hoverTo(w.pitch, r, post, upfield);
    cmd.aimYaw = yaw;
    cmd.aimPitch = pitch;
    cmd.main = r.act.charge < 0.95;
    return cmd;
  }
  if (q.heldFor > CONFIG.ai.keeperHoldTime && m.decide) {
    const pass = tryPass(w, r, m, 8);
    if (pass) return { ...pass, throttle: -1 };
  }
  const cmd = hoverTo(w.pitch, r, post, upfield);
  const inFront = Math.abs(r.flight.pos.x) < Math.abs(post.x) + 1;
  if (q.heldFor > CONFIG.ai.keeperHoldTime * 3 && inFront) cmd.main = !r.act.mainWas;
  return cmd;
}
