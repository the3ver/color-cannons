import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { CAMERA_ELEVATION, cameraDistance } from '../core/camera';
import type { GameState, Projectile } from '../core/game';
import { shapeAngle } from '../core/game';
import { colorHex } from '../core/palette';
import type { Vec3, Voxel } from '../core/types';
import { createHitParticles, type HitParticles } from '../fx/particles';

const MAX_PROJECTILES = 128;
/** Share of the screen height the shape centre is moved up from the middle. */
const SHAPE_SHIFT_UP = 0.13;

const SHOT_ARC = 1.2;
const FALLBACK_ORIGIN: Vec3 = { x: 0, y: -5, z: 5 };

/** Share of a projectile's flight done at (fractional) tick t, clamped to 0..1. */
export function flightProgress(p: Projectile, t: number): number {
  return Math.min(1, Math.max(0, (t - p.firedTick) / (p.hitTick - p.firedTick)));
}

/** Point on the flight path from `from` to `to` at progress k, lifted by a sine arc. Writes into `out`. */
export function flightPoint(from: Vec3, to: Vec3, k: number, arc: number, out: THREE.Vector3): THREE.Vector3 {
  return out.set(
    from.x + (to.x - from.x) * k,
    from.y + (to.y - from.y) * k + Math.sin(Math.PI * k) * arc,
    from.z + (to.z - from.z) * k,
  );
}

/**
 * Three.js view of a GameState. Reads the state, never changes it.
 * World space: shape centre at the origin, 1 unit = 1 cube.
 */
