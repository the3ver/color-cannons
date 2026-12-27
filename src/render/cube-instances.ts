import * as THREE from 'three';
import { isClamOpen, type GameState } from '../core/game';
import { paletteHex } from '../core/palette';
import { themeWorldId } from '../levels/worlds';
import type { ColorId, Vec3 } from '../core/types';
import { MARK_IDS, type MarkerMeshes } from './mark-fx';
import { CUBE_SYMBOL_ATTR, CUBE_SYMBOL_NONE, cubeSymbolForCell } from './cube-symbols';
import { SeamInstances } from './cube-seams';
import { CLAM_LOOK } from './stage-fx';

/** Decay item: infected cubes turn this dark green (worlds 2..4 / default)... */
export const DECAY_TINT = 0x2e6b0f;
/** ...by this share. */
export const DECAY_TINT_MIX = 0.6;

/** Blumenwiese (world 1) pollen/blossom infection tint: warm golden pollen instead of dark green. */
export const POLLEN_TINT = 0xffd84a;
export const POLLEN_TINT_MIX = 0.72;

/** Frost-Panzer: iced cubes get a subtle icy frost tint... */
export const ICE_TINT = 0xdff6ff;
/** ...by this share (keeps underlying cannon color clearly readable). */
export const ICE_TINT_MIX = 0.22;

/** Sandsturm: uniform dusty sand-gray display color hiding all cube, projectile, and cannon colors. */
export const SANDSTORM_CUBE_HEX = 0xb8aa94;

/** R2 lock stones: neutral stone gray clearly distinct from all 6 cannon colors across all worlds. */
export const LOCK_STONE_HEX = 0x7a808a;

function mixHex(hex: number, target: number, ratio: number): number {
  const mix = (shift: number) => {
    const a = (hex >> shift) & 0xff;
    const b = (target >> shift) & 0xff;
    return Math.round(a + (b - a) * ratio);
  };
  return (mix(16) << 16) | (mix(8) << 8) | mix(0);
}

/** Base tint color for decay/spore infections in the given world (golden pollen in World 1, dark green elsewhere). */
export function infectionTintHex(worldId?: number): number {
  return worldId === 1 ? POLLEN_TINT : DECAY_TINT;
}

/** Color of an infected cube: darkened towards green (or warm golden pollen in World 1 / Blumenwiese). */
export function infectedHex(hex: number, worldId?: number): number {
  return mixHex(hex, infectionTintHex(worldId), worldId === 1 ? POLLEN_TINT_MIX : DECAY_TINT_MIX);
}

/** Color of an iced cube: its own color, lightly frosted towards ice-white. */
export function icedHex(hex: number): number {
  return mixHex(hex, ICE_TINT, ICE_TINT_MIX);
}

/** Optional stage overlay meshes (R1 two-stage inner core dots, Frost-Panzer ice shells, R2 lock stones). */
export interface StageOverlays {
  twoStage?: THREE.InstancedMesh | null;
  ice?: THREE.InstancedMesh | null;
  lockStone?: THREE.InstancedMesh | null;
  /** Floating key-colored padlock billboard per lock stone. */
  lockSymbol?: THREE.InstancedMesh | null;
  /** Muschel shells: closed = shell box, open = lower jaw + raised upper jaw. */
  clam?: THREE.InstancedMesh | null;
  /** Kraftfeld: bubble and antenna per standing generator. */
  shield?: THREE.InstancedMesh | null;
  antenna?: THREE.InstancedMesh | null;
}

/** One surface clam and whether it is open right now. */
export interface ClamLook {
  cell: number;
  x: number;
  y: number;
  z: number;
  open: boolean;
}

