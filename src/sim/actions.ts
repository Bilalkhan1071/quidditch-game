import { CONFIG } from '../config';
import { goalSide } from './pitch';
import { giveQuaffle, looseQuaffle } from './quaffle';
import { callFoul, isAstern, limits } from './referee';
import { rivalAlongside } from './snitch';
import { handlesQuaffle, isLive, type ActionState, type Rider, type RiderCommand, type ThrowKind, type World } from './types';
import { add, addScaled, clamp, directionFrom, dot, length, rightFrom, scale, sub, vec3, type Vec3 } from './vec3';

const A = CONFIG.actions;

export const createActions = (): ActionState => ({
  mainWas: false, secondaryWas: false, charging: false, charge: 0, fakeCooldown: 0,
  reachLeft: 0, reachCooldown: 0, stealTried: false, bargeLeft: 0, bargeCooldown: 0,
  diveLeft: 0, diveCooldown: 0, starfishLeft: 0, starfishCooldown: 0, noCatch: 0,
  swingLeft: 0, swingCooldown: 0, swingPower: 0, swingBack: false, swingYaw: 0, swingPitch: 0, guardCooldown: 0,
  feintLeft: 0, feintCooldown: 0, feintAt: 0,
  leaning: 0, blurting: 0, elbows: 0,
});

/** Start of the aim ray: the player's reticle and AI aim both use it. */
export const aimOrigin = (r: Rider): Vec3 => add(r.flight.pos, vec3(0, A.aimHeight, 0));

export const holds = (w: World, r: Rider): boolean => w.quaffle.holder === r.id;

/** Apply one rider's buttons for this tick. */
export function stepActions(w: World, r: Rider, cmd: RiderCommand, dt: number): void {
  const a = r.act;
  const pressMain = cmd.main && !a.mainWas;
  const releaseMain = !cmd.main && a.mainWas;
  const pressSecondary = cmd.secondary && !a.secondaryWas;
  a.mainWas = cmd.main;
  a.secondaryWas = cmd.secondary;
  a.leaning = cmd.strafe;
  a.elbows = Math.max(0, a.elbows - dt / CONFIG.referee.elbowMemory);
  for (const k of ['fakeCooldown', 'reachLeft', 'reachCooldown', 'bargeLeft', 'bargeCooldown', 'diveLeft',
    'diveCooldown', 'starfishLeft', 'starfishCooldown', 'noCatch',
    'swingLeft', 'swingCooldown', 'guardCooldown',
    'feintLeft', 'feintCooldown'] as const) a[k] = Math.max(0, a[k] - dt);

  // The race for the Snitch goes on while a goal is being celebrated.
  if (r.role === 'seeker' && (w.phase === 'play' || w.phase === 'goal')) {
    if (pressMain && a.reachCooldown === 0) {
      a.reachLeft = A.reachTime;
      a.reachCooldown = A.reachCooldown;
      grabTail(w, r);
    }
    if (pressSecondary) seekerTrick(w, r);
    return;
  }
  if (!isLive(w)) {
    a.charging = false;
    a.starfishLeft = 0;
    return;
  }

  if (r.role === 'beater') {
    beat(w, r, cmd, dt, pressMain, releaseMain, pressSecondary);
    return;
  }
  if (holds(w, r)) {
    a.starfishLeft = 0;
    if (a.charging) {
      a.charge = Math.min(1, a.charge + dt / A.chargeTime);
      if (pressSecondary) fakeShot(w, r);
      else if (releaseMain) shoot(w, r, cmd);
    } else if (pressMain && a.fakeCooldown === 0) {
      a.charging = true;
      a.charge = 0;
    } else if (pressSecondary && w.phase !== 'penalty') {
      pass(w, r, cmd);
    }
    return;
  }

  a.charging = false;
  if (r.role === 'keeper') {
    if (pressMain && a.diveCooldown === 0) dive(w, r, cmd);
    if (pressSecondary && a.starfishCooldown === 0) {
      a.starfishLeft = A.starfishTime;
      a.starfishCooldown = A.starfishCooldown;
    } else if (!cmd.secondary) a.starfishLeft = 0;
    return;
  }
  if (pressMain && a.reachCooldown === 0) {
    a.reachLeft = A.reachTime;
    a.reachCooldown = A.reachCooldown;
    a.stealTried = false;
  }
  if (a.reachLeft > 0 && !a.stealTried) trySteal(w, r);
  if (pressSecondary && a.bargeCooldown === 0) barge(w, r);
}