export class GameView {
  readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 500);
  private readonly pivot = new THREE.Group();
  private readonly cubeGeometry = new RoundedBoxGeometry(0.94, 0.94, 0.94, 3, 0.16);
  private readonly cubeMaterial = new THREE.MeshStandardMaterial({ roughness: 0.42, metalness: 0.02 });
  private cubes: THREE.InstancedMesh | null = null;
  private readonly projectiles: THREE.InstancedMesh;
  private readonly ground: THREE.Mesh;
  private readonly sun = new THREE.DirectionalLight(0xffffff, 2.2);
  readonly particles: HitParticles;
  private state: GameState | null = null;
  private shapeDirty = true;
  private width = 1;
  private height = 1;
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();
  contextLost = false;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setClearColor(0x000000, 0);

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xd8c8ff, 1.6));
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.radius = 6;
    this.sun.shadow.bias = -0.0015;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(this.pivot);

    this.ground = new THREE.Mesh(new THREE.CircleGeometry(1, 48), new THREE.ShadowMaterial({ opacity: 0.16 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);

    this.projectiles = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.24, 14, 10),
      new THREE.MeshStandardMaterial({ roughness: 0.25, emissive: 0xffffff, emissiveIntensity: 0.25 }),
      MAX_PROJECTILES,
    );
    this.projectiles.count = 0;
    this.projectiles.frustumCulled = false;
    this.projectiles.castShadow = true;
    this.scene.add(this.projectiles);

    this.particles = createHitParticles();
    this.scene.add(this.particles.object);

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault(); // allow restore
      this.contextLost = true;
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.shapeDirty = true;
    });
  }

  setState(state: GameState): void {
    this.state = state;
    const { size } = state.level;
    const d = cameraDistance(size);
    this.camera.position.set(0, d * Math.sin(CAMERA_ELEVATION), d * Math.cos(CAMERA_ELEVATION));
    this.camera.lookAt(0, 0, 0);
    const r = 0.5 * Math.hypot(size.x, size.y, size.z);
    this.ground.position.y = -size.y / 2 - 0.02;
    this.ground.scale.setScalar(r * 1.15);
    this.sun.position.set(-r * 1.2, r * 3, r * 1.6);
    const cam = this.sun.shadow.camera;
    cam.left = cam.bottom = -r * 1.3;
    cam.right = cam.top = r * 1.3;
    cam.near = 0.1;
    cam.far = r * 8;
    cam.updateProjectionMatrix();

    if (this.cubes) {
      this.pivot.remove(this.cubes);
      this.cubes.dispose();
    }
    this.cubes = new THREE.InstancedMesh(this.cubeGeometry, this.cubeMaterial, Math.max(1, state.level.voxels.length));
    this.cubes.castShadow = true;
    this.cubes.receiveShadow = true;
    this.cubes.position.set(-size.x / 2, -size.y / 2, -size.z / 2);
    this.pivot.add(this.cubes);
    this.particles.clear();
    this.shapeDirty = true;
    this.resize(this.width, this.height);
  }

  /** Mark the cube mesh for rebuild (after hits). */
  invalidateShape(): void {
    this.shapeDirty = true;
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.renderer.setSize(this.width, this.height, false);
    const aspect = this.width / this.height;
    this.camera.aspect = aspect;
    if (this.state) {
      const { size } = this.state.level;
      const r = 0.5 * Math.hypot(size.x, size.y, size.z);
      const d = cameraDistance(size);
      // Fit the bounding sphere horizontally (portrait is width-limited).
      const tanH = (r * 1.0) / d;
      const tanV = Math.max(tanH / aspect, (r * 1.6) / d);
      this.camera.fov = (2 * Math.atan(tanV) * 180) / Math.PI;
    }
    this.camera.setViewOffset(this.width, this.height, 0, this.height * SHAPE_SHIFT_UP, this.width, this.height);
    this.camera.updateProjectionMatrix();
  }

  /** World point for a screen position (CSS px), on the plane between camera and shape. */
  screenToWorld(px: number, py: number): Vec3 {
    const ndc = new THREE.Vector3((px / this.width) * 2 - 1, -(py / this.height) * 2 + 1, 0.5);
    ndc.unproject(this.camera);
    const dir = ndc.sub(this.camera.position).normalize();
    const dist = this.camera.position.length() * 0.62;
    const p = this.camera.position.clone().addScaledVector(dir, dist);
    return { x: p.x, y: p.y, z: p.z };
  }

  /** Screen position (CSS px) of a world point; inverse of screenToWorld. */
  worldToScreen(v: Vec3): { x: number; y: number } {
    const p = new THREE.Vector3(v.x, v.y, v.z).project(this.camera);
    return { x: ((p.x + 1) / 2) * this.width, y: ((1 - p.y) / 2) * this.height };
  }

  /** World position of a cube centre at the given shape rotation. */
  cubeWorld(v: Vec3, angle: number, out: THREE.Vector3): THREE.Vector3 {
    if (!this.state) return out.set(0, 0, 0);
    const { size } = this.state.level;
    out.set(v.x + 0.5 - size.x / 2, v.y + 0.5 - size.y / 2, v.z + 0.5 - size.z / 2);
    return out.applyAxisAngle(THREE.Object3D.DEFAULT_UP, angle);
  }

  /** Spawn hit particles for a destroyed cube. */
  burst(v: Voxel, angle: number): void {
    const p = this.cubeWorld(v, angle, this.tmpVec);
    this.particles.burst(p.x, p.y, p.z, colorHex(v.color));
  }

  private rebuildShape(): void {
    const state = this.state;
    const cubes = this.cubes;
    if (!state || !cubes) return;
    const { grid } = state;
    let n = 0;
    const { size } = grid;
    for (let y = 0; y < size.y; y++)
      for (let z = 0; z < size.z; z++)
        for (let x = 0; x < size.x; x++) {
          const c = grid.color(x, y, z);
          if (c === undefined || !grid.isSurface(x, y, z)) continue;
          this.tmpMatrix.makeTranslation(x + 0.5, y + 0.5, z + 0.5);
          cubes.setMatrixAt(n, this.tmpMatrix);
          cubes.setColorAt(n, this.tmpColor.setHex(colorHex(c)));
          n++;
        }
    cubes.count = n;
    cubes.instanceMatrix.needsUpdate = true;
    if (cubes.instanceColor) cubes.instanceColor.needsUpdate = true;
    this.shapeDirty = false;
  }

  /** Render one frame. `alpha` = fraction of the next tick (0..1), `dt` in seconds. */
  render(alpha: number, dt: number, slotOrigins: readonly Vec3[]): void {
    const state = this.state;
    if (!state || this.contextLost) return;
    if (this.shapeDirty) this.rebuildShape();
    const playing = state.status === 'playing';
    const t = state.tick + (playing ? alpha : 0);
    const angle = shapeAngle(state, playing ? alpha : 0);
    this.pivot.rotation.y = angle;

    let n = 0;
    for (const p of state.projectiles) {
      if (n >= MAX_PROJECTILES) break;
      this.placeProjectile(n++, p, t, angle, slotOrigins);
    }
    this.projectiles.count = n;
    this.projectiles.instanceMatrix.needsUpdate = true;
    if (this.projectiles.instanceColor) this.projectiles.instanceColor.needsUpdate = true;

    this.particles.update(dt);
    this.renderer.render(this.scene, this.camera);
  }

  private placeProjectile(i: number, p: Projectile, t: number, angle: number, origins: readonly Vec3[]): void {
    const from = origins[p.slot] ?? FALLBACK_ORIGIN;
    const to = this.cubeWorld(p.target, angle, this.tmpVec);
    const k = flightProgress(p, t);
    flightPoint(from, to, k, SHOT_ARC, this.tmpVec);
    this.tmpMatrix.makeTranslation(this.tmpVec.x, this.tmpVec.y, this.tmpVec.z);
    this.projectiles.setMatrixAt(i, this.tmpMatrix);
    this.projectiles.setColorAt(i, this.tmpColor.setHex(colorHex(p.color)));
  }

  dispose(): void {
    this.particles.dispose();
    this.renderer.dispose();
  }
}
