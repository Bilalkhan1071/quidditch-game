import * as THREE from 'three';
import { CONFIG } from '../config';
import type { Vec3 } from '../sim/vec3';

/** The Quaffle: a seamed red leather ball, drawn between ticks like the riders. */
export class QuaffleView {
  readonly root = new THREE.Group();
  private previous: Vec3;
  private current: Vec3;

  constructor(at: Vec3) {
    this.previous = this.current = at;
    const r = CONFIG.quaffle.radius;
    const ball = new THREE.Mesh(
      new THREE.IcosahedronGeometry(r, 3),
      new THREE.MeshStandardMaterial({ color: 0xa8281c, emissive: 0x4a0d08, roughness: 0.55 }),
    );
    ball.castShadow = true;
    const seam = new THREE.MeshLambertMaterial({ color: 0x3d0f0a });
    for (const turn of [0, Math.PI / 2]) {
      this.root.add(new THREE.Mesh(new THREE.TorusGeometry(r * 0.99, r * 0.07, 5, 24).rotateY(turn), seam));
    }
    this.root.add(ball);
  }

  capture(pos: Vec3): void {
    this.previous = this.current;
    this.current = pos;
  }

  update(alpha: number): void {
    const { previous: a, current: b, root } = this;
    root.position.set(a.x + (b.x - a.x) * alpha, a.y + (b.y - a.y) * alpha, a.z + (b.z - a.z) * alpha);
    // Roll with the distance travelled.
    root.rotation.z -= (b.x - a.x) * 0.25;
    root.rotation.x += (b.z - a.z) * 0.25;
  }

  dispose(): void {
    this.root.removeFromParent();
    this.root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    });
  }
}