/** A Seeker who snatches at the rival in front, rather than at the Snitch, is Blagging. */
function grabTail(w: World, r: Rider): void {
  const s = w.snitch;
  if (s && s.show !== 'hidden' && length(sub(s.pos, r.flight.pos)) < CONFIG.snitch.evadeRange / 2) return;
  const rival = w.riders.find((o) => o.role === 'seeker' && o.team !== r.team && !o.benched);
  if (!rival || length(sub(rival.flight.pos, r.flight.pos)) > A.stealReach || !isAstern(w, r, rival)) return;
  callFoul(w, 'blagging', r, rival);
}

/** Shoulder a rival who is alongside; otherwise begin a Wronski Feint. */
function seekerTrick(w: World, r: Rider): void {
  if (rivalAlongside(w, r)) {
    if (r.act.bargeCooldown === 0) barge(w, r);
  } else if (r.act.feintCooldown === 0) {
    r.act.feintLeft = CONFIG.snitch.feintTime;
    r.act.feintCooldown = CONFIG.snitch.feintCooldown;
    r.act.feintAt = w.time;
    w.events.push({ type: 'feint', rider: r.id });
  }
}

function beat(
  w: World, r: Rider, cmd: RiderCommand, dt: number, pressMain: boolean, releaseMain: boolean, pressSecondary: boolean,
): void {
  const a = r.act;
  if (a.charging) {
    a.charge = Math.min(1, a.charge + dt / CONFIG.bludger.windUp);
    if (releaseMain) swing(r, cmd, a.charge, cmd.behind);
  } else if (pressMain && a.swingCooldown === 0) {
    a.charging = true;
    a.charge = 0;
  }
  if (!pressSecondary) return;
  const near = w.bludgers.some((b) => length(sub(b.pos, r.flight.pos)) < CONFIG.bludger.backbeatRange);
  if (near && a.swingCooldown === 0) swing(r, cmd, Math.max(CONFIG.bludger.backbeatPower, a.charging ? a.charge : 0), true);
  else if (!near && a.guardCooldown === 0) guard(w, r, cmd);
}

function swing(r: Rider, cmd: RiderCommand, power: number, back: boolean): void {
  Object.assign(r.act, {
    charging: false, swingLeft: CONFIG.bludger.swingTime, swingCooldown: CONFIG.bludger.swingCooldown,
    swingPower: power, swingBack: back, swingYaw: cmd.aimYaw, swingPitch: cmd.aimPitch,
  });
}

/** The teammate a Beater would defend: the one a Bludger is after, or else the one being aimed at. */
export function chooseWard(w: World, r: Rider, cmd: RiderCommand): Rider | null {
  const look = directionFrom(cmd.aimYaw, cmd.aimPitch);
  let best: Rider | null = null;
  let bestScore = Infinity;
  for (const m of w.riders) {
    if (m.team !== r.team || m.id === r.id || m.benched) continue;
    const d = sub(m.flight.pos, r.flight.pos);
    const distance = length(d);
    if (distance > CONFIG.bludger.guardRange) continue;
    const hunted = w.bludgers.some((b) => b.target === m.id && b.struckLeft === 0 && b.restLeft === 0);
    const score = Math.acos(clamp(dot(d, look) / Math.max(0.1, distance), -1, 1)) - (hunted ? 4 : 0);
    if (score < bestScore) {
      best = m;
      bestScore = score;
    }
  }
  return best;
}

