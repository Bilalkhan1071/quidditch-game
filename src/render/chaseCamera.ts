import * as THREE from 'three';
import { CONFIG } from '../config';
import type { Rider } from '../sim/types';
import type { Pitch } from '../sim/pitch';
import { blend, clamp, directionFrom } from '../sim/vec3';

/** Third-person camera. It turns with the mouse at once while the broom catches up. */
export class ChaseCamera {
  readonly camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, 1, 0.3, CONFIG.render.viewDistance);
  private readonly lag = new THREE.Vector3();
  private speedShare = 0;
  private roll = 0;

  follow(target: THREE.Vector3, { flight, stunLeft }: Rider, aimYaw: number, aimPitch: number, behind: boolean, pitch: Pitch, dt: number): void {
    const c = CONFIG.camera;
    const f = CONFIG.flight;
    const speed = Math.hypot(flight.vel.x, flight.vel.y, flight.vel.z);
    // Widening starts near cruising speed, so boost is what you notice.
    const share = clamp((speed - f.cruiseSpeed * 0.5) / (f.boostSpeed - f.cruiseSpeed * 0.5), 0, 1);
    this.speedShare += (share - this.speedShare) * blend(c.fovResponse, dt);
    this.roll += (flight.bank * c.rollShare - this.roll) * blend(c.lagResponse, dt);
    const follow = blend(c.lagResponse, dt);
    this.lag.x += (flight.vel.x * c.lagSeconds - this.lag.x) * follow;
    this.lag.y += (flight.vel.y * c.lagSeconds - this.lag.y) * follow;
    this.lag.z += (flight.vel.z * c.lagSeconds - this.lag.z) * follow;

    const look = behind ? directionFrom(aimYaw + Math.PI, -aimPitch * 0.3) : directionFrom(aimYaw, aimPitch);
    const distance = c.distance + this.speedShare * c.speedDistance;
    const p = this.camera.position;
    p.set(target.x - look.x * distance, target.y - look.y * distance + CONFIG.actions.aimHeight, target.z - look.z * distance);
    p.sub(this.lag);
    keepInside(p, pitch);

    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(p.x + look.x, p.y + look.y, p.z + look.z);
    // A Bludger hit rocks the view, settling as control returns.
    const rock = Math.sin(stunLeft * 16) * stunLeft * c.stunRock;
    this.camera.rotateZ((behind ? this.roll : -this.roll) + rock);
    this.setFov(c.fov + (c.boostFov - c.fov) * this.speedShare);
  }

  /** Slow circuit of the stadium behind the start menu. */
  orbit(time: number, pitch: Pitch): void {
    const angle = 0.9 + time * CONFIG.camera.menuOrbitSpeed;
    const hoop = pitch.hoops[0].centre.y;
    this.camera.position.set(
      Math.cos(angle) * pitch.halfLength * 0.72, hoop * 1.35 + 6, Math.sin(angle) * pitch.halfWidth * 0.8,
    );
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(-Math.cos(angle) * pitch.halfLength * 0.45, hoop * 0.55, 0);
    this.setFov(60);
  }

  private setFov(fov: number): void {
    if (Math.abs(this.camera.fov - fov) < 0.01) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }
}

/** Keep the camera above the grass and in front of the stands. */
function keepInside(p: THREE.Vector3, pitch: Pitch): void {
  const gap = CONFIG.stadium.standOffset - 0.8;
  const k = Math.hypot(p.x / (pitch.halfLength + gap), p.z / (pitch.halfWidth + gap));
  if (k > 1) {
    p.x /= k;
    p.z /= k;
  }
  p.y = Math.max(p.y, CONFIG.camera.minHeight);
}
