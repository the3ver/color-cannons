import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ROCKET_PARTS } from './rocket-icon';

/** Rockets in flight drawn at once. */
const MAX_ROCKETS = 16;
/** Trail puffs behind each rocket. */
const TRAIL = 8;
/** Flight progress between two trail puffs. */
const TRAIL_STEP = 0.035;
/** Rocket size in cubes (1 = about one cube long). */
export const ROCKET_SCALE = 1.25;

/**
 * Marker texture for rocket cubes: white disc with the rocket, transparent around it,
 * so the cube colour stays visible at the face's corners.
 */
export function rocketMarkerTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    g.beginPath();
    g.arc(size / 2, size / 2, size * 0.4, 0, Math.PI * 2);
    g.fillStyle = '#ffffff';
    g.fill();
    g.lineWidth = size * 0.045;
    g.strokeStyle = '#3b3355';
    g.stroke();
    g.save();
    // 24-unit icon into the disc, slightly tilted like a launching rocket.
    g.translate(size / 2, size / 2);
    g.rotate(Math.PI / 4);
    g.scale((size * 0.62) / 24, (size * 0.62) / 24);
    g.translate(-12, -12);
    g.lineWidth = 1.1;
    g.lineJoin = 'round';
    g.strokeStyle = '#3b3355';
    for (const p of ROCKET_PARTS) {
      const path = new Path2D(p.d);
      g.fillStyle = p.fill;
      g.fill(path);
      g.stroke(path);
    }
    g.restore();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Instanced marker boxes (icon on each face) for the visible rocket cubes. */
export class RocketMarkers {
  readonly geometry = new THREE.BoxGeometry(1, 1, 1);
  readonly material = new THREE.MeshBasicMaterial({ map: rocketMarkerTexture(), transparent: true, alphaTest: 0.4 });
  private static readonly GLOW = new THREE.Color(0xffe066);
  private time = 0;

  create(capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.max(1, capacity));
    mesh.count = 0;
    return mesh;
  }

  /** Gentle white/yellow pulse so the markers draw the eye. */
  update(dt: number): void {
    this.time += dt;
    const k = 0.5 + 0.5 * Math.sin(this.time * Math.PI * 3);
    this.material.color.setRGB(1, 1, 1).lerp(RocketMarkers.GLOW, k * 0.6);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();
  }
}

function rocketGeometries(): { body: THREE.BufferGeometry; red: THREE.BufferGeometry; flame: THREE.BufferGeometry } {
  const body = new THREE.CylinderGeometry(0.22, 0.24, 0.9, 14);
  const nose = new THREE.ConeGeometry(0.22, 0.45, 14).translate(0, 0.675, 0);
  const finA = new THREE.BoxGeometry(0.85, 0.36, 0.07).translate(0, -0.3, 0);
  const finB = new THREE.BoxGeometry(0.07, 0.36, 0.85).translate(0, -0.3, 0);
  const merged = mergeGeometries([nose, finA, finB]);
  const red = merged ?? nose;
  if (merged) for (const part of [nose, finA, finB]) part.dispose(); // merged copy owns the data
  // Flame hangs below the origin (tip down) so it can be stretched from its base.
  const flame = new THREE.ConeGeometry(0.19, 0.7, 12).rotateX(Math.PI).translate(0, -0.35, 0);
  return { body, red, flame };
}

/** Rockets in flight: white body, red nose and fins, flickering flame and a fading smoke trail. */
export class RocketMeshes {
  readonly group = new THREE.Group();
  private readonly body: THREE.InstancedMesh;
  private readonly red: THREE.InstancedMesh;
  private readonly flame: THREE.InstancedMesh;
  private readonly trail: THREE.InstancedMesh;
  private n = 0;
  private trailN = 0;
  private time = 0;
  private readonly m = new THREE.Matrix4();
  private readonly local = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly color = new THREE.Color();
  private readonly p = new THREE.Vector3();
  private static readonly SMOKE = new THREE.Color(0xe6e1f5);
  private static readonly UP = new THREE.Vector3(0, 1, 0);
  private static readonly FLAME_BASE = new THREE.Matrix4().makeTranslation(0, -0.45, 0);

