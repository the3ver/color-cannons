import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MarkerBase } from './marker-base';
import type { Vec3 } from '../core/types';

/**
 * Marker texture for F1 resonance cubes: crisp concentric ripple rings on a dark-rimmed disc,
 * transparent at the corners so the cube's own colour remains visible.
 */
export function resonanceMarkerTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    const c = size / 2;
    // Outer translucent halo disc
    g.beginPath();
    g.arc(c, c, size * 0.41, 0, Math.PI * 2);
    g.fillStyle = '#2d0a4e';
    g.fill();
    g.lineWidth = size * 0.055;
    g.strokeStyle = '#ff77e9';
    g.stroke();

    // Outer ripple ring
    g.beginPath();
    g.arc(c, c, size * 0.29, 0, Math.PI * 2);
    g.lineWidth = size * 0.048;
    g.strokeStyle = '#ffd6ff';
    g.stroke();

    // Inner ripple ring
    g.beginPath();
    g.arc(c, c, size * 0.17, 0, Math.PI * 2);
    g.lineWidth = size * 0.042;
    g.strokeStyle = '#ff9ef0';
    g.stroke();

    // Bright centre spark
    g.beginPath();
    g.arc(c, c, size * 0.075, 0, Math.PI * 2);
    g.fillStyle = '#ffffff';
    g.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Instanced marker for resonance cubes. */
export class ResonanceMarkers extends MarkerBase {
  constructor() {
    super(resonanceMarkerTexture(), { glow: 0xffb3f7, speed: 3.0, mix: 0.45 });
  }
}

/**
 * Marker texture for F2 drill cubes: bold amber-orange badge with a helical steel drill bit,
 * transparent at the corners so the cube's own colour remains visible.
 */
export function drillMarkerTexture(): THREE.Texture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  if (g) {
    const c = size / 2;
    // Outer metallic-amber disc
    g.beginPath();
    g.arc(c, c, size * 0.41, 0, Math.PI * 2);
    g.fillStyle = '#ffbe0b';
    g.fill();
    g.lineWidth = size * 0.055;
    g.strokeStyle = '#3a2200';
    g.stroke();

    // Horizontal drill bit silhouette (pointing right)
    const leftX = c - size * 0.25;
    const midX = c + size * 0.08;
    const tipX = c + size * 0.3;
    const halfH = size * 0.14;
    g.beginPath();
    g.moveTo(leftX, c - halfH);
    g.lineTo(midX, c - halfH);
    g.lineTo(tipX, c);
    g.lineTo(midX, c + halfH);
    g.lineTo(leftX, c + halfH);
    g.closePath();
    g.fillStyle = '#2b2d42';
    g.fill();
    g.lineWidth = size * 0.03;
    g.strokeStyle = '#ffffff';
    g.lineJoin = 'round';
    g.stroke();

    // Diagonal helical flutes across the bit
    g.strokeStyle = '#ffd166';
    g.lineWidth = size * 0.042;
    g.lineCap = 'round';
    for (const offset of [-0.14, -0.02, 0.1]) {
      g.beginPath();
      g.moveTo(c + size * (offset - 0.05), c - halfH * 0.65);
      g.lineTo(c + size * (offset + 0.05), c + halfH * 0.65);
      g.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Instanced marker for drill cubes. */
export class DrillMarkers extends MarkerBase {
  constructor() {
    super(drillMarkerTexture(), { glow: 0xffe066, speed: 3.4, mix: 0.45 });
  }
}

/** Seconds the drill needs from entry to exit; cubes vanish on the way. */
export const DRILL_TRAVEL_SECONDS = 0.55;
/** Seconds the drill needs to shrink away after it left the shape. */
export const DRILL_EXIT_SECONDS = 0.15;
/** Drill reaches full size after this many cells of run-up before the first tunnel cell. */
export const DRILL_LEAD_CELLS = 2.5;
/** Drill body diameter in cubes (>= 1.6 so it reads on a 412 px phone). */
export const DRILL_DIAMETER = 2.6;

/** Pure schedule: where the drill is along the path, 0 at run-up start, 1 at the end (eased constant speed). */
export function drillPathLength(start: Vec3, end: Vec3): number {
  return Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z) + 2 * DRILL_LEAD_CELLS;
}

/** Drill origin (shaft centre) starts this many cells behind `DRILL_LEAD_CELLS` before the first tunnel cell. */
export const DRILL_ORIGIN_BACK = 2.3;
/** Cone apex on the drill axis in geometry units (geometry is built for diameter 1.8). */
export const DRILL_APEX_Y = 2.7;
/** Cells the apex sits ahead of the drill origin once scaled to `DRILL_DIAMETER`. */
export const DRILL_TIP_AHEAD = (DRILL_APEX_Y * DRILL_DIAMETER) / 1.8;

/**
 * Seconds after the drill spawned at which its tip reaches `cell` (cell centre, projected on the tunnel axis).
 * Cells of the tunnel in order of travel get increasing delays from ~0 to `DRILL_TRAVEL_SECONDS`.
 */
export function drillCubeDelay(start: Vec3, end: Vec3, cell: Vec3): number {
  const len = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z);
  const total = drillPathLength(start, end);
  let along = 0;
  if (len > 0) {
    const dx = (end.x - start.x) / len;
    const dy = (end.y - start.y) / len;
    const dz = (end.z - start.z) / len;
    along = (cell.x - start.x) * dx + (cell.y - start.y) * dy + (cell.z - start.z) * dz;
  }
  // Origin runs from `-(LEAD + ORIGIN_BACK)` along the axis; the apex leads it by DRILL_TIP_AHEAD.
  const k = (along + DRILL_LEAD_CELLS + DRILL_ORIGIN_BACK - DRILL_TIP_AHEAD) / total;
  return Math.max(0, Math.min(1, k)) * DRILL_TRAVEL_SECONDS;
}

