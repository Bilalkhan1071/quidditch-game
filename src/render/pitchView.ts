import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG, TEAMS } from '../config';
import type { Pitch } from '../sim/pitch';
import type { Vec3 } from '../sim/vec3';
import { scenery } from './stage';

type Point = [x: number, z: number];

/** Builds the pitch, hoops, stands and boundary from the simulation's own measurements. */
export class PitchView {
  readonly group = new THREE.Group();
  private readonly curtain: THREE.ShaderMaterial;

  constructor(pitch: Pitch) {
    const curtain = buildCurtain(pitch);
    this.curtain = curtain.material as THREE.ShaderMaterial;
    this.group.add(
      buildTurf(pitch), buildLines(pitch), buildHoops(pitch), buildBoundaryPosts(pitch),
      buildStands(pitch), ...buildCrowd(pitch), buildTowers(pitch), curtain,
    );
  }

  /** The boundary curtain only shows near the player. */
  update(player: Vec3): void {
    this.curtain.uniforms.player.value.set(player.x, player.y, player.z);
  }

  dispose(): void {
    this.group.removeFromParent();
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      const material = o.material as THREE.MeshLambertMaterial;
      material.map?.dispose();
      material.dispose();
      if (o instanceof THREE.InstancedMesh) o.dispose();
    });
  }
}

function buildTurf(pitch: Pitch): THREE.Mesh {
  // Mown stripes, painted once onto a small texture.
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 384;
  const g = canvas.getContext('2d')!;
  const bands = 20;
  for (let i = 0; i < bands; i++) {
    g.fillStyle = i % 2 ? '#6f9a45' : '#5f8a3b';
    g.fillRect((i * canvas.width) / bands, 0, canvas.width / bands + 1, canvas.height);
  }
  const random = scenery(7);
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = random() > 0.5 ? 'rgba(255,255,200,0.05)' : 'rgba(20,50,10,0.07)';
    g.fillRect(random() * canvas.width, random() * canvas.height, 3, 2);
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const turf = new THREE.Mesh(
    new THREE.CircleGeometry(1, 96).rotateX(-Math.PI / 2).scale(pitch.halfLength, 1, pitch.halfWidth),
    new THREE.MeshLambertMaterial({ map }),
  );
  turf.receiveShadow = true;
  return turf;
}

function buildLines(pitch: Pitch): THREE.Mesh {
  const { halfLength: a, halfWidth: b, hoopX } = pitch;
  const ring = (rx: number, rz: number): Point[] =>
    Array.from({ length: 161 }, (_, i) => {
      const t = (i / 160) * Math.PI * 2;
      return [Math.cos(t) * rx, Math.sin(t) * rz];
    });
  const r = pitch.centreCircleRadius;
  const parts = [ribbon(ring(a, b), 0.9), ribbon(ring(r, r), 0.55), ribbon([[0, -b], [0, b]], 0.45)];
  for (const side of [-1, 1]) {
    // The part of the scoring circle that lies on the pitch.
    const arc = ring(pitch.scoringAreaRadius, pitch.scoringAreaRadius)
      .map(([x, z]): Point => [side * (hoopX - x), z])
      .filter(([x, z]) => Math.hypot(x / a, z / b) < 1);
    // Points run around the circle from the inside, so the gap falls at the far end.
    parts.push(ribbon(orderByZ(arc), 0.6));
  }
  const lines = new THREE.Mesh(
    mergeGeometries(parts),
    new THREE.MeshLambertMaterial({
      color: 0xfdf6e3, emissive: 0x3a382f, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }),
  );
  lines.position.y = 0.05;
  lines.receiveShadow = true;
  return lines;
}

const orderByZ = (points: Point[]): Point[] => [...points].sort((p, q) => p[1] - q[1]);

