import type { PresetCannonSpec } from '../core/game';
import type { ColorId, Level, Size3, Voxel } from '../core/types';

export type TutorialStage = 1 | 2 | 3;

export interface TutorialLevelSpec {
  readonly stage: TutorialStage;
  readonly level: Level;
  readonly presetDeck: readonly PresetCannonSpec[];
}

function buildBox(size: Size3, colorAt: (x: number, y: number, z: number) => ColorId): Voxel[] {
  const voxels: Voxel[] = [];
  for (let y = 0; y < size.y; y++) {
    for (let z = 0; z < size.z; z++) {
      for (let x = 0; x < size.x; x++) {
        voxels.push({ x, y, z, color: colorAt(x, y, z) });
      }
    }
  }
  return voxels;
}

const RED: ColorId = 0;
const YELLOW: ColorId = 2;
const BLUE: ColorId = 4;

/**
 * Three compact tutorial levels played before Level 1.
 * Not part of `LEVELS` (which stays strictly 30 normal levels 1..30).
 */
export const TUTORIAL_LEVELS: readonly TutorialLevelSpec[] = [
  {
    stage: 1,
    level: {
      format: 1,
      id: 101,
      name: 'Farben & Kanonen',
      size: { x: 3, y: 2, z: 3 },
      voxels: buildBox({ x: 3, y: 2, z: 3 }, (x) => (x === 0 ? RED : x === 1 ? BLUE : YELLOW)),
      seed: 101,
      bufferPct: 0.15,
      kind: 'fun',
    },
    presetDeck: [
      { color: RED, shots: 7 },
      { color: BLUE, shots: 7 },
      { color: YELLOW, shots: 7 },
      { color: RED, shots: 5 },
    ],
  },
  {
    stage: 2,
    level: {
      format: 1,
      id: 102,
      name: 'Form drehen',
      size: { x: 4, y: 2, z: 4 },
      voxels: buildBox({ x: 4, y: 2, z: 4 }, (x, _y, z) => (z < 2 ? BLUE : x < 2 ? RED : YELLOW)),
      seed: 102,
      bufferPct: 0.15,
      kind: 'fun',
    },
    presetDeck: [
      { color: RED, shots: 10 },
      { color: YELLOW, shots: 10 },
      { color: BLUE, shots: 10 },
      { color: BLUE, shots: 10 },
    ],
  },
  {
    stage: 3,
    level: {
      format: 1,
      id: 103,
      name: 'Raketen',
      size: { x: 4, y: 3, z: 4 },
      voxels: buildBox({ x: 4, y: 3, z: 4 }, (_x, y) => (y === 2 ? RED : y === 1 ? YELLOW : BLUE)),
      seed: 103,
      bufferPct: 0.15,
      kind: 'fun',
    },
    presetDeck: [
      { color: RED, shots: 10 },
      { color: YELLOW, shots: 10 },
      { color: BLUE, shots: 10 },
      { color: RED, shots: 10 },
      { color: YELLOW, shots: 10 },
      { color: BLUE, shots: 10 },
    ],
  },
];

export function getTutorialLevel(stage: TutorialStage): TutorialLevelSpec {
  const spec = TUTORIAL_LEVELS.find((t) => t.stage === stage);
  if (!spec) throw new RangeError(`unknown tutorial stage ${String(stage)}`);
  return spec;
}