/** Defend a teammate: draw the Bludgers hunting them to yourself, where your bat is. */
function guard(w: World, r: Rider, cmd: RiderCommand): void {
  const mate = chooseWard(w, r, cmd);
  if (!mate) return;
  r.act.guardCooldown = CONFIG.bludger.guardCooldown;
  for (const b of w.bludgers) {
    if (b.target !== mate.id || b.struckLeft > 0) continue;
    b.lure = { rider: r.id, left: CONFIG.bludger.guardTime };
    b.retarget = 0;
  }
  w.events.push({ type: 'guard', rider: r.id, mate: mate.id });
}

/** Stop a rider's half-finished actions, for example when control passes to someone else. */
export function cancelActions(r: Rider): void {
  r.act.charging = false;
  r.act.mainWas = r.act.secondaryWas = false;
}

function release(w: World, r: Rider, kind: ThrowKind, vel: Vec3, receiver: number | null): void {
  const q = w.quaffle;
  looseQuaffle(w, vel);
  q.flight = kind;
  q.thrower = r.id;
  q.receiver = receiver;
  r.act.charging = false;
  r.act.noCatch = A.throwLockout;
  w.events.push({ type: 'throw', kind, rider: r.id });
}

/** Launch velocity that passes through a point, allowing for the light gravity. */
function launchAt(from: Vec3, to: Vec3, speed: number): Vec3 {
  const d = sub(to, from);
  const distance = Math.max(0.5, length(d));
  const v = scale(d, speed / distance);
  return vec3(v.x, v.y + (CONFIG.quaffle.gravity * distance) / speed / 2, v.z);
}

/** Where a shot will go: the aimed point, eased toward a hoop if the aim is close to one. */
export function shotTarget(w: World, r: Rider, cmd: RiderCommand): Vec3 {
  const origin = aimOrigin(r);
  const look = directionFrom(cmd.aimYaw, cmd.aimPitch);
  const planeX = -goalSide(r.team) * w.pitch.hoopX;
  const t = (planeX - origin.x) / (look.x || 1e-9);
  if (t > 1 && t < w.pitch.halfLength * 2) {
    const at = addScaled(origin, look, t);
    for (const { centre } of w.pitch.hoops) {
      if (centre.x !== planeX) continue;
      if (length(sub(at, centre)) < CONFIG.pitch.hoopRadius * A.aimAssistRadius) {
        return addScaled(at, sub(centre, at), A.aimAssist);
      }
    }
    return at;
  }
  return addScaled(origin, look, A.throwRange);
}

function shoot(w: World, r: Rider, cmd: RiderCommand): void {
  const from = w.quaffle.pos;
  const to = shotTarget(w, r, cmd);
  const d = sub(to, from);
  const along = Math.max(0, dot(r.flight.vel, d) / Math.max(1, length(d)));
  const speed = A.shotSpeedMin + (A.shotSpeedMax - A.shotSpeedMin) * r.act.charge + along * A.throwCarry;
  release(w, r, 'shot', launchAt(from, to, speed), null);
}

function fakeShot(w: World, r: Rider): void {
  r.act.charging = false;
  r.act.fakeCooldown = A.fakeCooldown;
  w.events.push({ type: 'fake', rider: r.id });
}

/** The teammate and kind of pass this command would produce right now. */
export function choosePass(w: World, r: Rider, cmd: RiderCommand): { mate: Rider; kind: ThrowKind } | null {
  const mates = w.riders.filter((m) => m.team === r.team && m.id !== r.id && !m.benched && handlesQuaffle(m));

  // Porskoff Ploy: while climbing, drop it to the teammate most directly below.
  if (cmd.climb > 0) {
    let best: Rider | null = null;
    let bestAside: number = A.ployMaxAside;
    for (const m of mates) {
      const d = sub(m.flight.pos, r.flight.pos);
      const aside = Math.hypot(d.x, d.z);
      if (d.y < -A.ployMinDrop && aside < bestAside && aside < -d.y * 2.5) {
        best = m;
        bestAside = aside;
      }
    }
    if (best) return { mate: best, kind: 'ploy' };
  }

  const look = cmd.behind ? directionFrom(cmd.aimYaw + Math.PI, 0) : directionFrom(cmd.aimYaw, cmd.aimPitch);
  let best: Rider | null = null;
  let bestAngle: number = cmd.behind ? A.reverseCone : A.passCone;
  for (const m of mates) {
    const d = sub(m.flight.pos, aimOrigin(r));
    const angle = Math.acos(clamp(dot(d, look) / Math.max(0.1, length(d)), -1, 1));
    if (angle < bestAngle) {
      best = m;
      bestAngle = angle;
    }
  }
  return best && { mate: best, kind: cmd.behind ? 'reverse' : 'pass' };
}

