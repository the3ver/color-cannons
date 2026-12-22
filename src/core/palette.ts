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
export const WORLD_PALETTES: Readonly<Record<number, readonly number[]>> = {
  // Blumenwiese: Himbeere, Ringelblume, Butterblume, Frühlingsgrün, Kornblume, Flieder
  1: [0xbf0062, 0xe86a00, 0xffeb5c, 0x3fd86a, 0x2960a3, 0xc77bed],
  // Wüste: Ziegel, Terrakotta, Safran, Kaktus, Oase, Abendpflaume
  2: [0xb3261e, 0xee8a2e, 0xf6c21a, 0x4f8f3a, 0x43b9d0, 0x9c3487],
  // Eiswelt: Polarrot, Bernstein, Polarlicht-Gelb, Polarlicht-Grün, Gletscherblau, Polarnacht-Violett
  3: [0xb80045, 0xcb7900, 0xddd000, 0x07b888, 0x1a98ff, 0x6e28a8],
  // Vulkanwelt: Magma, Lava, Glut, Schwefelgrün, Stichflamme, Amethyst
  4: [0xbf024c, 0xfe8100, 0xfff070, 0x36c868, 0x2796e8, 0x7a05d4],
  // Korallenriff: Koralle, Clownfisch, Sonnenstrahl, Seegras, Lagune, Qualle
  5: [0xd6245a, 0xff7a2e, 0xffd84a, 0x3ccf7a, 0x2ec4ff, 0x9d5cff],
  // Weltraum: Roter Riese, Jupiter, Sternenlicht, Polarlicht, Neptun, Nebel
  6: [0xe0245e, 0xff8a30, 0xffea80, 0x2ed8a3, 0x4db4ff, 0x9a4dff],
};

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
