import { CONFIG } from '../config';
import { cancelActions } from './actions';
import { collideWithHoops, type Pitch } from './pitch';
import type { Rng } from './rng';
import type { Rider, Snitch, World } from './types';
import { add, addScaled, blend, clamp, dot, length, scale, sub, vec3, type Vec3 } from './vec3';

const S = CONFIG.snitch;

export const createSnitch = (pitch: Pitch, rng: Rng): Snitch => ({
  pos: somewhere(pitch, rng), vel: vec3(), show: 'hidden', left: rng.range(S.firstGlimpse[0], S.firstGlimpse[1]),
  shownAt: 0, waypoint: vec3(), jink: vec3(), jinkLeft: 0,
});

function somewhere(pitch: Pitch, rng: Rng): Vec3 {
  const angle = rng.range(0, Math.PI * 2);
  const out = Math.sqrt(rng.next()) * S.roam;
  return vec3(Math.cos(angle) * out * pitch.halfLength, rng.range(S.minHeight, S.maxHeight), Math.sin(angle) * out * pitch.halfWidth);
}

/** 0 when fresh, 1 when fully tired. This is what brings a match to an end. */
export const tiredness = (w: World): number => clamp((w.time - S.sightingsFrom) / (S.tiredAt - S.sightingsFrom), 0, 1);

const between = (range: readonly [number, number], t: number): number => range[0] + (range[1] - range[0]) * t;
const seekers = (w: World): Rider[] => w.riders.filter((r) => r.role === 'seeker' && !r.benched);

export function stepSnitch(w: World, dt: number): void {
  const s = w.snitch;
  if (!s) return;
  appear(w, s, dt);
  if (s.show === 'hidden') return;
  const h = dt / S.substeps;
  steer(w, s, dt);
  for (let i = 0; i < S.substeps; i++) {
    const hit = collideWithHoops(w.pitch, addScaled(s.pos, s.vel, h), s.vel, S.radius, 1);
    s.pos = vec3(hit.pos.x, clamp(hit.pos.y, S.minHeight, CONFIG.pitch.softCeiling), hit.pos.z);
    s.vel = hit.vel;
    if (s.show === 'sighting' && tryCatch(w, s)) return;
  }
}

/** Decide when it can be seen: nothing, then glimpses, then sightings long enough for a catch. */
function appear(w: World, s: Snitch, dt: number): void {
  s.left -= dt;
  if (s.left > 0) return;
  const tired = tiredness(w);
  if (s.show !== 'hidden') {
    // It will not vanish from under a Seeker who is close, up to a limit.
    const chased = seekers(w).some((r) => r.stunLeft === 0 && length(sub(r.flight.pos, s.pos)) < S.chasedRange);
    if (s.show === 'sighting' && chased && w.time - s.shownAt < between(S.longestSighting, tired)) return;
    s.show = 'hidden';
    s.left = w.time < S.sightingsFrom ? w.rng.range(S.glimpseGap[0], S.glimpseGap[1]) : between(S.sightingGap, tired) * w.rng.range(0.7, 1.3);
    w.events.push({ type: 'snitchLost' });
    return;
  }
  s.pos = somewhere(w.pitch, w.rng);
  s.waypoint = somewhere(w.pitch, w.rng);
  s.vel = vec3();
  s.jinkLeft = 0;
  s.shownAt = w.time;
  s.show = w.time < S.sightingsFrom ? 'glimpse' : 'sighting';
  s.left = s.show === 'glimpse' ? w.rng.range(S.glimpseTime[0], S.glimpseTime[1]) : between(S.sightingTime, tired);
  w.events.push({ type: 'snitchSeen', catchable: s.show === 'sighting' });
}