interface PendingCube {
  cell: Vec3;
  at: number;
}

interface ActiveDrill {
  root: THREE.Group;
  bit: THREE.Group;
  from: THREE.Vector3;
  to: THREE.Vector3;
  dir: THREE.Vector3;
  age: number;
  pending: PendingCube[];
}

const UP = new THREE.Vector3(0, 1, 0);
const OVERLAY_ORDER = 50;

/** Shared geometry and material of a body that runs through a tunnel, axis +Y with the tip ahead. */
interface BorerParts {
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  make: () => THREE.Group;
}

/** Eiszapfen: long six-sided ice spike with light and dark faces, same tip position as the drill. */
export function buildIcicleParts(): BorerParts {
  const length = 4.6;
  const cone = new THREE.ConeGeometry(1, length, 6, 1).toNonIndexed();
  cone.translate(0, DRILL_APEX_Y - length / 2, 0);
  const shades = [0xe8fbff, 0x9fe3ff, 0x5cc4f5].map((hex) => new THREE.Color(hex));
  const n = cone.getAttribute('position').count;
  const rgb = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const c = shades[Math.floor(i / 3) % shades.length]!;
    rgb.set([c.r, c.g, c.b], i * 3);
  }
  cone.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  const material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    opacity: 0.92,
  });
  const make = (): THREE.Group => {
    const g = new THREE.Group();
    g.scale.setScalar(DRILL_DIAMETER / 1.8);
    const m = new THREE.Mesh(cone, material);
    m.renderOrder = OVERLAY_ORDER;
    g.add(m);
    return g;
  };
  return { geometries: [cone], materials: [material], make };
}

/**
 * Stylised drill: steel cone tip, two helical flutes (orange), steel shaft and an amber collar.
 * Axis +Y, tip at +Y, centred on the origin. Few triangles (~1.4k), shared by all drills.
 */