  constructor() {
    const g = rocketGeometries();
    this.body = new THREE.InstancedMesh(
      g.body,
      new THREE.MeshStandardMaterial({ color: 0xf4f1ff, roughness: 0.35, emissive: 0xffffff, emissiveIntensity: 0.15 }),
      MAX_ROCKETS,
    );
    this.red = new THREE.InstancedMesh(
      g.red,
      new THREE.MeshStandardMaterial({ color: 0xff4d6d, roughness: 0.4, emissive: 0xff4d6d, emissiveIntensity: 0.2 }),
      MAX_ROCKETS,
    );
    this.flame = new THREE.InstancedMesh(g.flame, new THREE.MeshBasicMaterial({ color: 0xff9f1c }), MAX_ROCKETS);
    this.trail = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.2, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8, depthWrite: false }),
      MAX_ROCKETS * TRAIL,
    );
    for (const mesh of [this.body, this.red, this.flame, this.trail]) {
      mesh.count = 0;
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }
  }

  /** Release geometries, materials and instance buffers on the GPU. */
  dispose(): void {
    for (const mesh of [this.body, this.red, this.flame, this.trail]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
  }

  /** Call once per frame before add(). */
  begin(dt: number): void {
    this.time += dt;
    this.n = 0;
    this.trailN = 0;
  }

  get full(): boolean {
    return this.n >= MAX_ROCKETS;
  }

  /**
   * One rocket at `pos`, nose along `dir` (unit vector). `pointAt(k)` returns the flight path
   * position for earlier progress values to place the trail; `k` is the current progress.
   */
  add(pos: THREE.Vector3, dir: THREE.Vector3, k: number, pointAt: (k: number, out: THREE.Vector3) => THREE.Vector3): void {
    if (this.full) return;
    const i = this.n++;
    this.q.setFromUnitVectors(RocketMeshes.UP, dir);
    this.m.compose(pos, this.q, this.s.setScalar(ROCKET_SCALE));
    this.body.setMatrixAt(i, this.m);
    this.red.setMatrixAt(i, this.m);
    const flicker = 0.75 + 0.45 * Math.abs(Math.sin(this.time * 37 + i * 1.7));
    this.local.makeScale(1, flicker, 1).premultiply(RocketMeshes.FLAME_BASE);
    this.flame.setMatrixAt(i, this.local.premultiply(this.m));

    const p = this.p;
    for (let j = 1; j <= TRAIL; j++) {
      const kj = k - j * TRAIL_STEP;
      if (kj < 0) break;
      pointAt(kj, p);
      const t = j / TRAIL;
      this.m.makeScale(0.6 + t * 1.3, 0.6 + t * 1.3, 0.6 + t * 1.3).setPosition(p);
      const ti = this.trailN++;
      this.trail.setMatrixAt(ti, this.m);
      // Hot yellow right behind the flame, fading to pale smoke.
      this.trail.setColorAt(ti, this.color.setHex(0xffd166).lerp(RocketMeshes.SMOKE, Math.min(1, t * 1.6)));
    }
  }

  end(): void {
    for (const mesh of [this.body, this.red, this.flame]) {
      mesh.count = this.n;
      mesh.instanceMatrix.needsUpdate = true;
    }
    this.trail.count = this.trailN;
    this.trail.instanceMatrix.needsUpdate = true;
    if (this.trail.instanceColor) this.trail.instanceColor.needsUpdate = true;
  }
}

/** Explosion flash: orange fireball with a bright core, grows and fades out. */
const FLASH_SECONDS = 0.45;
const FLASH_POOL = 4;

export class Flashes {
  readonly group = new THREE.Group();
  private readonly items: { outer: THREE.Mesh; core: THREE.Mesh; age: number }[] = [];
  private next = 0;
  private readonly geo = new THREE.SphereGeometry(1, 24, 16);

  constructor() {
    const geo = this.geo;
    for (let i = 0; i < FLASH_POOL; i++) {
      const outer = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({ color: 0xff8c1a, transparent: true, depthWrite: false }),
      );
      const core = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xfff3b0, transparent: true, depthWrite: false }));
      outer.visible = core.visible = false;
      outer.renderOrder = core.renderOrder = 2;
      this.group.add(outer, core);
      this.items.push({ outer, core, age: FLASH_SECONDS });
    }
  }

  spawn(pos: THREE.Vector3, radius: number): void {
    const f = this.items[this.next]!;
    this.next = (this.next + 1) % this.items.length;
    f.age = 0;
    f.outer.position.copy(pos);
    f.core.position.copy(pos);
    f.outer.userData.radius = radius;
  }

  /** True while a flash is showing. */
  update(dt: number): boolean {
    let any = false;
    for (const f of this.items) {
      f.age += dt;
      const t = f.age / FLASH_SECONDS;
      const on = t < 1;
      f.outer.visible = f.core.visible = on;
      if (!on) continue;
      any = true;
      const r = (f.outer.userData.radius as number) ?? 2;
      const grow = 1 - (1 - Math.min(1, t * 2.2)) ** 3;
      f.outer.scale.setScalar(r * (0.3 + 0.7 * grow));
      f.core.scale.setScalar(r * (0.25 + 0.45 * grow) * (1 - t * 0.5));
      (f.outer.material as THREE.MeshBasicMaterial).opacity = 0.85 * (1 - t) ** 2;
      (f.core.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - t * 1.6);
    }
    return any;
  }

  dispose(): void {
    this.geo.dispose();
    for (const f of this.items) {
      (f.outer.material as THREE.Material).dispose();
      (f.core.material as THREE.Material).dispose();
    }
  }

  clear(): void {
    for (const f of this.items) {
      f.age = FLASH_SECONDS;
      f.outer.visible = f.core.visible = false;
    }
  }
}
