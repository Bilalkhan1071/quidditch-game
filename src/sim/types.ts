import type { FlightCommand, FlightState } from './flight';
import type { Pitch, TeamId } from './pitch';
import type { Rng } from './rng';
import type { Vec3 } from './vec3';

export type Role = 'chaser' | 'beater' | 'keeper' | 'seeker';

/** One tick of intent. People and AI produce exactly the same thing. */
export interface RiderCommand extends FlightCommand {
  /** Main and secondary action buttons. */
  main: boolean;
  secondary: boolean;
  /** Looking over the shoulder, which turns a pass into a Reverse Pass. */
  behind: boolean;
}

/** Timers and button memory for one rider's actions. */
export interface ActionState {
  mainWas: boolean;
  secondaryWas: boolean;
  charging: boolean;
  /** Shot power from 0 to 1. */
  charge: number;
  fakeCooldown: number;
  reachLeft: number;
  reachCooldown: number;
  /** One steal attempt per reach. */
  stealTried: boolean;
  bargeLeft: number;
  bargeCooldown: number;
  diveLeft: number;
  diveCooldown: number;
  starfishLeft: number;
  starfishCooldown: number;
  /** Time until this rider may touch the Quaffle again. */
  noCatch: number;
  /** Beater's swing in progress, and how and where it was aimed. */
  swingLeft: number;
  swingCooldown: number;
  swingPower: number;
  swingBack: boolean;
  swingYaw: number;
  swingPitch: number;
  guardCooldown: number;
  /** Wronski Feint in progress, and when it began. */
  feintLeft: number;
  feintCooldown: number;
  feintAt: number;
  /** Sideways push this tick, for judging Blurting, and how long it has gone on. */
  leaning: number;
  blurting: number;
  /** Recent shoulder barges, fading over time. */
  elbows: number;
}

export interface Rider {
  id: number;
  team: TeamId;
  role: Role;
  /** Position within the role, 0 upward. */
  slot: number;
  flight: FlightState;
  act: ActionState;
  /** Out of control after a Bludger, then safe from another for a while. */
  stunLeft: number;
  stunSafe: number;
  /** Sitting out a practice drill. */
  benched: boolean;
}

export interface Bludger {
  pos: Vec3;
  vel: Vec3;
  /** Rider being hunted, reviewed every so often. */
  target: number | null;
  retarget: number;
  /** Height above the target's broom it is aiming for. */
  trackY: number;
  /** Flying freely after a Beater's hit: who hit it, and at whom. */
  struckLeft: number;
  struckBy: number | null;
  prey: number | null;
  /** Hit by both Beaters together. */
  double: boolean;
  /** Dazed after hitting someone. */
  restLeft: number;
  /** A Beater drawing it away from a teammate. */
  lure: { rider: number; left: number } | null;
}

export type ThrowKind = 'shot' | 'pass' | 'reverse' | 'ploy';

export interface Quaffle {
  pos: Vec3;
  vel: Vec3;
  /** Rider id, or null when loose. */
  holder: number | null;
  heldFor: number;
  /** How it was last thrown; null once it is simply loose. */
  flight: ThrowKind | null;
  thrower: number | null;
  receiver: number | null;
  /** Team that touched it last. */
  lastTeam: TeamId | null;
  /** When it was last caught, thrown or knocked, for AI reaction times. */
  changedAt: number;
  /** Part way through a hoop: which one, and travelling which way along x. */
  through: { hoop: number; direction: 1 | -1 } | null;
  /** Waiting in the air for one team after an award. */
  reserved: { team: TeamId; keeperOnly: boolean; left: number } | null;
  /** Remaining time the restarting Keeper is safe from steals. */
  protectedFor: number;
}

export interface Snitch {
  pos: Vec3;
  vel: Vec3;
  /** Glimpses can be seen but not caught. */
  show: 'hidden' | 'glimpse' | 'sighting';
  /** Time until it next appears or vanishes. */
  left: number;
  shownAt: number;
  waypoint: Vec3;
  jink: Vec3;
  jinkLeft: number;
}

export interface MatchResult {
  /** Null for a draw. */
  winner: TeamId | null;
  caughtBy: number;
  time: number;
}

export type FoulName =
  | 'blagging' | 'blatching' | 'blurting' | 'bumphing' | 'cobbing' | 'flacking' | 'haversacking' | 'snitchnip' | 'stooging';

export interface Penalty {
  /** The team taking it, and which Chaser. */
  team: TeamId;
  taker: number;
  left: number;
  thrown: boolean;
}

export interface Practice {
  role: Role;
  done: number;
  goal: number;
  missed: number;
  /** Time until the next attempt is set up, and since this one began. */
  resetIn: number;
  since: number;
}

export type Phase = 'kickoff' | 'play' | 'goal' | 'foul' | 'penalty' | 'over';

export type GameEvent =
  | { type: 'release' }
  | { type: 'goal'; team: TeamId; scorer: number | null }
  | { type: 'restart'; team: TeamId }
  | { type: 'out'; to: TeamId; carried: boolean }
  | { type: 'throw'; kind: ThrowKind; rider: number }
  | { type: 'bat'; rider: number; back: boolean; double: boolean; clean: boolean }
  | { type: 'knock'; rider: number; by: number | null }
  | { type: 'snitchSeen'; catchable: boolean }
  | { type: 'snitchLost' }
  | { type: 'snitchCaught'; rider: number }
  | { type: 'feint'; rider: number }
  | { type: 'crash'; rider: number; by: number }
  | { type: 'foul'; foul: FoulName; rider: number; victim: number | null }
  | { type: 'penalty'; taker: number }
  | { type: 'penaltyMissed'; team: TeamId }
  /** Riders were moved to their marks. */
  | { type: 'setPiece' }
  | { type: 'drill'; success: boolean }
  | { type: 'guard'; rider: number; mate: number }
  | { type: 'catch' | 'steal' | 'save' | 'punch' | 'fake' | 'barge' | 'dive'; rider: number };

/** Everything the simulation knows. Rendering reads this and never writes it. */
export interface World {
  pitch: Pitch;
  time: number;
  phase: Phase;
  phaseLeft: number;
  score: [number, number];
  /** Team that conceded, while phase is 'goal'. */
  conceded: TeamId | null;
  riders: Rider[];
  quaffle: Quaffle;
  bludgers: Bludger[];
  bludgerPace: number;
  snitch: Snitch | null;
  snitchPace: number;
  /** Set once the Snitch is caught. */
  result: MatchResult | null;
  /** Off only for tests and practice. */
  fouls: 'full' | 'relaxed' | 'off';
  /** Match time from which fouls are called again. */
  foulsFrom: number;
  penalty: Penalty | null;
  /** How long each team has had too many Chasers in the scoring area. */
  stooging: [number, number];
  /** The rider a person controls, who takes any penalty their Chaser is due. */
  player: number | null;
  practice: Practice | null;
  /** What happened during the latest tick. */
  events: GameEvent[];
  rng: Rng;
}

/** Only Chasers and Keepers may handle the Quaffle. */
export const handlesQuaffle = (r: Rider): boolean => r.role === 'chaser' || r.role === 'keeper';

/** Can the Quaffle be thrown, caught and scored right now? */
export const isLive = (w: World): boolean => w.phase === 'play' || w.phase === 'penalty';

export const other = (team: TeamId): TeamId => (team === 0 ? 1 : 0);
