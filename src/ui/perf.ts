/** Frame-time statistics and the `?perf=1` overlay. */

export const PERF_WINDOW_MS = 2000;

/** p-quantile (0..1) of the samples by nearest rank; NaN for none. */
export function percentile(samples: readonly number[], p: number): number {
  if (samples.length === 0) return NaN;
  const sorted = [...samples].sort((a, b) => a - b);
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[i]!;
}

/** Frame intervals of the last `windowMs`, keyed by the frame's timestamp. */
export class FrameWindow {
  private readonly times: number[] = [];
  private readonly ms: number[] = [];

  constructor(private readonly windowMs = PERF_WINDOW_MS) {}

  add(now: number, frameMs: number): void {
    this.times.push(now);
    this.ms.push(frameMs);
    let drop = 0;
    while (drop < this.times.length && this.times[drop]! < now - this.windowMs) drop++;
    if (drop > 0) {
      this.times.splice(0, drop);
      this.ms.splice(0, drop);
    }
  }

  get samples(): readonly number[] {
    return this.ms;
  }

  /** Frames per second over the window. */
  fps(): number {
    const n = this.times.length;
    if (n < 2) return 0;
    const span = this.times[n - 1]! - this.times[0]!;
    return span > 0 ? ((n - 1) * 1000) / span : 0;
  }
}

export interface PerfSnapshot {
  fps: number;
  p50: number;
  p95: number;
  calls: number;
  triangles: number;
  pixelRatio: number;
}

/** Small corner readout. Also writes the numbers as JSON to `data-perf` for scripts/bench.mjs. */
export class PerfOverlay {
  readonly el: HTMLElement;
  private readonly frames = new FrameWindow();
  private lastPaint = 0;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'perf-overlay';
    parent.append(this.el);
  }

  /** Call once per animation frame after rendering. */
  frame(now: number, frameMs: number, info: { calls: number; triangles: number }, pixelRatio: number): void {
    if (frameMs > 0) this.frames.add(now, frameMs);
    if (now - this.lastPaint < 250) return;
    this.lastPaint = now;
    const s = this.frames.samples;
    const snap: PerfSnapshot = {
      fps: this.frames.fps(),
      p50: percentile(s, 0.5),
      p95: percentile(s, 0.95),
      calls: info.calls,
      triangles: info.triangles,
      pixelRatio,
    };
    this.el.dataset.perf = JSON.stringify(snap);
    this.el.textContent =
      `${snap.fps.toFixed(0)} fps  ${snap.p50.toFixed(1)}/${snap.p95.toFixed(1)} ms\n` +
      `${snap.calls} calls  ${(snap.triangles / 1000).toFixed(0)}k tris  px ${pixelRatio.toFixed(2)}`;
  }
}
