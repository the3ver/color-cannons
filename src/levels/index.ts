import type { Level, LevelKind } from '../core/types';
import { generateLevel, type LevelSpec } from './generator';

export const LEVEL_SPECS: readonly (LevelSpec & { kind: LevelKind })[] = [
  // Welt 1: Blumenwiese (1–25)
  { id: 1, name: 'Würfelstart', kind: 'fun', shape: 'box', pattern: 'checker', size: { x: 5, y: 4, z: 5 }, colors: 3, seed: 101 },
  { id: 2, name: 'Kleine Pyramide', kind: 'fun', shape: 'pyramid', pattern: 'rings', size: { x: 8, y: 6, z: 8 }, colors: 3, seed: 205 },
  { id: 3, name: 'Farbkugel', kind: 'fun', shape: 'sphere', pattern: 'sectors', size: { x: 8, y: 8, z: 8 }, colors: 4, seed: 303 },
  { id: 4, name: 'Schichtenturm', kind: 'puzzle', shape: 'layers', pattern: 'band-shells', size: { x: 10, y: 8, z: 10 }, colors: 4, seed: 404 },
  { id: 5, name: 'Zauberwürfel', kind: 'fun', shape: 'cube', pattern: 'magic-cube', size: { x: 9, y: 9, z: 9 }, colors: 4, seed: 505, mechanics: { colorCombo: true } },
  { id: 6, name: 'Schachblock', kind: 'puzzle', shape: 'box', pattern: 'shells', size: { x: 10, y: 8, z: 10 }, colors: 5, seed: 606 },
  { id: 7, name: 'Ringkugel', kind: 'puzzle', shape: 'sphere', pattern: 'shells', size: { x: 12, y: 12, z: 12 }, colors: 5, seed: 707 },
  { id: 8, name: 'Stufenpyramide', kind: 'fun', shape: 'pyramid', pattern: 'spiral', size: { x: 13, y: 9, z: 13 }, colors: 5, seed: 808 },
  { id: 9, name: 'Matroschka', kind: 'puzzle', shape: 'matryoshka', pattern: 'cap-shells', size: { x: 13, y: 15, z: 13 }, colors: 5, seed: 909 },
  { id: 10, name: 'Pagode', kind: 'puzzle', shape: 'layers', pattern: 'cap-shells', size: { x: 15, y: 12, z: 15 }, colors: 6, seed: 1010, mechanics: { lockStones: true } },
  { id: 11, name: 'Blütenhof', kind: 'puzzle', shape: 'atrium', pattern: 'niche-shells', size: { x: 15, y: 13, z: 15 }, colors: 6, seed: 1111 },
  { id: 12, name: 'Blütenkrone', kind: 'fun', shape: 'flower', pattern: 'motif', size: { x: 17, y: 17, z: 17 }, colors: 6, seed: 1212 },
  { id: 13, name: 'Mampferblock', kind: 'puzzle', shape: 'cube', pattern: 'chomper-core', size: { x: 12, y: 12, z: 12 }, colors: 6, seed: 1313 },
  { id: 14, name: 'Sternwarte', kind: 'puzzle', shape: 'dome', pattern: 'wave-shells', size: { x: 17, y: 13, z: 17 }, colors: 6, seed: 1414, mechanics: { twoStage: true } },
  {
    id: 15,
    name: 'Münzrausch',
    kind: 'bonus',
    shape: 'box',
    pattern: 'checker',
    size: { x: 14, y: 11, z: 14 },
    colors: 6,
    seed: 1515,
    mechanics: { marks: ['rocket', 'coin', 'time'], coinChain: true },
  },
  { id: 16, name: 'Kristall', kind: 'puzzle', shape: 'diamond', pattern: 'cap-shells', size: { x: 20, y: 20, z: 20 }, colors: 6, seed: 1616, mechanics: { slots: 3, lockedColumn: { column: 2, keyColor: 5 } } },
  // Seed 1719 (statt 1717): 1717/1718 lagen bei Gierig-Quote unter dem >= 95%-Ziel.
  { id: 17, name: 'Herzens-Piñata', kind: 'fun', shape: 'cube', pattern: 'pinata', size: { x: 14, y: 14, z: 14 }, colors: 6, seed: 1719 },
  { id: 18, name: 'Blütenkelch', kind: 'puzzle', shape: 'chalice', pattern: 'niche-shells', size: { x: 16, y: 15, z: 16 }, colors: 6, seed: 1818 },
  { id: 19, name: 'Sanduhr', kind: 'puzzle', shape: 'hourglass', pattern: 'wave-shells', size: { x: 19, y: 19, z: 19 }, colors: 6, seed: 1919 },
  { id: 20, name: 'Wiesenblume', kind: 'fun', shape: 'flower', pattern: 'motif', size: { x: 22, y: 20, z: 22 }, colors: 6, seed: 2020 },
  { id: 21, name: 'Tempel', kind: 'puzzle', shape: 'ziggurat', pattern: 'cap-shells', size: { x: 20, y: 13, z: 20 }, colors: 6, seed: 2121 },
  { id: 22, name: 'Leuchtturm', kind: 'puzzle', shape: 'lighthouse', pattern: 'band-shells', size: { x: 18, y: 20, z: 18 }, colors: 6, seed: 2222, mechanics: { lockedColumn: { column: 3, keyColor: 1 } } },
  { id: 23, name: 'Obelisk', kind: 'fun', shape: 'obelisk', pattern: 'stripes', size: { x: 15, y: 21, z: 15 }, colors: 6, seed: 2323, mechanics: { marks: ['rocket', 'resonance', 'drill'] } },
  { id: 24, name: 'D20-Kristall', kind: 'puzzle', shape: 'd20', pattern: 'shells', size: { x: 18, y: 18, z: 18 }, colors: 6, seed: 2424, mechanics: { twoStage: true } },
  { id: 25, name: 'Königskrone', kind: 'puzzle', shape: 'crown', pattern: 'band-shells', size: { x: 19, y: 16, z: 19 }, colors: 6, seed: 2525 },

  // Welt 2: Wüste (26–50)
  { id: 26, name: 'Festung', kind: 'puzzle', shape: 'castle', pattern: 'cap-shells', size: { x: 20, y: 13, z: 20 }, colors: 6, seed: 2626, mechanics: { twoStage: true } },
  {
    id: 27,
    name: 'Goldkammer',
    kind: 'bonus',
    shape: 'octagon',
    pattern: 'rings',
    size: { x: 15, y: 12, z: 15 },
    colors: 6,
    seed: 2727,
    mechanics: { marks: ['rocket', 'coin', 'treasure'], coinChain: true },
  },
  { id: 28, name: 'Sphinx', kind: 'puzzle', shape: 'sphinx', pattern: 'wave-shells', size: { x: 20, y: 18, z: 22 }, colors: 6, seed: 2828 },
  { id: 29, name: 'Kolosseum', kind: 'fun', shape: 'colosseum', pattern: 'sectors', size: { x: 21, y: 14, z: 21 }, colors: 6, seed: 2929, mechanics: { marks: ['rocket', 'resonance'] } },
  { id: 30, name: 'Zitadelle', kind: 'puzzle', shape: 'layers', pattern: 'shells', size: { x: 22, y: 15, z: 22 }, colors: 6, seed: 3030 },
  { id: 31, name: 'Farbwürfel', kind: 'fun', shape: 'cube', pattern: 'magic-cube', size: { x: 12, y: 12, z: 12 }, colors: 6, seed: 3131, mechanics: { colorCombo: true } },
  { id: 32, name: 'Große Pyramide', kind: 'puzzle', shape: 'pyramid', pattern: 'shells', size: { x: 23, y: 17, z: 23 }, colors: 6, seed: 3232, mechanics: { lockStones: true } },
  // Seed 3334 (statt 3333): 3333 lief im allowDiscard-Bot in eine Discard-Schleife.
  { id: 33, name: 'Oasenbogen', kind: 'puzzle', shape: 'pavilion', pattern: 'niche-shells', size: { x: 18, y: 16, z: 18 }, colors: 6, seed: 3334 },
  { id: 34, name: 'Wüstenkaktus', kind: 'fun', shape: 'cactus', pattern: 'motif', size: { x: 21, y: 21, z: 21 }, colors: 6, seed: 3434 },
  { id: 35, name: 'Große Matroschka', kind: 'puzzle', shape: 'matryoshka', pattern: 'shells', size: { x: 20, y: 22, z: 20 }, colors: 6, seed: 3535, mechanics: { slots: 3, lockedColumn: { column: 2, keyColor: 1 } } },
  { id: 36, name: 'Stufentempel', kind: 'puzzle', shape: 'ziggurat', pattern: 'cap-shells', size: { x: 22, y: 15, z: 22 }, colors: 6, seed: 3636 },
  { id: 37, name: 'Wachturm', kind: 'puzzle', shape: 'lighthouse', pattern: 'wave-shells', size: { x: 20, y: 22, z: 20 }, colors: 6, seed: 3737 },
  {
    id: 38,
    name: 'Münzsturm',
    kind: 'bonus',
    shape: 'castle',
    pattern: 'checker',
    size: { x: 18, y: 12, z: 18 },
    colors: 6,
    seed: 3838,
    mechanics: { marks: ['rocket', 'coin', 'time'], chainRockets: true },
  },
  { id: 39, name: 'Mampferfestung', kind: 'puzzle', shape: 'box', pattern: 'chomper-core', size: { x: 17, y: 15, z: 17 }, colors: 6, seed: 3939 },
  { id: 40, name: 'Sternen-Piñata', kind: 'fun', shape: 'sphere', pattern: 'pinata', size: { x: 18, y: 18, z: 18 }, colors: 6, seed: 4040 },
  { id: 41, name: 'Monolith', kind: 'puzzle', shape: 'obelisk', pattern: 'band-shells', size: { x: 18, y: 23, z: 18 }, colors: 6, seed: 4141, mechanics: { lockedColumn: { column: 3, keyColor: 3 } } },
  { id: 42, name: 'Wüstenhof', kind: 'puzzle', shape: 'atrium', pattern: 'niche-shells', size: { x: 19, y: 16, z: 19 }, colors: 6, seed: 4242 },
  { id: 43, name: 'Kristallprisma', kind: 'puzzle', shape: 'prism', pattern: 'wave-shells', size: { x: 21, y: 17, z: 21 }, colors: 6, seed: 4343, mechanics: { twoStage: true } },
  { id: 44, name: 'Saguaro', kind: 'fun', shape: 'cactus', pattern: 'motif', size: { x: 22, y: 22, z: 22 }, colors: 6, seed: 4444 },
  { id: 45, name: 'Zwanzigflächner', kind: 'puzzle', shape: 'd20', pattern: 'cap-shells', size: { x: 21, y: 21, z: 21 }, colors: 6, seed: 4545, mechanics: { lockStones: true } },
  { id: 46, name: 'Zeitglas', kind: 'puzzle', shape: 'hourglass', pattern: 'shells', size: { x: 23, y: 23, z: 23 }, colors: 6, seed: 4646 },
  { id: 47, name: 'Himmelsburg', kind: 'fun', shape: 'castle', pattern: 'sectors', size: { x: 23, y: 15, z: 23 }, colors: 6, seed: 4747, mechanics: { marks: ['rocket', 'drill'] } },
  { id: 48, name: 'Große Sphinx', kind: 'puzzle', shape: 'sphinx', pattern: 'wave-shells', size: { x: 24, y: 20, z: 24 }, colors: 6, seed: 4848 },
  {
    id: 49,
    name: 'Schatzregen',
    kind: 'bonus',
    shape: 'dome',
    pattern: 'rings',
    size: { x: 17, y: 14, z: 17 },
    colors: 6,
    seed: 4949,
    mechanics: { marks: ['rocket', 'coin', 'treasure'], chainRockets: true },
  },
  { id: 50, name: 'Himmelsturm', kind: 'puzzle', shape: 'layers', pattern: 'cap-shells', size: { x: 24, y: 20, z: 24 }, colors: 6, seed: 5050 },

  // Welt 3: Eiswelt (51–75)
  { id: 51, name: 'Eispalast', kind: 'puzzle', shape: 'castle', pattern: 'shells', size: { x: 19, y: 19, z: 19 }, colors: 6, seed: 5151, mechanics: { lockStones: true } },
  { id: 52, name: 'Drehkugel', kind: 'fun', shape: 'sphere', pattern: 'sectors', size: { x: 20, y: 20, z: 20 }, colors: 6, seed: 5252, mechanics: { marks: ['rocket', 'resonance'] } },
  { id: 53, name: 'Stufenkreuz', kind: 'puzzle', shape: 'cross', pattern: 'cap-shells', size: { x: 20, y: 20, z: 20 }, colors: 6, seed: 5353, mechanics: { twoStage: true } },
  { id: 54, name: 'Eiskelch', kind: 'puzzle', shape: 'chalice', pattern: 'niche-shells', size: { x: 19, y: 19, z: 19 }, colors: 6, seed: 5454 },
  { id: 55, name: 'Eispinguin', kind: 'fun', shape: 'penguin', pattern: 'motif', size: { x: 20, y: 21, z: 20 }, colors: 6, seed: 5555 },
  { id: 56, name: 'Sonnentempel', kind: 'puzzle', shape: 'ziggurat', pattern: 'wave-shells', size: { x: 21, y: 20, z: 21 }, colors: 6, seed: 5656, mechanics: { slots: 3, lockedColumn: { column: 2, keyColor: 3 } } },
  { id: 57, name: 'Mampferturm', kind: 'puzzle', shape: 'cube', pattern: 'chomper-core', size: { x: 17, y: 17, z: 17 }, colors: 6, seed: 5757 },
  // Seed 5859 (statt 5858): 5858 lag bei Gierig-Quote unter dem Fun-Gate.
  { id: 58, name: 'Eiskern-Piñata', kind: 'fun', shape: 'octagon', pattern: 'pinata', size: { x: 18, y: 18, z: 18 }, colors: 6, seed: 5859 },
  { id: 59, name: 'Kaiserkugel', kind: 'puzzle', shape: 'sphere', pattern: 'cap-shells', size: { x: 21, y: 21, z: 21 }, colors: 6, seed: 5959, mechanics: { lockStones: true } },
  { id: 60, name: 'Sternenpalast', kind: 'puzzle', shape: 'star', pattern: 'band-shells', size: { x: 24, y: 24, z: 24 }, colors: 6, seed: 6060 },
  {
    id: 61,
    name: 'Goldrausch',
    kind: 'bonus',
    shape: 'prism',
    pattern: 'checker',
    size: { x: 16, y: 14, z: 16 },
    colors: 6,
    seed: 6161,
    mechanics: { marks: ['rocket', 'coin', 'treasure'], coinChain: true },
  },
  { id: 62, name: 'Wellenkrone', kind: 'puzzle', shape: 'crown', pattern: 'cap-shells', size: { x: 21, y: 21, z: 21 }, colors: 6, seed: 6262 },
  { id: 63, name: 'Meisterwürfel', kind: 'fun', shape: 'cube', pattern: 'magic-cube', size: { x: 18, y: 15, z: 18 }, colors: 6, seed: 6363, mechanics: { colorCombo: true } },
  { id: 64, name: 'Eisbogen', kind: 'puzzle', shape: 'pavilion', pattern: 'niche-shells', size: { x: 19, y: 18, z: 19 }, colors: 6, seed: 6464 },
  { id: 65, name: 'Pharaonensphinx', kind: 'puzzle', shape: 'sphinx', pattern: 'cap-shells', size: { x: 24, y: 23, z: 24 }, colors: 6, seed: 6565 },
  { id: 66, name: 'Kaiserpinguin', kind: 'fun', shape: 'penguin', pattern: 'motif', size: { x: 22, y: 22, z: 22 }, colors: 6, seed: 6666 },
  { id: 67, name: 'Himmelsleuchtturm', kind: 'puzzle', shape: 'lighthouse', pattern: 'band-shells', size: { x: 23, y: 23, z: 23 }, colors: 6, seed: 6767, mechanics: { slots: 3 } },
  { id: 68, name: 'Kristallkegel', kind: 'fun', shape: 'cone', pattern: 'sectors', size: { x: 24, y: 24, z: 24 }, colors: 6, seed: 6868, mechanics: { marks: ['rocket', 'drill'] } },
  { id: 69, name: 'Meistermatroschka', kind: 'puzzle', shape: 'matryoshka', pattern: 'wave-shells', size: { x: 23, y: 23, z: 23 }, colors: 6, seed: 6969 },
  { id: 70, name: 'Ikosaeder', kind: 'puzzle', shape: 'd20', pattern: 'shells', size: { x: 22, y: 22, z: 22 }, colors: 6, seed: 7070, mechanics: { twoStage: true } },
  { id: 71, name: 'Schicksalsuhr', kind: 'puzzle', shape: 'hourglass', pattern: 'cap-shells', size: { x: 24, y: 24, z: 24 }, colors: 6, seed: 7171 },
  { id: 72, name: 'Gipfelobelisk', kind: 'fun', shape: 'obelisk', pattern: 'stripes', size: { x: 21, y: 21, z: 21 }, colors: 6, seed: 7272, mechanics: { colorCombo: true } },
  {
    id: 73,
    name: 'Münzpalast',
    kind: 'bonus',
    shape: 'ziggurat',
    pattern: 'checker',
    size: { x: 16, y: 12, z: 16 },
    colors: 6,
    seed: 7373,
    mechanics: { marks: ['rocket', 'coin', 'time'], chainRockets: true },
  },
  { id: 74, name: 'Mampferkoloss', kind: 'puzzle', shape: 'box', pattern: 'chomper-core', size: { x: 18, y: 18, z: 18 }, colors: 6, seed: 7474 },
  { id: 75, name: 'Meisterzitadelle', kind: 'puzzle', shape: 'layers', pattern: 'band-shells', size: { x: 23, y: 24, z: 23 }, colors: 6, seed: 7575 },

  // Welt 4: Vulkanwelt (76–100)
  { id: 76, name: 'Diamantspitze', kind: 'fun', shape: 'diamond', pattern: 'sectors', size: { x: 24, y: 24, z: 24 }, colors: 6, seed: 7676, mechanics: { marks: ['rocket', 'resonance'] } },
  { id: 77, name: 'Kaiserfestung', kind: 'puzzle', shape: 'castle', pattern: 'wave-shells', size: { x: 22, y: 21, z: 22 }, colors: 6, seed: 7777 },
  { id: 78, name: 'Vulkankrater', kind: 'puzzle', shape: 'chalice', pattern: 'niche-shells', size: { x: 21, y: 20, z: 21 }, colors: 6, seed: 7878 },
  { id: 79, name: 'Feuervulkan', kind: 'fun', shape: 'volcano', pattern: 'motif', size: { x: 23, y: 22, z: 23 }, colors: 6, seed: 7979 },
  { id: 80, name: 'Kreuzfestung', kind: 'puzzle', shape: 'cross', pattern: 'band-shells', size: { x: 22, y: 22, z: 22 }, colors: 6, seed: 8080, mechanics: { slots: 3, lockedColumn: { column: 2, keyColor: 1 } } },
  { id: 81, name: 'Smaragdprisma', kind: 'puzzle', shape: 'prism', pattern: 'cap-shells', size: { x: 22, y: 21, z: 22 }, colors: 6, seed: 8181, mechanics: { twoStage: true } },
  { id: 82, name: 'Glut-Piñata', kind: 'fun', shape: 'cube', pattern: 'pinata', size: { x: 18, y: 18, z: 18 }, colors: 6, seed: 8282 },
  { id: 83, name: 'Weltentempel', kind: 'puzzle', shape: 'ziggurat', pattern: 'shells', size: { x: 22, y: 22, z: 22 }, colors: 6, seed: 8383, mechanics: { lockStones: true } },
  { id: 84, name: 'Kaiserkrone', kind: 'puzzle', shape: 'crown', pattern: 'cap-shells', size: { x: 23, y: 23, z: 23 }, colors: 6, seed: 8484, mechanics: { slots: 3, lockedColumn: { column: 2, keyColor: 5 } } },
  {
    id: 85,
    name: 'Goldschatz',
    kind: 'bonus',
    shape: 'sphere',
    pattern: 'stripes',
    size: { x: 17, y: 16, z: 17 },
    colors: 6,
    seed: 8585,
    mechanics: { marks: ['rocket', 'coin', 'time', 'treasure'], coinChain: true },
  },
  { id: 86, name: 'Lavahof', kind: 'puzzle', shape: 'atrium', pattern: 'niche-shells', size: { x: 20, y: 20, z: 20 }, colors: 6, seed: 8686 },
  { id: 87, name: 'Große Arena', kind: 'fun', shape: 'colosseum', pattern: 'spiral', size: { x: 23, y: 23, z: 23 }, colors: 6, seed: 8787, mechanics: { colorCombo: true } },
  { id: 88, name: 'Weltenleuchtturm', kind: 'puzzle', shape: 'lighthouse', pattern: 'shells', size: { x: 24, y: 24, z: 24 }, colors: 6, seed: 8888 },
  { id: 89, name: 'Mampferkern', kind: 'puzzle', shape: 'cube', pattern: 'chomper-core', size: { x: 19, y: 19, z: 19 }, colors: 6, seed: 8989 },
  { id: 90, name: 'Cheopspyramide', kind: 'fun', shape: 'pyramid', pattern: 'sectors', size: { x: 24, y: 24, z: 24 }, colors: 6, seed: 9090, mechanics: { marks: ['rocket', 'resonance', 'drill'] } },
  { id: 91, name: 'Kaiser-Matroschka', kind: 'puzzle', shape: 'matryoshka', pattern: 'cap-shells', size: { x: 24, y: 24, z: 24 }, colors: 6, seed: 9191 },
  { id: 92, name: 'Wächter-Sphinx', kind: 'puzzle', shape: 'sphinx', pattern: 'band-shells', size: { x: 24, y: 24, z: 24 }, colors: 6, seed: 9292 },
  { id: 93, name: 'Magmakrater', kind: 'fun', shape: 'volcano', pattern: 'motif', size: { x: 24, y: 22, z: 24 }, colors: 6, seed: 9393 },
  { id: 94, name: 'Kristall-D20', kind: 'puzzle', shape: 'd20', pattern: 'wave-shells', size: { x: 23, y: 23, z: 23 }, colors: 6, seed: 9494, mechanics: { twoStage: true } },
  { id: 95, name: 'Ewigkeitsobelisk', kind: 'puzzle', shape: 'obelisk', pattern: 'shells', size: { x: 22, y: 23, z: 22 }, colors: 6, seed: 9595, mechanics: { lockStones: true } },
  {
    id: 96,
    name: 'Legendenrausch',
    kind: 'bonus',
    shape: 'castle',
    pattern: 'rings',
    size: { x: 17, y: 12, z: 17 },
    colors: 6,
    seed: 9696,
    mechanics: { marks: ['rocket', 'coin', 'time'], coinChain: true, chainRockets: true },
  },
  { id: 97, name: 'Ewige Sanduhr', kind: 'fun', shape: 'hourglass', pattern: 'sectors', size: { x: 24, y: 24, z: 24 }, colors: 6, seed: 9797, mechanics: { colorCombo: true } },
  { id: 98, name: 'Titanenblock', kind: 'puzzle', shape: 'box', pattern: 'chomper-core', size: { x: 19, y: 19, z: 19 }, colors: 6, seed: 9898 },
  { id: 99, name: 'Himmelsfestung', kind: 'fun', shape: 'castle', pattern: 'sectors', size: { x: 22, y: 22, z: 22 }, colors: 6, seed: 9999 },
  { id: 100, name: 'Weltenkrone', kind: 'puzzle', shape: 'layers', pattern: 'cap-shells', size: { x: 24, y: 24, z: 24 }, colors: 6, seed: 100100 },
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