function buildDrillParts(): BorerParts {
  const r = 0.9; // geometry built for diameter 1.8, `make` scales it up to DRILL_DIAMETER
  const tip = new THREE.ConeGeometry(r * 0.98, 1.1, 20);
  tip.translate(0, DRILL_APEX_Y - 0.55, 0);
  const core = new THREE.CylinderGeometry(r * 0.5, r * 0.5, 2.2, 14);
  core.translate(0, 0.5, 0);
  const shaft = new THREE.CylinderGeometry(r * 0.36, r * 0.36, 2.2, 12);
  shaft.translate(0, -1.7, 0);
  const collar = new THREE.CylinderGeometry(r * 0.8, r * 0.8, 0.35, 16);
  collar.translate(0, -0.5, 0);

  class Helix extends THREE.Curve<THREE.Vector3> {
    constructor(private readonly phase: number) {
      super();
    }
    getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
      const a = this.phase + t * Math.PI * 2 * 2.5;
      return target.set(Math.cos(a) * r * 0.72, -0.45 + t * 2.2, Math.sin(a) * r * 0.72);
    }
  }
  const flute1 = new THREE.TubeGeometry(new Helix(0), 40, r * 0.2, 6, false);
  const flute2 = new THREE.TubeGeometry(new Helix(Math.PI), 40, r * 0.2, 6, false);

  // One geometry with vertex colors and one material: the whole drill is a single draw call.
  // Part order = draw order (depth test is off, later parts paint over earlier ones).
  const parts: [THREE.BufferGeometry, number][] = [
    [core, 0x7d8794],
    [flute1, 0xff8a00],
    [flute2, 0xff8a00],
    [tip, 0xdfe6ee],
    [shaft, 0x7d8794],
    [collar, 0xffd23f],
  ];
  const col = new THREE.Color();
  const colored = parts.map(([g, hex]) => {
    const geo = g.index ? g.toNonIndexed() : g;
    col.setHex(hex);
    const n = geo.getAttribute('position').count;
    const rgb = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) rgb.set([col.r, col.g, col.b], i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    geo.deleteAttribute('uv');
    geo.deleteAttribute('normal');
    return geo;
  });
  const merged = mergeGeometries(colored)!;
  const material = new THREE.MeshBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false, transparent: true });

  const make = (): THREE.Group => {
    const g = new THREE.Group();
    g.scale.setScalar(DRILL_DIAMETER / 1.8);
    const m = new THREE.Mesh(merged, material);
    m.renderOrder = OVERLAY_ORDER;
    g.add(m);
    return g;
  };
  return { geometries: [merged, ...parts.map(([g]) => g), ...colored], materials: [material], make };
}

/**
 * F2 drill animation in pivot local space: a big spinning drill runs through the tunnel from start to end.
 * Cubes of the tunnel are removed from the display when the tip reaches them (`update` returns them).
 */
export class DrillEffects {
  readonly object = new THREE.Group();
  private readonly active: ActiveDrill[] = [];

  /** `spin`: turns of the body around its axis in rad/s. `flatDir`: flight direction of a tunnel of one cell. */
  constructor(
    private readonly parts: BorerParts = buildDrillParts(),
    private readonly spin = 40,
    private readonly flatDir: Vec3 = { x: 1, y: 0, z: 0 },
  ) {}

  /** Spawns a drill through the tunnel; `removed` cells get their display removal scheduled along the path. */
  spawn(start: Vec3, end: Vec3, size: Vec3, removed: readonly Vec3[] = []): void {
    const off = (v: Vec3) => new THREE.Vector3(v.x + 0.5 - size.x / 2, v.y + 0.5 - size.y / 2, v.z + 0.5 - size.z / 2);
    const a = off(start);
    const b = off(end);
    const dir = b.clone().sub(a);
    if (dir.lengthSq() < 1e-6) dir.set(this.flatDir.x, this.flatDir.y, this.flatDir.z);
    dir.normalize();
    const from = a.clone().addScaledVector(dir, -DRILL_LEAD_CELLS - DRILL_ORIGIN_BACK);
    const to = b.clone().addScaledVector(dir, DRILL_LEAD_CELLS - DRILL_ORIGIN_BACK);

    const root = new THREE.Group();
    root.quaternion.setFromUnitVectors(UP, dir);
    root.position.copy(from);
    const bit = this.parts.make();
    root.add(bit);
    this.object.add(root);
    const pending = removed.map((cell) => ({ cell, at: drillCubeDelay(start, end, cell) }));
    this.active.push({ root, bit, from, to, dir, age: 0, pending });
  }

  /** Advances the animation; returns cells whose removal time has come. */
  update(dt: number, viewDir?: THREE.Vector3): Vec3[] {
    const due: Vec3[] = [];
    for (let i = this.active.length - 1; i >= 0; i--) {
      const d = this.active[i]!;
      d.age += dt;
      const k = Math.min(1, d.age / DRILL_TRAVEL_SECONDS);
      d.root.position.lerpVectors(d.from, d.to, k);
      if (viewDir) this.aim(d, viewDir);
      d.bit.rotation.y += dt * this.spin;
      d.pending = d.pending.filter((p) => {
        if (p.at <= d.age) {
          due.push(p.cell);
          return false;
        }
        return true;
      });
      if (d.age >= DRILL_TRAVEL_SECONDS) {
        const s = Math.max(0, 1 - (d.age - DRILL_TRAVEL_SECONDS) / DRILL_EXIT_SECONDS);
        d.root.scale.setScalar(s);
        if (s <= 0) {
          for (const p of d.pending) due.push(p.cell);
          this.object.remove(d.root);
          this.active.splice(i, 1);
        }
      } else {
        d.root.scale.setScalar(Math.min(1, 0.4 + d.age / 0.08));
      }
    }
    return due;
  }

  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();

