import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { afterAll, describe, expect, it } from 'vitest';
import { compareDirs, compareImages, decodePng, formatReport, parseDiffArgs, SHEET_MAX_PAIRS, sheetInputs } from '../scripts/proof-diff';

/** PNG with one filter type per row, so the decoder is checked against all of them. */
function png(width: number, height: number, pixels: number[], filters: number[] = [], channels = 3): Buffer {
  const stride = width * channels;
  const raw: number[] = [];
  for (let y = 0; y < height; y++) {
    const filter = filters[y] ?? 0;
    raw.push(filter);
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x;
      const a = x >= channels ? pixels[i - channels]! : 0;
      const b = y ? pixels[i - stride]! : 0;
      const c = y && x >= channels ? pixels[i - stride - channels]! : 0;
      const p = a + b - c;
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      raw.push((pixels[i]! - [0, a, b, (a + b) >> 1, paeth][filter]!) & 255);
    }
  }
  const chunk = (type: string, body: Buffer) => {
    const out = Buffer.alloc(body.length + 12);
    out.writeUInt32BE(body.length, 0);
    out.write(type, 4, 'latin1');
    body.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, channels === 3 ? 2 : 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.from(raw))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const pattern = Array.from({ length: 4 * 5 * 3 }, (_, i) => (i * 97 + 13) % 256);
const withPixel = (x: number, y: number) => pattern.map((v, i) => (i === (y * 4 + x) * 3 + 2 ? v ^ 1 : v));

const root = mkdtempSync(join(tmpdir(), 'proof-diff-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));
function folder(files: Record<string, Buffer>): string {
  const dir = mkdtempSync(join(root, 'd-'));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return dir;
}

describe('proof-diff', () => {
  it('decodes all five PNG row filters', () => {
    const img = decodePng(png(4, 5, pattern, [0, 1, 2, 3, 4]));
    expect([...img.data]).toEqual(pattern);
    expect(() => decodePng(Buffer.from('nope'))).toThrow(/not a PNG/);
  });

  it('counts changed pixels and their bounding rectangle, without tolerance', () => {
    const base = decodePng(png(4, 5, pattern));
    expect(compareImages(base, decodePng(png(4, 5, pattern, [4, 4, 4, 4, 4])))).toBeNull();
    expect(compareImages(base, decodePng(png(4, 5, withPixel(2, 3))))).toEqual({
      kind: 'pixels',
      changed: 1,
      ratio: 1 / 20,
      rect: { x: 2, y: 3, width: 1, height: 1 },
    });
    const two = withPixel(3, 1);
    two[(4 * 4 + 1) * 3]! ^= 1;
    expect(compareImages(base, decodePng(png(4, 5, two)))).toMatchObject({ changed: 2, rect: { x: 1, y: 1, width: 3, height: 4 } });
  });

  it('treats RGB as opaque RGBA and sees an alpha change', () => {
    const rgb = decodePng(png(1, 1, [1, 2, 3]));
    expect(compareImages(rgb, decodePng(png(1, 1, [1, 2, 3, 255], [], 4)))).toBeNull();
    expect(compareImages(rgb, decodePng(png(1, 1, [1, 2, 3, 254], [], 4)))).toMatchObject({ changed: 1 });
  });

  it('reports changed, size mismatch, missing and new images', () => {
    const same = png(4, 5, pattern);
    const base = folder({ 'same.png': same, 'px.png': same, 'size.png': same, 'gone.png': same, 'log.txt': same });
    const next = folder({ 'same.png': same, 'px.png': png(4, 5, withPixel(0, 0)), 'size.png': png(1, 1, [0, 0, 0]), 'extra.png': same });
    expect(formatReport(compareDirs(base, next))).toEqual([
      'changed  px.png: 1 px (5.0000 %), rect x=0 y=0 1x1',
      'size     size.png: 4x5 -> 1x1',
      'missing  gone.png',
      'new      extra.png',
      'proof-diff: 3 compared, 1 changed, 1 size mismatch, 1 missing, 1 new',
    ]);
    expect(() => compareDirs(folder({}), folder({}))).toThrow(/no PNG files/);
  });

  it('exits 0 for equal folders, 1 for differences, 2 when it cannot compare', () => {
    const base = folder({ 'a.png': png(4, 5, pattern) });
    const next = folder({ 'a.png': png(4, 5, withPixel(1, 1)) });
    const run = (...args: string[]) => spawnSync(process.execPath, ['scripts/proof-diff.ts', ...args], { encoding: 'utf8' }).status;
    expect(run(base, base)).toBe(0);
    expect(run(base, next)).toBe(1);
    expect(run(base, join(root, 'nope'))).toBe(2);
  });

  it('limits the sheet to the most changed pairs', () => {
    const changed = Array.from({ length: SHEET_MAX_PAIRS + 5 }, (_, i) => ({
      name: `${i}.png`,
      diff: { kind: 'pixels' as const, changed: i + 1, ratio: (i + 1) / 100, rect: { x: 0, y: 0, width: 1, height: 1 } },
    }));
    const inputs = sheetInputs(changed, 'b', 'n');
    expect(inputs).toHaveLength(SHEET_MAX_PAIRS * 2);
    expect(inputs.slice(0, 2)).toEqual([join('b', `${SHEET_MAX_PAIRS + 4}.png`), join('n', `${SHEET_MAX_PAIRS + 4}.png`)]);
  });

  it('parses the command line', () => {
    expect(parseDiffArgs(['a', 'b'])).toEqual({ base: 'a', next: 'b', sheet: null });
    expect(parseDiffArgs(['a', '--sheet', 's.png', 'b'])).toEqual({ base: 'a', next: 'b', sheet: 's.png' });
    expect(() => parseDiffArgs(['a'])).toThrow(/usage/);
    expect(() => parseDiffArgs(['a', 'b', '--x'])).toThrow(/unknown option/);
  });
});
