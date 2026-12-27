// Browser entry for scripts/shape-sheet.mjs: one tile per level or draft shape.
import { createGame } from '../src/core/game';
import type { ColorId, Level, Size3 } from '../src/core/types';
import { getLevel } from '../src/levels/index';
import { isPartShape, PART_SHAPES, type PartShape, partCells, type ShapeKind } from '../src/levels/shapes/index';
import { extentOf } from '../src/levels/shapes/parts';
import { getSpecialLevel, SPECIAL_LEVEL_SPECS } from '../src/levels/special';
import { WORLD_SIZE } from '../src/levels/worlds';
import { GameView } from '../src/render/view';

const TILE = { width: 290, height: 290 };

/** Largest undistorted grid whose longest side is `max`. */
function fitSize(shape: PartShape, max: number): Size3 {
  const e = extentOf(PART_SHAPES[shape]);
  const f = max / Math.max(...e);
  const [x, y, z] = e.map((v) => Math.max(2, Math.round(v * f))) as [number, number, number];
  return { x, y, z };
}

function draftLevel(shape: PartShape, world: number, max: number): Level {
  const size = fitSize(shape, max);
  const cells = partCells(shape, size);
  const voxels = [...cells].flatMap((color, i) =>
    color < 0 ? [] : [{ x: i % size.x, y: Math.floor(i / (size.x * size.z)), z: Math.floor(i / size.x) % size.z, color: color as ColorId }],
  );
  return { format: 1, id: (world - 1) * WORLD_SIZE + 1, name: shape, size, voxels, seed: 1 };
}

function levelsOf(item: string): Level[] {
  const draft = /^(\w+)@(\d)(?::(\d+))?$/.exec(item);
  if (draft && !isPartShape(draft[1] as ShapeKind)) throw new Error(`unknown shape: ${draft[1]}`);
  if (draft) return [draftLevel(draft[1] as PartShape, Number(draft[2]), Number(draft[3] ?? 24))];
  const [from, to] = item.split('-').map(Number) as [number, number?];
  if (!Number.isInteger(from) || (to !== undefined && !Number.isInteger(to))) throw new Error(`not a level, range or shape@world: ${item}`);
  return Array.from({ length: (to ?? from) - from + 1 }, (_, i) => {
    const special = SPECIAL_LEVEL_SPECS.find((s) => s.id === from + i);
    return special ? getSpecialLevel(special.slug).level : getLevel(from + i)!;
  });
}

const view = new GameView(document.getElementById('c') as HTMLCanvasElement);
view.resize(TILE.width, TILE.height, { x: 0, y: 0, ...TILE });
const query = new URLSearchParams(location.search);
const angles = (query.get('angles') || '-0.6').split(',').map(Number);
if (!angles.every(Number.isFinite)) throw new Error(`not a list of angles: ${query.get('angles')}`);
const levels = (query.get('items') ?? '').split(',').flatMap(levelsOf);
for (const [level, angle] of levels.flatMap((l) => angles.map((a) => [l, a] as const))) {
  const plain: Level = { ...level };
  delete plain.mechanics;
  const state = createGame(plain);
  state.dragAngle = angle;
  view.setState(state);
  view.render(0, 0, []);
  const figure = document.createElement('figure');
  const img = new Image();
  img.src = (document.getElementById('c') as HTMLCanvasElement).toDataURL();
  await img.decode();
  const caption = document.createElement('figcaption');
  const { x, y, z } = level.size;
  caption.textContent = `${level.name.length > 16 ? level.name : `${level.id} ${level.name}`} · ${x}x${y}x${z} · ${level.voxels.length}`;
  figure.append(img, caption);
  document.body.append(figure);
}
document.body.dataset.ready = '1';