  /** Tilts the drill away from the camera axis so a tunnel along the view line still shows its side (up to 60 deg). */
  private aim(d: ActiveDrill, viewDir: THREE.Vector3): void {
    const along = Math.abs(d.dir.dot(viewDir));
    const side = this.tmpA.crossVectors(d.dir, viewDir);
    if (side.lengthSq() < 1e-4) side.set(0, 1, 0).cross(d.dir);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    side.normalize();
    const phi = (Math.PI / 3) * along * along;
    const axis = this.tmpB.copy(d.dir).multiplyScalar(Math.cos(phi)).addScaledVector(side, Math.sin(phi));
    d.root.quaternion.setFromUnitVectors(UP, axis.normalize());
  }

  /** Drops running drills; their pending cubes are not removed here (callers rebuild from state). */
  clear(): void {
    for (const d of this.active) this.object.remove(d.root);
    this.active.length = 0;
  }

  dispose(): void {
    this.clear();
    for (const g of this.parts.geometries) g.dispose();
    for (const m of this.parts.materials) m.dispose();
  }
}

/** Frost-Bruch ring: sweeps inwards with the shattering (outside to inside), then flashes outwards. */
const SHOCK_IN_SHARE = 0.8;
const SHOCK_OUT_SECONDS = 0.35;

/**
 * Shockwave of the Frost-Bruch: one camera-facing additive ring mesh (one draw call). Contracts from
 * `radius` to the centre while the cubes shatter, then a short outward flash.
 */
export class Shockwave {
  readonly object: THREE.Mesh;
  private readonly material = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: false,
    side: THREE.DoubleSide,
  });
  private age = Infinity;
  private seconds = 1;
  private radius = 1;

  constructor() {
    this.object = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64), this.material);
    this.object.renderOrder = 11;
    this.object.visible = false;
  }

  /** Starts the ring at `radius` (world units) in `hex`; it contracts for `seconds` of shattering. */
  spawn(hex: number, radius: number, seconds: number): void {
    this.material.color.setHex(hex);
    this.radius = radius;
    this.seconds = Math.max(0.1, seconds);
    this.age = 0;
    this.object.visible = true;
  }

  /** Whether the ring is showing (proof hook). */
  get active(): boolean {
    return this.age < this.seconds + SHOCK_OUT_SECONDS;
  }

  /** Advances the ring and turns it to the camera. */
  update(dt: number, camera: THREE.Camera): void {
    if (!this.object.visible) return;
    this.age += dt;
    const total = this.seconds + SHOCK_OUT_SECONDS;
    if (this.age >= total) {
      this.object.visible = false;
      this.material.opacity = 0;
      return;
    }
    const inEnd = this.seconds * SHOCK_IN_SHARE;
    let scale: number;
    let opacity: number;
    if (this.age < inEnd) {
      const k = this.age / inEnd;
      scale = this.radius * (1 - 0.92 * k * k);
      opacity = 0.55 + 0.35 * k;
    } else {
      const k = Math.min(1, (this.age - inEnd) / (total - inEnd));
      scale = this.radius * 0.08 + this.radius * 1.1 * (1 - (1 - k) ** 3);
      opacity = 0.9 * (1 - k);
    }
    this.object.scale.setScalar(Math.max(0.01, scale));
    this.material.opacity = opacity;
    this.object.quaternion.copy(camera.quaternion);
  }

  clear(): void {
    this.age = Infinity;
    this.object.visible = false;
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.material.dispose();
  }
}

/** Flutwelle: seconds the water rises, and until it has drained away. */
const WATER_RISE_SECONDS = 0.35;
const WATER_TOTAL_SECONDS = 1.1;

