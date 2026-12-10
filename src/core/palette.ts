import type { ColorId } from './types';

export interface PaletteEntry {
  id: ColorId;
  name: string;
  /** sRGB as 0xRRGGBB */
  hex: number;
}

export const PALETTE: readonly PaletteEntry[] = [
  { id: 0, name: 'rot', hex: 0xff4d6d },
  { id: 1, name: 'orange', hex: 0xff9f1c },
  { id: 2, name: 'gelb', hex: 0xffd60a },
  { id: 3, name: 'grün', hex: 0x52d273 },
  { id: 4, name: 'blau', hex: 0x3a86ff },
  { id: 5, name: 'lila', hex: 0x9b5de5 },
];

export function colorHex(id: ColorId): number {
  const entry = PALETTE[id];
  if (!entry) throw new Error(`unknown color ${id}`);
  return entry.hex;
}

export function isColorId(n: number): n is ColorId {
  return Number.isInteger(n) && n >= 0 && n < PALETTE.length;
}