/** Time for a throw to meet a moving target: solves |offset + vel t| = speed t. */
function leadTime(offset: Vec3, vel: Vec3, speed: number): number {
  const a = speed * speed - dot(vel, vel);
  const b = dot(offset, vel);
  const c = dot(offset, offset);
  // A target faster than the throw may never be met; aim a fixed moment ahead.
  const t = a > 1 ? (b + Math.sqrt(b * b + a * c)) / a : A.passMaxLead;
  return Math.min(t, A.passMaxLead);
}

function pass(w: World, r: Rider, cmd: RiderCommand): void {
  const from = w.quaffle.pos;
  const choice = choosePass(w, r, cmd);
  if (!choice) {
    // Nobody there: a plain throw where the player is aiming.
    const yaw = cmd.behind ? cmd.aimYaw + Math.PI : cmd.aimYaw;
    const to = addScaled(aimOrigin(r), directionFrom(yaw, cmd.behind ? 0 : cmd.aimPitch), A.throwRange);
    release(w, r, cmd.behind ? 'reverse' : 'pass', launchAt(from, to, A.passSpeed), null);
    return;
  }
  const { pos, vel } = choice.mate.flight;
  let to = addScaled(pos, vel, leadTime(sub(pos, from), vel, A.passSpeed));
  // Keep the lead point off the ground, where nobody could meet it.
  to = vec3(to.x, Math.max(CONFIG.flight.minHeight, to.y), to.z);
  release(w, r, choice.kind, launchAt(from, to, A.passSpeed), choice.mate.id);
}

function trySteal(w: World, r: Rider): void {
  const q = w.quaffle;
  if (q.holder === null) return;
  const victim = w.riders[q.holder];
  if (victim.team === r.team || length(sub(victim.flight.pos, r.flight.pos)) > A.stealReach) return;
  r.act.stealTried = true;
  // From straight behind, the hand closes on the broom tail instead.
  if (isAstern(w, r, victim) && callFoul(w, 'blagging', r, victim)) return;
  // A barrel roll, a fresh catch or a protected restart always beats a steal.
  if (victim.flight.dodgeLeft > 0 || q.heldFor < A.stealGrace || q.protectedFor > 0) return;
  if (!w.rng.chance(A.stealChance)) return;
  victim.act.noCatch = A.throwLockout;
  w.events.push({ type: 'steal', rider: r.id });
  giveQuaffle(w, r);
}

/** Lunge sideways into the nearest opponent who is alongside. */
function barge(w: World, r: Rider): void {
  const forward = directionFrom(r.flight.yaw, r.flight.pitch);
  let target: Vec3 | null = null;
  let nearest: number = A.bargeRange;
  for (const o of w.riders) {
    if (o.team === r.team || o.benched) continue;
    const d = sub(o.flight.pos, r.flight.pos);
    const distance = length(d);
    if (distance < nearest && Math.abs(dot(d, forward)) < distance * A.bargeMaxForward) {
      nearest = distance;
      target = scale(d, 1 / Math.max(0.1, distance));
    }
  }
  if (!target) return;
  r.act.bargeLeft = A.bargeTime;
  r.act.bargeCooldown = A.bargeCooldown;
  r.flight.vel = addScaled(r.flight.vel, target, A.bargeLunge);
}

