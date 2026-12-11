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
  { id: 11, name: 'Kreuzturm', shape: 'cross', pattern: 'stripes', size: { x: 16, y: 11, z: 16 }, colors: 6, seed: 1111, bufferPct: 0.1 },
  { id: 12, name: 'Vulkankegel', shape: 'cone', pattern: 'rings', size: { x: 18, y: 18, z: 18 }, colors: 6, seed: 1212, bufferPct: 0.1 },
  { id: 13, name: 'Sternwarte', shape: 'dome', pattern: 'sectors', size: { x: 17, y: 12, z: 17 }, colors: 6, seed: 1313, bufferPct: 0.1 },
  { id: 14, name: 'Kristall', shape: 'diamond', pattern: 'stripes', size: { x: 20, y: 20, z: 20 }, colors: 6, seed: 1414, bufferPct: 0.1 },
  { id: 15, name: 'Sternenturm', shape: 'star', pattern: 'checker', size: { x: 21, y: 16, z: 21 }, colors: 6, seed: 1515, bufferPct: 0.1 },
  { id: 16, name: 'Achteckturm', shape: 'octagon', pattern: 'rings', size: { x: 18, y: 11, z: 18 }, colors: 6, seed: 1616, bufferPct: 0.1 },
  { id: 17, name: 'Tempel', shape: 'ziggurat', pattern: 'sectors', size: { x: 20, y: 13, z: 20 }, colors: 6, seed: 1717, bufferPct: 0.1 },
  { id: 18, name: 'Obelisk', shape: 'obelisk', pattern: 'checker', size: { x: 16, y: 22, z: 16 }, colors: 6, seed: 1818, bufferPct: 0.1 },
  { id: 19, name: 'Festung', shape: 'castle', pattern: 'stripes', size: { x: 22, y: 12, z: 22 }, colors: 6, seed: 1919, bufferPct: 0.1 },
  { id: 20, name: 'Koloss', shape: 'layers', pattern: 'rings', size: { x: 24, y: 14, z: 24 }, colors: 6, seed: 2020, bufferPct: 0.1 },
];

export const LEVELS: readonly Level[] = LEVEL_SPECS.map(generateLevel);
