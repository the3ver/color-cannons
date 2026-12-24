/** Look of each world map as data: ground colours, fog and voxel decorations. */

/** Box of a decoration: centre x/z, base y, width/height/depth (tiles) and colour. */
export type DecoBox = readonly [x: number, y: number, z: number, w: number, h: number, d: number, color: number];

export interface Decoration {
  readonly boxes: readonly DecoBox[];
  /** Relative frequency within the theme. */
  readonly weight: number;
}

export interface MapTheme {
  /** Lowest ground: water, ice, lava, craters. */
  readonly low: number;
  /** How strongly the low ground glitters or glows (0..1). */
  readonly glow: number;
  /** Two tones, mixed tile by tile. */
  readonly ground: readonly [number, number];
  readonly hill: number;
  /** Cut faces below the surface. */
  readonly soil: number;
  readonly path: number;
  readonly pad: number;
  readonly fog: number;
  readonly cloud: number;
  /** Share of free tiles that carry a decoration. */
  readonly density: number;
  readonly decorations: readonly Decoration[];
}

const deco = (weight: number, ...boxes: DecoBox[]): Decoration => ({ weight, boxes });

const tree = (weight: number, trunk: number, a: number, b: number): Decoration =>
  deco(
    weight,
    [0, 0, 0, 0.2, 0.6, 0.2, trunk],
    [0, 0.55, 0, 1, 0.5, 1, a],
    [0, 1.05, 0, 0.7, 0.4, 0.7, b],
    [0, 1.45, 0, 0.35, 0.25, 0.35, a],
  );
const fir = (weight: number, trunk: number, a: number, tip: number): Decoration =>
  deco(
    weight,
    [0, 0, 0, 0.2, 0.3, 0.2, trunk],
    [0, 0.3, 0, 0.95, 0.35, 0.95, a],
    [0, 0.65, 0, 0.7, 0.35, 0.7, a],
    [0, 1, 0, 0.45, 0.35, 0.45, a],
    [0, 1.35, 0, 0.22, 0.25, 0.22, tip],
  );
const flower = (weight: number, head: number, stem = 0x3f8f3a): Decoration =>
  deco(
    weight,
    [-0.2, 0, 0.15, 0.08, 0.25, 0.08, stem],
    [-0.2, 0.25, 0.15, 0.26, 0.16, 0.26, head],
    [0.22, 0, -0.2, 0.08, 0.18, 0.08, stem],
    [0.22, 0.18, -0.2, 0.22, 0.14, 0.22, head],
  );
const rock = (weight: number, a: number, b: number): Decoration =>
  deco(weight, [0, 0, 0, 0.6, 0.35, 0.5, a], [0.18, 0, 0.25, 0.35, 0.22, 0.3, b]);
const crystal = (weight: number, a: number, b: number): Decoration =>
  deco(weight, [0, 0, 0, 0.3, 1, 0.3, a], [0.28, 0, 0.12, 0.22, 0.6, 0.22, b], [-0.22, 0, 0.24, 0.2, 0.4, 0.2, a]);
const coral = (weight: number, a: number, b: number): Decoration =>
  deco(
    weight,
    [0, 0, 0, 0.22, 0.9, 0.22, a],
    [0.28, 0.35, 0, 0.36, 0.16, 0.16, a],
    [0.4, 0.45, 0, 0.18, 0.5, 0.18, b],
    [-0.05, 0.5, 0.28, 0.16, 0.16, 0.36, a],
    [-0.05, 0.6, 0.4, 0.18, 0.4, 0.18, b],
  );

const MEADOW: MapTheme = {
  low: 0x58bfe8,
  glow: 0.5,
  ground: [0x82cf5c, 0x76c451],
  hill: 0x64b346,
  soil: 0xa5764a,
  path: 0xecd49c,
  pad: 0xfff4d2,
  fog: 0xe6f2fa,
  cloud: 0xffffff,
  density: 0.24,
  decorations: [
    tree(5, 0x85562f, 0x3d9a45, 0x4fb053),
    fir(2, 0x7a4d2a, 0x2f8450, 0x3d9a5c),
    flower(3, 0xff6f91),
    flower(3, 0xffd34d),
    flower(2, 0xffffff),
    flower(2, 0x9a7bff),
    rock(1, 0xa9afb5, 0x8f969d),
    deco(1, [0, 0, 0, 0.16, 0.28, 0.16, 0xf5ead6], [0, 0.28, 0, 0.46, 0.2, 0.46, 0xe5484d], [0, 0.48, 0, 0.2, 0.05, 0.2, 0xffffff]),
  ],
};

