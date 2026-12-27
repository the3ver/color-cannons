import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { LEVEL_SPECS } from '../src/levels/index';
import { SPECIAL_LEVEL_SPECS } from '../src/levels/special';

/**
 * Upper bound for `previewCpuMs / refCpuMs` across all level and special-level previews (cold cache).
 * Baseline on main is ~15–17 idle and ~10–12 under full CPU load; the pre-#144 rasterizer reaches ~75.
 * 40 leaves >2x headroom for slower CI runners and future worlds while catching algorithmic regressions.
 */
const MAX_CPU_RATIO = 40;

const REF_WARMUP_PASSES = 200;
const REF_MEASURE_PASSES = 2000;

/**
 * Deterministic CPU-bound reference workload (3D grid sweep with typed-array writes and math)
 * so the timing budget scales with machine speed and CPU frequency instead of wall-clock time.
 */
function runReferenceWork(passes: number): number {
  const n = 24;
  const cells = new Int8Array(n * n * n);
  let acc = 0;
  for (let p = 0; p < passes; p++) {
    const cx = 11.5 + (p & 3) * 0.1;
    const cy = 11.5;
    const cz = 11.5;
    let i = 0;
    for (let y = 0; y < n; y++) {
      const dy = y - cy;
      for (let z = 0; z < n; z++) {
        const dz = z - cz;
        for (let x = 0; x < n; x++) {
          const dx = x - cx;
          const v = dx * dx + dy * dy + dz * dz < 100 ? 1 : -1;
          cells[i++] = v;
          acc += v;
        }
      }
    }
  }
  return acc;
}

function cpuMs(start: NodeJS.CpuUsage): number {
  const diff = process.cpuUsage(start);
  return (diff.user + diff.system) / 1000;
}

interface Measurement {
  entryCount: number;
  uniquePartShapes: number;
  coldRasterizeCalls: number;
  warmRasterizeCalls: number;
  inShapeCalls: number;
  generateCalls: number;
  previewMs: number;
  refMs: number;
  ratio: number;
  refAccBefore: number;
  refAccAfter: number;
}

describe('level list duration', () => {
  let m: Measurement;

  beforeAll(async () => {
    vi.resetModules();
    const parts = await import('../src/levels/shapes/parts');
    const shapes = await import('../src/levels/shapes/index');
    const generator = await import('../src/levels/generator');
    const { buildLevelOverview } = await import('../src/ui/level-entries');

    const rasterizeSpy = vi.spyOn(parts, 'rasterize');
    const inShapeSpy = vi.spyOn(shapes, 'inShape');
    const generateSpy = vi.spyOn(generator, 'generateLevel');

    const overview = buildLevelOverview({ stars: {}, bestTimeMs: {} }, new Set(), true);
    const entries = overview.worlds.flatMap((w) => [...w.levels, ...w.specials]);

    // Warm up JIT for the reference kernel so both reference runs measure steady-state speed.
    runReferenceWork(REF_WARMUP_PASSES);

    // Cold pass: real path taken by the level selection (buildLevelOverview -> entry.mechanics -> tileMechanics -> previewLevel).
    const refBeforeStart = process.cpuUsage();
    const refAccBefore = runReferenceWork(REF_MEASURE_PASSES);
    const refBeforeMs = cpuMs(refBeforeStart);

    const previewStart = process.cpuUsage();
    for (const entry of entries) entry.mechanics();
    const previewMs = cpuMs(previewStart);

    const refAfterStart = process.cpuUsage();
    const refAccAfter = runReferenceWork(REF_MEASURE_PASSES);
    const refAfterMs = cpuMs(refAfterStart);

    const coldRasterizeCalls = rasterizeSpy.mock.calls.length;

    // Warm pass: cached shapes must not be rasterized again.
    for (const entry of entries) entry.mechanics();
    const warmRasterizeCalls = rasterizeSpy.mock.calls.length - coldRasterizeCalls;

    const uniquePartShapes = new Set(
      [...LEVEL_SPECS, ...SPECIAL_LEVEL_SPECS.map((s) => s.levelSpec)]
        .filter((s) => shapes.isPartShape(s.shape))
        .map((s) => `${s.shape}:${s.size.x}x${s.size.y}x${s.size.z}`),
    ).size;

    const refMs = (refBeforeMs + refAfterMs) / 2;
    m = {
      entryCount: entries.length,
      uniquePartShapes,
      coldRasterizeCalls,
      warmRasterizeCalls,
      inShapeCalls: inShapeSpy.mock.calls.length,
      generateCalls: generateSpy.mock.calls.length,
      previewMs,
      refMs,
      ratio: previewMs / refMs,
      refAccBefore,
      refAccAfter,
    };
  });

  afterAll(() => {
    vi.restoreAllMocks();
  });

  it('rasterizes each unique part shape once, reuses the cache, and never runs full level generation or per-cell inShape', () => {
    expect(m.entryCount).toBe(LEVEL_SPECS.length + SPECIAL_LEVEL_SPECS.length);
    expect(m.generateCalls).toBe(0);
    expect(m.inShapeCalls).toBe(0);
    expect(m.coldRasterizeCalls).toBe(m.uniquePartShapes);
    expect(m.warmRasterizeCalls).toBe(0);
  });

  it('keeps cold previewLevel + rasterization CPU time within the relative budget across all levels', () => {
    expect(m.refAccBefore).toBe(m.refAccAfter);
    expect(
      m.ratio,
      `preview CPU ${m.previewMs.toFixed(1)} ms / ref CPU ${m.refMs.toFixed(1)} ms = ${m.ratio.toFixed(2)} (limit ${MAX_CPU_RATIO})`,
    ).toBeLessThan(MAX_CPU_RATIO);
  });
});
