import * as THREE from 'three';
import { CONFIG } from '../config';
import type { Vec3 } from '../sim/vec3';

const BOX = 36;

/** Faint streaks past the rider: open sky gives no other sense of speed. */
export class Wind {
  readonly lines: THREE.LineSegments;
  private readonly seeds: THREE.Vector3[] = [];

  constructor() {
    const n = CONFIG.render.windStreaks;
    for (let i = 0; i < n; i++) {
      this.seeds.push(new THREE.Vector3(Math.random(), Math.random(), Math.random()).multiplyScalar(BOX));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 6), 3).setUsage(THREE.DynamicDrawUsage));
    this.lines = new THREE.LineSegments(
      g, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false }),
    );
    this.lines.frustumCulled = false;
  }

  update(centre: THREE.Vector3, vel: Vec3): void {
    const speed = Math.hypot(vel.x, vel.y, vel.z);
    const { windFromSpeed: from } = CONFIG.render;
    const strength = Math.min(1, Math.max(0, (speed - from) / (CONFIG.flight.boostSpeed - from)));
    this.lines.visible = strength > 0.01;
    if (!this.lines.visible) return;
    (this.lines.material as THREE.LineBasicMaterial).opacity = strength * 0.42;
    const attribute = this.lines.geometry.attributes.position as THREE.BufferAttribute;
    // Streaks are fixed in the world; each repeats in a box that surrounds the rider.
    const wrap = (seed: number, c: number) => c + ((((seed - c) % BOX) + BOX) % BOX) - BOX / 2;
    this.seeds.forEach((s, i) => {
      const x = wrap(s.x, centre.x);
      const y = wrap(s.y, centre.y);
      const z = wrap(s.z, centre.z);
      const length = 0.045 + strength * 0.03;
      attribute.setXYZ(i * 2, x, y, z);
      attribute.setXYZ(i * 2 + 1, x - vel.x * length, y - vel.y * length, z - vel.z * length);
    });
    attribute.needsUpdate = true;
  }
}
