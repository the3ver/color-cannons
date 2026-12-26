/**
 * Compares two folders of proof PNGs pixel by pixel, without tolerance, and reports only what differs.
 *
 *   npm run proof:diff -- <base-dir> <new-dir> [--sheet out.png]
 *
 * Exit 0 = no difference, 1 = differences, 2 = the comparison itself failed.
 * Erasable TypeScript only: Node loads this file directly (type stripping), vitest tests it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';

export interface Image {
  width: number;
  height: number;
  /** Bytes per pixel: 3 (RGB) or 4 (RGBA). */
  channels: number;
  data: Uint8Array;
}

/** Decodes what Playwright and Pillow write: 8-bit RGB or RGBA, not interlaced. Anything else throws. */
export function decodePng(png: Buffer): Image {
  if (png.length < 8 || png.toString('latin1', 1, 4) !== 'PNG') throw new Error('not a PNG file');
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Buffer[] = [];
  for (let at = 8; at + 8 <= png.length; ) {
    const length = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      channels = body[9] === 2 ? 3 : body[9] === 6 ? 4 : 0;
      if (body[8] !== 8 || !channels || body[12] !== 0) {
        throw new Error(`unsupported PNG (bit depth ${body[8]}, color type ${body[9]}, interlace ${body[12]})`);
      }
    } else if (type === 'IDAT') idat.push(body);
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (!stride || raw.length !== (stride + 1) * height) throw new Error('truncated PNG');
  const data = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    if (filter > 4) throw new Error(`invalid PNG filter ${filter}`);
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x;
      const left = x >= channels ? data[i - channels]! : 0;
      const up = y ? data[i - stride]! : 0;
      const upLeft = y && x >= channels ? data[i - stride - channels]! : 0;
      let predicted = 0;
      if (filter === 1) predicted = left;
      else if (filter === 2) predicted = up;
      else if (filter === 3) predicted = (left + up) >> 1;
      else if (filter === 4) predicted = paeth(left, up, upLeft);
      data[i] = raw[y * (stride + 1) + 1 + x]! + predicted;
    }
  }
  return { width, height, channels, data };
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Difference = { kind: 'pixels'; changed: number; ratio: number; rect: Rect } | { kind: 'size'; base: string; next: string };

/** null = same size and every pixel equal in all of R, G, B, A (missing alpha counts as opaque). */
export function compareImages(base: Image, next: Image): Difference | null {
  if (base.width !== next.width || base.height !== next.height) {
    return { kind: 'size', base: `${base.width}x${base.height}`, next: `${next.width}x${next.height}` };
  }
  const at = (img: Image, pixel: number, c: number) => (c < img.channels ? img.data[pixel * img.channels + c] : 255);
  let changed = 0;
  let left = base.width;
  let top = base.height;
  let right = -1;
  let bottom = -1;
  for (let y = 0, p = 0; y < base.height; y++) {
    for (let x = 0; x < base.width; x++, p++) {
      if (at(base, p, 0) === at(next, p, 0) && at(base, p, 1) === at(next, p, 1) && at(base, p, 2) === at(next, p, 2)) {
        if (at(base, p, 3) === at(next, p, 3)) continue;
      }
      changed++;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  if (!changed) return null;
  return {
    kind: 'pixels',
    changed,
    ratio: changed / (base.width * base.height),
    rect: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 },
  };
}

export interface DirDiff {
  /** Number of names present in both folders. */
  compared: number;
  changed: Array<{ name: string; diff: Difference }>;
  missing: string[];
  added: string[];
}

export function compareDirs(baseDir: string, nextDir: string): DirDiff {
  const list = (dir: string) =>
    readdirSync(dir)
      .filter((f) => f.endsWith('.png'))
      .sort();
  const base = list(baseDir);
  const next = list(nextDir);
  if (!base.length && !next.length) throw new Error(`no PNG files in ${baseDir} or ${nextDir}`);
  const result: DirDiff = {
    compared: 0,
    changed: [],
    missing: base.filter((f) => !next.includes(f)),
    added: next.filter((f) => !base.includes(f)),
  };
  for (const name of base.filter((f) => next.includes(f))) {
    result.compared++;
    const a = readFileSync(join(baseDir, name));
    const b = readFileSync(join(nextDir, name));
    if (a.equals(b)) continue;
    const diff = compareImages(decodePng(a), decodePng(b));
    if (diff) result.changed.push({ name, diff });
  }
  return result;
}

/** One line per difference, the summary last. */
export function formatReport({ compared, changed, missing, added }: DirDiff): string[] {
  const sizes = changed.filter((c) => c.diff.kind === 'size').length;
  return [
    ...changed.map(({ name, diff }) =>
      diff.kind === 'size'
        ? `size     ${name}: ${diff.base} -> ${diff.next}`
        : `changed  ${name}: ${diff.changed} px (${(diff.ratio * 100).toFixed(4)} %), rect x=${diff.rect.x} y=${diff.rect.y} ${diff.rect.width}x${diff.rect.height}`,
    ),
    ...missing.map((name) => `missing  ${name}`),
    ...added.map((name) => `new      ${name}`),
    `proof-diff: ${compared} compared, ${changed.length - sizes} changed, ${sizes} size mismatch, ${missing.length} missing, ${added.length} new`,
  ];
}

/** More pairs than this make the page too tall for one Chromium screenshot. */
export const SHEET_MAX_PAIRS = 24;

/** Base/new image paths of the most changed images (size mismatches first), at most `SHEET_MAX_PAIRS`. */
export function sheetInputs(changed: DirDiff['changed'], base: string, next: string): string[] {
  const share = (d: Difference) => (d.kind === 'size' ? Number.POSITIVE_INFINITY : d.ratio);
  return [...changed]
    .sort((a, b) => share(b.diff) - share(a.diff))
    .slice(0, SHEET_MAX_PAIRS)
    .flatMap(({ name }) => [join(base, name), join(next, name)]);
}

export function parseDiffArgs(argv: readonly string[]): { base: string; next: string; sheet: string | null } {
  const dirs: string[] = [];
  let sheet: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--sheet' && argv[i + 1]) sheet = argv[++i]!;
    else if (arg.startsWith('-')) throw new Error(`unknown option: ${arg}`);
    else dirs.push(arg);
  }
  if (dirs.length !== 2) throw new Error('usage: proof-diff <base-dir> <new-dir> [--sheet out.png]');
  return { base: dirs[0]!, next: dirs[1]!, sheet };
}

async function main(argv: readonly string[]): Promise<number> {
  const { base, next, sheet } = parseDiffArgs(argv);
  const result = compareDirs(base, next);
  for (const line of formatReport(result)) console.log(line);
  if (sheet && result.changed.length) {
    // Base left, new right.
    const pairs = sheetInputs(result.changed, base, next);
    const omitted = result.changed.length - pairs.length / 2;
    if (omitted) console.log(`proof-diff: sheet shows the ${SHEET_MAX_PAIRS} most changed images, ${omitted} left out`);
    // @ts-expect-error ESM script without .d.ts
    const { renderProofSheet } = await import('./proof-sheet.mjs');
    await renderProofSheet(['--out', sheet, '--cols', '2', ...pairs]);
  }
  return result.changed.length || result.missing.length || result.added.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(`proof-diff: ${err instanceof Error ? err.message : err}`);
      process.exitCode = 2;
    },
  );
}