/** A flat strip of constant width along a path on the ground. */
function ribbon(path: Point[], width: number): THREE.BufferGeometry {
  const position: number[] = [];
  const index: number[] = [];
  const closed = Math.hypot(path[0][0] - path[path.length - 1][0], path[0][1] - path[path.length - 1][1]) < 1e-6;
  path.forEach(([x, z], i) => {
    const before = path[i - 1] ?? (closed ? path[path.length - 2] : path[i]);
    const after = path[i + 1] ?? (closed ? path[1] : path[i]);
    const dx = after[0] - before[0];
    const dz = after[1] - before[1];
    const k = width / 2 / Math.hypot(dx, dz);
    position.push(x - dz * k, 0, z + dx * k, x + dz * k, 0, z - dx * k);
    if (i > 0) {
      const n = i * 2;
      index.push(n - 2, n, n - 1, n - 1, n, n + 1);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(position.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(index);
  return g;
}

function buildHoops(pitch: Pitch): THREE.Mesh {
  const c = CONFIG.pitch;
  const parts: THREE.BufferGeometry[] = [];
  for (const { centre, team } of pitch.hoops) {
    const poleTop = centre.y - c.hoopRadius;
    const place = (g: THREE.BufferGeometry, y: number, colour: number) =>
      parts.push(paint(g.translate(centre.x, y, centre.z), colour));
    place(new THREE.TorusGeometry(c.hoopRadius, c.hoopTube, 10, 40).rotateY(Math.PI / 2), centre.y, 0xe2ab3c);
    place(new THREE.CylinderGeometry(c.poleRadius * 0.8, c.poleRadius, poleTop, 10), poleTop / 2, 0xd8a03a);
    // Team colours on the pole show whose end this is.
    place(new THREE.CylinderGeometry(c.poleRadius * 1.6, c.poleRadius * 1.6, 5, 10), poleTop - 5, TEAMS[team].primary);
    place(new THREE.CylinderGeometry(1, 1.25, 0.9, 10), 0.45, TEAMS[team].primary);
  }
  const hoops = new THREE.Mesh(
    mergeGeometries(parts),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.35 }),
  );
  hoops.castShadow = true;
  return hoops;
}

/** Give every vertex one colour, so differently coloured parts can share a draw call. */
export function paint(g: THREE.BufferGeometry, colour: number): THREE.BufferGeometry {
  const c = new THREE.Color(colour);
  const n = g.attributes.position.count;
  const data = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) data.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(data, 3));
  return g;
}

const teamAt = (x: number): (typeof TEAMS)[number] => TEAMS[x < 0 ? 0 : 1];

function buildBoundaryPosts(pitch: Pitch): THREE.Mesh {
  const { boundaryPosts: count, boundaryPostHeight: h } = CONFIG.stadium;
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < count; i++) {
    const t = ((i + 0.5) / count) * Math.PI * 2;
    const x = Math.cos(t) * pitch.halfLength;
    const z = Math.sin(t) * pitch.halfWidth;
    parts.push(paint(new THREE.CylinderGeometry(0.09, 0.13, h, 6).translate(x, h / 2, z), 0xfdf6e3));
    const flag = new THREE.ConeGeometry(0.75, 2.6, 3).toNonIndexed().rotateZ(-Math.PI / 2).scale(1, 1, 0.12);
    flag.translate(1.35, 0, 0).rotateY(-t - Math.PI / 2).translate(x, h - 0.8, z);
    parts.push(paint(flag, i % 2 ? 0xfdf6e3 : teamAt(x).primary));
  }
  const posts = new THREE.Mesh(
    mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p))),
    new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  );
  posts.castShadow = true;
  return posts;
}

function buildCurtain(pitch: Pitch): THREE.Mesh {
  const height = CONFIG.pitch.hardCeiling;
  const geometry = new THREE.CylinderGeometry(1, 1, height, 160, 1, true)
    .translate(0, height / 2, 0).scale(pitch.halfLength, 1, pitch.halfWidth);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { player: { value: new THREE.Vector3() }, range: { value: CONFIG.render.curtainRange } },
    vertexShader: `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      varying vec3 vWorld;
      uniform vec3 player;
      uniform float range;
      void main() {
        float near = 1.0 - smoothstep(range * 0.2, range, distance(vWorld, player));
        float band = smoothstep(0.42, 0.5, abs(fract(vWorld.y / 4.0) - 0.5));
        gl_FragColor = vec4(1.0, 0.82, 0.45, near * (0.07 + 0.5 * band));
        #include <colorspace_fragment>
      }`,
  });
  return new THREE.Mesh(geometry, material);
}

