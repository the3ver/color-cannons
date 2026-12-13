import type { Level, LevelKind } from '../core/types';
import { generateLevel, type LevelSpec } from './generator';

export const LEVEL_SPECS: readonly (LevelSpec & { kind: LevelKind })[] = [
  { id: 1, name: 'Würfelstart', kind: 'fun', shape: 'box', pattern: 'checker', size: { x: 5, y: 4, z: 5 }, colors: 3, seed: 101, bufferPct: 0.2 },
  { id: 2, name: 'Kleine Pyramide', kind: 'fun', shape: 'pyramid', pattern: 'rings', size: { x: 7, y: 5, z: 7 }, colors: 3, seed: 202, bufferPct: 0.19 },
  { id: 3, name: 'Farbkugel', kind: 'fun', shape: 'sphere', pattern: 'sectors', size: { x: 7, y: 7, z: 7 }, colors: 4, seed: 303, bufferPct: 0.18 },
  { id: 4, name: 'Schichtenturm', kind: 'puzzle', shape: 'layers', pattern: 'band-shells', size: { x: 9, y: 7, z: 9 }, colors: 4, seed: 404, bufferPct: 0.17 },
  { id: 5, name: 'Schachblock', kind: 'puzzle', shape: 'box', pattern: 'shells', size: { x: 8, y: 7, z: 8 }, colors: 4, seed: 505, bufferPct: 0.16 },
  { id: 6, name: 'Stufenpyramide', kind: 'fun', shape: 'pyramid', pattern: 'stripes', size: { x: 11, y: 8, z: 11 }, colors: 5, seed: 606, bufferPct: 0.15 },
  { id: 7, name: 'Ringkugel', kind: 'puzzle', shape: 'sphere', pattern: 'shells', size: { x: 11, y: 11, z: 11 }, colors: 5, seed: 707, bufferPct: 0.14 },
  { id: 8, name: 'Pagode', kind: 'puzzle', shape: 'layers', pattern: 'cap-shells', size: { x: 13, y: 10, z: 13 }, colors: 5, seed: 808, bufferPct: 0.13 },
  { id: 9, name: 'Musterkugel', kind: 'fun', shape: 'sphere', pattern: 'sectors', size: { x: 13, y: 12, z: 13 }, colors: 6, seed: 909, bufferPct: 0.12 },
  { id: 10, name: 'Zitadelle', kind: 'puzzle', shape: 'layers', pattern: 'cap-shells', size: { x: 16, y: 12, z: 16 }, colors: 6, seed: 1010, bufferPct: 0.11 },
  { id: 11, name: 'Kreuzturm', kind: 'puzzle', shape: 'cross', pattern: 'band-shells', size: { x: 16, y: 11, z: 16 }, colors: 6, seed: 1111, bufferPct: 0.11 },
  { id: 12, name: 'Vulkankegel', kind: 'fun', shape: 'cone', pattern: 'stripes', size: { x: 18, y: 18, z: 18 }, colors: 6, seed: 1212, bufferPct: 0.11 },
  { id: 13, name: 'Sternwarte', kind: 'puzzle', shape: 'dome', pattern: 'shells', size: { x: 17, y: 12, z: 17 }, colors: 6, seed: 1313, bufferPct: 0.11 },
  { id: 14, name: 'Kristall', kind: 'puzzle', shape: 'diamond', pattern: 'cap-shells', size: { x: 20, y: 20, z: 20 }, colors: 6, seed: 1414, bufferPct: 0.11 },
  { id: 15, name: 'Sternenturm', kind: 'fun', shape: 'star', pattern: 'sectors', size: { x: 21, y: 16, z: 21 }, colors: 6, seed: 1515, bufferPct: 0.11 },
  { id: 16, name: 'Achteckturm', kind: 'puzzle', shape: 'octagon', pattern: 'shells', size: { x: 18, y: 11, z: 18 }, colors: 6, seed: 1616, bufferPct: 0.11 },
  { id: 17, name: 'Tempel', kind: 'puzzle', shape: 'ziggurat', pattern: 'cap-shells', size: { x: 20, y: 13, z: 20 }, colors: 6, seed: 1717, bufferPct: 0.11 },
  { id: 18, name: 'Obelisk', kind: 'fun', shape: 'obelisk', pattern: 'stripes', size: { x: 16, y: 22, z: 16 }, colors: 6, seed: 1818, bufferPct: 0.11 },
  { id: 19, name: 'Festung', kind: 'puzzle', shape: 'castle', pattern: 'cap-shells', size: { x: 22, y: 12, z: 22 }, colors: 6, seed: 1919, bufferPct: 0.11 },
  { id: 20, name: 'Koloss', kind: 'puzzle', shape: 'layers', pattern: 'shells', size: { x: 24, y: 14, z: 24 }, colors: 6, seed: 2020, bufferPct: 0.1 },
  { id: 21, name: 'Sternenkrone', kind: 'fun', shape: 'star', pattern: 'sectors', size: { x: 24, y: 20, z: 24 }, colors: 6, seed: 2121, bufferPct: 0.1 },
  { id: 22, name: 'Große Pyramide', kind: 'puzzle', shape: 'pyramid', pattern: 'shells', size: { x: 24, y: 18, z: 24 }, colors: 6, seed: 2222, bufferPct: 0.1 },
  { id: 23, name: 'Stufentempel', kind: 'puzzle', shape: 'ziggurat', pattern: 'cap-shells', size: { x: 22, y: 16, z: 22 }, colors: 6, seed: 2323, bufferPct: 0.1 },
  { id: 24, name: 'Kuppelhalle', kind: 'fun', shape: 'dome', pattern: 'stripes', size: { x: 22, y: 16, z: 22 }, colors: 6, seed: 2424, bufferPct: 0.1 },
  { id: 25, name: 'Himmelsturm', kind: 'puzzle', shape: 'layers', pattern: 'band-shells', size: { x: 24, y: 20, z: 24 }, colors: 6, seed: 2525, bufferPct: 0.1 },
  { id: 26, name: 'Kernkuppel', kind: 'puzzle', shape: 'dome', pattern: 'cap-shells', size: { x: 22, y: 19, z: 22 }, colors: 6, seed: 2628, bufferPct: 0.1 },
  { id: 27, name: 'Zitadellenburg', kind: 'fun', shape: 'castle', pattern: 'sectors', size: { x: 24, y: 16, z: 24 }, colors: 6, seed: 2727, bufferPct: 0.1 },
  { id: 28, name: 'Monolith', kind: 'puzzle', shape: 'obelisk', pattern: 'band-shells', size: { x: 20, y: 24, z: 20 }, colors: 6, seed: 2828, bufferPct: 0.1 },
  { id: 29, name: 'Schatzkammer', kind: 'puzzle', shape: 'octagon', pattern: 'cap-shells', size: { x: 22, y: 16, z: 22 }, colors: 6, seed: 2929, bufferPct: 0.1 },
  { id: 30, name: 'Titanenkuppel', kind: 'puzzle', shape: 'dome', pattern: 'cap-shells', size: { x: 24, y: 20, z: 23 }, colors: 6, seed: 3030, bufferPct: 0.1 },
];

