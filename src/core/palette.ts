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

/** Default hex per ColorId (tutorial, special levels, anything outside a themed world). */
const DEFAULT_HEX: readonly number[] = PALETTE.map((e) => e.hex);

/**
 * Display hex per ColorId for each themed world (`WORLDS` in src/levels/worlds.ts).
 * Only the look changes: ColorId keeps its index and meaning everywhere else.
 */
export const WORLD_PALETTES: Readonly<Record<number, readonly number[]>> = {};

/** Hex values indexed by ColorId for `worldId`; the default palette if the world has no theme. */
export function paletteHex(worldId?: number | null): readonly number[] {
  return (worldId != null ? WORLD_PALETTES[worldId] : undefined) ?? DEFAULT_HEX;
}

export function colorHex(id: ColorId, worldId?: number | null): number {
  const hex = paletteHex(worldId)[id];
  if (hex === undefined) throw new Error(`unknown color ${id}`);
  return hex;
}

export function isColorId(n: number): n is ColorId {
  return Number.isInteger(n) && n >= 0 && n < PALETTE.length;
}