/** Flutwelle in pivot local space: a translucent water disc rises over the lowest layers and fades. Hidden when idle. */
export class FloodWater {
  readonly object: THREE.Mesh;
  /** Cylinder groups: wall, surface, floor. */
  private readonly materials = [0x1f86e0, 0x8fdcff, 0x1f86e0].map(
    (color) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false }),
  );
  private age = Infinity;
  private height = 1;
  private floor = 0;

  constructor() {
    this.object = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.06, 1, 48), this.materials);
    this.object.renderOrder = 12;
    this.object.visible = false;
    this.object.raycast = () => {};
  }

  /** Floods `layers` layers from grid layer `bottom` of a shape of `size`. */
  spawn(bottom: number, layers: number, size: Vec3): void {
    this.floor = bottom - size.y / 2;
    this.height = layers + 0.3;
    const radius = Math.hypot(size.x, size.z) / 2 + 0.5;
    this.object.scale.set(radius, 0.01, radius);
    this.age = 0;
    this.object.visible = true;
  }

  update(dt: number): void {
    if (!this.object.visible) return;
    this.age += dt;
    if (this.age >= WATER_TOTAL_SECONDS) {
      this.clear();
      return;
    }
    const rise = Math.min(1, this.age / WATER_RISE_SECONDS);
    const drain = Math.max(0, (this.age - WATER_RISE_SECONDS) / (WATER_TOTAL_SECONDS - WATER_RISE_SECONDS));
    const h = Math.max(0.01, this.height * (1 - (1 - rise) ** 2) * (1 - drain * drain));
    this.object.scale.y = h;
    this.object.position.y = this.floor + h / 2;
    this.setOpacity(0.6 * (1 - drain));
  }

  clear(): void {
    this.age = Infinity;
    this.object.visible = false;
    this.setOpacity(0);
  }

  private setOpacity(opacity: number): void {
    for (const m of this.materials) m.opacity = opacity;
  }

  dispose(): void {
    this.object.geometry.dispose();
    for (const m of this.materials) m.dispose();
  }
}

/** Duration of the Laser-Schnitt beam flash in seconds. */
const LASER_BEAM_SECONDS = 0.35;

/**
 * Laser-Schnitt beam in pivot local space: one merged double-cylinder mesh (bright white core + cyan glow halo)
 * with additive blending — a single draw call while active, hidden when idle.
 */
export class LaserBeam {
  readonly object: THREE.Mesh;
  private readonly material = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
  private age = Infinity;
  private length = 1;
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();

  constructor() {
    const core = new THREE.CylinderGeometry(0.32, 0.32, 1, 12, 1, true);
    const halo = new THREE.CylinderGeometry(1.05, 1.05, 1, 14, 1, true);
    const col = new THREE.Color();
    const parts: [THREE.BufferGeometry, number][] = [
      [halo, 0x38d9ff],
      [core, 0xffffff],
    ];
    const colored = parts.map(([g, hex]) => {
      const geo = g.index ? g.toNonIndexed() : g;
      col.setHex(hex);
      const n = geo.getAttribute('position').count;
      const rgb = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) rgb.set([col.r, col.g, col.b], i * 3);
      geo.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
      geo.deleteAttribute('uv');
      geo.deleteAttribute('normal');
      g.dispose();
      return geo;
    });
    const merged = mergeGeometries(colored)!;
    for (const g of colored) g.dispose();
    this.object = new THREE.Mesh(merged, this.material);
    this.object.renderOrder = 12;
    this.object.visible = false;
    this.object.raycast = () => {};
  }

  /** Shows the beam between `start` and `end` (grid coordinates) in pivot local space. */
  spawn(start: Vec3, end: Vec3, size: Vec3): void {
    this.tmpA.set(start.x - size.x / 2, start.y - size.y / 2, start.z - size.z / 2);
    this.tmpB.set(end.x - size.x / 2, end.y - size.y / 2, end.z - size.z / 2);
    this.tmpDir.subVectors(this.tmpB, this.tmpA);
    this.length = Math.max(0.1, this.tmpDir.length());
    this.tmpDir.divideScalar(this.length);
    this.object.position.addVectors(this.tmpA, this.tmpB).multiplyScalar(0.5);
    this.object.quaternion.setFromUnitVectors(UP, this.tmpDir);
    this.object.scale.set(1, this.length, 1);
    this.age = 0;
    this.material.opacity = 0.95;
    this.object.visible = true;
  }

  get active(): boolean {
    return this.age < LASER_BEAM_SECONDS;
  }

  update(dt: number): void {
    if (!this.object.visible) return;
    this.age += dt;
    if (this.age >= LASER_BEAM_SECONDS) {
      this.object.visible = false;
      this.material.opacity = 0;
      return;
    }
    const k = this.age / LASER_BEAM_SECONDS;
    const width = k < 0.2 ? 1.15 : Math.max(0.12, 1.15 * (1 - (k - 0.2) / 0.8));
    this.object.scale.set(width, this.length, width);
    this.material.opacity = 0.95 * (1 - k * k);
  }

  clear(): void {
    this.age = Infinity;
    this.object.visible = false;
  }

  dispose(): void {
    this.object.geometry.dispose();
    this.material.dispose();
  }
}
