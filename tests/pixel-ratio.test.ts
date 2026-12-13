import { describe, expect, it } from 'vitest';
import {
  FAST_HOLD_MS,
  initialPixelRatio,
  nextPixelRatio,
  pixelRatioCap,
  type PixelRatioState,
  SLOW_HOLD_MS,
} from '../src/render/pixel-ratio';

function run(s: PixelRatioState, frameMs: number, frames: number, max = 2): PixelRatioState {
  for (let i = 0; i < frames; i++) s = nextPixelRatio(s, frameMs, max);
  return s;
}

describe('nextPixelRatio', () => {
  it('starts at the maximum and stays there at 60 fps', () => {
    expect(run(initialPixelRatio(2), 16.7, 1000).ratio).toBe(2);
  });

  it('steps down while frames stay slow, never below 1', () => {
    let s = run(initialPixelRatio(2), 40, (SLOW_HOLD_MS * 2) / 40);
    expect(s.ratio).toBeLessThan(2);
    expect(s.ratio).toBeGreaterThanOrEqual(1.5);
    s = run(s, 40, 1000);
    expect(s.ratio).toBe(1);
  });

  it('ignores a short stall', () => {
    let s = run(initialPixelRatio(2), 16.7, 100);
    s = run(s, 500, 3);
    s = run(s, 16.7, 200);
    expect(s.ratio).toBe(2);
  });

  it('keeps the ratio between 12 and 20 ms (hysteresis band)', () => {
    let s = run(initialPixelRatio(2), 40, 1000);
    s = run(s, 15, 2000);
    expect(s.ratio).toBe(1);
  });

  it('steps back up when frames stay fast, at most to the maximum', () => {
    let s = run(initialPixelRatio(2), 40, 1000);
    s = run(s, 8, (FAST_HOLD_MS + 500) / 8);
    expect(s.ratio).toBe(1.25);
    s = run(s, 8, 10000);
    expect(s.ratio).toBe(2);
  });

  it('steps down after about a second even at low frame rates', () => {
    expect(run(initialPixelRatio(2), 100, 12).ratio).toBe(1.75);
  });

  it('never exceeds a device ratio below 1', () => {
    expect(run(initialPixelRatio(0.75), 40, 1000, 0.75).ratio).toBe(0.75);
    expect(run(initialPixelRatio(0.75), 5, 1000, 0.75).ratio).toBe(0.75);
  });

  it('steps back up at a vsync-bound 16.7 ms interval when the CPU time is low', () => {
    let s = run(initialPixelRatio(2), 40, 1000);
    expect(s.ratio).toBe(1);
    for (let i = 0; i < 60 * 180; i++) s = nextPixelRatio(s, 16.67, 2, 3);
    expect(s.ratio).toBe(2);
  });

  it('does not step up while the CPU time is high', () => {
    let s = run(initialPixelRatio(2), 40, 1000);
    for (let i = 0; i < 60 * 180; i++) s = nextPixelRatio(s, 16.67, 2, 15);
    expect(s.ratio).toBe(1);
  });

  it('does not oscillate when the frame time depends on the ratio (vsync boundary)', () => {
    let s = initialPixelRatio(2);
    let changes = 0;
    for (let i = 0; i < (30 * 1000) / 16; i++) {
      const frameMs = s.ratio >= 2 ? 22.22 : 11.11;
      const next = nextPixelRatio(s, frameMs, 2, 3);
      if (next.ratio !== s.ratio) changes++;
      s = next;
    }
    expect(changes).toBeLessThanOrEqual(2);
  });
});

describe('pixelRatioCap', () => {
  it('follows the device pixel ratio up to 2', () => {
    expect([pixelRatioCap(1), pixelRatioCap(1.5), pixelRatioCap(2), pixelRatioCap(3), pixelRatioCap(0)]).toEqual([1, 1.5, 2, 2, 1]);
  });
});
