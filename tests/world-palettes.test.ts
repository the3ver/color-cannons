import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PALETTE, paletteHex, colorHex, WORLD_PALETTES } from '../src/core/palette';
import { WORLDS } from '../src/levels/worlds';

/** OKLab distance thresholds (OKLab units, L in 0..1). */
const MIN_PAIR = 0.12;
const MIN_PAIR_CVD = 0.06;
const MIN_BACKGROUND = 0.12;

type Rgb = [number, number, number];

function linear(hex: number): Rgb {
  const ch = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return [ch((hex >> 16) & 255), ch((hex >> 8) & 255), ch(hex & 255)];
}

function oklab([r, g, b]: Rgb): Rgb {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** Machado et al. 2009, severity 1.0, applied in linear sRGB. */
const DEUTERANOPIA = [
  [0.367322, 0.860646, -0.227968],
  [0.280085, 0.672501, 0.047413],
  [-0.01182, 0.04294, 0.968881],
];
const PROTANOPIA = [
  [0.152286, 1.052583, -0.204868],
  [0.114503, 0.786281, 0.099216],
  [-0.003882, -0.048116, 1.051998],
];

function simulate(rgb: Rgb, m: number[][] | null): Rgb {
  if (!m) return rgb;
  const clamp = (v: number) => Math.min(1, Math.max(0, v));
  return [0, 1, 2].map((i) => clamp(m[i]![0]! * rgb[0] + m[i]![1]! * rgb[1] + m[i]![2]! * rgb[2])) as Rgb;
}

function distance(a: number, b: number, m: number[][] | null = null): number {
  const pa = oklab(simulate(linear(a), m));
  const pb = oklab(simulate(linear(b), m));
  return Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]);
}

function minPairDistance(pal: readonly number[], m: number[][] | null): number {
  let min = Infinity;
  for (let i = 0; i < pal.length; i++) for (let j = i + 1; j < pal.length; j++) min = Math.min(min, distance(pal[i]!, pal[j]!, m));
  return min;
}

function luminance(hex: number): number {
  const [r, g, b] = linear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a: number, b: number): number {
  const l1 = Math.max(luminance(a), luminance(b));
  const l2 = Math.min(luminance(a), luminance(b));
  return (l1 + 0.05) / (l2 + 0.05);
}

