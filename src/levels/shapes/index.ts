import type { Size3 } from '../../core/types';
import { REEF_SHAPES } from './reef';
import { SPACE_SHAPES } from './space';
import { VOLCANO_SHAPES } from './volcano';
import { type FormulaShape, inFormulaShape } from './formulas';
import { rasterize, type ShapeParts } from './parts';
import { DESERT_SHAPES } from './desert';
import { ICE_SHAPES } from './ice';
import { MEADOW_SHAPES } from './meadow';

/** Shapes built from parts, grouped by the world they belong to. Each one brings its own colors. */
export const PART_SHAPES = {
  ...MEADOW_SHAPES,
  ...DESERT_SHAPES,
  ...ICE_SHAPES,
  ...VOLCANO_SHAPES,
  ...REEF_SHAPES,
  ...SPACE_SHAPES,
} satisfies Record<string, ShapeParts>;

export type PartShape = keyof typeof PART_SHAPES;
export type ShapeKind = FormulaShape | PartShape;

export function isPartShape(shape: ShapeKind): shape is PartShape {
  return Object.hasOwn(PART_SHAPES, shape);
}

const cache = new Map<string, Int8Array>();

/** Color per cell of a part shape (index like `VoxelGrid.index`), -1 for empty cells. */
export function partCells(shape: PartShape, size: Size3): Int8Array {
  const key = `${shape}:${size.x}x${size.y}x${size.z}`;
  let cells = cache.get(key);
  if (!cells) {
    cells = rasterize(PART_SHAPES[shape], size);
    cache.set(key, cells);
  }
  return cells;
}

export function inShape(shape: ShapeKind, x: number, y: number, z: number, size: Size3): boolean {
  if (isPartShape(shape)) return partCells(shape, size)[(y * size.z + z) * size.x + x] !== -1;
  return inFormulaShape(shape, x, y, z, size);
}

/** Number of cubes of a shape, without coloring or checking it. */
export function shapeCount(shape: ShapeKind, size: Size3): number {
  let n = 0;
  if (isPartShape(shape)) {
    for (const c of partCells(shape, size)) if (c !== -1) n++;
    return n;
  }
  for (let y = 0; y < size.y; y++)
    for (let z = 0; z < size.z; z++) for (let x = 0; x < size.x; x++) if (inFormulaShape(shape, x, y, z, size)) n++;
  return n;
}
