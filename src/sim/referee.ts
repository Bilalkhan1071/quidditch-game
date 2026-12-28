import { CONFIG } from '../config';
import { cancelActions } from './actions';
import { goalSide, inScoringArea } from './pitch';
import { giveQuaffle, looseQuaffle } from './quaffle';
import { keeperOf, restartFromKeeper, stand, startPosition } from './setup';
import { other, type FoulName, type Rider, type World } from './types';
import { directionFrom, dot, length, scale, sub, vec3 } from './vec3';

const R = CONFIG.referee;

/** The limits in force: full fouls are strict, relaxed fouls forgive what looks accidental. */
export const limits = (w: World) => R[w.fouls === 'full' ? 'full' : 'relaxed'];

/** Blow the whistle. Returns false if this cannot be a foul right now. */
export function callFoul(w: World, foul: FoulName, by: Rider, victim: Rider | null): boolean {
  if (w.fouls === 'off' || w.phase !== 'play' || w.time < w.foulsFrom) return false;
  const team = other(by.team);
  w.events.push({ type: 'foul', foul, rider: by.id, victim: victim?.id ?? null });
  w.phase = 'foul';
  w.phaseLeft = R.announce;
  w.penalty = { team, taker: chooseTaker(w, team, victim), left: R.penaltyTime, thrown: false };
  looseQuaffle(w, vec3());
  w.quaffle.through = null;
  w.quaffle.reserved = null;
  w.stooging = [0, 0];
  for (const r of w.riders) cancelActions(r);
  return true;
}

/** The player takes it if they are a Chaser on that side; otherwise the Chaser who was fouled. */
function chooseTaker(w: World, team: 0 | 1, victim: Rider | null): number {
  const chasers = w.riders.filter((r) => r.team === team && r.role === 'chaser');
  return (chasers.find((r) => r.id === w.player) ?? chasers.find((r) => r.id === victim?.id) ?? chasers[1]).id;
}

/** Only the Chaser taking a penalty and the Keeper facing it may move. */
export const maySteer = (w: World, r: Rider): boolean =>
  w.phase !== 'penalty' || r.id === w.penalty!.taker || (r.role === 'keeper' && r.team !== w.penalty!.team);

/** Line up: one Chaser in the central circle with the Quaffle, the Keeper at the hoops, other Chasers behind. */
export function setUpPenalty(w: World): void {
  const { team, taker } = w.penalty!;
  const attack = -goalSide(team);
  const yaw = attack === 1 ? 0 : Math.PI;
  const y = w.pitch.hoops[0].centre.y * 0.8;
  const defending = other(team);
  stand(keeperOf(w, defending), startPosition(w.pitch, defending, 'keeper', 0), attack === 1 ? Math.PI : 0);
  w.riders.filter((r) => r.role === 'chaser' && r.id !== taker).forEach((r, i) =>
    stand(r, vec3(-attack * w.pitch.centreCircleRadius * 2.5, y, (i - 2) * R.lineSpacing), yaw));
  stand(w.riders[taker], vec3(0, y, 0), yaw);
  w.phase = 'penalty';
  giveQuaffle(w, w.riders[taker]);
  w.events.push({ type: 'penalty', taker });
}

/** End a penalty that did not score: one throw, within the time, and nobody plays a rebound. */
export function stepPenalty(w: World, dt: number): void {
  const p = w.penalty!;
  const q = w.quaffle;
  p.left -= dt;
  if (!p.thrown && q.holder !== p.taker) {
    p.thrown = true;
    p.left = Math.min(p.left, R.penaltyFlight);
  }
  if (p.left <= 0 || q.lastTeam !== p.team || q.reserved || (p.thrown && q.flight === null)) missPenalty(w);
}

export function missPenalty(w: World): void {
  const { team } = w.penalty!;
  endPenalty(w);
  w.phase = 'play';
  w.events.push({ type: 'penaltyMissed', team });
  restartFromKeeper(w, other(team));
}

/** Give everyone a moment before the next call. */
export function endPenalty(w: World): void {
  w.penalty = null;
  w.foulsFrom = w.time + R.quiet;
}

/** Fouls that build up over time rather than happening in one contact. */
export function stepReferee(w: World, dt: number): void {
  if (w.fouls === 'off' || w.phase !== 'play') return;
  stooging(w, dt);
  blurting(w, dt);
  snitchnip(w);
}

/** Attacking Chasers inside the scoring area they are attacking. */
export const stoogers = (w: World, team: 0 | 1): Rider[] =>
  w.riders.filter((r) => r.team === team && r.role === 'chaser' && !r.benched && r.stunLeft === 0 && inScoringArea(w.pitch, other(team), r.flight.pos));

function stooging(w: World, dt: number): void {
  const q = w.quaffle;
  for (const team of [0, 1] as const) {
    const attacking = q.lastTeam === team && (q.holder !== null || q.flight !== null);
    const inside = attacking ? stoogers(w, team) : [];
    if (inside.length < 2) {
      w.stooging[team] = Math.max(0, w.stooging[team] - dt * 2);
      continue;
    }
    w.stooging[team] += dt;
    if (w.stooging[team] < limits(w).stoogingTime) continue;
    // The one without the Quaffle is the one who should have stayed out.
    if (callFoul(w, 'stooging', inside.find((r) => r.id !== q.holder)!, null)) return;
  }
}

/** Locked alongside an opponent and leaning on them to push them off course. */
function blurting(w: World, dt: number): void {
  for (const by of w.riders) {
    let leaning: Rider | null = null;
    if (!by.benched && by.stunLeft === 0 && Math.abs(by.act.leaning) > 0.5) {
      const forward = directionFrom(by.flight.yaw, by.flight.pitch);
      for (const o of w.riders) {
        if (o.team === by.team || o.benched || o.stunLeft > 0) continue;
        const d = sub(o.flight.pos, by.flight.pos);
        const gap = length(d);
        if (gap > R.lockDistance) continue;
        const n = scale(d, 1 / Math.max(0.1, gap));
        const toward = (-Math.sin(by.flight.yaw) * n.x + Math.cos(by.flight.yaw) * n.z) * by.act.leaning;
        const parallel = dot(forward, directionFrom(o.flight.yaw, o.flight.pitch));
        if (toward > 0.3 && parallel > 0.8 && Math.abs(dot(n, forward)) < 0.6) leaning = o;
      }
    }
    by.act.blurting = leaning ? by.act.blurting + dt : Math.max(0, by.act.blurting - dt);
    if (leaning && by.act.blurting > limits(w).blurtingTime) {
      by.act.blurting = 0;
      if (callFoul(w, 'blurting', by, leaning)) return;
    }
  }
}

/** Anyone but a Seeker putting a hand (or a bat) to the Snitch. */
function snitchnip(w: World): void {
  const s = w.snitch;
  if (!s || s.show === 'hidden') return;
  for (const r of w.riders) {
    if (r.role === 'seeker' || r.benched || r.stunLeft > 0) continue;
    const reaching = r.act.reachLeft > 0 || r.act.diveLeft > 0 || r.act.swingLeft > 0;
    const reach = reaching ? R.snitchReach : w.fouls === 'full' ? R.snitchTouch : 0;
    if (length(sub(s.pos, r.flight.pos)) < reach && callFoul(w, 'snitchnip', r, null)) return;
  }
}

/** Straight behind an opponent, where a grab catches the tail of their broom. */
export function isAstern(w: World, r: Rider, victim: Rider): boolean {
  const d = sub(victim.flight.pos, r.flight.pos);
  return dot(d, directionFrom(victim.flight.yaw, victim.flight.pitch)) > length(d) * limits(w).asternCone;
}
