import { describe, expect, it } from 'vitest';
import { FrameWindow, percentile } from '../src/ui/perf';

describe('percentile', () => {
  it('uses nearest rank', () => {
    const s = [5, 1, 4, 2, 3, 6, 7, 8, 9, 10];
    expect(percentile(s, 0.5)).toBe(5);
    expect(percentile(s, 0.95)).toBe(10);
    expect(percentile([7], 0.95)).toBe(7);
    expect(percentile([], 0.5)).toBeNaN();
  });
});

describe('FrameWindow', () => {
  it('keeps only the last window and reports fps', () => {
    const w = new FrameWindow(1000);
    for (let t = 0; t <= 3000; t += 20) w.add(t, 20);
    expect(w.samples.length).toBe(51); // 2000..3000 inclusive
    expect(w.fps()).toBeCloseTo(50, 5);
  });
});
