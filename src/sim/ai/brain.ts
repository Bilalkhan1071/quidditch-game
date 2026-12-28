import { CONFIG, type AiLevel, type Difficulty } from '../../config';
import { distanceOutside, type TeamId } from '../pitch';
import { maySteer } from '../referee';
import type { Rider, RiderCommand, World } from '../types';
import { addScaled, dot, length, rightFrom, sub, vec3 } from '../vec3';
import { idle } from '../world';
import { beaterCommand } from './beater';
import { seekerCommand } from './seeker';
import { chaserCommand } from './chaser';
import { keeperCommand } from './keeper';
import { avoidPoles, distanceBetween, flyTo } from './steering';

/** What one AI rider remembers between ticks. */
export interface Mind {
  level: AiLevel;
  /** Time until the next decision. */
  think: number;
  /** Set on the tick a new decision is due. */
  decide: boolean;
  /** Possession as this rider understands it, which trails reality by their reaction time. */
  seen: { holder: number | null; receiver: number | null; changedAt: number };
  hoop: number;
  shotRange: number;
  wantCharge: number;
  planFake: boolean;
  aimError: { yaw: number; pitch: number };
  /** Bias while judging a shot, in metres. */
  misread: { y: number; z: number };
  willDive: boolean;
  bites: boolean;
  nextSteal: number;
  nextBat: number;
  /** Whether to help the other Beater with this swing; null until they start one. */
  joins: boolean | null;
  /** Seeker: when the Snitch will be noticed, the next grab, and falling for a rival's feint. */
  spotAt: number | null;
  nextGrab: number;
  duped: boolean | null;
  sawPullUp: number | null;
  /** One decision per approaching Bludger, and how long to stay hanging. */
  nextEvade: number;
  slothUntil: number;
  /** changedAt value the shot-reading fields belong to. */
  readShot: number;
}

/** Runs every AI rider. It only reads the world and returns commands, just like a person. */
export class Brain {
  private readonly minds = new Map<number, Mind>();

  constructor(private readonly levels: readonly [Difficulty, Difficulty]) {}

  commands(w: World, except: number | null, dt: number): Map<number, RiderCommand> {
    const out = new Map<number, RiderCommand>();
    for (const r of w.riders) if (r.id !== except && !r.benched) out.set(r.id, this.command(w, r, dt));
    return out;
  }

  private command(w: World, r: Rider, dt: number): RiderCommand {
    const m = this.mind(w, r.id, r.team);
    m.think -= dt;
    m.decide = m.think <= 0;
    if (m.decide) m.think = m.level.thinkEvery * w.rng.range(0.8, 1.2);
    this.look(w, r, m);

    if (w.phase === 'kickoff') return idle(r.team === 0 ? 0 : Math.PI, 0);
    if (w.phase === 'over' || w.phase === 'foul' || !maySteer(w, r)) return idle(r.flight.yaw, 0);
    if (w.practice?.role === 'beater' && r.role === 'chaser') return patrol(w, r);
    const decide = { keeper: keeperCommand, beater: beaterCommand, chaser: chaserCommand, seeker: seekerCommand }[r.role];
    const cmd = decide(w, r, m);
    evade(w, r, m, cmd);
    avoidPoles(r, cmd, w.pitch);
    avoidRamming(w, r, cmd);
    keepApart(w, r, cmd);
    if (r.flight.stamina < m.level.boostReserve && !r.flight.boosting) cmd.boost = false;
    return cmd;
  }

  /** Notice changes of possession only after the reaction time. */
  private look(w: World, r: Rider, m: Mind): void {
    const q = w.quaffle;
    if (q.changedAt === m.seen.changedAt) return;
    const tricked = (q.flight === 'reverse' || q.flight === 'ploy') && q.lastTeam !== r.team;
    const delay = m.level.reaction + (tricked ? CONFIG.ai.trickDelay : 0);
    if (q.holder !== r.id && w.time - q.changedAt < delay) return;
    // A new opposing carrier gets some breathing space first, depending on the level.
    if (q.holder !== m.seen.holder && m.level.stealSettle > 0) {
      m.nextSteal = Math.max(m.nextSteal, w.time + m.level.stealSettle * w.rng.range(0.7, 1.3));
    }
    m.seen = { holder: q.holder, receiver: q.receiver, changedAt: q.changedAt };
    m.decide = true;
    m.shotRange = w.rng.range(m.level.shotRangeMin, m.level.shotRangeMax);
  }