/** Surface clams in state order with their open state at the current tick. Destroyed clams are gone from `state.clamCells`. */
export function clamLooks(state: GameState): ClamLook[] {
  const { grid, clamCells } = state;
  const sx = grid.size.x;
  const sxz = sx * grid.size.z;
  const out: ClamLook[] = [];
  for (const i of clamCells) {
    if (!grid.isSurfaceIndex(i)) continue;
    const y = Math.floor(i / sxz);
    const rest = i - y * sxz;
    const z = Math.floor(rest / sx);
    out.push({ cell: i, x: rest - z * sx, y, z, open: isClamOpen(state, i) });
  }
  return out;
}

/** Open/closed pattern of all clams as one number; changes when any clam opens or closes. */
function clamSignature(state: GameState): number {
  let h = state.clamCells.size;
  for (const i of state.clamCells) h = (Math.imul(h, 31) + (isClamOpen(state, i) ? i + 1 : 0)) | 0;
  return h;
}

/** One lock stone that shows the stone look and a padlock symbol: cell and display color of the symbol (key color, gray in a sandstorm). */
export interface LockStoneLook {
  cell: number;
  x: number;
  y: number;
  z: number;
  hex: number;
  /** Key color: picks the glyph on the padlock. */
  key: ColorId;
}

/** Surface lock stones in state order. Unlocked stones are gone from `state.lockStones`, so their look disappears with them. */
export function lockStoneLooks(state: GameState, palette: readonly number[]): LockStoneLook[] {
  const { grid, lockStones } = state;
  const sx = grid.size.x;
  const sxz = sx * grid.size.z;
  const out: LockStoneLook[] = [];
  for (const [i, keyColor] of lockStones) {
    if (!grid.isSurfaceIndex(i)) continue;
    const y = Math.floor(i / sxz);
    const rest = i - y * sxz;
    const z = Math.floor(rest / sx);
    out.push({ cell: i, x: rest - z * sx, y, z, hex: state.sandstormActive ? SANDSTORM_CUBE_HEX : palette[keyColor]!, key: keyColor });
  }
  return out;
}

