import { describe, expect, it } from 'vitest';
import type { Size3 } from '../src/core/types';
import { box, cap, cut, cyl, pair, paint, poly, rasterize } from '../src/levels/shapes/parts';

const at = (size: Size3, x: number, y: number, z: number) => (y * size.z + z) * size.x + x;

/** Filled cells that are not part of any full 2x2x2 block. */
function thinCells(cells: Int8Array, size: Size3): number {
  const thick = new Set<number>();
  for (let y = 0; y + 1 < size.y; y++) {
    for (let z = 0; z + 1 < size.z; z++) {
      for (let x = 0; x + 1 < size.x; x++) {
        const block = Array.from({ length: 8 }, (_, k) => at(size, x + (k & 1), y + ((k >> 1) & 1), z + (k >> 2)));
        if (block.every((i) => cells[i] !== -1)) for (const i of block) thick.add(i);
      }
    }
  }
  return cells.reduce((n, c, i) => (c !== -1 && !thick.has(i) ? n + 1 : n), 0);
}

function pieces(cells: Int8Array, size: Size3): number {
  const open = new Set([...cells.keys()].filter((i) => cells[i] !== -1));
  let count = 0;
  while (open.size > 0) {
    count++;
    const stack = [open.values().next().value!];
    open.delete(stack[0]!);
    while (stack.length > 0) {
      const i = stack.pop()!;
      const x = i % size.x;
      const z = Math.floor(i / size.x) % size.z;
      const next = [x > 0 && i - 1, x < size.x - 1 && i + 1, z > 0 && i - size.x, z < size.z - 1 && i + size.x];
      for (const n of [...next, i - size.x * size.z, i + size.x * size.z]) if (n !== false && open.delete(n)) stack.push(n);
    }
  }
  return count;
}

describe('part shapes: rasterizer', () => {
  const size = { x: 8, y: 8, z: 8 };

  it('stretches the shape to the full grid and applies cut and paint in order', () => {
    const cells = rasterize([box(1, [0, 0, 0], [4, 4, 4]), paint(box(2, [0, 2, 0], [4, 4, 4])), cut(box(0, [0, 0, 0], [2, 4, 4]))], size);
    expect(cells[at(size, 0, 0, 0)]).toBe(-1);
    expect(cells[at(size, 7, 0, 7)]).toBe(1);
    expect(cells[at(size, 7, 7, 7)]).toBe(2);
    expect(cells.filter((c) => c !== -1)).toHaveLength(4 * 8 * 8);
  });

  it('mirrors a part with pair', () => {
    const cells = rasterize([box(1, [-4, 0, -4], [4, 2, 4]), pair(box(2, [2, 2, -4], [4, 8, 4]))], size);
    expect([cells[at(size, 0, 7, 0)], cells[at(size, 7, 7, 0)], cells[at(size, 3, 7, 0)]]).toEqual([2, 2, -1]);
  });

  it('rejects empty parts instead of dropping them silently', () => {
    expect(() => cyl(1, [1, 2, 3], [1, 2, 3], 2)).toThrow('rod without length');
    expect(() => cap(1, [1, 2, 3], [1, 2, 3], 2)).toThrow('rod without length');
    const triangle = [
      [0, 0],
      [4, 0],
      [0, 4],
    ] as const;
    expect(() => poly(1, triangle, 2, -2)).toThrow('poly needs');
    expect(() => poly(1, triangle.slice(1), -2, 2)).toThrow('poly needs');
  });

  it('drops loose pieces, fills cavities and thickens thin limbs', () => {
    const big = { x: 10, y: 10, z: 10 };
    const body = box(1, [0, 0, 0], [5, 5, 5]);
    const cavity = cut(box(0, [2, 2, 2], [3, 3, 3]));
    const cells = rasterize([body, cavity, box(2, [2, 5, 2], [3, 10, 3]), box(3, [9, 9, 9], [10, 10, 10])], big);
    expect(cells.includes(3)).toBe(false);
    expect(cells[at(big, 2, 2, 2)]).not.toBe(-1);
    expect(cells[at(big, 2, 9, 2)]).toBe(2);
    expect(thinCells(cells, big)).toBe(0);
    expect(pieces(cells, big)).toBe(1);
  });
});