  private mind(w: World, id: number, team: TeamId): Mind {
    let m = this.minds.get(id);
    if (!m) {
      m = {
        level: CONFIG.ai.levels[this.levels[team]], think: w.rng.next() * 0.3, decide: true,
        seen: { holder: null, receiver: null, changedAt: -1 }, hoop: 0, shotRange: 30, wantCharge: 0.6, planFake: false,
        aimError: { yaw: 0, pitch: 0 }, misread: { y: 0, z: 0 }, willDive: false, bites: false, nextSteal: 0, readShot: -1,
        nextBat: 0, joins: null, spotAt: null, nextGrab: 0, duped: null, sawPullUp: null, nextEvade: 0, slothUntil: 0,
      };
      m.nextBat = w.time + m.level.batEvery * w.rng.next();
      this.minds.set(id, m);
    }
    return m;
  }
}

/** Moving targets for Beater practice: easy loops up and down the pitch. */
function patrol(w: World, r: Rider): RiderCommand {
  const angle = w.time * 0.35 + r.slot * 2.1;
  const y = w.pitch.hoops[0].centre.y + Math.sin(angle * 2) * 5;
  const cmd = flyTo(w.pitch, r, vec3(Math.cos(angle) * w.pitch.halfLength * 0.35, y, Math.sin(angle) * w.pitch.halfWidth * 0.55));
  cmd.throttle = length(r.flight.vel) > 14 ? 0 : 1;
  return cmd;
}

/** Barrel roll or hang under the broom when a Bludger is about to arrive. */
function evade(w: World, r: Rider, m: Mind, cmd: RiderCommand): void {
  // A Beater winding up means to hit it, not avoid it.
  if (r.role === 'beater' && r.act.charging) return;
  if (w.time < m.slothUntil) {
    cmd.sloth = true;
    return;
  }
  if (w.time < m.nextEvade) return;
  for (const b of w.bludgers) {
    if (b.restLeft > 0) continue;
    const p = sub(b.pos, r.flight.pos);
    const v = sub(b.vel, r.flight.vel);
    const t = -dot(p, v) / Math.max(1, dot(v, v));
    if (t < 0 || t > 0.55 || length(addScaled(p, v, t)) > 1.8) continue;
    m.nextEvade = w.time + 1.2;
    if (!w.rng.chance(m.level.evadeChance)) return;
    if (r.flight.dodgeCooldown === 0 && w.rng.chance(0.6)) {
      // Roll whichever way leads back toward the middle of the pitch.
      const right = addScaled(r.flight.pos, rightFrom(r.flight.yaw), 8);
      const left = addScaled(r.flight.pos, rightFrom(r.flight.yaw), -8);
      cmd.dodge = distanceOutside(w.pitch, right) < distanceOutside(w.pitch, left) ? 1 : -1;
    } else {
      m.slothUntil = w.time + 0.8;
      cmd.sloth = true;
    }
    return;
  }
}

/** Swerve or climb past an opponent dead ahead: flying straight into them is Blatching. */
function avoidRamming(w: World, r: Rider, cmd: RiderCommand): void {
  if (r.act.bargeLeft > 0) return;
  for (const o of w.riders) {
    if (o.team === r.team || o.benched) continue;
    const p = sub(o.flight.pos, r.flight.pos);
    const v = sub(o.flight.vel, r.flight.vel);
    const speed = length(v);
    if (speed < 13) continue;
    const t = -dot(p, v) / (speed * speed);
    if (t < 0 || t > 0.7) continue;
    const miss = addScaled(p, v, t);
    if (length(miss) > 2.4) continue;
    const aside = dot(miss, rightFrom(r.flight.yaw));
    cmd.strafe = aside > 0 ? -1 : 1;
    cmd.climb = miss.y > 0 ? -1 : 1;
    if (t < 0.4) cmd.throttle = -1;
    return;
  }
}

/** Drift away from a teammate who is too close, unless busy with the Quaffle. */
function keepApart(w: World, r: Rider, cmd: RiderCommand): void {
  if (cmd.strafe !== 0 || cmd.main || w.quaffle.holder === r.id) return;
  for (const o of w.riders) {
    if (o.id === r.id || o.team !== r.team || distanceBetween(o, r) > CONFIG.ai.spacing) continue;
    const right = { x: -Math.sin(r.flight.yaw), z: Math.cos(r.flight.yaw) };
    const aside = (o.flight.pos.x - r.flight.pos.x) * right.x + (o.flight.pos.z - r.flight.pos.z) * right.z;
    cmd.strafe = aside > 0 || (aside === 0 && o.id > r.id) ? -0.6 : 0.6;
    return;
  }
}
