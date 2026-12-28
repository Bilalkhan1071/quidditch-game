import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG, type TeamInfo } from '../config';
import { dodgeRoll, speedOf } from '../sim/flight';
import type { Rider } from '../sim/types';
import { blend, wrapAngle } from '../sim/vec3';
import { paint } from './pitchView';

interface Pose {
  x: number; y: number; z: number;
  yaw: number; pitch: number; roll: number; sloth: number; speed: number;
}

/** A stunned rider tumbles, slowing to upright as they recover. */
const tumble = (r: Rider): number => r.stunLeft * r.stunLeft * 7;

const poseOf = (r: Rider): Pose => {
  const f = r.flight;
  return {
    x: f.pos.x, y: f.pos.y, z: f.pos.z,
    yaw: f.yaw, pitch: f.pitch, roll: f.bank + dodgeRoll(f) + tumble(r), sloth: f.sloth, speed: speedOf(f),
  };
};

type ArmPose = 'steer' | 'wind' | 'swing' | 'reach' | 'carry' | 'star';

/** Which way each arm points from the shoulder: x forward, y up, z outward. */
const ARM: Record<ArmPose, [right: number[], left: number[]]> = {
  steer: [[0.58, -0.58, -0.17], [0.58, -0.58, -0.17]],
  wind: [[-0.6, 0.65, 0.35], [0.58, -0.58, -0.17]],
  swing: [[0.9, 0.05, -0.35], [0.58, -0.58, -0.17]],
  reach: [[0.8, 0.35, 0.1], [0.58, -0.58, -0.17]],
  carry: [[0.35, -0.45, 0.35], [0.58, -0.58, -0.17]],
  star: [[0.05, 0.25, 1], [0.05, 0.25, 1]],
};

const armPose = (r: Rider, holding: boolean): ArmPose =>
  r.act.starfishLeft > 0 ? 'star'
    : r.act.diveLeft > 0 || r.act.reachLeft > 0 ? 'reach'
      : r.act.swingLeft > 0 || r.act.swingCooldown > CONFIG.bludger.swingCooldown - 0.25 ? 'swing'
      : r.act.charging ? 'wind' : holding ? 'carry' : 'steer';

/** One rider and broom. The model faces +x to match the simulation. */
export class RiderView {
  readonly root = new THREE.Group();
  /** Swings around the broom handle for the Sloth Grip Roll. */
  private readonly body = new THREE.Group();
  private readonly cape: THREE.Mesh;
  private readonly capeRest: Float32Array;
  private readonly arms: { side: 1 | -1; pivot: THREE.Group }[] = [];
  private pose: ArmPose = 'steer';
  private previous: Pose;
  private current: Pose;

  constructor(team: TeamInfo, rider: Rider) {
    // Keepers wear the kit with its colours reversed.
    const [shirt, trim] = rider.role === 'keeper' ? [team.secondary, team.primary] : [team.primary, team.secondary];
    const material = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    const broom = new THREE.Mesh(broomGeometry(), material);
    const person = new THREE.Mesh(personGeometry(shirt, trim, rider.role === 'seeker' ? 0xe2ab3c : trim), material);
    this.cape = new THREE.Mesh(
      capeGeometry(),
      new THREE.MeshLambertMaterial({ color: team.primary, side: THREE.DoubleSide, flatShading: true }),
    );
    this.capeRest = Float32Array.from(this.cape.geometry.attributes.position.array);
    broom.castShadow = person.castShadow = this.cape.castShadow = true;
    this.body.add(person, this.cape);
    for (const side of [1, -1] as const) {
      const pivot = new THREE.Group();
      pivot.position.set(0.08, 0.64, side * 0.21);
      const arm = new THREE.Mesh(armGeometry(shirt, trim, rider.role === 'beater' && side === 1), material);
      arm.castShadow = true;
      pivot.add(arm);
      pivot.quaternion.copy(armTurn('steer', side));
      this.arms.push({ side, pivot });
      this.body.add(pivot);
    }
    this.root.add(broom, this.body);
    this.root.rotation.order = 'YZX';
    this.root.visible = !rider.benched;
    this.previous = this.current = poseOf(rider);
  }

  /** Remember the latest simulated pose. Call once after every tick. */
  capture(rider: Rider, holding: boolean): void {
    this.root.visible = !rider.benched;
    this.previous = this.current;
    this.current = poseOf(rider);
    const { previous: a, current: b } = this;
    // Moved to a mark for a penalty or a drill: jump there instead of streaking across the pitch.
    if (Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) > CONFIG.render.snapDistance) this.previous = b;
    this.pose = armPose(rider, holding);
  }

  /** Draw between the last two ticks so motion is smooth at any frame rate. */
  update(alpha: number, time: number, dt: number): void {
    const a = this.previous;
    const b = this.current;
    const mix = (p: number, q: number) => p + (q - p) * alpha;
    const mixAngle = (p: number, q: number) => p + wrapAngle(q - p) * alpha;
    const speed = mix(a.speed, b.speed);
    const hover = Math.sin(time * 2.1) * 0.07 * Math.max(0, 1 - speed / 8);
    this.root.position.set(mix(a.x, b.x), mix(a.y, b.y) + hover, mix(a.z, b.z));
    this.root.rotation.set(mixAngle(a.roll, b.roll), -mixAngle(a.yaw, b.yaw), mix(a.pitch, b.pitch));
    const sloth = mix(a.sloth, b.sloth);
    this.body.rotation.x = Math.PI * sloth * sloth * (3 - 2 * sloth);
    this.flutter(time, speed);
    const ease = blend(16, dt);
    for (const { side, pivot } of this.arms) pivot.quaternion.slerp(armTurn(this.pose, side), ease);
  }

  /** The cape hangs at rest and streams out behind at speed. */
  private flutter(time: number, speed: number): void {
    const attribute = this.cape.geometry.attributes.position as THREE.BufferAttribute;
    const stream = Math.min(1, speed / CONFIG.flight.cruiseSpeed);
    for (let i = 0; i < attribute.count; i++) {
      const x = this.capeRest[i * 3];
      const z = this.capeRest[i * 3 + 2];
      const down = (-0.12 - x) / 1.15;
      const wave = Math.sin(time * (5 + stream * 9) - down * 5 + z * 2) * 0.13 * down;
      attribute.setY(i, this.capeRest[i * 3 + 1] - down * (1 - stream) * 0.75 + wave * (0.3 + stream));
      attribute.setX(i, x + down * (1 - stream) * 0.55);
    }
    attribute.needsUpdate = true;
    this.cape.geometry.computeVertexNormals();
  }

  dispose(): void {
    this.root.removeFromParent();
    this.root.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
  }
}

