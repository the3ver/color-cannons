import type { Level } from '../core/types';
import { generateLevel, type LevelSpec } from './generator';

export const LEVEL_SPECS: readonly LevelSpec[] = [
  { id: 1, name: 'Würfelstart', shape: 'box', pattern: 'stripes', size: { x: 5, y: 4, z: 5 }, colors: 3, seed: 101, bufferPct: 0.2 },
  { id: 2, name: 'Kleine Pyramide', shape: 'pyramid', pattern: 'rings', size: { x: 7, y: 5, z: 7 }, colors: 3, seed: 202, bufferPct: 0.19 },
  { id: 3, name: 'Farbkugel', shape: 'sphere', pattern: 'sectors', size: { x: 7, y: 7, z: 7 }, colors: 4, seed: 303, bufferPct: 0.18 },
  { id: 4, name: 'Schichtenturm', shape: 'layers', pattern: 'stripes', size: { x: 9, y: 7, z: 9 }, colors: 4, seed: 404, bufferPct: 0.17 },
  { id: 5, name: 'Schachblock', shape: 'box', pattern: 'checker', size: { x: 8, y: 7, z: 8 }, colors: 4, seed: 505, bufferPct: 0.16 },
  { id: 6, name: 'Stufenpyramide', shape: 'pyramid', pattern: 'stripes', size: { x: 11, y: 8, z: 11 }, colors: 5, seed: 606, bufferPct: 0.15 },
  { id: 7, name: 'Ringkugel', shape: 'sphere', pattern: 'rings', size: { x: 11, y: 11, z: 11 }, colors: 5, seed: 707, bufferPct: 0.14 },
  { id: 8, name: 'Pagode', shape: 'layers', pattern: 'sectors', size: { x: 13, y: 10, z: 13 }, colors: 5, seed: 808, bufferPct: 0.13 },
  { id: 9, name: 'Musterkugel', shape: 'sphere', pattern: 'checker', size: { x: 13, y: 12, z: 13 }, colors: 6, seed: 909, bufferPct: 0.12 },
  { id: 10, name: 'Zitadelle', shape: 'layers', pattern: 'sectors', size: { x: 16, y: 12, z: 16 }, colors: 6, seed: 1010, bufferPct: 0.1 },
];

export const LEVELS: readonly Level[] = LEVEL_SPECS.map(generateLevel);