/** Sweep a profile of [distance outward, height] around the oval. */
function sweep(pitch: Pitch, profile: Point[], colourAt: (x: number, step: number, segment: number) => number) {
  const segments = 120;
  const position: number[] = [];
  const colour: number[] = [];
  const c = new THREE.Color();
  const at = (i: number, [d, y]: Point) => {
    const t = (i / segments) * Math.PI * 2;
    return [Math.cos(t) * (pitch.halfLength + d), y, Math.sin(t) * (pitch.halfWidth + d)];
  };
  for (let i = 0; i < segments; i++) {
    for (let p = 0; p + 1 < profile.length; p++) {
      const a = at(i, profile[p]);
      const b = at(i + 1, profile[p]);
      const e = at(i, profile[p + 1]);
      const f = at(i + 1, profile[p + 1]);
      position.push(...a, ...e, ...b, ...b, ...e, ...f);
      c.set(colourAt((a[0] + b[0]) / 2, p, i));
      for (let v = 0; v < 6; v++) colour.push(c.r, c.g, c.b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colour, 3));
  g.computeVertexNormals();
  return g;
}

function buildStands(pitch: Pitch): THREE.Mesh {
  const s = CONFIG.stadium;
  const profile: Point[] = [[s.standOffset, 0], [s.standOffset, s.wallHeight]];
  for (let row = 0; row < s.rows; row++) {
    const d = s.standOffset + (row + 1) * s.rowDepth;
    profile.push([d, s.wallHeight + row * s.rowRise], [d, s.wallHeight + (row + 1) * s.rowRise]);
  }
  const [backD, backY] = profile[profile.length - 1];
  profile.push([backD + 0.4, backY + 1.4], [backD + 0.5, 0]);
  const stands = new THREE.Mesh(
    // Fabric panels on the front wall, timber behind.
    sweep(pitch, profile, (x, step, segment) =>
      step === 0 ? (segment % 2 ? 0xefe4c8 : teamAt(x).primary) : step % 2 ? 0x8a6b4a : 0x6f5439),
    new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  );
  stands.receiveShadow = true;
  return stands;
}

function buildCrowd(pitch: Pitch): THREE.InstancedMesh[] {
  const s = CONFIG.stadium;
  const random = scenery(2024);
  const seats: { m: THREE.Matrix4; c: THREE.Color }[] = [];
  const neutral = [0x6b4f63, 0x3f5a73, 0x8c7a4e, 0x4d6650, 0xb9a88a, 0x574a42];
  for (let row = 0; row < s.rows; row++) {
    const d = s.standOffset + (row + 0.55) * s.rowDepth;
    const a = pitch.halfLength + d;
    const b = pitch.halfWidth + d;
    for (let t = 0; t < Math.PI * 2; t += s.crowdSpacing / Math.hypot(a * Math.sin(t), b * Math.cos(t))) {
      if (random() > s.crowdFill) continue;
      const x = Math.cos(t) * a;
      const z = Math.sin(t) * b;
      const size = 0.85 + random() * 0.3;
      const m = new THREE.Matrix4().makeRotationY(Math.atan2(-x, -z)).scale(new THREE.Vector3(size, size, size));
      m.setPosition(x, s.wallHeight + row * s.rowRise, z);
      const team = teamAt(x);
      const supporter = random();
      const hex = supporter < 0.42 ? team.primary : supporter < 0.6 ? team.secondary : neutral[Math.floor(random() * neutral.length)];
      seats.push({ m, c: new THREE.Color(hex) });
    }
  }
  // Bodies and heads are separate so shirts and skin can vary independently.
  const skin = [0xe8bd9c, 0xc98f6b, 0x96623f, 0x5f3d2a].map((h) => new THREE.Color(h));
  const instanced = (g: THREE.BufferGeometry) => new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial(), seats.length);
  const bodies = instanced(new THREE.BoxGeometry(0.62, 1.05, 0.42).translate(0, 0.52, 0));
  const heads = instanced(new THREE.BoxGeometry(0.34, 0.36, 0.34).translate(0, 1.24, 0));
  seats.forEach(({ m, c }, i) => {
    bodies.setMatrixAt(i, m);
    bodies.setColorAt(i, c);
    heads.setMatrixAt(i, m);
    heads.setColorAt(i, skin[Math.floor(random() * skin.length)]);
  });
  return [bodies, heads];
}

function buildTowers(pitch: Pitch): THREE.Mesh {
  const s = CONFIG.stadium;
  const d = s.standOffset + s.rows * s.rowDepth + 6;
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < s.towers; i++) {
    const t = ((i + 0.5) / s.towers) * Math.PI * 2;
    const x = Math.cos(t) * (pitch.halfLength + d);
    const z = Math.sin(t) * (pitch.halfWidth + d);
    const team = teamAt(x);
    const h = s.towerHeight * (i % 2 ? 1 : 0.84);
    const add = (g: THREE.BufferGeometry, y: number, colour: number) =>
      parts.push(paint(g.rotateY(-t).translate(x, y, z), colour));
    add(new THREE.CylinderGeometry(4.2, 4.8, h, 8), h / 2, 0x7d6046);
    add(new THREE.CylinderGeometry(4.75, 4.45, h * 0.42, 8), h * 0.68, team.primary);
    add(new THREE.CylinderGeometry(5.4, 4.8, 2.6, 8), h + 0.6, 0xefe4c8);
    add(new THREE.ConeGeometry(6.2, 10, 8), h + 6.9, team.primary);
    add(new THREE.CylinderGeometry(0.12, 0.12, 6, 5), h + 14, 0xefe4c8);
    add(new THREE.BoxGeometry(0.1, 1.8, 4).translate(0, 0, 2), h + 16, i % 2 ? 0xefe4c8 : team.primary);
  }
  const towers = new THREE.Mesh(
    mergeGeometries(parts),
    new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }),
  );
  return towers;
}
