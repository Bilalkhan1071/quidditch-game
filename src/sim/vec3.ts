/** Tiny vector maths so the simulation does not depend on Three.js. */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const add = (a: Vec3, b: Vec3): Vec3 => vec3(a.x + b.x, a.y + b.y, a.z + b.z);
export const sub = (a: Vec3, b: Vec3): Vec3 => vec3(a.x - b.x, a.y - b.y, a.z - b.z);
export const scale = (a: Vec3, s: number): Vec3 => vec3(a.x * s, a.y * s, a.z * s);
export const addScaled = (a: Vec3, b: Vec3, s: number): Vec3 =>
  vec3(a.x + b.x * s, a.y + b.y * s, a.z + b.z * s);
export const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
export const length = (a: Vec3): number => Math.hypot(a.x, a.y, a.z);

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Move toward a target by at most maxDelta. */
export const approach = (v: number, target: number, maxDelta: number): number =>
  v < target ? Math.min(target, v + maxDelta) : Math.max(target, v - maxDelta);

/** Fraction to blend this step for a given response rate, independent of step size. */
export const blend = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);

/** Wrap an angle to (-PI, PI]. */
export const wrapAngle = (a: number): number => {
  const turn = Math.PI * 2;
  const r = ((a % turn) + turn) % turn;
  return r > Math.PI ? r - turn : r;
};

/** Yaw 0 faces +x and increases to the right. Positive pitch looks up. */
export const directionFrom = (yaw: number, pitch: number): Vec3 => {
  const c = Math.cos(pitch);
  return vec3(c * Math.cos(yaw), Math.sin(pitch), c * Math.sin(yaw));
};

export const rightFrom = (yaw: number): Vec3 => vec3(-Math.sin(yaw), 0, Math.cos(yaw));
