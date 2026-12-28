import { CONFIG, type AiLevel, type Difficulty } from '../../config';
import type { TeamId } from '../pitch';
import type { Rider, RiderCommand, World } from '../types';
import { idle } from '../world';
import { chaserCommand } from './chaser';
import { keeperCommand } from './keeper';
import { avoidPoles, distanceBetween } from './steering';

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
  /** changedAt value the shot-reading fields belong to. */
  readShot: number;
}

/** Runs every AI rider. It only reads the world and returns commands, just like a person. */
export class Brain {
  private readonly minds = new Map<number, Mind>();

  constructor(private readonly levels: readonly [Difficulty, Difficulty]) {}

  commands(w: World, except: number | null, dt: number): Map<number, RiderCommand> {
    const out = new Map<number, RiderCommand>();
    for (const r of w.riders) if (r.id !== except) out.set(r.id, this.command(w, r, dt));
    return out;
  }

  private command(w: World, r: Rider, dt: number): RiderCommand {
    const m = this.mind(w, r.id, r.team);
    m.think -= dt;
    m.decide = m.think <= 0;
    if (m.decide) m.think = m.level.thinkEvery * w.rng.range(0.8, 1.2);
    this.look(w, r, m);

    if (w.phase === 'kickoff') return idle(r.team === 0 ? 0 : Math.PI, 0);
    const cmd = r.role === 'keeper' ? keeperCommand(w, r, m) : chaserCommand(w, r, m);
    avoidPoles(r, cmd, w.pitch);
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
      };
      this.minds.set(id, m);
    }
    return m;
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
