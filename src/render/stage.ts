import * as THREE from 'three';
import { CONFIG } from '../config';

const HORIZON = 0xf3cfa0;

/** Renderer, sky, light and distant landscape: everything that does not depend on the pitch. */
export class Stage {
  readonly scene = new THREE.Scene();
  readonly renderer: THREE.WebGLRenderer;
  private readonly sun = new THREE.DirectionalLight(0xffdcae, 2.7);
  private readonly sunDirection = new THREE.Vector3(-0.42, 0.5, 0.62).normalize();
  private readonly sky: THREE.Mesh;
  private pixelRatio = Math.min(devicePixelRatio, CONFIG.render.maxPixelRatio);
  private frames = 0;
  private elapsed = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene.fog = new THREE.Fog(HORIZON, 260, 1500);
    this.scene.add(new THREE.HemisphereLight(0xd3e4ee, 0x8a8a62, 2.5));

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar(CONFIG.render.shadowMapSize);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.06;
    const range = CONFIG.render.shadowRange;
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -range;
    cam.right = cam.top = range;
    cam.near = 1;
    cam.far = 420;
    this.scene.add(this.sun, this.sun.target);

    this.sky = this.buildSky();
    this.scene.add(this.sky, buildLand(), buildHills(), buildClouds());
  }

  resize(camera: THREE.PerspectiveCamera): void {
    camera.aspect = innerWidth / Math.max(1, innerHeight);
    camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(innerWidth, innerHeight, false);
  }

  /** Keep the sky centred on the camera and the shadow area on the point of interest. */
  follow(camera: THREE.Camera, focus: THREE.Vector3): void {
    this.sky.position.copy(camera.position);
    // Move in coarse steps so shadow edges do not shimmer as the rider moves.
    const snap = (v: number) => Math.round(v / 4) * 4;
    this.sun.target.position.set(snap(focus.x), 0, snap(focus.z));
    this.sun.position.copy(this.sun.target.position).addScaledVector(this.sunDirection, 230);
  }

  render(camera: THREE.PerspectiveCamera, frameSeconds: number): void {
    this.renderer.render(this.scene, camera);
    this.adaptResolution(camera, frameSeconds);
  }

  /** Trade resolution for frame rate on slower machines. */
  private adaptResolution(camera: THREE.PerspectiveCamera, frameSeconds: number): void {
    const r = CONFIG.render;
    this.frames++;
    this.elapsed += frameSeconds;
    if (this.elapsed < r.adaptEverySeconds) return;
    const averageMs = (this.elapsed / this.frames) * 1000;
    this.frames = this.elapsed = 0;
    const limit = Math.min(devicePixelRatio, r.maxPixelRatio);
    let next = this.pixelRatio;
    if (averageMs > r.slowFrameMs) next = Math.max(Math.min(r.minPixelRatio, limit), next * 0.85);
    else if (averageMs < r.fastFrameMs) next = Math.min(limit, next * 1.05);
    if (Math.abs(next - this.pixelRatio) < 0.01) return;
    this.pixelRatio = next;
    this.resize(camera);
  }

  private buildSky(): THREE.Mesh {
    const material = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { sunDirection: { value: this.sunDirection } },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec3 vDir;
        uniform vec3 sunDirection;
        void main() {
          vec3 d = normalize(vDir);
          float h = max(d.y, 0.0);
          vec3 low = vec3(0.96, 0.80, 0.60);
          vec3 mid = vec3(0.55, 0.72, 0.79);
          vec3 high = vec3(0.16, 0.36, 0.55);
          vec3 c = mix(low, mid, smoothstep(0.0, 0.22, h));
          c = mix(c, high, smoothstep(0.18, 0.85, h));
          float s = max(dot(d, sunDirection), 0.0);
          c += vec3(1.0, 0.72, 0.38) * (0.22 * pow(s, 10.0) + 0.5 * pow(s, 160.0));
          c = mix(c, vec3(1.0, 0.95, 0.82), smoothstep(0.9988, 0.9993, s));
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
        }`,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(1500, 32, 20), material);
    sky.renderOrder = -1;
    sky.frustumCulled = false;
    return sky;
  }
}

function buildLand(): THREE.Mesh {
  const land = new THREE.Mesh(
    new THREE.CircleGeometry(1500, 48).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: 0x59713a }),
  );
  land.position.y = -0.35;
  return land;
}

/** Repeatable pseudo-random values, so the scenery is the same every visit. */
export function scenery(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

function buildHills(): THREE.InstancedMesh {
  const random = scenery(41);
  const count = 46;
  const hills = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 2),
    new THREE.MeshLambertMaterial({ flatShading: true }),
    count,
  );
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const colour = new THREE.Color();
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + random() * 0.1;
    const distance = 620 + random() * 480;
    m.compose(
      new THREE.Vector3(Math.cos(angle) * distance, -22, Math.sin(angle) * distance),
      q.setFromAxisAngle(up, random() * 6),
      new THREE.Vector3(110 + random() * 110, 55 + random() * 95, 110 + random() * 110),
    );
    hills.setMatrixAt(i, m);
    hills.setColorAt(i, colour.setHSL(0.24 + random() * 0.08, 0.26, 0.25 + random() * 0.09));
  }
  return hills;
}

function buildClouds(): THREE.InstancedMesh {
  const random = scenery(97);
  const clusters = 20;
  const puffs = 6;
  const clouds = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 2),
    new THREE.MeshLambertMaterial({ color: 0xfff3e2, emissive: 0x9a8f8c, fog: false }),
    clusters * puffs,
  );
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  for (let c = 0; c < clusters; c++) {
    const angle = (c / clusters) * Math.PI * 2 + random() * 0.3;
    const distance = 480 + random() * 600;
    const y = 190 + random() * 170;
    const size = 24 + random() * 26;
    for (let p = 0; p < puffs; p++) {
      const along = (p - puffs / 2) * size * 0.62;
      const s = size * (0.55 + random() * 0.55);
      m.compose(
        new THREE.Vector3(
          Math.cos(angle) * distance - Math.sin(angle) * along,
          y + random() * size * 0.25,
          Math.sin(angle) * distance + Math.cos(angle) * along,
        ),
        q, new THREE.Vector3(s, s * 0.5, s),
      );
      clouds.setMatrixAt(c * puffs + p, m);
    }
  }
  return clouds;
}