/** Lunge toward the held direction, or toward the Quaffle if no direction is held. */
function dive(w: World, r: Rider, cmd: RiderCommand): void {
  const f = r.flight;
  let d = add(scale(rightFrom(f.yaw), cmd.strafe), vec3(0, cmd.climb, 0));
  if (length(d) < 0.1) {
    // Aim for where the Quaffle will be level with the Keeper.
    const q = w.quaffle;
    const closing = (q.pos.x - f.pos.x) * (f.vel.x - q.vel.x);
    const t = closing > 0 ? clamp((q.pos.x - f.pos.x) / (f.vel.x - q.vel.x), 0, 1.5) : 0;
    d = sub(addScaled(q.pos, q.vel, t), f.pos);
  }
  const n = length(d);
  if (n > 0.1) f.vel = addScaled(f.vel, d, A.diveLunge / n);
  r.act.diveLeft = A.diveTime;
  r.act.diveCooldown = A.diveCooldown;
  w.events.push({ type: 'dive', rider: r.id });
}

/** Riders are solid. A barge shoves the other rider and may jolt the Quaffle loose. */
export function stepContacts(w: World): void {
  const gap = CONFIG.flight.riderRadius * 2;
  for (let i = 0; i < w.riders.length; i++) {
    for (let j = i + 1; j < w.riders.length; j++) {
      const a = w.riders[i];
      const b = w.riders[j];
      if (a.benched || b.benched) continue;
      const d = sub(b.flight.pos, a.flight.pos);
      const distance = length(d);
      if (distance >= gap) continue;
      const n = distance > 1e-6 ? scale(d, 1 / distance) : vec3(0, 0, 1);
      a.flight.pos = addScaled(a.flight.pos, n, -(gap - distance) / 2);
      b.flight.pos = addScaled(b.flight.pos, n, (gap - distance) / 2);
      const towardB = dot(a.flight.vel, n);
      const towardA = -dot(b.flight.vel, n);
      const closing = towardA + towardB;
      if (closing > 0) {
        a.flight.vel = addScaled(a.flight.vel, n, -closing / 2);
        b.flight.vel = addScaled(b.flight.vel, n, closing / 2);
      }
      if (a.team === b.team || (w.phase !== 'play' && w.phase !== 'goal')) continue;
      if (a.act.bargeLeft > 0) shove(w, a, b, n);
      if (b.act.bargeLeft > 0) shove(w, b, a, scale(n, -1));
      if (closing > 0) ram(w, a, b, n, towardB, towardA);
    }
  }
}

/** Blatching: flying straight into an opponent at speed. Shoulder contact and shared collisions are fine. */
function ram(w: World, a: Rider, b: Rider, n: Vec3, towardB: number, towardA: number): void {
  const { ramAim, ramShare } = CONFIG.referee;
  const [by, victim, speed, rest, direction] = towardB > towardA
    ? [a, b, towardB, towardA, n] as const : [b, a, towardA, towardB, scale(n, -1)] as const;
  if (speed < limits(w).ramSpeed || rest > speed * ramShare || by.stunLeft > 0) return;
  if (dot(directionFrom(by.flight.yaw, by.flight.pitch), direction) < ramAim) return;
  callFoul(w, 'blatching', by, victim);
}

function shove(w: World, by: Rider, victim: Rider, direction: Vec3): void {
  by.act.bargeLeft = 0;
  victim.flight.vel = addScaled(victim.flight.vel, direction, A.bargeKick);
  w.events.push({ type: 'barge', rider: by.id });
  // Cobbing: one good shoulder is fair, using elbows again and again is not.
  by.act.elbows += 1;
  if (by.act.elbows > limits(w).elbowLimit && callFoul(w, 'cobbing', by, victim)) {
    by.act.elbows = 0;
    return;
  }
  if (!holds(w, victim) || w.quaffle.protectedFor > 0 || !w.rng.chance(A.bargeDropChance)) return;
  victim.act.charging = false;
  victim.act.noCatch = A.throwLockout * 2;
  looseQuaffle(w, addScaled(scale(victim.flight.vel, 0.6), vec3(0, 1, 0), 2));
}
