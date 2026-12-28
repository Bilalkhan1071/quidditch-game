import { CONFIG } from '../../config';
import type { Rider, RiderCommand, World } from '../types';
import { add, addScaled, dot, length, sub, vec3 } from '../vec3';
import type { Mind } from './brain';
import { distanceBetween, flyTo, onPitch } from './steering';

const S = CONFIG.snitch;

export function seekerCommand(w: World, r: Rider, m: Mind): RiderCommand {
  const L = m.level;
  const s = w.snitch;
  const rival = w.riders.find((o) => o.role === 'seeker' && o.team !== r.team)!;

  if (r.act.feintLeft > 0) return plunge(w, r, S.crashHeight + 9);
  const fooled = follow(w, r, m, rival);
  if (fooled) return fooled;

  // Spotting it takes time, and weaker Seekers only notice it when closer.
  if (!s || s.show === 'hidden') m.spotAt = null;
  else if (m.spotAt === null && length(sub(s.pos, r.flight.pos)) < L.spotRange) m.spotAt = w.time + L.spotDelay * w.rng.range(0.7, 1.3);
  const spotted = s && s.show === 'sighting' && m.spotAt !== null && w.time >= m.spotAt;
  if (!spotted) return search(w, r, m, rival);

  const gap = length(sub(s.pos, r.flight.pos));
  const cmd = flyTo(w.pitch, r, onPitch(w.pitch, addScaled(s.pos, s.vel, Math.min(0.6, gap / 45)), 0.98), { boost: L.chase });
  // Judge whether the Snitch will pass within reach while the hand is out. Weaker Seekers snatch too early.
  const p = sub(s.pos, r.flight.pos);
  const v = sub(s.vel, r.flight.vel);
  const soonest = Math.min(CONFIG.actions.reachTime, Math.max(0, -dot(p, v) / Math.max(1, dot(v, v))));
  if (length(addScaled(p, v, soonest)) < S.catchRadius + L.grabError && r.act.reachCooldown === 0 && w.time > m.nextGrab) {
    cmd.main = !r.act.mainWas;
    m.nextGrab = w.time + L.grabEvery * w.rng.range(0.7, 1.3);
  }
  if (m.decide && r.act.bargeCooldown === 0 && distanceBetween(r, rival) < CONFIG.actions.bargeRange && w.rng.chance(L.bargeChance)) {
    cmd.secondary = !r.act.secondaryWas;
  }
  return cmd;
}

/** Circle high above play, on the other side from the rival, and sometimes try a feint. */
function search(w: World, r: Rider, m: Mind, rival: Rider): RiderCommand {
  const { pitch } = w;
  const near = distanceBetween(r, rival) < S.feintRange;
  if (m.decide && near && r.flight.pos.y > 28 && r.act.feintCooldown === 0 && w.rng.chance(m.level.feintChance)) {
    const cmd = plunge(w, r, 0);
    cmd.secondary = !r.act.secondaryWas;
    return cmd;
  }
  const angle = w.time * 0.16 + r.team * Math.PI + 0.6;
  const spot = vec3(Math.cos(angle) * pitch.halfLength * 0.55, 42 + Math.sin(w.time * 0.3 + r.id) * 8, Math.sin(angle) * pitch.halfWidth * 0.5);
  return flyTo(pitch, r, onPitch(pitch, spot));
}

/** The dive itself: steep, then level out at the given height. */
function plunge(w: World, r: Rider, pullUpAt: number): RiderCommand {
  const f = r.flight;
  const ahead = add(f.pos, vec3(Math.cos(f.yaw) * 10, 0, Math.sin(f.yaw) * 10));
  const cmd = flyTo(w.pitch, r, onPitch(w.pitch, ahead, 0.8));
  cmd.throttle = 1;
  cmd.aimPitch = f.pos.y > pullUpAt ? -1.15 : 0.5;
  if (f.pos.y <= pullUpAt) cmd.climb = 1;
  return cmd;
}

/** A Seeker who believes a rival's dive goes after it, and pulls up only once they notice. */
function follow(w: World, r: Rider, m: Mind, rival: Rider): RiderCommand | null {
  if (rival.act.feintLeft <= 0) {
    m.duped = null;
    return null;
  }
  if (m.duped === null) {
    m.duped = distanceBetween(r, rival) < S.feintRange && w.rng.chance(m.level.feintBite);
    m.sawPullUp = null;
  }
  if (!m.duped) return null;
  // The feint is over in their mind some time after the rival levels out.
  if (rival.flight.pitch > -0.3 && rival.flight.pos.y < r.flight.pos.y + 10 && w.time - rival.act.feintAt > 0.8) m.sawPullUp ??= w.time;
  if (m.sawPullUp !== null && w.time - m.sawPullUp > m.level.reaction) return plunge(w, r, 999);
  return plunge(w, r, 0);
}
