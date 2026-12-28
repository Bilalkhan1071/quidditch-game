import { CONFIG, type FlightConfig } from '../config';
import { collideWithHoops, ellipseEdge, type Pitch } from './pitch';
import {
  addScaled, approach, blend, clamp, directionFrom, dot, length, rightFrom, vec3, wrapAngle, type Vec3,
} from './vec3';

/** What a rider wants to do this tick. Human input and AI both produce this. */
export interface FlightCommand {
  /** Where the rider is aiming; the broom turns toward it at a limited rate. */
  aimYaw: number;
  aimPitch: number;
  /** 1 accelerate, 0 coast, -1 brake to hover. */
  throttle: number;
  /** -1 left to 1 right. */
  strafe: number;
  /** -1 descend to 1 climb. */
  climb: number;
  boost: boolean;
  /** Start a barrel roll this tick: -1 left, 1 right, 0 none. */
  dodge: -1 | 0 | 1;
  /** Hang under the broom while true. */
  sloth: boolean;
}

export interface FlightState {
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  pitch: number;
  yawRate: number;
  pitchRate: number;
  /** Lean into turns. Positive leans right. */
  bank: number;
  stamina: number;
  staminaDelay: number;
  /** Boost is locked after running dry, until stamina partly recovers. */
  exhausted: boolean;
  boosting: boolean;
  dodgeDir: -1 | 0 | 1;
  /** Time left in the current barrel roll. */
  dodgeLeft: number;
  dodgeCooldown: number;
  /** 0 upright, 1 fully under the broom. */
  sloth: number;
}

export const idleCommand = (yaw = 0, pitch = 0): FlightCommand => ({
  aimYaw: yaw, aimPitch: pitch, throttle: 0, strafe: 0, climb: 0, boost: false, dodge: 0, sloth: false,
});

export const createFlight = (pos: Vec3, yaw = 0): FlightState => ({
  pos: { ...pos }, vel: vec3(), yaw, pitch: 0, yawRate: 0, pitchRate: 0, bank: 0,
  stamina: 1, staminaDelay: 0, exhausted: false, boosting: false,
  dodgeDir: 0, dodgeLeft: 0, dodgeCooldown: 0, sloth: 0,
});

/** Roll angle of the barrel-roll dodge right now, from 0 to a full turn. */
export function dodgeRoll(s: FlightState, cfg: FlightConfig = CONFIG.flight): number {
  if (s.dodgeLeft <= 0) return 0;
  const t = 1 - s.dodgeLeft / cfg.dodgeTime;
  return s.dodgeDir * Math.PI * 2 * t * t * (3 - 2 * t);
}

/** Advance one rider by dt seconds. Mutates the state. */
export function stepFlight(
  s: FlightState, cmd: FlightCommand, pitch: Pitch, dt: number, cfg: FlightConfig = CONFIG.flight,
): void {
  stepDodge(s, cmd, dt, cfg);
  s.sloth = approach(s.sloth, cmd.sloth ? 1 : 0, dt / cfg.slothTime);
  stepStamina(s, cmd, dt, cfg);

  const oldForward = directionFrom(s.yaw, s.pitch);
  turn(s, cmd, dt, cfg);
  const forward = directionFrom(s.yaw, s.pitch);
  const right = rightFrom(s.yaw);

  // Carving: most of the forward momentum follows the broom, the rest slides.
  const carried = dot(s.vel, oldForward) * cfg.carve;
  let vel = addScaled(addScaled(s.vel, forward, carried), oldForward, -carried);

  // Split into speed along the broom and everything else.
  const along = dot(vel, forward);
  const slide = addScaled(vel, forward, -along);
  const nextAlong = forwardSpeed(s, cmd, along, forward.y, dt, cfg);

  const dodging = s.dodgeLeft > 0;
  const side = dodging ? s.dodgeDir * cfg.dodgeSpeed : clamp(cmd.strafe, -1, 1) * cfg.strafeSpeed;
  const lift = clamp(cmd.climb, -1, 1) * cfg.climbSpeed;
  const settle = blend(dodging ? cfg.dodgeGrip : cfg.grip, dt);
  vel = vec3(
    slide.x + (right.x * side - slide.x) * settle + forward.x * nextAlong,
    slide.y + (lift - slide.y) * settle + forward.y * nextAlong,
    slide.z + (right.z * side - slide.z) * settle + forward.z * nextAlong,
  );

  vel = cushion(s.pos, vel, pitch, cfg);
  const hit = collideWithHoops(pitch, addScaled(s.pos, vel, dt), vel, cfg.riderRadius);
  s.pos = contain(hit.pos, pitch, cfg);
  s.vel = hit.vel;
}

