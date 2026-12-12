/** Frame-time statistics and the performance overlay (`?perf=1` or settings toggle). */

export const PERF_WINDOW_MS = 2000;
/** Upper bound of `cpuLog` (about 5 min at 60 fps). */
export const CPU_LOG_MAX = 20000;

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
  /** JS time inside the frame callback (simulation, DOM, render submit), ms. */
  cpuP50: number;
  cpuP95: number;
  calls: number;
  triangles: number;
  pixelRatio: number;
}

/** Small corner readout. Also writes the numbers as JSON to `data-perf` for scripts/bench.mjs. */
export class PerfOverlay {
  readonly el: HTMLElement;
  private readonly frames = new FrameWindow();
  private readonly cpu = new FrameWindow();
  /** The latest CPU samples (trimmed in batches, at most 1.25 * CPU_LOG_MAX), read by scripts/bench.mjs via `window.__perf`. */
  readonly cpuLog: number[] = [];
  /** The latest cube-instance update times (ms), trimmed like `cpuLog`, read by scripts/bench.mjs. */
  readonly shapeLog: number[] = [];
  /** Total number of cube-instance updates since start. */
  shapeCount = 0;
  /** Total number of CPU samples since start; lets readers find their start in the trimmed `cpuLog`. */
  cpuCount = 0;
  private lastPaint = 0;

  constructor(parent: HTMLElement) {
    this.el = document.createElement('div');
    this.el.className = 'perf-overlay';
    parent.append(this.el);
    (window as unknown as { __perf?: PerfOverlay }).__perf = this;
  }

  dispose(): void {
    this.el.remove();
    const win = window as unknown as { __perf?: PerfOverlay };
    if (win.__perf === this) delete win.__perf;
  }

  /** Call after a render that updated cube instances. */
  logShape(ms: number): void {
    this.shapeLog.push(ms);
    this.shapeCount++;
    if (this.shapeLog.length > CPU_LOG_MAX * 1.25) this.shapeLog.splice(0, this.shapeLog.length - CPU_LOG_MAX);
  }

  /** Call once per animation frame after rendering. */
  frame(
    now: number,
    frameMs: number,
    cpuMs: number,
    info: { calls: number; triangles: number },
    pixelRatio: number,
  ): void {
    if (frameMs > 0) this.frames.add(now, frameMs);
    this.cpu.add(now, cpuMs);
    this.cpuLog.push(cpuMs);
    this.cpuCount++;
    if (this.cpuLog.length > CPU_LOG_MAX * 1.25) this.cpuLog.splice(0, this.cpuLog.length - CPU_LOG_MAX);
    if (now - this.lastPaint < 250) return;
    this.lastPaint = now;
    const s = this.frames.samples;
    const num = (v: number) => (Number.isFinite(v) ? v : 0);
    const snap: PerfSnapshot = {
      fps: this.frames.fps(),
      p50: num(percentile(s, 0.5)),
      p95: num(percentile(s, 0.95)),
      cpuP50: num(percentile(this.cpu.samples, 0.5)),
      cpuP95: num(percentile(this.cpu.samples, 0.95)),
      calls: info.calls,
      triangles: info.triangles,
      pixelRatio,
    };
    this.el.dataset.perf = JSON.stringify(snap);
    this.el.textContent =
      `${snap.fps.toFixed(0)} fps  ${snap.p50.toFixed(1)}/${snap.p95.toFixed(1)} ms  cpu ${snap.cpuP50.toFixed(1)}/${snap.cpuP95.toFixed(1)}\n` +
      `${snap.calls} calls  ${(snap.triangles / 1000).toFixed(0)}k tris  px ${pixelRatio.toFixed(2)}`;
  }
}
