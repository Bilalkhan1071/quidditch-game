import { CONFIG } from '../config';
import { addScaled, dot, vec3, type Vec3 } from './vec3';

export type TeamId = 0 | 1;

export interface Hoop {
  /** The team that defends this hoop. */
  team: TeamId;
  centre: Vec3;
}

export interface Pitch {
  scale: number;
  /** Half the length (along x) and half the width (along z) of the oval. */
  halfLength: number;
  halfWidth: number;
  centreCircleRadius: number;
  scoringAreaRadius: number;
  /** Distance of both hoop lines from the centre. */
  hoopX: number;
  hoops: Hoop[];
}

export function createPitch(scale: number = CONFIG.pitch.defaultScale): Pitch {
  const p = CONFIG.pitch;
  const halfLength = (p.length / 2) * scale;
  const hoopX = halfLength - p.hoopInset * scale;
  const hoops: Hoop[] = [];
  for (const team of [0, 1] as const) {
    for (const lane of [-1, 0, 1]) {
      hoops.push({
        team,
        centre: vec3(goalSide(team) * hoopX, p.hoopHeight * scale, lane * p.hoopSpacing),
      });
    }
  }
  return {
    scale,
    halfLength,
    halfWidth: (p.width / 2) * scale,
    centreCircleRadius: p.centreCircleRadius * scale,
    scoringAreaRadius: p.scoringAreaRadius * scale,
    hoopX,
    hoops,
  };
}

/** Which end a team defends: -1 or +1 along x. */
export const goalSide = (team: TeamId): -1 | 1 => (team === 0 ? -1 : 1);

/**
 * Approximate signed distance outside an ellipse, with its outward normal.
 * Negative inside. Accurate near the edge, which is where it matters.
 */
export function ellipseEdge(pos: Vec3, a: number, b: number): { distance: number; normal: Vec3 } {
  const k = Math.hypot(pos.x / a, pos.z / b);
  const gx = pos.x / (a * a);
  const gz = pos.z / (b * b);
  const g = Math.hypot(gx, gz);
  if (g < 1e-9) return { distance: -Math.min(a, b), normal: vec3(1, 0, 0) };
  return { distance: ((k - 1) * k) / g, normal: vec3(gx / g, 0, gz / g) };
}

/** Distance beyond the boundary line. Negative means in play. */
export const distanceOutside = (pitch: Pitch, pos: Vec3): number =>
  ellipseEdge(pos, pitch.halfLength, pitch.halfWidth).distance;

export const isInBounds = (pitch: Pitch, pos: Vec3): boolean =>
  Math.hypot(pos.x / pitch.halfLength, pos.z / pitch.halfWidth) <= 1;

/** True inside the scoring area in front of the hoops that `defending` protects. */
export function inScoringArea(pitch: Pitch, defending: TeamId, pos: Vec3): boolean {
  const dx = pos.x - goalSide(defending) * pitch.hoopX;
  return isInBounds(pitch, pos) && Math.hypot(dx, pos.z) <= pitch.scoringAreaRadius;
}

/** Push a sphere out of the poles and hoop rims. Bounce 0 removes speed into them, 1 reflects it. */
export function collideWithHoops(pitch: Pitch, pos: Vec3, vel: Vec3, radius: number, bounce = 0): { pos: Vec3; vel: Vec3 } {
  const p = CONFIG.pitch;
  const reach = p.hoopRadius + p.hoopTube + radius;
  for (const { centre } of pitch.hoops) {
    const dx = pos.x - centre.x;
    const dy = pos.y - centre.y;
    const dz = pos.z - centre.z;
    if (Math.abs(dx) > reach || Math.abs(dz) > reach || dy > reach) continue;

    // Pole: a vertical cylinder that stops at the bottom of the rim.
    if (dy < -p.hoopRadius) {
      ({ pos, vel } = pushOut(pos, vel, vec3(dx, 0, dz), p.poleRadius + radius, bounce));
    }
    // Rim: the nearest point on a circle that faces along x.
    const r = Math.hypot(dy, dz);
    if (r > 1e-6) {
      const s = p.hoopRadius / r;
      ({ pos, vel } = pushOut(pos, vel, vec3(dx, dy - dy * s, dz - dz * s), p.hoopTube + radius, bounce));
    }
  }
  return { pos, vel };
}

function pushOut(pos: Vec3, vel: Vec3, offset: Vec3, minDistance: number, bounce: number): { pos: Vec3; vel: Vec3 } {
  const d = Math.hypot(offset.x, offset.y, offset.z);
  if (d >= minDistance) return { pos, vel };
  const n = d > 1e-6 ? vec3(offset.x / d, offset.y / d, offset.z / d) : vec3(1, 0, 0);
  const into = Math.min(0, dot(vel, n));
  return { pos: addScaled(pos, n, minDistance - d), vel: addScaled(vel, n, -into * (1 + bounce)) };
}
