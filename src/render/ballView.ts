import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG } from '../config';
import type { Vec3 } from '../sim/vec3';

/** Any ball in the match, drawn between ticks like the riders. */
export class BallView {
  readonly root = new THREE.Group();
  private previous: Vec3;
  private current: Vec3;

  constructor(at: Vec3, meshes: THREE.Mesh[]) {
    this.previous = this.current = at;
    this.root.add(...meshes);
  }

  capture(pos: Vec3): void {
    this.previous = this.current;
    this.current = pos;
    const { previous: a } = this;
    if (Math.hypot(pos.x - a.x, pos.y - a.y, pos.z - a.z) > CONFIG.render.snapDistance) this.previous = pos;
  }

  /** Appear somewhere new without sliding there. */
  snap(pos: Vec3): void {
    this.previous = this.current = pos;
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
      if (o instanceof THREE.Sprite) {
        o.material.map?.dispose();
        o.material.dispose();
      }
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    });
  }
}

/** Seamed red leather. */
export function createQuaffleView(at: Vec3): BallView {
  const r = CONFIG.quaffle.radius;
  const ball = new THREE.Mesh(
    new THREE.IcosahedronGeometry(r, 3),
    new THREE.MeshStandardMaterial({ color: 0xa8281c, emissive: 0x4a0d08, roughness: 0.55 }),
  );
  ball.castShadow = true;
  const seams = mergeGeometries([0, Math.PI / 2].map((turn) => new THREE.TorusGeometry(r * 0.99, r * 0.07, 5, 24).rotateY(turn)));
  return new BallView(at, [ball, new THREE.Mesh(seams, new THREE.MeshLambertMaterial({ color: 0x3d0f0a }))]);
}

/** Dark hammered iron. */
export function createBludgerView(at: Vec3): BallView {
  const ball = new THREE.Mesh(
    new THREE.IcosahedronGeometry(CONFIG.bludger.radius, 1),
    new THREE.MeshStandardMaterial({ color: 0x23242b, roughness: 0.42, metalness: 0.6, flatShading: true }),
  );
  ball.castShadow = true;
  return new BallView(at, [ball]);
}

/** A walnut-sized gold ball with beating wings, and a glint that shows from afar. */
export class SnitchView extends BallView {
  private readonly wings: THREE.Mesh[] = [];

  constructor(at: Vec3) {
    const r = CONFIG.snitch.radius;
    super(at, [new THREE.Mesh(
      new THREE.IcosahedronGeometry(r, 2),
      new THREE.MeshStandardMaterial({ color: 0xffc83d, emissive: 0x8a5a00, roughness: 0.25, metalness: 0.7 }),
    )]);
    for (const side of [1, -1]) {
      const shape = new THREE.Shape([[0, 0], [0.1, 0.09], [0.42, 0.1], [0.55, 0], [0.3, -0.05]].map(([x, y]) => new THREE.Vector2(x, y)));
      const wing = new THREE.Mesh(
        new THREE.ShapeGeometry(shape).rotateY(side === 1 ? -Math.PI / 2 : Math.PI / 2),
        new THREE.MeshLambertMaterial({ color: 0xfff6da, side: THREE.DoubleSide }),
      );
      wing.position.z = side * r * 0.8;
      this.wings.push(wing);
      this.root.add(wing);
    }
    const glint = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glintTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, sizeAttenuation: false, fog: false,
    }));
    // The same size on screen at any distance.
    glint.scale.setScalar(0.05);
    this.root.add(glint);
    this.root.visible = false;
  }

  /** Show or hide it, beating its wings. */
  flutter(visible: boolean, time: number): void {
    this.root.visible = visible;
    this.root.rotation.set(0, this.root.rotation.y, 0);
    this.wings.forEach((w, i) => (w.rotation.x = Math.sin(time * 70) * 0.8 * (i === 0 ? 1 : -1)));
  }
}

function glintTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!;
  const glow = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  glow.addColorStop(0, 'rgba(255,236,170,1)');
  glow.addColorStop(0.18, 'rgba(255,205,80,0.6)');
  glow.addColorStop(1, 'rgba(255,180,40,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, size, size);
  g.fillStyle = 'rgba(255,245,210,0.9)';
  for (const [x, y, w, h] of [[2, 31, 60, 2], [31, 2, 2, 60]]) g.fillRect(x, y, w, h);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