function stepDodge(s: FlightState, cmd: FlightCommand, dt: number, cfg: FlightConfig): void {
  s.dodgeLeft = Math.max(0, s.dodgeLeft - dt);
  s.dodgeCooldown = Math.max(0, s.dodgeCooldown - dt);
  if (s.dodgeLeft === 0) s.dodgeDir = 0;
  if (cmd.dodge !== 0 && s.dodgeCooldown === 0) {
    s.dodgeDir = cmd.dodge;
    s.dodgeLeft = cfg.dodgeTime;
    s.dodgeCooldown = cfg.dodgeCooldown;
  }
}

function stepStamina(s: FlightState, cmd: FlightCommand, dt: number, cfg: FlightConfig): void {
  s.boosting = cmd.boost && cmd.throttle >= 0 && !s.exhausted && s.stamina > 0;
  if (s.boosting) {
    s.stamina = Math.max(0, s.stamina - cfg.staminaDrain * dt);
    s.staminaDelay = cfg.staminaDelay;
    if (s.stamina === 0) s.exhausted = true;
    return;
  }
  s.staminaDelay = Math.max(0, s.staminaDelay - dt);
  if (s.staminaDelay === 0) s.stamina = Math.min(1, s.stamina + cfg.staminaRecharge * dt);
  if (s.stamina >= cfg.staminaUnlock) s.exhausted = false;
}

function turn(s: FlightState, cmd: FlightCommand, dt: number, cfg: FlightConfig): void {
  const limit = (s.boosting ? cfg.boostTurnRate : cfg.turnRate) * (1 - (1 - cfg.slothTurnFactor) * s.sloth);
  const aimPitch = clamp(cmd.aimPitch, -cfg.maxPitch, cfg.maxPitch);
  const response = blend(cfg.turnResponse, dt);
  const wantYaw = clamp(wrapAngle(cmd.aimYaw - s.yaw) * cfg.turnGain, -limit, limit);
  const wantPitch = clamp((aimPitch - s.pitch) * cfg.turnGain, -limit, limit);
  s.yawRate += (wantYaw - s.yawRate) * response;
  s.pitchRate += (wantPitch - s.pitchRate) * response;
  s.yaw = wrapAngle(s.yaw + s.yawRate * dt);
  s.pitch = clamp(s.pitch + s.pitchRate * dt, -cfg.maxPitch, cfg.maxPitch);

  const lean = (s.yawRate / cfg.turnRate) * cfg.maxBank + clamp(cmd.strafe, -1, 1) * cfg.strafeBank;
  s.bank += (clamp(lean, -cfg.maxBank, cfg.maxBank) - s.bank) * blend(cfg.bankResponse, dt);
}

function forwardSpeed(
  s: FlightState, cmd: FlightCommand, speed: number, slope: number, dt: number, cfg: FlightConfig,
): number {
  if (cmd.throttle < 0) return approach(speed, 0, cfg.brake * dt);
  if (cmd.throttle === 0 && !s.boosting) return approach(speed, 0, cfg.coastDrag * dt);

  const slopeEffect = slope < 0 ? -slope * cfg.diveBonus : -slope * cfg.climbPenalty;
  const base = (s.boosting ? cfg.boostSpeed : cfg.cruiseSpeed) + slopeEffect;
  const top = base * (1 - (1 - cfg.slothSpeedFactor) * s.sloth);
  if (speed > top) return approach(speed, top, cfg.overspeedDrag * dt);
  // Strong off the mark, easing in near top speed.
  const ease = clamp(1.15 - speed / top, 0, 1);
  return approach(speed, top, (s.boosting ? cfg.boostAcceleration : cfg.acceleration) * ease * dt);
}

/** Limit speed toward the ground, ceiling and crowd barrier so contact is gentle. */
function cushion(pos: Vec3, vel: Vec3, pitch: Pitch, cfg: FlightConfig): Vec3 {
  const { softCeiling, hardCeiling, runOff } = CONFIG.pitch;
  let y = Math.max(vel.y, -(pos.y - cfg.minHeight) * cfg.groundCushion);
  if (pos.y > softCeiling) y = Math.min(y, (hardCeiling - pos.y) * cfg.ceilingCushion);
  const out = vec3(vel.x, y, vel.z);

  const edge = ellipseEdge(pos, pitch.halfLength + runOff, pitch.halfWidth + runOff);
  const outward = dot(out, edge.normal);
  const allowed = Math.max(0, -edge.distance * cfg.barrierCushion);
  return outward > allowed ? addScaled(out, edge.normal, allowed - outward) : out;
}

/** Hard limits, in case a fast rider gets past the cushion. */
function contain(pos: Vec3, pitch: Pitch, cfg: FlightConfig): Vec3 {
  const { hardCeiling, runOff } = CONFIG.pitch;
  const k = Math.hypot(pos.x / (pitch.halfLength + runOff), pos.z / (pitch.halfWidth + runOff));
  const pull = k > 1 ? 1 / k : 1;
  return vec3(pos.x * pull, clamp(pos.y, cfg.minHeight, hardCeiling), pos.z * pull);
}

export const speedOf = (s: FlightState): number => length(s.vel);