function steer(w: World, s: Snitch, dt: number): void {
  const tired = tiredness(w);
  let nearest: Rider | null = null;
  let gap: number = S.evadeRange;
  for (const r of seekers(w)) {
    const d = length(sub(r.flight.pos, s.pos));
    if (d < gap && r.stunLeft === 0) {
      gap = d;
      nearest = r;
    }
  }

  if (length(sub(s.waypoint, s.pos)) < 6) s.waypoint = somewhere(w.pitch, w.rng);
  let want = unit(sub(s.waypoint, s.pos));
  let speed: number = S.cruiseSpeed;
  if (nearest) {
    s.jinkLeft -= dt;
    if (s.jinkLeft <= 0) {
      s.jinkLeft = between(S.jinkEvery, tired) * w.rng.range(0.7, 1.3);
      s.jink = unit(vec3(w.rng.range(-1, 1), w.rng.range(-0.8, 0.8), w.rng.range(-1, 1)));
    }
    want = unit(add(add(unit(sub(s.pos, nearest.flight.pos)), scale(s.jink, S.jinkShare)), scale(want, 0.3)));
    speed = between(S.topSpeed, tired);
  }
  // Curve back toward the middle near the edges, so it cannot be pinned or leave.
  const out = Math.hypot(s.pos.x / w.pitch.halfLength, s.pos.z / w.pitch.halfWidth);
  if (out > S.roam) want = unit(addScaled(want, unit(vec3(-s.pos.x, 0, -s.pos.z)), (out - S.roam) * 14));
  if (s.pos.y < S.minHeight + 3) want = unit(add(want, vec3(0, 0.8, 0)));
  if (s.pos.y > S.maxHeight) want = unit(add(want, vec3(0, -0.8, 0)));
  const k = blend(between(S.agility, tired), dt);
  s.vel = addScaled(s.vel, sub(scale(want, speed * w.snitchPace), s.vel), k);
}

const unit = (v: Vec3): Vec3 => scale(v, 1 / Math.max(1e-6, length(v)));

/** Only a Seeker who is reaching out at the right moment can take it. */
function tryCatch(w: World, s: Snitch): boolean {
  let best: Rider | null = null;
  let nearest: number = S.catchRadius;
  for (const r of seekers(w)) {
    if (r.act.reachLeft <= 0 || r.stunLeft > 0) continue;
    const d = length(sub(s.pos, r.flight.pos));
    // An exact tie is settled at random rather than by team order.
    if (d < nearest || (d === nearest && w.rng.chance(0.5))) {
      best = r;
      nearest = d;
    }
  }
  if (!best) return false;
  catchSnitch(w, best);
  return true;
}

/** 150 points and the match is over at once. The higher total wins, whoever made the catch. */
export function catchSnitch(w: World, r: Rider): void {
  if (w.practice) {
    w.events.push({ type: 'snitchCaught', rider: r.id });
    return;
  }
  w.score[r.team] += CONFIG.match.snitchPoints;
  const [a, b] = w.score;
  w.result = { winner: a === b ? null : a > b ? 0 : 1, caughtBy: r.id, time: w.time };
  w.phase = 'over';
  w.phaseLeft = 0;
  for (const o of w.riders) cancelActions(o);
  w.events.push({ type: 'snitchCaught', rider: r.id });
}

/**
 * Wronski Feint: while one Seeker fakes a dive, any Seeker still plunging steeply
 * this close to the grass crashes, including the one who started it.
 */
export function stepFeints(w: World): void {
  const all = seekers(w);
  for (const r of all) {
    if (r.stunLeft > 0) continue;
    const by = all.find((o) => o.act.feintLeft > 0 && (o.id === r.id || o.team !== r.team));
    const f = r.flight;
    if (!by || f.pos.y > S.crashHeight || f.pitch > -S.crashPitch || length(f.vel) < S.crashSpeed) continue;
    cancelActions(r);
    r.stunLeft = S.crashStun;
    f.vel = scale(f.vel, 0.15);
    w.events.push({ type: 'crash', rider: r.id, by: by.id });
  }
}

/** Would this Seeker's secondary action be a shoulder charge? */
export function rivalAlongside(w: World, r: Rider): boolean {
  return seekers(w).some((o) => o.team !== r.team && length(sub(o.flight.pos, r.flight.pos)) < CONFIG.actions.bargeRange);
}

/** How directly a rider is flying at a point: 1 straight at it, -1 straight away. */
export const headingTo = (r: Rider, p: Vec3): number => dot(unit(r.flight.vel), unit(sub(p, r.flight.pos)));
