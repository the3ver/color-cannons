import * as THREE from 'three';
import type { GameState } from '../core/game';
import { colorHex } from '../core/palette';
import type { Vec3 } from '../core/types';

/**
 * Keeps the cube InstancedMesh (one instance per surface cube) and the rocket-marker mesh in
 * sync with the grid. The shadow stand-in shares the cube mesh's instance matrices, so only its
 * `count` follows here.
 */
export class CubeInstances {
  private dirty = true;
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpColor = new THREE.Color();

  constructor(
    private readonly state: GameState,
    readonly cubes: THREE.InstancedMesh,
    private readonly shadow: THREE.InstancedMesh | null,
    private readonly markers: THREE.InstancedMesh | null,
  ) {}

  /** Cubes at these cells were removed from the grid. */
  removed(_cells: readonly Vec3[]): void {
    this.dirty = true;
  }

  /** Rebuild everything on the next `update` (e.g. after a WebGL context restore). */
  invalidate(): void {
    this.dirty = true;
  }

  /** Applies pending changes. Returns true if instances changed. */
  update(): boolean {
    if (!this.dirty) return false;
    this.rebuild();
    this.dirty = false;
    return true;
  }

  private rebuild(): void {
    const { grid, rocketCells } = this.state;
    const { cubes, markers } = this;
    let n = 0;
    let m = 0;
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
          if (markers && m < markers.instanceMatrix.count && rocketCells.has(grid.index(x, y, z))) {
            markers.setMatrixAt(m++, this.tmpMatrix);
          }
        }
    cubes.count = n;
    if (this.shadow) this.shadow.count = n;
    if (markers) {
      markers.count = m;
      markers.instanceMatrix.needsUpdate = true;
    }
    cubes.instanceMatrix.needsUpdate = true;
    if (cubes.instanceColor) cubes.instanceColor.needsUpdate = true;
  }
}
