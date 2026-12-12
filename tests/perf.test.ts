import { describe, expect, it, vi } from 'vitest';
import { CPU_LOG_MAX, FrameWindow, PerfOverlay, percentile } from '../src/ui/perf';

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

describe('PerfOverlay.frame', () => {
  it('writes no NaN when no frame interval is known yet', () => {
    const el = { className: '', dataset: {} as Record<string, string>, textContent: '', append() {} };
    vi.stubGlobal('document', { createElement: () => el });
    vi.stubGlobal('window', {});
    const overlay = new PerfOverlay({ append() {} } as unknown as HTMLElement);
    overlay.frame(1000, 0, 2, { calls: 1, triangles: 1000 }, 2);
    expect(overlay.el.textContent).not.toContain('NaN');
    expect(overlay.el.dataset.perf).not.toContain('null');
    vi.unstubAllGlobals();
  });

  it('keeps cpuLog bounded but counts every sample', () => {
    vi.stubGlobal('document', { createElement: () => ({ className: '', dataset: {}, textContent: '' }) });
    vi.stubGlobal('window', {});
    const overlay = new PerfOverlay({ append() {} } as unknown as HTMLElement);
    for (let i = 0; i < CPU_LOG_MAX + 500; i++) overlay.frame(i, 16, 2, { calls: 1, triangles: 1 }, 2);
    expect(overlay.cpuLog.length).toBeLessThanOrEqual(CPU_LOG_MAX * 1.25);
    expect(overlay.cpuCount).toBe(CPU_LOG_MAX + 500);
    vi.unstubAllGlobals();
  });
});