const DESERT: MapTheme = {
  low: 0x43bdb9,
  glow: 0.45,
  ground: [0xf2d69d, 0xebca8a],
  hill: 0xe3b674,
  soil: 0xc48a4f,
  path: 0xb9794a,
  pad: 0xfff0cb,
  fog: 0xecd3aa,
  cloud: 0xf8e7c8,
  density: 0.15,
  decorations: [
    deco(
      4,
      [0, 0, 0, 0.28, 1.1, 0.28, 0x4c9a55],
      [0.3, 0.4, 0, 0.32, 0.16, 0.18, 0x4c9a55],
      [0.4, 0.5, 0, 0.18, 0.4, 0.18, 0x5dae63],
      [0, 0.3, 0.28, 0.18, 0.16, 0.3, 0x4c9a55],
      [0, 0.4, 0.36, 0.18, 0.3, 0.18, 0x5dae63],
    ),
    rock(3, 0xc98f5c, 0xb27a4a),
    deco(
      2,
      [0, 0, 0, 0.18, 1.2, 0.18, 0x9a6a3c],
      [0, 1.2, 0, 1.1, 0.12, 0.24, 0x3f9c57],
      [0, 1.2, 0, 0.24, 0.12, 1.1, 0x3f9c57],
      [0, 1.3, 0, 0.4, 0.14, 0.4, 0x54b56a],
    ),
    deco(
      1,
      [0, 0, 0, 1.6, 0.35, 1.6, 0xe6bd74],
      [0, 0.35, 0, 1.15, 0.35, 1.15, 0xddb067],
      [0, 0.7, 0, 0.7, 0.35, 0.7, 0xe6bd74],
      [0, 1.05, 0, 0.28, 0.28, 0.28, 0xfff0b8],
    ),
    deco(1, [0, 0, 0, 0.7, 0.12, 0.12, 0xfaf3e2], [-0.2, 0, 0, 0.1, 0.3, 0.3, 0xfaf3e2], [0.1, 0, 0, 0.1, 0.24, 0.26, 0xfaf3e2]),
  ],
};

const ICE: MapTheme = {
  low: 0x8ed6f4,
  glow: 0.3,
  ground: [0xf5fafe, 0xe8f3fb],
  hill: 0xffffff,
  soil: 0x9dc3dc,
  path: 0x86add0,
  pad: 0xffffff,
  fog: 0xc3dcee,
  cloud: 0xf2f9ff,
  density: 0.2,
  decorations: [
    fir(5, 0x6d4c35, 0x3c7f78, 0xffffff),
    fir(3, 0x6d4c35, 0xdcecf5, 0xffffff),
    crystal(3, 0x7fd4ff, 0xb4e8ff),
    rock(1, 0xb8cfdf, 0xffffff),
    deco(
      1,
      [0, 0, 0, 0.6, 0.45, 0.6, 0xffffff],
      [0, 0.45, 0, 0.42, 0.35, 0.42, 0xffffff],
      [0.21, 0.58, 0, 0.16, 0.08, 0.08, 0xff8a3c],
      [0, 0.8, 0, 0.5, 0.06, 0.5, 0x37415a],
      [0, 0.86, 0, 0.32, 0.22, 0.32, 0x37415a],
    ),
    deco(1, [0, 0, 0, 1.3, 0.4, 1.3, 0xdff0fa], [0, 0.4, 0, 0.9, 0.3, 0.9, 0xeef8fe], [0.68, 0, 0, 0.1, 0.36, 0.4, 0x4d7696]),
  ],
};

