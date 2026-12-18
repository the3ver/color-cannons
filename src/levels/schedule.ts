import type { LevelMechanics } from '../core/types';

/** Mechaniken je Level (Zeitplan als Daten). Fehlt ein Level, hat es keine Level-Mechanik. */
export const LEVEL_MECHANICS: Readonly<Record<number, LevelMechanics>> = {
  // Welt 1: Blumenwiese (1–25)
  8: { colorCombo: true },
  15: { marks: ['rocket', 'coin'], coinChain: true },
  20: { colorCombo: true },
  23: { colorCombo: true },
  // Welt 2: Wüste (26–50)
  26: { marks: ['rocket', 'coin', 'time'], coinChain: true },
  27: { lockStones: true },
  31: { lockedColumn: { column: 3, keyColor: 1 } },
  32: { colorCombo: true },
  35: { slots: 3 },
  39: { marks: ['rocket', 'coin', 'treasure'], coinChain: true },
  41: { lockedColumn: { column: 3, keyColor: 3 } },
  44: { colorCombo: true },
  45: { lockStones: true },
  46: { slots: 3 },
  48: { lockStones: true, lockedColumn: { column: 3, keyColor: 2 } },
  49: { marks: ['rocket', 'coin', 'time', 'treasure'], coinChain: true },
  // Welt 3: Eiswelt (51–75)
  52: { twoStage: true },
  60: { marks: ['rocket', 'resonance'] },
  61: { marks: ['rocket', 'coin', 'time', 'treasure'], coinChain: true },
  63: { colorCombo: true },
  67: { slots: 3 },
  70: { twoStage: true },
  72: { marks: ['rocket', 'resonance'], colorCombo: true },
  73: { marks: ['rocket', 'coin', 'time'], coinChain: true },
  74: { slots: 3 },
  // Welt 4: Vulkanwelt (76–100)
  77: { marks: ['rocket', 'drill'] },
  81: { marks: ['rocket', 'coin', 'time', 'treasure'], coinChain: true, chainRockets: true },
  83: { lockStones: true },
  85: { twoStage: true },
  87: { colorCombo: true },
  90: { marks: ['rocket', 'resonance', 'drill'] },
  94: { twoStage: true, lockStones: true },
  95: { lockStones: true },
  96: { marks: ['rocket', 'coin', 'time', 'treasure'], coinChain: true, chainRockets: true },
  97: { marks: ['rocket', 'drill'], colorCombo: true },

  99: { marks: ['rocket', 'resonance', 'drill'], colorCombo: true },
  100: { lockedColumn: { column: 3, keyColor: 3 } },
};