/** Face neighbours: a removed cube can only expose these. */
const NEIGHBOURS: readonly (readonly [number, number, number])[] = [
  [0, 0, 0],
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

/**
 * Keeps the cube InstancedMesh (one instance per surface cube) and the cell-marker meshes in
 * sync with the grid. The shadow stand-in shares the cube mesh's instance matrices, so only its
 * `count` follows here.
 *
 * After the first full build, removed cubes only touch their own instance and those of newly
 * exposed neighbours: an instance leaves by swapping in the last one, a new surface cube is
 * appended. Only the touched instances are uploaded (`updateRanges`).
 */
export class CubeInstances {
  private full = true;
  private lastSandstorm = false;
  private lastClams = 0;
  /** Cells whose surface state may have changed since the last update. */
  private readonly pending: number[] = [];
  private markersDirty = false;
  /** Cells whose color may have changed (decay infection). */
  private readonly recolorPending: number[] = [];
  /** Instance slot per grid cell, -1 if none. */
  private readonly instanceOf: Int32Array;
  /** Grid cell per instance slot. */
  private readonly cellOf: Int32Array;
  private count = 0;
  /**
   * Cells already gone from the grid whose cube is still shown (drill tunnel until the tip arrives),
   * with their color. `removed` releases them.
   */
  private readonly held = new Map<number, ColorId>();
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpColor = new THREE.Color();
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  /** Hex per ColorId in the level's world theme. */
  private readonly palette: readonly number[];
  /** World theme ID (`WORLDS`) of the running level, or undefined (tutorial). */
  private readonly worldId: number | undefined;
  /** Optional per-instance color symbol attribute (`aSymbol`) on `cubes.geometry`. */
  private readonly symbolAttr: THREE.InstancedBufferAttribute | undefined;
  /** Optional seam occluder plates updated alongside cube instances. */
  private readonly seams: SeamInstances | null;

  constructor(
    private readonly state: GameState,
    readonly cubes: THREE.InstancedMesh,
    private readonly shadow: THREE.InstancedMesh | null,
    private readonly markers: MarkerMeshes = {},
    private readonly overlays: StageOverlays = {},
    seamsMesh: THREE.InstancedMesh | null = null,
  ) {
    const { size } = state.grid;
    this.instanceOf = new Int32Array(size.x * size.y * size.z).fill(-1);
    this.cellOf = new Int32Array(cubes.instanceMatrix.count);
    this.worldId = themeWorldId(state.level.id);
    this.palette = paletteHex(this.worldId);
    this.symbolAttr = cubes.geometry.getAttribute(CUBE_SYMBOL_ATTR) as THREE.InstancedBufferAttribute | undefined;
    this.seams = seamsMesh ? new SeamInstances(state.grid, seamsMesh, (cell, out) => this.seamColor(cell, out)) : null;
  }

  /** Seam plugs borrow the shown cube color. A clam lends none: its shell may be hiding the cube's color. */
  private seamColor(cell: number, out: THREE.Color): boolean {
    const slot = this.instanceOf[cell]!;
    if (slot < 0 || this.state.clamCells.has(cell)) return false;
    this.cubes.getColorAt(slot, out);
    return true;
  }

  /** Keeps showing these cubes (already removed from the grid) through rebuilds and neighbour updates until `removed` gets them. */
  hold(cells: readonly { x: number; y: number; z: number; color: ColorId }[]): void {
    const { grid } = this.state;
    for (const c of cells) this.held.set(grid.index(c.x, c.y, c.z), c.color);
  }

  /** Cells currently held (see `hold`). */
  heldCount(): number {
    return this.held.size;
  }

  /** Cubes at these cells were removed from the grid. */
  removed(cells: readonly Vec3[]): void {
    const { grid } = this.state;
    for (const c of cells) {
      this.held.delete(grid.index(c.x, c.y, c.z));
      for (const [dx, dy, dz] of NEIGHBOURS) {
        const x = c.x + dx;
        const y = c.y + dy;
        const z = c.z + dz;
        if (grid.inBounds(x, y, z)) this.pending.push(grid.index(x, y, z));
      }
    }
    this.markersDirty = true;
  }

  /** Cubes at these cells changed color or stage (infection, two-stage hit, ice break). */
  recolor(cells: readonly Vec3[]): void {
    const { grid } = this.state;
    for (const c of cells) this.recolorPending.push(grid.index(c.x, c.y, c.z));
    if (this.overlays.twoStage || this.overlays.ice) this.markersDirty = true;
  }

  /** Rebuild everything on the next `update` (e.g. after a WebGL context restore). */
  invalidate(): void {
    this.full = true;
  }

  /** Applies pending changes. Returns true if anything was written. */
  update(): boolean {
    if (this.state.sandstormActive !== this.lastSandstorm) {
      this.full = true;
    }
    if (this.overlays.clam) {
      const sig = clamSignature(this.state);
      if (sig !== this.lastClams) {
        this.lastClams = sig;
        this.markersDirty = true;
      }
    }
    if (this.full) {
      this.rebuild();
      this.rebuildMarkers();
      this.full = false;
      this.pending.length = 0;
      this.recolorPending.length = 0;
      this.markersDirty = false;
      return true;
    }
    if (this.pending.length === 0 && this.recolorPending.length === 0 && !this.markersDirty) return false;
    this.applyPending();
    this.applyRecolor();
    if (this.markersDirty) this.rebuildMarkers();
    this.markersDirty = false;
    return true;
  }

  /** Proof helper: paints every shown cube in one color (until the next rebuild). */
  paintAll(hex: number): void {
    this.tmpColor.setHex(hex);
    for (let i = 0; i < this.count; i++) this.cubes.setColorAt(i, this.tmpColor);
    if (this.cubes.instanceColor) {
      this.cubes.instanceColor.clearUpdateRanges();
      this.cubes.instanceColor.needsUpdate = true;
    }
    this.seams?.rebuild(this.state.grid, this.held);
  }

  /** Number of distinct display colors currently written into the cube InstancedMesh. */
  distinctColorCount(): number {
    if (!this.cubes.instanceColor || this.count === 0) return 0;
    const seen = new Set<number>();
    for (let i = 0; i < this.count; i++) {
      this.cubes.getColorAt(i, this.tmpColor);
      seen.add(this.tmpColor.getHex());
    }
    return seen.size;
  }

  /** Number of currently shown cube instances carrying a color symbol (`aSymbol >= 0`). */
  symbolCount(): number {
    if (!this.symbolAttr || this.count === 0) return 0;
    let n = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.symbolAttr.getX(i) >= 0) n++;
    }
    return n;
  }

  private rebuild(): void {
    const { cubes } = this;
    this.lastSandstorm = this.state.sandstormActive;
    this.instanceOf.fill(-1);
    this.count = 0;
    this.state.grid.forEachSurfaceCell(null, (i, x, y, z, c) => this.write(this.count++, i, x, y, z, c));
    const { grid } = this.state;
    for (const [i, color] of this.held) {
      if (this.instanceOf[i]! >= 0) continue;
      const y = Math.floor(i / (grid.size.x * grid.size.z));
      const rest = i - y * grid.size.x * grid.size.z;
      const z = Math.floor(rest / grid.size.x);
      this.write(this.count++, i, rest - z * grid.size.x, y, z, color);
    }
    const sx = grid.size.x;
    const sxz = sx * grid.size.z;
    for (const i of grid.stoneSurfaceIndices()) {
      const y = (i / sxz) | 0;
      const rest = i - y * sxz;
      const z = (rest / sx) | 0;
      this.writeStone(this.count++, i, rest - z * sx, y, z);
    }
    this.setCount();
    this.seams?.rebuild(this.state.grid, this.held);
    cubes.instanceMatrix.clearUpdateRanges();
    cubes.instanceMatrix.needsUpdate = true;
    if (cubes.instanceColor) {
      cubes.instanceColor.clearUpdateRanges();
      cubes.instanceColor.needsUpdate = true;
    }
    if (this.symbolAttr) {
      this.symbolAttr.clearUpdateRanges();
      this.symbolAttr.needsUpdate = true;
    }
  }

  private applyPending(): void {
    const { grid } = this.state;
    const pending = this.pending;
    // Removals first, so swap-ins never touch cells that are about to be added.
    for (const i of pending) {
      if (this.instanceOf[i]! >= 0 && !grid.isSurfaceIndex(i) && !this.held.has(i)) this.drop(i);
    }
    const sx = grid.size.x;
    const sxz = sx * grid.size.z;
    for (const i of pending) {
      if (this.instanceOf[i]! >= 0 || !grid.isSurfaceIndex(i)) continue;
      const y = Math.floor(i / sxz);
      const rest = i - y * sxz;
      const z = Math.floor(rest / sx);
      const x = rest - z * sx;
      const slot = this.count++;
      if (grid.isStoneIndex(i)) {
        this.writeStone(slot, i, x, y, z);
      } else {
        this.write(slot, i, x, y, z, grid.color(x, y, z)!);
      }
      this.touched(slot);
    }
    this.seams?.updateCells(this.state.grid, this.held, pending);
    pending.length = 0;
    this.setCount();
  }

  private applyRecolor(): void {
    const { grid } = this.state;
    const sx = grid.size.x;
    const sxz = sx * grid.size.z;
    for (const i of this.recolorPending) {
      const slot = this.instanceOf[i]!;
      if (slot < 0) continue;
      const y = Math.floor(i / sxz);
      const rest = i - y * sxz;
      const z = Math.floor(rest / sx);
      const x = rest - z * sx;
      const color = grid.color(x, y, z);
      if (color === undefined) continue;
      this.cubes.setColorAt(slot, this.tmpColor.setHex(this.cellHex(i, color)));
      this.symbolAttr?.setX(slot, cubeSymbolForCell(this.state, i, color));
      this.touched(slot);
    }
    this.seams?.updateCells(grid, this.held, this.recolorPending);
    this.recolorPending.length = 0;
  }

  private cellHex(cell: number, color: ColorId): number {
    if (this.state.sandstormActive) return SANDSTORM_CUBE_HEX;
    let hex = this.palette[color]!;
    if (this.state.infected.has(cell)) hex = infectedHex(hex, this.worldId);
    if (this.state.iceCells.has(cell)) hex = icedHex(hex);
    return hex;
  }

  /** Removes the instance of cell `i`; the last instance moves into its slot. */
  private drop(i: number): void {
    const { cubes } = this;
    const slot = this.instanceOf[i]!;
    const last = --this.count;
    this.instanceOf[i] = -1;
    if (slot === last) return;
    const moved = this.cellOf[last]!;
    cubes.getMatrixAt(last, this.tmpMatrix);
    cubes.setMatrixAt(slot, this.tmpMatrix);
    cubes.getColorAt(last, this.tmpColor);
    cubes.setColorAt(slot, this.tmpColor);
    if (this.symbolAttr) this.symbolAttr.setX(slot, this.symbolAttr.getX(last));
    this.cellOf[slot] = moved;
    this.instanceOf[moved] = slot;
    this.touched(slot);
  }

  private write(slot: number, cell: number, x: number, y: number, z: number, color: ColorId): void {
    this.tmpMatrix.makeTranslation(x + 0.5, y + 0.5, z + 0.5);
    this.cubes.setMatrixAt(slot, this.tmpMatrix);
    this.cubes.setColorAt(slot, this.tmpColor.setHex(this.cellHex(cell, color)));
    this.symbolAttr?.setX(slot, cubeSymbolForCell(this.state, cell, color));
    this.cellOf[slot] = cell;
    this.instanceOf[cell] = slot;
  }

  private writeStone(slot: number, cell: number, x: number, y: number, z: number): void {
    this.tmpMatrix.makeTranslation(x + 0.5, y + 0.5, z + 0.5);
    this.cubes.setMatrixAt(slot, this.tmpMatrix);
    const hex = this.state.sandstormActive ? SANDSTORM_CUBE_HEX : LOCK_STONE_HEX;
    this.cubes.setColorAt(slot, this.tmpColor.setHex(hex));
    this.symbolAttr?.setX(slot, CUBE_SYMBOL_NONE);
    this.cellOf[slot] = cell;
    this.instanceOf[cell] = slot;
  }

  /** Upload only this instance's matrix and color on the next render. */
  private touched(slot: number): void {
    const { cubes } = this;
    cubes.instanceMatrix.addUpdateRange(slot * 16, 16);
    cubes.instanceMatrix.needsUpdate = true;
    if (cubes.instanceColor) {
      cubes.instanceColor.addUpdateRange(slot * 3, 3);
      cubes.instanceColor.needsUpdate = true;
    }
    if (this.symbolAttr) {
      this.symbolAttr.addUpdateRange(slot, 1);
      this.symbolAttr.needsUpdate = true;
    }
  }

  private setCount(): void {
    this.cubes.count = this.count;
    if (this.shadow) this.shadow.count = this.count;
  }

  /** Markers and stage overlays on surface cubes. Few cells, so a full pass is cheap. */
  private rebuildMarkers(): void {
    for (const id of MARK_IDS) this.writeMarkers(this.markers[id] ?? null, this.state.marks[id]);
    this.writeTwoStage(this.overlays.twoStage ?? null);
    this.writeMarkers(this.overlays.ice ?? null, this.state.iceCells);
    this.writeLockStones(this.overlays.lockStone ?? null, this.overlays.lockSymbol ?? null);
    this.writeClams(this.overlays.clam ?? null);
    this.writeMarkers(this.overlays.shield ?? null, this.state.shieldGenerators);
    this.writeMarkers(this.overlays.antenna ?? null, this.state.shieldGenerators);
  }

  /** Closed clam: shell box around the cube. Open clam: lower and upper jaw, the upper one raised, cube color visible between them. */
  private writeClams(mesh: THREE.InstancedMesh | null): void {
    if (!mesh) return;
    const { size, jaw, gape } = CLAM_LOOK;
    const pos = this.tmpPos;
    const scale = this.tmpScale;
    this.tmpQuat.identity();
    let m = 0;
    for (const c of clamLooks(this.state)) {
      if (m + 2 > mesh.instanceMatrix.count) break;
      const cx = c.x + 0.5;
      const cy = c.y + 0.5;
      const cz = c.z + 0.5;
      if (!c.open) {
        this.tmpMatrix.makeTranslation(cx, cy, cz);
        mesh.setMatrixAt(m++, this.tmpMatrix);
        continue;
      }
      scale.set(1, jaw / size, 1);
      const low = cy - size / 2 + jaw / 2;
      pos.set(cx, low, cz);
      mesh.setMatrixAt(m++, this.tmpMatrix.compose(pos, this.tmpQuat, scale));
      pos.set(cx, cy + size / 2 - jaw / 2 + gape, cz);
      mesh.setMatrixAt(m++, this.tmpMatrix.compose(pos, this.tmpQuat, scale));
    }
    mesh.count = m;
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** Stone bodies (cracked block) and key-colored padlock symbols over the surface lock stones; both vanish with the stone. */
  private writeLockStones(body: THREE.InstancedMesh | null, symbol: THREE.InstancedMesh | null): void {
    if (!body && !symbol) return;
    const cap = Math.min(body?.instanceMatrix.count ?? Infinity, symbol?.instanceMatrix.count ?? Infinity);
    const cells = symbol?.geometry.getAttribute('aCell') as THREE.InstancedBufferAttribute | undefined;
    let m = 0;
    for (const s of lockStoneLooks(this.state, this.palette)) {
      if (m >= cap) break;
      this.tmpMatrix.makeTranslation(s.x + 0.5, s.y + 0.5, s.z + 0.5);
      body?.setMatrixAt(m, this.tmpMatrix);
      symbol?.setMatrixAt(m, this.tmpMatrix);
      symbol?.setColorAt(m, this.tmpColor.setHex(s.hex));
      cells?.setX(m, s.key);
      m++;
    }
    for (const mesh of [body, symbol]) {
      if (!mesh) continue;
      mesh.count = m;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    if (cells) cells.needsUpdate = true;
  }

  private writeTwoStage(mesh: THREE.InstancedMesh | null): void {
    if (!mesh) return;
    const { grid, innerColors } = this.state;
    const sx = grid.size.x;
    const sxz = sx * grid.size.z;
    let m = 0;
    for (const [i, innerColor] of innerColors) {
      if (m >= mesh.instanceMatrix.count) break;
      if (!grid.isSurfaceIndex(i)) continue;
      const y = Math.floor(i / sxz);
      const rest = i - y * sxz;
      const z = Math.floor(rest / sx);
      this.tmpMatrix.makeTranslation(rest - z * sx + 0.5, y + 0.5, z + 0.5);
      mesh.setMatrixAt(m, this.tmpMatrix);
      mesh.setColorAt(m, this.tmpColor.setHex(this.palette[innerColor]!));
      m++;
    }
    mesh.count = m;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  private writeMarkers(mesh: THREE.InstancedMesh | null, cells: ReadonlySet<number>): void {
    if (!mesh) return;
    const { grid } = this.state;
    const sx = grid.size.x;
    const sxz = sx * grid.size.z;
    let m = 0;
    for (const i of cells) {
      if (m >= mesh.instanceMatrix.count) break;
      if (!grid.isSurfaceIndex(i)) continue;
      const y = Math.floor(i / sxz);
      const rest = i - y * sxz;
      const z = Math.floor(rest / sx);
      this.tmpMatrix.makeTranslation(rest - z * sx + 0.5, y + 0.5, z + 0.5);
      mesh.setMatrixAt(m++, this.tmpMatrix);
    }
    mesh.count = m;
    mesh.instanceMatrix.needsUpdate = true;
  }
}