function mixHex(a: number, b: number, ratioA: number): number {
  const ch = (shift: number) => Math.round(((a >> shift) & 255) * ratioA + ((b >> shift) & 255) * (1 - ratioA));
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

/** `--bg-top` / `--bg-bottom` of `[data-world='n']` in src/style.css. */
function worldBackground(worldId: number): number[] {
  const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
  const block = css.match(new RegExp(`\\[data-world='${worldId}'\\]\\s*\\{([^}]*)\\}`))?.[1] ?? '';
  return ['--bg-top', '--bg-bottom'].map((name) => {
    const hex = block.match(new RegExp(`${name}:\\s*#([0-9a-fA-F]{6})`))?.[1];
    if (!hex) throw new Error(`world ${worldId}: ${name} missing in style.css`);
    return parseInt(hex, 16);
  });
}

/** Worlds whose palette and theme landed ahead of their levels in `WORLDS`. Must stay disjoint from `WORLDS`. */
const STAGED_WORLDS: readonly { readonly id: number; readonly name: string }[] = [];
const PALETTE_WORLDS = [...WORLDS, ...STAGED_WORLDS];

describe('world palettes', () => {
  it('color vision deficiency matrices keep white white (each row sums to 1)', () => {
    for (const m of [DEUTERANOPIA, PROTANOPIA]) {
      for (const row of m) expect(row[0]! + row[1]! + row[2]!).toBeCloseTo(1, 5);
    }
  });

  it('every world in WORLDS has its own 6-color palette; other ids use the default', () => {
    const worldIds = new Set(WORLDS.map((w) => w.id));
    for (const s of STAGED_WORLDS) {
      expect(worldIds.has(s.id), `staged world ${s.id} is already in WORLDS; remove it from STAGED_WORLDS`).toBe(false);
    }
    expect(Object.keys(WORLD_PALETTES).map(Number)).toEqual(PALETTE_WORLDS.map((w) => w.id));
    for (const w of PALETTE_WORLDS) {
      expect(WORLD_PALETTES[w.id]).toHaveLength(PALETTE.length);
      expect(paletteHex(w.id)).not.toEqual(paletteHex());
    }
    expect(paletteHex()).toEqual(PALETTE.map((e) => e.hex));
    expect(paletteHex(99)).toEqual(paletteHex());
    expect(colorHex(0)).toBe(PALETTE[0]!.hex);
    expect(colorHex(3, 2)).toBe(WORLD_PALETTES[2]![3]);
  });

  for (const w of PALETTE_WORLDS) {
    describe(`world ${w.id} (${w.name})`, () => {
      const pal = paletteHex(w.id);

      it(`colors are pairwise distinct (OKLab >= ${MIN_PAIR})`, () => {
        expect(minPairDistance(pal, null)).toBeGreaterThanOrEqual(MIN_PAIR);
      });

      it(`colors stay distinct with deuteranopia and protanopia (OKLab >= ${MIN_PAIR_CVD})`, () => {
        expect(minPairDistance(pal, DEUTERANOPIA)).toBeGreaterThanOrEqual(MIN_PAIR_CVD);
        expect(minPairDistance(pal, PROTANOPIA)).toBeGreaterThanOrEqual(MIN_PAIR_CVD);
      });

      it('defines its full background (--world-bg) with scenery SVG and gradient, shared by game and level list', () => {
        const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
        const block = css.match(new RegExp(`\\[data-world='${w.id}'\\]\\s*\\{([^}]*)\\}`))?.[1] ?? '';
        expect(block).toMatch(/--world-bg:[^;]*var\(--world-scenery\)[^;]*linear-gradient/s);
        expect(css).toMatch(/#app\[data-world\]\s*\{\s*background:\s*var\(--world-bg\)/);
      });

      it(`colors stand out from the sky and ground (OKLab >= ${MIN_BACKGROUND})`, () => {
        for (const bg of worldBackground(w.id)) {
          for (const c of pal) expect(distance(c, bg)).toBeGreaterThanOrEqual(MIN_BACKGROUND);
        }
      });
    });
  }

  // Side scenery sits next to the shape and behind the cannons: muted colors only.
  for (const worldId of [5, 6]) {
    it(`world ${worldId} side scenery uses no color close to a cube color (OKLab >= ${MIN_BACKGROUND})`, () => {
      const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
      const block = css.match(new RegExp(`\\[data-world='${worldId}'\\]\\s*\\{\\n([^}]*--bg-top[^}]*)\\}`))?.[1] ?? '';
      for (const side of ['left', 'right']) {
        const svg = block.match(new RegExp(`--world-edge-${side}:\\s*url\\("([^"]*)"\\)`))?.[1];
        expect(svg, `--world-edge-${side}`).toBeDefined();
        const colors = [...svg!.matchAll(/%23([0-9a-f]{6})(?![0-9a-z])/gi)].map((m) => parseInt(m[1]!, 16));
        expect(colors.length).toBeGreaterThan(3);
        for (const color of new Set(colors)) {
          for (const c of paletteHex(worldId)) expect(distance(c, color), `#${color.toString(16)}`).toBeGreaterThanOrEqual(MIN_BACKGROUND);
        }
      }
    });
  }

  describe('level list theme and WCAG contrast', () => {
    const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');

    it('world header banner reuses --world-scenery/--world-sky variables and level cards use --wc palette variables', () => {
      expect(css).toMatch(/\.world-section\[data-world\]\s+\.world-header\s*\{[^}]*var\(--world-scenery\)[^}]*var\(--world-sky\)/s);
      expect(css).toMatch(/\.world-section\[data-world\]\s+\.level-btn\s*\{[^}]*var\(--wc\d\)/s);
      expect(css).toMatch(/\.world-section\[data-world\]\s+\.level-num\s*\{[^}]*var\(--wc\d\)/s);
    });

    it('every .level-label variant in style.css has WCAG AA contrast >= 4.5', () => {
      for (const variant of ['fun', 'bonus', 'special', 'puzzle']) {
        const block = css.match(new RegExp(`\\.level-label\\[data-level-label='${variant}'\\]\\s*\\{([^}]*)\\}`))?.[1];
        expect(block, `missing .level-label[data-level-label='${variant}']`).toBeDefined();
        const bgHex = block!.match(/background:\s*#([0-9a-fA-F]{6})/)?.[1];
        const fgHex = block!.match(/(?:^|[\s;])color:\s*#([0-9a-fA-F]{6})/)?.[1];
        expect(bgHex, `${variant} background hex`).toBeDefined();
        expect(fgHex, `${variant} color hex`).toBeDefined();
        expect(contrastRatio(parseInt(bgHex!, 16), parseInt(fgHex!, 16)), variant).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('card text (--ink and .level-time) stays readable (WCAG >= 4.5) on every world card background', () => {
      const inkHex = css.match(/:root\s*\{[^}]*--ink:\s*#([0-9a-fA-F]{6})/s)?.[1];
      const timeHex = css.match(/\.level-time\s*\{[^}]*color:\s*#([0-9a-fA-F]{6})/s)?.[1];
      const cardMix = css.match(
        /\.world-section\[data-world\]\s+\.level-btn\s*\{[^}]*background:\s*color-mix\(in srgb,\s*var\(--bg-bottom\)\s+(\d+(?:\.\d+)?)%,\s*#([0-9a-fA-F]{6})\)/s,
      );
      expect(inkHex).toBeDefined();
      expect(timeHex).toBeDefined();
      expect(cardMix).toBeDefined();

      const ink = parseInt(inkHex!, 16);
      const time = parseInt(timeHex!, 16);
      const pct = Number(cardMix![1]) / 100;
      const base = parseInt(cardMix![2]!, 16);

      for (const w of PALETTE_WORLDS) {
        const [, bgBottom] = worldBackground(w.id);
        const cardBg = mixHex(bgBottom!, base, pct);
        expect(contrastRatio(ink, cardBg), `world ${w.id} ink`).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(time, cardBg), `world ${w.id} time`).toBeGreaterThanOrEqual(4.5);
      }
    });
  });
});
