import { CONFIG, type Difficulty } from '../config';
import { goalSide, type TeamId } from './pitch';
import { giveQuaffle, looseQuaffle } from './quaffle';
import { createSnitch } from './snitch';
import { stand, startPosition } from './setup';
import type { Rider, Role, World } from './types';
import { vec3 } from './vec3';
import { createWorld } from './world';

const P = CONFIG.practice;

/** A short drill for one position. Riders who are not needed sit out. */
export function createPractice(role: Role, team: TeamId, scale: number, seed: number, level: Difficulty): World {
  const w = createWorld(scale, seed, level, 'off');
  const rival: TeamId = team === 0 ? 1 : 0;
  const find = (t: TeamId, ro: Role, slot = 0) => w.riders.find((r) => r.team === t && r.role === ro && r.slot === slot)!;
  const me = find(team, role, role === 'chaser' ? 1 : 0);
  const others: Rider[] = {
    chaser: () => [find(rival, 'keeper'), find(team, 'chaser', 0)],
    keeper: () => [find(rival, 'chaser', 1)],
    beater: () => [0, 1, 2].map((slot) => find(rival, 'chaser', slot)),
    seeker: () => [],
  }[role]();
  for (const r of w.riders) {
    r.benched = r !== me && !others.includes(r);
    if (r.benched) r.flight.pos = vec3(0, -500, 0);
  }
  w.phase = 'play';
  w.player = me.id;
  w.practice = { role, done: 0, goal: P.goals[role], missed: 0, resetIn: 0, since: 0 };
  w.bludgers = role === 'beater' ? w.bludgers.slice(0, 1) : [];
  if (role === 'seeker') {
    w.time = P.snitchTime;
    releaseSnitch(w);
  } else w.snitch = null;
  setUpDrill(w);
  return w;
}

/** Put it out in the open, half tired, until it is caught. */
function releaseSnitch(w: World): void {
  w.snitch = { ...createSnitch(w.pitch, w.rng), show: 'sighting', left: Infinity, shownAt: w.time };
  w.events.push({ type: 'snitchSeen', catchable: true });
}

/** Everyone back to their marks for the next attempt. */
function setUpDrill(w: World): void {
  const p = w.practice!;
  const me = w.riders[w.player!];
  const attack = -goalSide(me.team);
  const yaw = attack === 1 ? 0 : Math.PI;
  const y = w.pitch.hoops[0].centre.y;
  p.resetIn = 0;
  p.since = 0;
  w.phase = 'play';
  looseQuaffle(w, vec3());
  w.quaffle.reserved = null;
  w.quaffle.through = null;
  for (const r of w.riders) {
    if (r.benched) continue;
    if (r.role === 'keeper') stand(r, startPosition(w.pitch, r.team, 'keeper', 0), r.team === 0 ? 0 : Math.PI);
  }
  if (p.role === 'chaser') {
    const mate = w.riders.find((r) => !r.benched && r.role === 'chaser' && r !== me)!;
    stand(me, vec3(attack * w.pitch.hoopX * 0.35, y, 0), yaw);
    stand(mate, vec3(attack * w.pitch.hoopX * 0.4, y - 3, 18), yaw);
    giveQuaffle(w, me);
  } else if (p.role === 'keeper') {
    const shooter = w.riders.find((r) => !r.benched && r.role === 'chaser')!;
    stand(shooter, vec3(-attack * w.pitch.hoopX * 0.35, y, w.rng.range(-20, 20)), yaw + Math.PI);
    giveQuaffle(w, shooter);
  } else {
    // Out of the way: these drills are not about the Quaffle.
    w.quaffle.pos = vec3(0, CONFIG.quaffle.radius, 0);
    w.quaffle.reserved = { team: me.team, keeperOnly: true, left: Infinity };
    if (p.since === 0 && p.done === 0) stand(me, vec3(-attack * 20, y, 0), yaw);
    if (p.role === 'beater') {
      w.riders.filter((r) => !r.benched && r.role === 'chaser').forEach((r, i) => stand(r, vec3(attack * 25, y + i * 3 - 3, (i - 1) * 16), yaw));
      w.bludgers[0].pos = vec3(attack * 45, y, 0);
    }
  }
  w.events.push({ type: 'setPiece' });
}

/** Judge the current attempt from what just happened, and set up the next. */
export function stepPractice(w: World, dt: number): void {
  const p = w.practice!;
  const me = w.riders[w.player!];
  if (w.phase === 'over') return;
  p.since += dt;
  if (p.resetIn > 0) {
    p.resetIn -= dt;
    if (p.resetIn <= 0) setUpDrill(w);
    return;
  }
  const judge = (success: boolean, again = true) => {
    if (success) p.done++;
    else p.missed++;
    w.events.push({ type: 'drill', success });
    if (p.done >= p.goal) w.phase = 'over';
    else if (again) p.resetIn = P.resetDelay;
  };
  const q = w.quaffle;
  const scored = w.events.find((e) => e.type === 'goal');
  if (p.role === 'chaser') {
    const lost = q.holder !== null && w.riders[q.holder].team !== me.team;
    if (scored) judge(scored.team === me.team);
    else if (lost || q.reserved || (q.holder === null && w.time - q.changedAt > P.looseTime)) judge(false);
  } else if (p.role === 'keeper') {
    if (w.events.some((e) => e.type === 'save' && e.rider === me.id) || q.holder === me.id) judge(true);
    else if (scored) judge(false);
    else if (q.reserved || p.since > P.attackTime) p.resetIn = P.resetDelay;
  } else if (p.role === 'beater') {
    // Keep the Bludger coming, so there is always something to hit.
    const b = w.bludgers[0];
    b.lure = { rider: me.id, left: 1 };
    b.restLeft = Math.min(b.restLeft, P.bludgerRest);
    if (w.events.some((e) => e.type === 'knock' && e.by === me.id && w.riders[e.rider].team !== me.team)) judge(true, false);
  } else if (w.events.some((e) => e.type === 'snitchCaught')) {
    judge(true, false);
    // Judging may have ended the drill.
    if (p.done < p.goal) releaseSnitch(w);
  }
}
