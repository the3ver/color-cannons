import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { CAMERA_ELEVATION, cameraDistance } from '../core/camera';
import type { GameState, Projectile } from '../core/game';
import { shapeAngle, TICK_HZ } from '../core/game';
import type { ItemId } from '../core/items';
import { paletteHex } from '../core/palette';
import { themeWorldId } from '../levels/worlds';
import type { CellMarkId, ColorId, Vec3, Voxel } from '../core/types';
import { createHitParticles, type HitParticles } from '../fx/particles';
import { initialPixelRatio, nextPixelRatio, pixelRatioCap, type PixelRatioState } from './pixel-ratio';
import { CubeInstances, infectedHex, LOCK_STONE_HEX, POLLEN_TINT, SANDSTORM_CUBE_HEX, type StageOverlays } from './cube-instances';
import { CUBE_BEVEL_RADIUS, CUBE_EDGE } from './cube-metrics';
import { SEAM_COLOR, SeamInstances } from './cube-seams';
import { attachCubeSymbolAttribute, createCubeSymbolMaterial, CUBE_SYMBOL_MIN_PX, cubeScreenPx } from './cube-symbols';
import { cameraFrame, SHAPE_SHIFT_UP, type StageRect } from './framing';
import { screenToWorld, worldToScreen } from './screen-space';
import { buildIcicleParts, DrillEffects, FloodWater, LaserBeam, Shockwave } from './fun-fx';
import { markerWorldSize, setMarkerViewport } from './marker-base';
import { MARK_FX, MARK_IDS, type MarkerFx, type MarkerMeshes } from './mark-fx';
import { Flashes, RocketMeshes } from './rocket-fx';
import {
  AntennaMarkers,
  ClamOverlay,
  IceOverlay,
  LOCK_STONE_LOOK,
  LockStoneOverlay,
  LockSymbolMarkers,
  ShieldOverlay,
  TwoStageOverlay,
} from './stage-fx';

/** Start point (world) of item projectiles per item slot. */
export type ItemOrigins = Partial<Record<ItemId, Vec3>>;

const MAX_PROJECTILES = 128;

const SHOT_ARC = 1.2;
/** Rockets climb a little higher than shots. */
const ROCKET_ARC = 2.2;
const SHAKE_SECONDS = 0.35;
const SHAKE_AMPLITUDE = 0.22;
const FIZZLE_COLOR = 0xd8d2e8;
const FIRE_COLORS = [0xff9f1c, 0xffd60a, 0xff4d6d] as const;
const FALLBACK_ORIGIN: Vec3 = { x: 0, y: -5, z: 5 };
/** Thrown decay item in flight. */
const DECAY_COLOR = 0x5a8a2a;
/** Crumbs of decayed cubes come from their own small pool, so a big decay never costs more instances. */
export const CRUMB_CAPACITY = 96;
const X_AXIS = new THREE.Vector3(1, 0, 0);
/**
 * Height of the shadow-catching ground: just below the lowest point of the shape's bounding box when
 * tilted around X (depth extent uses the horizontal diagonal, so any carousel angle fits).
 */
export function groundY(size: Vec3, tilt: number): number {
  return -0.5 * (size.y * Math.cos(tilt) + Math.hypot(size.x, size.z) * Math.abs(Math.sin(tilt))) - 0.02;
}

/** Applies the shape's Euler XYZ rotation (carousel Y, then horizontal tilt X) in place. */
export function applyShapeRotation(v: THREE.Vector3, angle: number, tilt = 0): THREE.Vector3 {
  v.applyAxisAngle(THREE.Object3D.DEFAULT_UP, angle);
  if (tilt !== 0) v.applyAxisAngle(X_AXIS, tilt);
  return v;
}
export { CUBE_BEVEL_RADIUS, CUBE_EDGE } from './cube-metrics';
/** From this many cubes on, rounded edges use one segment (108 triangles per cube instead of 300). */
export const LOW_DETAIL_CUBES = 1000;
/** Most cells the mechanic pulse brightens at once (matches the ring cap in the app). */
const PULSE_GLOW_CAP = 24;

/** Layer seen only by the sun's shadow camera: holds the cheap shadow stand-in for the cubes. */
export const SHADOW_LAYER = 1;

/** Rounded-edge segments for a shape: small shapes get smoother edges, large ones fewer triangles. */
export function cubeSegments(cubes: number): number {
  return cubes >= LOW_DETAIL_CUBES ? 1 : 2;
}

/** Most debris bursts one rocket explosion spawns; rockets-only fires every 0.25 s and a blast removes up to 33 cubes. */
export const MAX_EXPLOSION_BURSTS = 12;

/** Up to `max` removed cubes, spread evenly over the list, with at least one cube per colour (while colours fit). */
export function burstSample<T extends { color: number }>(removed: readonly T[], max = MAX_EXPLOSION_BURSTS): readonly T[] {
  const n = removed.length;
  if (n <= max) return removed;
  const picked = new Set<number>();
  const seen = new Set<number>();
  for (let i = 0; i < n && picked.size < max; i++) {
    if (seen.has(removed[i]!.color)) continue;
    seen.add(removed[i]!.color);
    picked.add(i);
  }
  for (let k = 0; k < max && picked.size < max; k++) picked.add(Math.floor((k * n) / max));
  return [...picked].sort((a, b) => a - b).map((i) => removed[i]!);
}

/** Share of a projectile's flight done at (fractional) tick t, clamped to 0..1. */
export function flightProgress(p: Projectile, t: number): number {
  return Math.min(1, Math.max(0, (t - p.firedTick) / (p.hitTick - p.firedTick)));
}