const VOLCANO: MapTheme = {
  low: 0xff6a1f,
  glow: 1,
  ground: [0x5a4c53, 0x51444b],
  hill: 0x443840,
  soil: 0x2f262c,
  path: 0xb39a88,
  pad: 0xf0dcc8,
  fog: 0x3a2d35,
  cloud: 0x6b5a63,
  density: 0.16,
  decorations: [
    rock(4, 0x6f6068, 0x3b3037),
    deco(3, [0, 0, 0, 0.34, 0.9, 0.34, 0x3a2f37], [0.32, 0, 0.05, 0.3, 0.6, 0.3, 0x483b44], [0.02, 0, 0.32, 0.3, 0.4, 0.3, 0x3a2f37]),
    deco(2, [0, 0, 0, 0.18, 0.9, 0.18, 0x2a2024], [0.22, 0.5, 0, 0.34, 0.1, 0.1, 0x2a2024], [0, 0.7, -0.2, 0.1, 0.1, 0.34, 0x2a2024]),
    deco(
      1,
      [0, 0, 0, 1.7, 0.45, 1.7, 0x46393f],
      [0, 0.45, 0, 1.2, 0.45, 1.2, 0x534349],
      [0, 0.9, 0, 0.75, 0.4, 0.75, 0x46393f],
      [0, 1.3, 0, 0.45, 0.08, 0.45, 0xffa02e],
      [0.3, 0.9, 0.42, 0.2, 0.36, 0.12, 0xff6a1f],
    ),
    crystal(1, 0xff7a33, 0xffc04d),
  ],
};

const REEF: MapTheme = {
  low: 0x0d6a92,
  glow: 0.6,
  ground: [0x8fd0bd, 0x83c4b2],
  hill: 0x6db5a8,
  soil: 0x347c86,
  path: 0xf6e6b4,
  pad: 0xfffbe6,
  fog: 0x0f5273,
  cloud: 0x4fa3bd,
  density: 0.25,
  decorations: [
    coral(4, 0xff6f91, 0xff9db4),
    coral(3, 0xff9f43, 0xffc27a),
    coral(2, 0xa56bff, 0xc6a0ff),
    deco(4, [0, 0, 0, 0.12, 1.1, 0.12, 0x2f9e5b], [0.2, 0, 0.12, 0.12, 0.75, 0.12, 0x46b872], [-0.18, 0, 0.18, 0.12, 0.9, 0.12, 0x2f9e5b]),
    deco(2, [0, 0, 0, 0.7, 0.3, 0.7, 0xe87fb0], [0, 0.3, 0, 0.45, 0.18, 0.45, 0xf2a0c6]),
    rock(1, 0x5a8f98, 0x477a84),
    deco(1, [0, 0, 0, 0.6, 0.1, 0.16, 0xffc94d], [0, 0, 0, 0.16, 0.1, 0.6, 0xffc94d], [0, 0.1, 0, 0.2, 0.06, 0.2, 0xffe08a]),
  ],
};

const SPACE: MapTheme = {
  low: 0x2c2358,
  glow: 0.25,
  ground: [0x9a93c4, 0x8f87ba],
  hill: 0xaaa4d0,
  soil: 0x4c447e,
  path: 0xe2dcf8,
  pad: 0xffffff,
  fog: 0x1c1542,
  cloud: 0x5a4a94,
  density: 0.15,
  decorations: [
    crystal(3, 0x4fe0ff, 0xa6f1ff),
    crystal(3, 0xff6fd8, 0xffb0ea),
    rock(3, 0x7a72a8, 0x655d94),
    deco(
      2,
      [0, 0, 0.4, 0.9, 0.18, 0.18, 0xb5afd8],
      [0, 0, -0.4, 0.9, 0.18, 0.18, 0xb5afd8],
      [0.4, 0, 0, 0.18, 0.18, 0.7, 0xb5afd8],
      [-0.4, 0, 0, 0.18, 0.18, 0.7, 0xb5afd8],
      [0, 0, 0, 0.62, 0.03, 0.62, 0x4c447e],
    ),
    deco(
      1,
      [0, 0, 0, 1.2, 0.35, 1.2, 0xdfe6f5],
      [0, 0.35, 0, 0.9, 0.3, 0.9, 0x7fd4ff],
      [0, 0.65, 0, 0.5, 0.18, 0.5, 0xb8ecff],
      [0.62, 0, 0, 0.1, 0.3, 0.3, 0x4c447e],
    ),
    deco(1, [0, 0, 0, 0.12, 0.9, 0.12, 0xdfe6f5], [0, 0.9, 0, 0.6, 0.08, 0.6, 0xf5f7ff], [0, 0.98, 0, 0.1, 0.25, 0.1, 0xff5c7a]),
  ],
};

const THEMES: readonly MapTheme[] = [MEADOW, DESERT, ICE, VOLCANO, REEF, SPACE];

/** Theme of world `worldId` (1-based). */
export function mapTheme(worldId: number): MapTheme {
  const theme = THEMES[worldId - 1];
  if (!theme) throw new Error(`no map theme for world ${worldId}`);
  return theme;
}
