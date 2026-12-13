import type { Level, LevelKind } from '../core/types';
import { generateLevel, type LevelSpec } from './generator';

export const LEVEL_SPECS: readonly (LevelSpec & { kind: LevelKind })[] = [
  // Welt 1: Anfang (1–25)
  { id: 1, name: 'Würfelstart', kind: 'fun', shape: 'box', pattern: 'checker', size: { x: 5, y: 4, z: 5 }, colors: 3, seed: 101 },
  { id: 2, name: 'Kleine Pyramide', kind: 'fun', shape: 'pyramid', pattern: 'rings', size: { x: 8, y: 6, z: 8 }, colors: 3, seed: 205 },
  { id: 3, name: 'Farbkugel', kind: 'fun', shape: 'sphere', pattern: 'sectors', size: { x: 8, y: 8, z: 8 }, colors: 4, seed: 303 },
  { id: 4, name: 'Schichtenturm', kind: 'puzzle', shape: 'layers', pattern: 'band-shells', size: { x: 10, y: 8, z: 10 }, colors: 4, seed: 404 },
  { id: 5, name: 'Zauberwürfel', kind: 'fun', shape: 'cube', pattern: 'magic-cube', size: { x: 9, y: 9, z: 9 }, colors: 4, seed: 505 },
  { id: 6, name: 'Schachblock', kind: 'puzzle', shape: 'box', pattern: 'shells', size: { x: 10, y: 8, z: 10 }, colors: 5, seed: 606 },
  { id: 7, name: 'Ringkugel', kind: 'puzzle', shape: 'sphere', pattern: 'shells', size: { x: 12, y: 12, z: 12 }, colors: 5, seed: 707 },
  { id: 8, name: 'Stufenpyramide', kind: 'fun', shape: 'pyramid', pattern: 'spiral', size: { x: 13, y: 9, z: 13 }, colors: 5, seed: 808 },
  { id: 9, name: 'Matroschka', kind: 'puzzle', shape: 'matryoshka', pattern: 'cap-shells', size: { x: 13, y: 15, z: 13 }, colors: 5, seed: 909 },
  { id: 10, name: 'Pagode', kind: 'puzzle', shape: 'layers', pattern: 'cap-shells', size: { x: 15, y: 12, z: 15 }, colors: 6, seed: 1010 },
  { id: 11, name: 'Kreuzturm', kind: 'puzzle', shape: 'cross', pattern: 'band-shells', size: { x: 16, y: 11, z: 16 }, colors: 6, seed: 1111 },
  { id: 12, name: 'Vulkankegel', kind: 'fun', shape: 'cone', pattern: 'stripes', size: { x: 17, y: 17, z: 17 }, colors: 6, seed: 1212 },
  { id: 13, name: 'Mampferblock', kind: 'puzzle', shape: 'cube', pattern: 'chomper-core', size: { x: 12, y: 12, z: 12 }, colors: 6, seed: 1313 },
  { id: 14, name: 'Sternwarte', kind: 'puzzle', shape: 'dome', pattern: 'wave-shells', size: { x: 17, y: 13, z: 17 }, colors: 6, seed: 1414 },
  { id: 15, name: 'Münzrausch', kind: 'bonus', shape: 'box', pattern: 'checker', size: { x: 14, y: 11, z: 14 }, colors: 6, seed: 1515 },
  { id: 16, name: 'Kristall', kind: 'puzzle', shape: 'diamond', pattern: 'cap-shells', size: { x: 20, y: 20, z: 20 }, colors: 6, seed: 1616 },
  { id: 17, name: 'Sternenturm', kind: 'fun', shape: 'star', pattern: 'sectors', size: { x: 19, y: 15, z: 19 }, colors: 6, seed: 1717 },
  { id: 18, name: 'Achteckturm', kind: 'puzzle', shape: 'octagon', pattern: 'shells', size: { x: 17, y: 12, z: 17 }, colors: 6, seed: 1818 },
  { id: 19, name: 'Sanduhr', kind: 'puzzle', shape: 'hourglass', pattern: 'wave-shells', size: { x: 19, y: 19, z: 19 }, colors: 6, seed: 1919 },
  { id: 20, name: 'Prisma', kind: 'fun', shape: 'prism', pattern: 'stripes', size: { x: 17, y: 14, z: 17 }, colors: 6, seed: 2020 },
  { id: 21, name: 'Tempel', kind: 'puzzle', shape: 'ziggurat', pattern: 'cap-shells', size: { x: 20, y: 13, z: 20 }, colors: 6, seed: 2121 },
  { id: 22, name: 'Leuchtturm', kind: 'puzzle', shape: 'lighthouse', pattern: 'band-shells', size: { x: 18, y: 20, z: 18 }, colors: 6, seed: 2222 },
  { id: 23, name: 'Obelisk', kind: 'fun', shape: 'obelisk', pattern: 'stripes', size: { x: 15, y: 21, z: 15 }, colors: 6, seed: 2323 },
  { id: 24, name: 'D20-Kristall', kind: 'puzzle', shape: 'd20', pattern: 'shells', size: { x: 18, y: 18, z: 18 }, colors: 6, seed: 2424 },
  { id: 25, name: 'Königskrone', kind: 'puzzle', shape: 'crown', pattern: 'band-shells', size: { x: 19, y: 16, z: 19 }, colors: 6, seed: 2525 },

  // Welt 2: Aufstieg (26–50)
  { id: 26, name: 'Festung', kind: 'puzzle', shape: 'castle', pattern: 'cap-shells', size: { x: 20, y: 13, z: 20 }, colors: 6, seed: 2626 },
  { id: 27, name: 'Goldkammer', kind: 'bonus', shape: 'octagon', pattern: 'rings', size: { x: 15, y: 12, z: 15 }, colors: 6, seed: 2727 },
  { id: 28, name: 'Sphinx', kind: 'puzzle', shape: 'sphinx', pattern: 'wave-shells', size: { x: 20, y: 18, z: 22 }, colors: 6, seed: 2828 },
  { id: 29, name: 'Kolosseum', kind: 'fun', shape: 'colosseum', pattern: 'sectors', size: { x: 21, y: 14, z: 21 }, colors: 6, seed: 2929 },
  { id: 30, name: 'Zitadelle', kind: 'puzzle', shape: 'layers', pattern: 'shells', size: { x: 22, y: 15, z: 22 }, colors: 6, seed: 3030 },
  { id: 31, name: 'Farbwürfel', kind: 'fun', shape: 'cube', pattern: 'magic-cube', size: { x: 12, y: 12, z: 12 }, colors: 6, seed: 3131 },
  { id: 32, name: 'Große Pyramide', kind: 'puzzle', shape: 'pyramid', pattern: 'shells', size: { x: 23, y: 17, z: 23 }, colors: 6, seed: 3232 },
  { id: 33, name: 'Kuppelsaal', kind: 'puzzle', shape: 'dome', pattern: 'wave-shells', size: { x: 20, y: 15, z: 20 }, colors: 6, seed: 3333 },
  { id: 34, name: 'Sternenkrone', kind: 'fun', shape: 'star', pattern: 'sectors', size: { x: 23, y: 18, z: 23 }, colors: 6, seed: 3434 },
  { id: 35, name: 'Große Matroschka', kind: 'puzzle', shape: 'matryoshka', pattern: 'shells', size: { x: 20, y: 22, z: 20 }, colors: 6, seed: 3535 },
  { id: 36, name: 'Stufentempel', kind: 'puzzle', shape: 'ziggurat', pattern: 'cap-shells', size: { x: 22, y: 15, z: 22 }, colors: 6, seed: 3636 },
  { id: 37, name: 'Wachturm', kind: 'puzzle', shape: 'lighthouse', pattern: 'wave-shells', size: { x: 20, y: 22, z: 20 }, colors: 6, seed: 3737 },
  { id: 38, name: 'Münzsturm', kind: 'bonus', shape: 'castle', pattern: 'checker', size: { x: 18, y: 12, z: 18 }, colors: 6, seed: 3838 },
  { id: 39, name: 'Mampferfestung', kind: 'puzzle', shape: 'box', pattern: 'chomper-core', size: { x: 17, y: 15, z: 17 }, colors: 6, seed: 3939 },
  { id: 40, name: 'Wirbelkegel', kind: 'fun', shape: 'cone', pattern: 'stripes', size: { x: 23, y: 23, z: 23 }, colors: 6, seed: 4040 },
  { id: 41, name: 'Monolith', kind: 'puzzle', shape: 'obelisk', pattern: 'band-shells', size: { x: 18, y: 23, z: 18 }, colors: 6, seed: 4141 },
  { id: 42, name: 'Schatzkammer', kind: 'puzzle', shape: 'octagon', pattern: 'cap-shells', size: { x: 20, y: 15, z: 20 }, colors: 6, seed: 4242 },
  { id: 43, name: 'Kristallprisma', kind: 'puzzle', shape: 'prism', pattern: 'wave-shells', size: { x: 21, y: 17, z: 21 }, colors: 6, seed: 4343 },
  { id: 44, name: 'Arena', kind: 'fun', shape: 'colosseum', pattern: 'stripes', size: { x: 23, y: 16, z: 23 }, colors: 6, seed: 4444 },
  { id: 45, name: 'Zwanzigflächner', kind: 'puzzle', shape: 'd20', pattern: 'cap-shells', size: { x: 21, y: 21, z: 21 }, colors: 6, seed: 4545 },
  { id: 46, name: 'Zeitglas', kind: 'puzzle', shape: 'hourglass', pattern: 'shells', size: { x: 23, y: 23, z: 23 }, colors: 6, seed: 4646 },
  { id: 47, name: 'Himmelsburg', kind: 'fun', shape: 'castle', pattern: 'sectors', size: { x: 23, y: 15, z: 23 }, colors: 6, seed: 4747 },
  { id: 48, name: 'Große Sphinx', kind: 'puzzle', shape: 'sphinx', pattern: 'wave-shells', size: { x: 24, y: 20, z: 24 }, colors: 6, seed: 4848 },
  { id: 49, name: 'Schatzregen', kind: 'bonus', shape: 'dome', pattern: 'rings', size: { x: 17, y: 14, z: 17 }, colors: 6, seed: 4949 },
  { id: 50, name: 'Himmelsturm', kind: 'puzzle', shape: 'layers', pattern: 'cap-shells', size: { x: 24, y: 20, z: 24 }, colors: 6, seed: 5050 },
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
