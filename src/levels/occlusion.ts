import { cameraInGrid } from '../core/camera';
import { VoxelGrid } from '../core/grid';
import type { ColorId, Level } from '../core/types';
import { visibleCells } from '../core/visibility';
import { PEEL_ANGLES } from './check';

export interface OcclusionMetrics {
  /** Share of all cubes not visible from any of the 32 initial camera angles (0..1). */
  overall: number;
  /** Per color present in the level: share of that color's cubes initially hidden (0..1). */
  byColor: Partial<Record<ColorId, number>>;
  /** Maximum initially hidden share across all colors present in the level (0..1). */
  maxColor: number;
}

/**
 * Measures initial occlusion of a level: the fraction of cubes that are not visible
 * from any of the 32 evenly spaced camera angles, both overall and per color.
 */
export function measureOcclusion(level: Level): OcclusionMetrics {
  const grid = VoxelGrid.fromLevel(level);
  const visible = new Set<number>();
  for (let k = 0; k < PEEL_ANGLES; k++) {
    const eye = cameraInGrid(grid.size, (k * 2 * Math.PI) / PEEL_ANGLES);
    for (const idx of visibleCells(grid, eye)) visible.add(idx);
  }

  const totalByColor = new Map<ColorId, number>();
  const hiddenByColor = new Map<ColorId, number>();
  let hidden = 0;

  for (const v of level.voxels) {
    totalByColor.set(v.color, (totalByColor.get(v.color) ?? 0) + 1);
    if (!visible.has(grid.index(v.x, v.y, v.z))) {
      hidden++;
      hiddenByColor.set(v.color, (hiddenByColor.get(v.color) ?? 0) + 1);
    }
  }

  const byColor: Partial<Record<ColorId, number>> = {};
  let maxColor = 0;
  for (const [color, total] of totalByColor) {
    const share = (hiddenByColor.get(color) ?? 0) / total;
    byColor[color] = share;
    if (share > maxColor) maxColor = share;
  }

  return {
    overall: level.voxels.length > 0 ? hidden / level.voxels.length : 0,
    byColor,
    maxColor,
  };
}
