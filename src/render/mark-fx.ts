import type * as THREE from 'three';
import { CELL_MARKS } from '../core/cell-marks';
import type { CellMarkId } from '../core/types';
import { CoinMarkers } from './coin-fx';
import { RocketMarkers } from './rocket-fx';

/** Look of one cell-mark kind: instanced icon boxes over the marked surface cubes. */
export interface MarkerFx {
  create(capacity: number): THREE.InstancedMesh;
  update(dt: number): void;
  dispose(): void;
}

/** Marker look per cell-mark kind (src/core/cell-marks.ts). */
export const MARK_FX: Record<CellMarkId, () => MarkerFx> = {
  rocket: () => new RocketMarkers(),
  coin: () => new CoinMarkers(),
};

/** Marker mesh per kind; null when the level has no cells of that kind. */
export type MarkerMeshes = Partial<Record<CellMarkId, THREE.InstancedMesh | null>>;

export const MARK_IDS: readonly CellMarkId[] = CELL_MARKS.map((m) => m.id);