/** Point on the flight path from `from` to `to` at progress k, lifted by a sine arc. Writes into `out`. */
export function flightPoint(from: Vec3, to: Vec3, k: number, arc: number, out: THREE.Vector3): THREE.Vector3 {
  return out.set(from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k + Math.sin(Math.PI * k) * arc, from.z + (to.z - from.z) * k);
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
  private cubeGeometry: RoundedBoxGeometry | null = null;
  private readonly cubeSymbols = createCubeSymbolMaterial();
  private colorSymbolsEnabled = true;
  private cubes: THREE.InstancedMesh | null = null;
  /** Plain boxes (12 triangles) with the cubes' instance matrices, drawn only into the shadow map. */
  private readonly pulseGlowGeometry = new THREE.BoxGeometry(1.04, 1.04, 1.04);
  private readonly shadowGeometry = new THREE.BoxGeometry(CUBE_EDGE, CUBE_EDGE, CUBE_EDGE);
  private readonly shadowMaterial = new THREE.MeshBasicMaterial();
  private shadowCubes: THREE.InstancedMesh | null = null;
  /** Thin neutral rods plugging the 4-way rounded-bevel channels where 4 occupied cubes meet. */
  private readonly seamGeometry = new THREE.BoxGeometry(1, 1, 1);
  private readonly seamMaterial = new THREE.MeshStandardMaterial({ color: SEAM_COLOR, roughness: 0.72, metalness: 0 });
  private seamMesh: THREE.InstancedMesh | null = null;
  /** Active proof inspection override (fixed angle/tilt, uniform cubes, high-contrast background). */
  private seamInspect: { angle: number; tilt: number; core: THREE.Mesh | null } | null = null;
  /** Marker look per cell-mark kind and the meshes of the current level. */
  private readonly markerFx = Object.fromEntries(MARK_IDS.map((id) => [id, MARK_FX[id]()])) as Record<CellMarkId, MarkerFx>;
  private markerMeshes: MarkerMeshes = {};
  private readonly twoStageFx = new TwoStageOverlay();
  private readonly iceFx = new IceOverlay();
  private readonly lockStoneFx = new LockStoneOverlay();
  private readonly clamFx = new ClamOverlay();
  private readonly shieldFx = new ShieldOverlay();
  private readonly antennaFx = new AntennaMarkers();
  private readonly lockSymbolFx = new LockSymbolMarkers();
  private stageOverlays: StageOverlays = {};
  private readonly rockets = new RocketMeshes();
  private readonly flashes = new Flashes();
  private readonly drills = new DrillEffects();
  private readonly icicles = new DrillEffects(buildIcicleParts(), 0, { x: 0, y: -1, z: 0 });
  private readonly water = new FloodWater();
  private readonly laserBeam = new LaserBeam();
  private readonly shockwave = new Shockwave();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpView = new THREE.Vector3();
  /** Highlight around the cube under the aiming crosshair. */
  private readonly aimBox = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1.12, 1.12, 1.12)),
    new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true }),
  );
  private readonly aimFill = new THREE.Mesh(
    new THREE.BoxGeometry(1.08, 1.08, 1.08),
    new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.45, depthTest: false }),
  );
  private readonly raycaster = new THREE.Raycaster();
  private shake = 0;
  private readonly cameraHome = new THREE.Vector3();
  private readonly tmpFrom = new THREE.Vector3();
  private readonly tmpTo = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly projectiles: THREE.InstancedMesh;
  private readonly ground: THREE.Mesh;
  /** Tilt the ground height was last computed for. */
  private groundTilt = 0;
  private readonly sun = new THREE.DirectionalLight(0xffffff, 2.2);
  readonly particles: HitParticles;
  /** Crumbs of decayed cubes. */
  private readonly crumbs: HitParticles;
  private state: GameState | null = null;
  /** Hex per ColorId in the current level's world theme. */
  private worldId: number | undefined;
  private palette: readonly number[] = paletteHex();
  private instances: CubeInstances | null = null;
  /** Bright overlay boxes over the cells of the running mechanic pulse (one draw call, `setPulseGlow`). */
  private pulseGlow: THREE.InstancedMesh | null = null;
  private readonly pulseGlowMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: false,
  });
  /** Milliseconds the last render() spent updating the cube instances, 0 if unchanged (`?perf=1`). */
  lastShapeMs = 0;
  private width = 1;
  private height = 1;
  /** Free area for the shape in tablet layouts (see cameraFrame); undefined on phones. */
  private stage: StageRect | undefined;
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();
  contextLost = false;
  private maxPixelRatio = pixelRatioCap(window.devicePixelRatio);
  private pixelRatio: PixelRatioState = initialPixelRatio(this.maxPixelRatio);

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(this.pixelRatio.ratio);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.setClearColor(0x000000, 0);

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xd8c8ff, 1.6));
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.radius = 6;
    this.sun.shadow.bias = -0.0015;
    this.sun.shadow.camera.layers.enable(SHADOW_LAYER);
    this.scene.add(this.sun, this.sun.target);
    this.pivot.rotation.order = 'XYZ';
    this.scene.add(this.pivot);
    this.aimBox.renderOrder = this.aimFill.renderOrder = 10;
    this.aimBox.visible = this.aimFill.visible = false;
    this.pivot.add(this.aimFill, this.aimBox, this.drills.object, this.icicles.object, this.water.object, this.laserBeam.object);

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
    this.crumbs = createHitParticles(CRUMB_CAPACITY);
    this.scene.add(this.particles.object, this.crumbs.object, this.rockets.group, this.flashes.group, this.shockwave.object);

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault(); // allow restore
      this.contextLost = true;
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.instances?.invalidate();
    });
  }

  setState(state: GameState): void {
    this.state = state;
    this.worldId = themeWorldId(state.level.id);
    this.palette = paletteHex(this.worldId);
    const { size } = state.level;
    const d = cameraDistance(size);
    this.camera.position.set(0, d * Math.sin(CAMERA_ELEVATION), d * Math.cos(CAMERA_ELEVATION));
    this.camera.lookAt(0, 0, 0);
    this.cameraHome.copy(this.camera.position);
    this.shake = 0;
    const r = 0.5 * Math.hypot(size.x, size.y, size.z);
    this.groundTilt = state.tilt;
    this.ground.position.y = groundY(size, state.tilt);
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
    if (this.shadowCubes) {
      this.pivot.remove(this.shadowCubes);
      this.shadowCubes.dispose();
    }
    if (this.seamMesh) {
      this.pivot.remove(this.seamMesh);
      this.seamMesh.dispose();
    }
    this.cubeGeometry?.dispose();
    const capacity = Math.max(1, state.level.voxels.length);
    this.cubeGeometry = new RoundedBoxGeometry(CUBE_EDGE, CUBE_EDGE, CUBE_EDGE, cubeSegments(state.level.voxels.length), CUBE_BEVEL_RADIUS);
    attachCubeSymbolAttribute(this.cubeGeometry, capacity);
    this.cubes = new THREE.InstancedMesh(this.cubeGeometry, this.cubeSymbols.material, capacity);
    this.cubes.castShadow = false;
    this.cubes.receiveShadow = true;
    this.cubes.position.set(-size.x / 2, -size.y / 2, -size.z / 2);
    this.pivot.add(this.cubes);
    this.shadowCubes = new THREE.InstancedMesh(this.shadowGeometry, this.shadowMaterial, 0);
    this.shadowCubes.instanceMatrix = this.cubes.instanceMatrix;
    this.shadowCubes.count = this.cubes.count;
    this.shadowCubes.castShadow = true;
    this.shadowCubes.layers.set(SHADOW_LAYER);
    this.shadowCubes.position.copy(this.cubes.position);
    this.pivot.add(this.shadowCubes);
    this.seamMesh = SeamInstances.createMesh(state.grid, this.seamGeometry, this.seamMaterial);
    this.seamMesh.position.copy(this.cubes.position);
    this.pivot.add(this.seamMesh);
    if (this.pulseGlow) {
      this.pivot.remove(this.pulseGlow);
      this.pulseGlow.dispose();
    }
    this.pulseGlow = new THREE.InstancedMesh(this.pulseGlowGeometry, this.pulseGlowMaterial, PULSE_GLOW_CAP);
    this.pulseGlow.count = 0;
    this.pulseGlow.frustumCulled = false;
    this.pulseGlow.renderOrder = 10;
    this.pulseGlow.raycast = () => {};
    this.pulseGlow.layers.set(0);
    this.pulseGlow.position.copy(this.cubes.position);
    this.pivot.add(this.pulseGlow);
    for (const id of MARK_IDS) {
      const old = this.markerMeshes[id];
      if (old) {
        this.pivot.remove(old);
        old.dispose();
      }
      const size = state.marks[id].size;
      const mesh = size > 0 ? this.markerFx[id].create(size) : null;
      if (mesh) {
        mesh.position.copy(this.cubes.position);
        this.pivot.add(mesh);
      }
      this.markerMeshes[id] = mesh;
    }
    for (const old of Object.values(this.stageOverlays)) {
      if (old) {
        this.pivot.remove(old);
        old.dispose();
      }
    }
    const twoStageMesh = state.innerColors.size > 0 ? this.twoStageFx.create(state.innerColors.size) : null;
    if (twoStageMesh) {
      twoStageMesh.position.copy(this.cubes.position);
      this.pivot.add(twoStageMesh);
    }
    const iceMesh = state.iceCells.size > 0 ? this.iceFx.create(state.iceCells.size) : null;
    if (iceMesh) {
      iceMesh.position.copy(this.cubes.position);
      this.pivot.add(iceMesh);
    }
    const lockStoneMesh = state.lockStones.size > 0 ? this.lockStoneFx.create(state.lockStones.size) : null;
    if (lockStoneMesh) {
      lockStoneMesh.position.copy(this.cubes.position);
      this.pivot.add(lockStoneMesh);
    }
    const lockSymbolMesh = state.lockStones.size > 0 ? this.lockSymbolFx.create(state.lockStones.size) : null;
    if (lockSymbolMesh) {
      lockSymbolMesh.position.copy(this.cubes.position);
      this.pivot.add(lockSymbolMesh);
    }
    const clamMesh = state.clamCells.size > 0 ? this.clamFx.create(state.clamCells.size) : null;
    if (clamMesh) {
      clamMesh.position.copy(this.cubes.position);
      this.pivot.add(clamMesh);
    }
    const shields = state.shieldGenerators.size;
    const shieldMesh = shields > 0 ? this.shieldFx.create(shields) : null;
    const antennaMesh = shields > 0 ? this.antennaFx.create(shields) : null;
    for (const mesh of [shieldMesh, antennaMesh]) {
      if (!mesh) continue;
      mesh.position.copy(this.cubes.position);
      this.pivot.add(mesh);
    }
    this.stageOverlays = {
      twoStage: twoStageMesh,
      ice: iceMesh,
      lockStone: lockStoneMesh,
      lockSymbol: lockSymbolMesh,
      clam: clamMesh,
      shield: shieldMesh,
      antenna: antennaMesh,
    };
    this.flashes.clear();
    this.shockwave.clear();
    this.drills.clear();
    this.icicles.clear();
    this.water.clear();
    this.laserBeam.clear();
    this.particles.clear();
    this.crumbs.clear();
    this.setAim(null);
    this.pivot.rotation.set(state.tilt, state.angle, 0);
    this.instances = new CubeInstances(state, this.cubes, this.shadowCubes, this.markerMeshes, this.stageOverlays, this.seamMesh);
    // A new level starts at full resolution; the adaptive ratio is not carried over.
    this.pixelRatio = initialPixelRatio(this.maxPixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio.ratio);
    this.resize(this.width, this.height, this.stage);
  }

  /** Cubes at these cells left the grid (hit or explosion); instances follow on the next render. */
  cubesRemoved(cells: readonly Vec3[]): void {
    this.instances?.removed(cells);
  }

  /** Canvas size in CSS px; `stage` centres and fits the shape in that area (tablet layouts). */
  resize(width: number, height: number, stage?: StageRect): void {
    // The device pixel ratio can change at runtime (zoom, other screen): start over from the new cap.
    const cap = pixelRatioCap(window.devicePixelRatio);
    if (cap !== this.maxPixelRatio) {
      this.maxPixelRatio = cap;
      this.pixelRatio = initialPixelRatio(cap);
      this.renderer.setPixelRatio(this.pixelRatio.ratio);
    }
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.stage = stage;
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    let offsetX = 0;
    let offsetY = this.height * SHAPE_SHIFT_UP;
    if (this.state) {
      const { size } = this.state.level;
      const frame = cameraFrame(0.5 * Math.hypot(size.x, size.y, size.z), cameraDistance(size), this.width, this.height, stage);
      this.camera.fov = frame.fov;
      offsetX = frame.offsetX;
      offsetY = frame.offsetY;
    }
    this.camera.setViewOffset(this.width, this.height, offsetX, offsetY, this.width, this.height);
    this.camera.updateProjectionMatrix();
    setMarkerViewport(this.height);
    this.syncCubeSymbolVisibility();
  }

  /**
   * Proof helper: inspect seam sealing from an exact angle with uniform cube colours, a
   * high-contrast clear colour, and an unlit core box occupying the buried inner cells (so any
   * seam or 4-way corner leak reveals the core colour even when the back wall would occlude the
   * background). Pass `null` to restore normal rendering.
   */
  setSeamInspect(opts: { cubeHex: number; bgHex: number; angle: number; tilt: number; hidePlugs?: boolean } | null): void {
    if (!opts) {
      if (this.seamInspect?.core) {
        this.pivot.remove(this.seamInspect.core);
        this.seamInspect.core.geometry.dispose();
        (this.seamInspect.core.material as THREE.Material).dispose();
      }
      this.seamInspect = null;
      this.renderer.setClearColor(0x000000, 0);
      this.ground.visible = true;
      if (this.seamMesh) this.seamMesh.visible = true;
      this.syncCubeSymbolVisibility();
      this.instances?.invalidate();
      return;
    }
    let core = this.seamInspect?.core ?? null;
    if (!core && this.state) {
      const { x, y, z } = this.state.level.size;
      if (x > 2 && y > 2 && z > 2) {
        core = new THREE.Mesh(new THREE.BoxGeometry(x - 2, y - 2, z - 2), new THREE.MeshBasicMaterial({ color: opts.bgHex }));
        this.pivot.add(core);
      }
    }
    this.seamInspect = { angle: opts.angle, tilt: opts.tilt, core };
    this.renderer.setClearColor(opts.bgHex, 1);
    this.ground.visible = false;
    this.cubeSymbols.setVisible(false);
    if (this.seamMesh) this.seamMesh.visible = !opts.hidePlugs;
    this.instances?.update();
    if (this.cubes) {
      this.tmpColor.setHex(opts.cubeHex);
      for (let i = 0; i < this.cubes.count; i++) this.cubes.setColorAt(i, this.tmpColor);
      if (this.cubes.instanceColor) {
        this.cubes.instanceColor.clearUpdateRanges();
        this.cubes.instanceColor.needsUpdate = true;
      }
    }
    this.pivot.rotation.set(opts.tilt, opts.angle, 0);
    this.renderer.render(this.scene, this.camera);
  }

  /** Toggle color symbols on cubes (takes effect on the next render). */
  setColorSymbols(enabled: boolean): void {
    this.colorSymbolsEnabled = enabled;
    this.syncCubeSymbolVisibility();
  }

  /** Projected edge length (CSS px) of a cube at the shape centre. */
  cubeEdgePx(): number {
    return this.state ? cubeScreenPx(this.camera, this.height, CUBE_EDGE) : 0;
  }

  private syncCubeSymbolVisibility(): void {
    this.cubeSymbols.setVisible(this.colorSymbolsEnabled && this.cubeEdgePx() >= CUBE_SYMBOL_MIN_PX);
  }

  /** Proof hook: current cube color-symbol state, projected cube edge (CSS px), and active symbol count. */
  cubeSymbolStatus(): { enabled: boolean; active: boolean; cubePx: number; minPx: number; withSymbol: number; total: number } {
    const cubePx = this.cubeEdgePx();
    const active = this.colorSymbolsEnabled && cubePx >= CUBE_SYMBOL_MIN_PX;
    const total = this.cubes?.count ?? 0;
    const withSymbol = active ? (this.instances?.symbolCount() ?? 0) : 0;
    return {
      enabled: this.colorSymbolsEnabled,
      active,
      cubePx: Math.round(cubePx * 10) / 10,
      minPx: CUBE_SYMBOL_MIN_PX,
      withSymbol,
      total,
    };
  }

  /** World point for a screen position (CSS px), on the plane between camera and shape. */
  screenToWorld(px: number, py: number): Vec3 {
    return screenToWorld(this.camera, this.width, this.height, px, py);
  }

  /** Screen position (CSS px) of a world point; inverse of screenToWorld. */
  worldToScreen(v: Vec3): { x: number; y: number } {
    return worldToScreen(this.camera, this.width, this.height, v);
  }

  /**
   * Proof hook: projected 2D screen bounding box (CSS px) of all remaining surface cubes at the
   * given rotation and tilt (defaults to current state). Null when no cubes remain.
   */
  shapeScreenBox(angle?: number, tilt?: number): { left: number; top: number; right: number; bottom: number } | null {
    const state = this.state;
    if (!state || state.grid.count === 0) return null;
    const a = angle ?? state.angle;
    const t = tilt ?? state.tilt;
    const { size } = state.level;
    const hx = size.x / 2;
    const hy = size.y / 2;
    const hz = size.z / 2;
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    const corner = this.tmpVec;
    state.grid.forEachSurfaceCell(null, (_i, x, y, z) => {
      for (let dx = 0; dx <= 1; dx++) {
        for (let dy = 0; dy <= 1; dy++) {
          for (let dz = 0; dz <= 1; dz++) {
            corner.set(x + dx - hx, y + dy - hy, z + dz - hz);
            applyShapeRotation(corner, a, t);
            const s = this.worldToScreen(corner);
            if (s.x < left) left = s.x;
            if (s.x > right) right = s.x;
            if (s.y < top) top = s.y;
            if (s.y > bottom) bottom = s.y;
          }
        }
      }
    });
    return left <= right ? { left, top, right, bottom } : null;
  }

  /** World position of a cube centre at the given shape rotation and tilt. */
  cubeWorld(v: Vec3, angle: number, out: THREE.Vector3, tilt = 0): THREE.Vector3 {
    if (!this.state) return out.set(0, 0, 0);
    const { size } = this.state.level;
    out.set(v.x + 0.5 - size.x / 2, v.y + 0.5 - size.y / 2, v.z + 0.5 - size.z / 2);
    return applyShapeRotation(out, angle, tilt);
  }

  /**
   * Cube under a screen position (CSS px) at the current shape rotation, by raycast on the cube
   * instances; null beside the shape. Cell from the hit instance's translation (x+0.5, y+0.5, z+0.5).
   */
  pickCube(px: number, py: number): Vec3 | null {
    const cubes = this.cubes;
    if (!this.state || !cubes || cubes.count === 0) return null;
    this.instances?.update();
    this.pivot.rotation.set(this.state.tilt, this.state.angle, 0);
    this.pivot.updateMatrixWorld(true);
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(new THREE.Vector2((px / this.width) * 2 - 1, -(py / this.height) * 2 + 1), this.camera);
    const hit = this.raycaster.intersectObject(cubes, false)[0];
    if (!hit || hit.instanceId === undefined) return null;
    cubes.getMatrixAt(hit.instanceId, this.tmpMatrix);
    this.tmpVec.setFromMatrixPosition(this.tmpMatrix);
    return { x: Math.floor(this.tmpVec.x), y: Math.floor(this.tmpVec.y), z: Math.floor(this.tmpVec.z) };
  }

  /** Screen position (CSS px) of each cannon shot as last drawn, with its slot and flight share; proof hook. */
  shotScreens(): { slot: number; k: number; x: number; y: number }[] {
    const state = this.state;
    if (!state) return [];
    const out: { slot: number; k: number; x: number; y: number }[] = [];
    let i = 0;
    for (const p of state.projectiles) {
      if (p.kind === 'rocket') continue;
      if (i >= this.projectiles.count) break;
      this.projectiles.getMatrixAt(i++, this.tmpMatrix);
      if (p.kind === 'decay') continue;
      const s = this.worldToScreen(this.tmpVec.setFromMatrixPosition(this.tmpMatrix));
      out.push({ slot: p.slot, k: flightProgress(p, state.tick), x: Math.round(s.x), y: Math.round(s.y) });
    }
    return out;
  }

  /**
   * Proof hook: on-screen edge (CSS px) of every shown marker symbol, same formula as the vertex shader.
   * Empty without markers.
   */
  markerScreenSizes(): { mark: CellMarkId; px: number }[] {
    const out: { mark: CellMarkId; px: number }[] = [];
    if (!this.state) return out;
    this.pivot.rotation.set(this.state.tilt, this.state.angle, 0);
    this.pivot.updateMatrixWorld(true);
    this.camera.updateMatrixWorld();
    const projY = this.camera.projectionMatrix.elements[5]!;
    for (const id of MARK_IDS) {
      const mesh = this.markerMeshes[id];
      if (!mesh) continue;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, this.tmpMatrix);
        this.tmpVec.setFromMatrixPosition(this.tmpMatrix).applyMatrix4(mesh.matrixWorld).applyMatrix4(this.camera.matrixWorldInverse);
        const world = markerWorldSize(-this.tmpVec.z, projY);
        out.push({ mark: id, px: (world * projY * (this.height / 2)) / -this.tmpVec.z });
      }
    }
    return out;
  }

  /** Proof: screen centre and edge (CSS px) of every lock stone body (`body`), padlock quad (`symbol`) and plain cube (`cube`), nearest to the camera first. */
  lockStoneScreens(): { x: number; y: number; body: number; symbol: number; cube: number; depth: number }[] {
    const out: { x: number; y: number; body: number; symbol: number; cube: number; depth: number }[] = [];
    const mesh = this.stageOverlays.lockStone;
    if (!this.state || !mesh) return out;
    this.pivot.rotation.set(this.state.tilt, this.state.angle, 0);
    this.pivot.updateMatrixWorld(true);
    this.camera.updateMatrixWorld();
    const projY = this.camera.projectionMatrix.elements[5]!;
    const k = projY * (this.height / 2);
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, this.tmpMatrix);
      this.tmpVec.setFromMatrixPosition(this.tmpMatrix).applyMatrix4(mesh.matrixWorld).applyMatrix4(this.camera.matrixWorldInverse);
      const depth = -this.tmpVec.z;
      const ndc = this.tmpVec.clone().applyMatrix4(this.camera.projectionMatrix);
      out.push({
        x: ((ndc.x + 1) / 2) * this.width,
        y: ((1 - ndc.y) / 2) * this.height,
        body: (LOCK_STONE_LOOK.size * k) / depth,
        symbol: (markerWorldSize(depth, projY) * k) / depth,
        cube: k / depth,
        depth,
      });
    }
    return out.sort((a, b) => a.depth - b.depth);
  }

  /** Highlight the aimed cube (grid cell) or hide the highlight (null). */
  setAim(cell: Vec3 | null): void {
    this.aimBox.visible = this.aimFill.visible = cell !== null;
    if (!cell || !this.state) return;
    const { size } = this.state.level;
    this.aimBox.position.set(cell.x + 0.5 - size.x / 2, cell.y + 0.5 - size.y / 2, cell.z + 0.5 - size.z / 2);
    this.aimFill.position.copy(this.aimBox.position);
  }

  /** Spawn hit particles for a destroyed cube. */
  burst(v: Voxel, angle: number, tilt = 0): void {
    const p = this.cubeWorld(v, angle, this.tmpVec, tilt);
    const hex = this.state?.sandstormActive ? SANDSTORM_CUBE_HEX : this.palette[v.color]!;
    this.particles.burst(p.x, p.y, p.z, hex);
  }

  /** Spawn icy shard particles when a Frost-Panzer ice shell breaks. */
  iceBurst(v: Voxel, angle: number, tilt = 0): void {
    const p = this.cubeWorld(v, angle, this.tmpVec, tilt);
    this.particles.burst(p.x, p.y, p.z, 0xb8eeff);
    this.particles.burst(p.x, p.y, p.z, 0xffffff);
  }

  /** R2 unlock animation: stone & key-color bursts on unlocked stones plus a brief flash. */
  unlockStones(removed: readonly Voxel[], keyColor: ColorId, angle: number, tilt = 0): void {
    const keyHex = this.state?.sandstormActive ? SANDSTORM_CUBE_HEX : this.palette[keyColor]!;
    const stoneHex = this.state?.sandstormActive ? SANDSTORM_CUBE_HEX : LOCK_STONE_HEX;
    const sample = burstSample(removed);
    for (const v of sample) {
      const p = this.cubeWorld(v, angle, this.tmpVec, tilt);
      this.particles.burst(p.x, p.y, p.z, stoneHex);
      this.particles.burst(p.x, p.y, p.z, keyHex);
    }
    if (sample.length > 0) {
      const mid = this.cubeWorld(sample[Math.floor(sample.length / 2)]!, angle, this.tmpVec, tilt);
      this.flashes.spawn(mid, 2.4);
    }
    this.cubesRemoved(removed);
  }

  /** Cubes at these cells changed color or stage (R1 recolor, Frost-Panzer ice break). */
  cubesChanged(cells: readonly Vec3[]): void {
    this.instances?.recolor(cells);
  }

  /** Immediately refresh cube display colors after a sandstorm state transition. */
  syncSandstorm(): void {
    this.instances?.invalidate();
    this.instances?.update();
  }

  /** Proof hook: cube instances shown and tunnel cubes still held back for the drill tip. */
  cubeStats(): { shown: number; held: number } {
    return { shown: this.cubes?.count ?? 0, held: this.instances?.heldCount() ?? 0 };
  }

  /** Number of distinct cube display colors currently written into the cube InstancedMesh. */
  distinctCubeColors(): number {
    return this.instances?.distinctColorCount() ?? 0;
  }

  /** White additive glow over these cells (grid indices) at strength 0..1; empty list or 0 switches it off. */
  setPulseGlow(cells: readonly number[], power: number): void {
    const mesh = this.pulseGlow;
    const state = this.state;
    if (!mesh || !state) return;
    const n = power > 0 ? Math.min(cells.length, PULSE_GLOW_CAP) : 0;
    const { x: sx, z: sz } = state.grid.size;
    for (let k = 0; k < n; k++) {
      const i = cells[k]!;
      this.tmpMatrix.makeTranslation((i % sx) + 0.5, Math.floor(i / (sx * sz)) + 0.5, (Math.floor(i / sx) % sz) + 0.5);
      mesh.setMatrixAt(k, this.tmpMatrix);
    }
    mesh.count = n;
    mesh.instanceMatrix.needsUpdate = true;
    this.pulseGlowMaterial.opacity = 0.75 * power;
  }

  /** Screen position (CSS px) of a cube centre at the given shape rotation and tilt. */
  cubeScreen(v: Vec3, angle: number, tilt = 0): { x: number; y: number } {
    return this.worldToScreen(this.cubeWorld(v, angle, this.tmpVec, tilt));
  }

  /** Rocket impact: fireball, shake, and debris in the colours of the removed cubes. */
  explosion(center: Voxel, removed: readonly Voxel[], angle: number, radius: number, tilt = 0): void {
    const p = this.cubeWorld(center, angle, this.tmpVec, tilt);
    this.flashes.spawn(p, radius + 0.6);
    for (const c of FIRE_COLORS) this.particles.burst(p.x, p.y, p.z, c);
    for (const v of burstSample(removed)) this.burst(v, angle, tilt);
    this.shake = SHAKE_SECONDS;
  }

  /** F1 resonance cascade: small flash at the origin and debris bursts on connected same-color cubes. */
  resonance(center: Voxel, removed: readonly Voxel[], angle: number, tilt = 0): void {
    const p = this.cubeWorld(center, angle, this.tmpVec, tilt);
    this.flashes.spawn(p, 2.2);
    this.particles.burst(p.x, p.y, p.z, 0xff9ef0);
    for (const v of burstSample(removed)) this.burst(v, angle, tilt);
    this.cubesRemoved(removed);
  }

  /** F2 drill bore: short tunnel streak + spinning drill cone through the shape, plus debris along the tunnel. */
  drill(start: Vec3, end: Vec3, removed: readonly Voxel[], angle: number, tilt = 0): void {
    if (this.state) this.drills.spawn(start, end, this.state.level.size, removed);
    this.instances?.hold(removed);
    for (const v of burstSample(removed)) this.burst(v, angle, tilt);
    this.shake = Math.max(this.shake, SHAKE_SECONDS * 0.65);
    // Display removal follows the drill tip (DrillEffects.update); game state is already updated.
  }

  /** Eiszapfen: falls through the shape from `start` (top) to `end`; display removal follows its tip like the drill's. */
  icicle(start: Vec3, end: Vec3, removed: readonly Voxel[], angle: number, tilt = 0): void {
    if (this.state) this.icicles.spawn(start, end, this.state.level.size, removed);
    this.instances?.hold(removed);
    for (const v of burstSample(removed)) this.burst(v, angle, tilt);
    this.shake = Math.max(this.shake, SHAKE_SECONDS * 0.65);
  }

  /** Flutwelle: water rises over the lowest `layers` layers from `bottom` and takes their cubes along. */
  wave(bottom: number, layers: number, removed: readonly Voxel[], angle: number, tilt = 0): void {
    if (this.state) this.water.spawn(bottom, layers, this.state.level.size);
    for (const v of burstSample(removed)) this.burst(v, angle, tilt);
    this.shake = Math.max(this.shake, SHAKE_SECONDS * 0.5);
    this.cubesRemoved(removed);
  }

  /** Frost-Bruch start: ring contracting around the shape over `seconds` in the quake color, plus a first shake. */
  quakeStart(color: ColorId, seconds: number): void {
    const size = this.state?.level.size;
    const radius = size ? Math.max(size.x, size.y, size.z) * 0.75 : 4;
    this.shockwave.spawn(this.palette[color]!, radius, seconds);
    this.shake = Math.max(this.shake, SHAKE_SECONDS);
  }

  /** Whether the Frost-Bruch ring is on screen (proof hook). */
  shockwaveActive(): boolean {
    return this.shockwave.active;
  }

  /** Laser-Schnitt: glowing beam along the view line through the shape + debris bursts on cut cubes. */
  laser(start: Vec3, end: Vec3, removed: readonly Voxel[], angle: number, tilt = 0): void {
    if (this.state) this.laserBeam.spawn(start, end, this.state.level.size);
    for (const v of burstSample(removed)) this.burst(v, angle, tilt);
    this.shake = Math.max(this.shake, SHAKE_SECONDS * 0.5);
    this.cubesRemoved(removed);
  }

  /** Frost-Bruch: this tick's cubes shatter in a burst of their own color; display removal follows. */
  quake(removed: readonly Voxel[], angle: number, tilt = 0): void {
    for (const v of burstSample(removed)) this.burst(v, angle, tilt);
    this.shake = Math.max(this.shake, SHAKE_SECONDS * 0.5);
    this.cubesRemoved(removed);
  }

  /** Decay item: these cubes got infected and turn dark green. */
  cubesInfected(cells: readonly Vec3[]): void {
    this.instances?.recolor(cells);
  }

  /** Decay item: infected cubes crumbled; small crumbs in their darkened color from the crumb pool. */
  decay(removed: readonly Voxel[], angle: number, tilt = 0): void {
    for (const v of removed) {
      const p = this.cubeWorld(v, angle, this.tmpVec, tilt);
      this.crumbs.burst(p.x, p.y, p.z, infectedHex(this.palette[v.color]!, this.worldId));
    }
    this.cubesRemoved(removed);
  }

  /** A shot whose cube was already blown away: small grey puff. */
  fizzle(v: Voxel, angle: number, tilt = 0): void {
    const p = this.cubeWorld(v, angle, this.tmpVec, tilt);
    this.particles.burst(p.x, p.y, p.z, FIZZLE_COLOR);
  }

  /** Feed the last frame interval and the JS time of that frame (ms); lowers or raises the render resolution when frames stay slow or fast. */
  adaptPixelRatio(frameMs: number, cpuMs: number): void {
    const prev = this.pixelRatio.ratio;
    this.pixelRatio = nextPixelRatio(this.pixelRatio, frameMs, this.maxPixelRatio, cpuMs);
    if (this.pixelRatio.ratio === prev) return;
    this.renderer.setPixelRatio(this.pixelRatio.ratio);
    this.renderer.setSize(this.width, this.height, false);
  }

  /**
   * Render one frame. `alpha` = fraction of the next tick (0..1), `dt` in seconds.
   * Shots start at their slot (`slotOrigins`), item projectiles at their item slot (`itemOrigins`, item bar).
   * Pass `draw = false` to advance CPU-side transforms and effects without submitting a WebGL draw call.
   */
  render(alpha: number, dt: number, slotOrigins: readonly Vec3[], itemOrigins: ItemOrigins = {}, draw = true): void {
    const state = this.state;
    if (!state || this.contextLost) return;
    const t0 = performance.now();
    this.lastShapeMs = this.instances?.update() ? performance.now() - t0 : 0;
    const playing = state.status === 'playing';
    const t = state.tick + (playing ? alpha : 0);
    this.twoStageFx.setTime(t / TICK_HZ);
    const angle = this.seamInspect ? this.seamInspect.angle : shapeAngle(state, playing ? alpha : 0);
    const tilt = this.seamInspect ? this.seamInspect.tilt : state.tilt;
    this.pivot.rotation.set(tilt, angle, 0);
    if (tilt !== this.groundTilt) {
      this.groundTilt = tilt;
      this.ground.position.y = groundY(state.level.size, tilt);
    }

    let n = 0;
    this.rockets.begin(dt);
    for (const p of state.projectiles) {
      if (p.kind === 'rocket') {
        this.placeRocket(p, t, angle, tilt, itemOrigins.rocket ?? FALLBACK_ORIGIN);
        continue;
      }
      if (n >= MAX_PROJECTILES) continue;
      if (p.kind === 'decay') {
        const hex = this.worldId === 1 ? POLLEN_TINT : DECAY_COLOR;
        this.placeProjectile(n++, p, t, angle, tilt, itemOrigins.decay ?? FALLBACK_ORIGIN, hex);
      } else {
        const hex = state.sandstormActive ? SANDSTORM_CUBE_HEX : this.palette[p.color]!;
        this.placeProjectile(n++, p, t, angle, tilt, slotOrigins[p.slot] ?? FALLBACK_ORIGIN, hex);
      }
    }
    this.rockets.end();
    this.projectiles.count = n;
    this.projectiles.instanceMatrix.needsUpdate = true;
    if (this.projectiles.instanceColor) this.projectiles.instanceColor.needsUpdate = true;

    this.particles.update(dt);
    this.crumbs.update(dt);
    for (const id of MARK_IDS) if (this.markerMeshes[id]) this.markerFx[id].update(dt);
    if (this.stageOverlays.lockSymbol) this.lockSymbolFx.update(dt);
    if (this.stageOverlays.antenna) this.antennaFx.update(dt);
    this.flashes.update(dt);
    this.shockwave.update(dt, this.camera);
    this.laserBeam.update(dt);
    this.pivot.getWorldQuaternion(this.tmpQuat).invert();
    const viewDir = this.tmpView.set(0, 0, -1).applyQuaternion(this.camera.quaternion).applyQuaternion(this.tmpQuat);
    for (const fx of [this.drills, this.icicles]) {
      const passed = fx.update(dt, viewDir);
      if (passed.length > 0) this.cubesRemoved(passed);
    }
    this.water.update(dt);
    if (this.aimFill.visible) {
      const m = this.aimFill.material as THREE.MeshBasicMaterial;
      m.opacity = 0.35 + 0.2 * Math.sin(performance.now() / 90);
    }
    this.updateShake(dt);
    if (draw) this.renderer.render(this.scene, this.camera);
  }

  private placeProjectile(i: number, p: Projectile, t: number, angle: number, tilt: number, from: Vec3, hex: number): void {
    const to = this.cubeWorld(p.target, angle, this.tmpVec, tilt);
    const k = flightProgress(p, t);
    flightPoint(from, to, k, SHOT_ARC, this.tmpVec);
    this.tmpMatrix.makeTranslation(this.tmpVec.x, this.tmpVec.y, this.tmpVec.z);
    this.projectiles.setMatrixAt(i, this.tmpMatrix);
    this.projectiles.setColorAt(i, this.tmpColor.setHex(hex));
  }

  private placeRocket(p: Projectile, t: number, angle: number, tilt: number, from: Vec3): void {
    if (this.rockets.full) return;
    const to = this.cubeWorld(p.target, angle, this.tmpTo, tilt);
    const k = flightProgress(p, t);
    const at = (kk: number, out: THREE.Vector3) => flightPoint(from, to, kk, ROCKET_ARC, out);
    const pos = at(k, this.tmpFrom);
    // Nose along the path: direction to a point slightly ahead (or behind at the very end).
    const ahead = at(Math.min(1, k + 0.02), this.tmpDir);
    if (k >= 0.98)
      ahead
        .copy(pos)
        .sub(at(k - 0.02, this.tmpVec))
        .add(pos);
    const dir = ahead.sub(pos).normalize();
    if (dir.lengthSq() === 0) dir.set(0, 1, 0);
    this.rockets.add(pos, dir, k, at);
  }

  private updateShake(dt: number): void {
    if (this.shake <= 0 && this.camera.position.equals(this.cameraHome)) return;
    this.shake = Math.max(0, this.shake - dt);
    const a = SHAKE_AMPLITUDE * (this.shake / SHAKE_SECONDS);
    const w = this.shake * 90;
    this.camera.position.set(this.cameraHome.x + Math.sin(w) * a, this.cameraHome.y + Math.cos(w * 1.3) * a, this.cameraHome.z);
  }

  dispose(): void {
    this.particles.dispose();
    this.crumbs.dispose();
    for (const id of MARK_IDS) {
      this.markerFx[id].dispose();
      this.markerMeshes[id]?.dispose();
    }
    this.twoStageFx.dispose();
    this.iceFx.dispose();
    this.lockStoneFx.dispose();
    this.clamFx.dispose();
    this.shieldFx.dispose();
    this.antennaFx.dispose();
    this.lockSymbolFx.dispose();
    this.stageOverlays.twoStage?.dispose();
    this.stageOverlays.ice?.dispose();
    this.stageOverlays.lockStone?.dispose();
    this.stageOverlays.clam?.dispose();
    this.stageOverlays.shield?.dispose();
    this.stageOverlays.antenna?.dispose();
    this.stageOverlays.lockSymbol?.dispose();
    this.rockets.dispose();
    this.flashes.dispose();
    this.shockwave.dispose();
    this.drills.dispose();
    this.icicles.dispose();
    this.water.dispose();
    this.laserBeam.dispose();
    for (const o of [this.aimBox, this.aimFill]) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
    this.cubeGeometry?.dispose();
    this.cubeSymbols.dispose();
    this.cubes?.dispose();
    this.shadowCubes?.dispose();
    this.seamMesh?.dispose();
    this.seamGeometry.dispose();
    this.seamMaterial.dispose();
    this.renderer.dispose();
  }
}