/** A tapered limb between two points. */
function limb(from: number[], to: number[], r1: number, r2: number, colour: number): THREE.BufferGeometry {
  const a = new THREE.Vector3(...from);
  const b = new THREE.Vector3(...to);
  const direction = b.clone().sub(a);
  const g = new THREE.CylinderGeometry(r2, r1, direction.length(), 7);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()));
  const middle = a.add(b).multiplyScalar(0.5);
  return paint(g.translate(middle.x, middle.y, middle.z), colour);
}

function broomGeometry(): THREE.BufferGeometry {
  const wood = 0x6a3f22;
  const twig = 0xb98a4b;
  return mergeGeometries([
    limb([-0.75, 0, 0], [1.25, 0.05, 0], 0.045, 0.035, wood),
    limb([-0.7, 0, 0], [-1.05, 0, 0], 0.07, 0.2, twig),
    limb([-1.05, 0, 0], [-1.65, 0, 0], 0.2, 0.07, twig),
    limb([-0.72, 0, 0], [-0.82, 0, 0], 0.09, 0.11, 0xd9a441),
  ]);
}

const UP = new THREE.Vector3(0, 1, 0);

function armTurn(pose: ArmPose, side: 1 | -1): THREE.Quaternion {
  const [x, y, z] = ARM[pose][side === 1 ? 0 : 1];
  return new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(x, y, z * side).normalize());
}

/** An arm that points straight up from its shoulder, so posing it is a single rotation. */
function armGeometry(shirt: number, trim: number, bat: boolean): THREE.BufferGeometry {
  const parts = [
    limb([0, 0, 0], [0, 0.4, 0], 0.085, 0.072, shirt),
    limb([0, 0.38, 0], [0, 0.76, 0], 0.075, 0.055, trim),
    paint(new THREE.IcosahedronGeometry(0.075, 0).translate(0, 0.8, 0), 0x4a3020),
  ];
  // A Beater's bat carries on from the hand.
  if (bat) parts.push(limb([0, 0.78, 0], [0, 1.0, 0], 0.035, 0.045, 0x8a5a2e), limb([0, 1.0, 0], [0, 1.6, 0], 0.05, 0.1, 0xa9713c));
  return mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
}

function personGeometry(primary: number, secondary: number, sash: number): THREE.BufferGeometry {
  const skin = 0xc98f6b;
  const leather = 0x4a3020;
  const parts = [
    // Torso leaning forward over the handle, with a contrasting sash.
    limb([-0.28, 0.16, 0], [0.12, 0.72, 0], 0.21, 0.23, primary),
    limb([-0.2, 0.27, 0], [-0.13, 0.37, 0], 0.232, 0.236, sash),
    limb([0.12, 0.7, 0], [0.19, 0.82, 0], 0.1, 0.09, skin),
    paint(new THREE.IcosahedronGeometry(0.17, 1).translate(0.25, 0.93, 0), skin),
    paint(new THREE.SphereGeometry(0.195, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.55).rotateZ(0.45).translate(0.21, 0.95, 0), leather),
  ];
  for (const side of [-1, 1]) {
    parts.push(
      limb([-0.25, 0.12, side * 0.12], [0.14, -0.14, side * 0.25], 0.12, 0.09, secondary),
      limb([0.14, -0.14, side * 0.25], [-0.42, -0.38, side * 0.17], 0.085, 0.06, leather),
      limb([-0.4, -0.37, side * 0.17], [-0.6, -0.33, side * 0.17], 0.07, 0.05, leather),
    );
  }
  return mergeGeometries(parts.map((p) => {
    const g = p.index ? p.toNonIndexed() : p;
    g.deleteAttribute('uv');
    return g;
  }));
}

function capeGeometry(): THREE.BufferGeometry {
  const rows = 6;
  const columns = 4;
  const position: number[] = [];
  const index: number[] = [];
  for (let r = 0; r <= rows; r++) {
    const down = r / rows;
    for (let c = 0; c <= columns; c++) {
      const across = c / columns - 0.5;
      position.push(-0.12 - down * 1.15, 0.74 - down * 0.2, across * (0.42 + down * 0.5));
      if (r < rows && c < columns) {
        const i = r * (columns + 1) + c;
        index.push(i, i + 1, i + columns + 1, i + 1, i + columns + 2, i + columns + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}