const levelCache = new Map<number, Level>();

/** Lazily generates and caches the level for 1-based `id`. */
export function getLevel(id: number): Level | undefined {
  const spec = LEVEL_SPECS[id - 1];
  if (!spec) return undefined;
  let level = levelCache.get(id);
  if (!level) {
    level = generateLevel(spec);
    levelCache.set(id, level);
  }
  return level;
}

function parseIndex(prop: string | symbol): number {
  if (typeof prop !== 'string') return -1;
  const i = Number(prop);
  return Number.isInteger(i) && i >= 0 && i < LEVEL_SPECS.length && String(i) === prop ? i : -1;
}

/** Lazily populated view of all shipped levels (generates each level on first index access). */
export const LEVELS: readonly Level[] = new Proxy(new Array<Level>(LEVEL_SPECS.length), {
  get(target, prop, receiver) {
    const i = parseIndex(prop);
    if (i >= 0) return getLevel(i + 1);
    return Reflect.get(target, prop, receiver);
  },
  has(target, prop) {
    if (parseIndex(prop) >= 0) return true;
    return Reflect.has(target, prop);
  },
  ownKeys() {
    return [...Array.from({ length: LEVEL_SPECS.length }, (_, i) => String(i)), 'length'];
  },
  getOwnPropertyDescriptor(target, prop) {
    const i = parseIndex(prop);
    if (i >= 0) return { value: getLevel(i + 1), writable: false, enumerable: true, configurable: true };
    return Reflect.getOwnPropertyDescriptor(target, prop);
  },
});
