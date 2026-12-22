// Frame-time benchmark: run via `npm run bench` (vite build first).
// Serves dist/ with `vite preview`, lets the bot play selected levels in Chromium (412x915, dpr 2,
// SwiftShader like the proof) with ?perf=1 and prints p50/p95 frame times and triangle counts.
// Env: BENCH_PORT (default 4212), BENCH_LEVELS (comma list, default "1,20,30,<LEVEL_COUNT>"), BENCH_SECONDS (default 8).
// Before the browser run, the core (scripts/bench-core.ts, loaded through Vite SSR) plays the same
// levels headless and prints CPU time per tick, per destroyed cube and per findTarget call.
import { spawn } from 'node:child_process';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const PORT = Number(process.env.BENCH_PORT ?? 4212);
const BASE = `http://127.0.0.1:${PORT}/`;
const SECONDS = Number(process.env.BENCH_SECONDS ?? 8);
const WARMUP_MS = 1000;

let LEVELS;
const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
try {
  const { LEVEL_COUNT } = await vite.ssrLoadModule('/src/core/types.ts');
  LEVELS = (process.env.BENCH_LEVELS ?? `1,20,30,${LEVEL_COUNT}`).split(',').map(Number);
  const { benchLevel } = await vite.ssrLoadModule('/scripts/bench-core.ts');
  console.log('| Level | Würfel | Ticks | Treffer | Core ms/Tick | Core µs/Treffer | µs/findTarget |');
  console.log('|---|---|---|---|---|---|---|');
  for (const level of LEVELS) {
    const r = benchLevel(level);
    console.log(
      `| ${r.level} | ${r.cubes} | ${r.ticks} | ${r.hits} | ${r.msPerTick.toFixed(3)} | ${r.usPerHit.toFixed(1)} | ${r.usPerFindTarget.toFixed(1)} |`,
    );
  }
  console.log('');
} finally {
  await vite.close();
}

const server = spawn('node_modules/.bin/vite', ['preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
  stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise((resolve, reject) => {
  server.stdout.on('data', (d) => String(d).includes(String(PORT)) && resolve());
  server.on('exit', (code) => reject(new Error(`vite preview exited ${code}`)));
});

const pct = (s, p) => {
  const a = [...s].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.max(0, Math.ceil(p * a.length) - 1))];
};

let browser;
const rows = [];
try {
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  for (const level of LEVELS) {
    const context = await browser.newContext({
      viewport: { width: 412, height: 915 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${BASE}?level=${level}&autoplay=1&perf=1`);
    await page.waitForSelector('#app[data-screen="game"]');
    await page.waitForTimeout(WARMUP_MS);
    // Own rAF recorder over the full run; the overlay only keeps 2 s.
    const result = await page.evaluate(
      (ms) =>
        new Promise((resolve) => {
          const frames = [];
          let tris = 0;
          let calls = 0;
          let px = 0;
          const cpuStart = window.__perf.cpuCount;
          const shapeStart = window.__perf.shapeCount;
          let prev = performance.now();
          const start = prev;
          const tick = (now) => {
            frames.push(now - prev);
            prev = now;
            const perf = document.querySelector('.perf-overlay')?.dataset.perf;
            if (perf) {
              const p = JSON.parse(perf);
              tris = Math.max(tris, p.triangles);
              calls = Math.max(calls, p.calls);
              px = p.pixelRatio;
            }
            if (now - start < ms) requestAnimationFrame(tick);
            else
              resolve({
                frames,
                cpu: window.__perf.cpuLog.slice(-(window.__perf.cpuCount - cpuStart)),
                shape: window.__perf.shapeCount > shapeStart ? window.__perf.shapeLog.slice(-(window.__perf.shapeCount - shapeStart)) : [],
                tris,
                calls,
                px,
                cubes: Number(document.getElementById('app').dataset.cubes),
              });
          };
          requestAnimationFrame(tick);
        }),
      SECONDS * 1000,
    );
    if (errors.length) throw new Error(`level ${level}: ${errors.join('; ')}`);
    rows.push({
      level,
      frames: result.frames.length,
      mean: (SECONDS * 1000) / result.frames.length,
      p50: pct(result.frames, 0.5),
      p95: pct(result.frames, 0.95),
      cpu50: pct(result.cpu, 0.5),
      cpu95: pct(result.cpu, 0.95),
      shapeN: result.shape.length,
      shapeMean: result.shape.reduce((a, b) => a + b, 0) / Math.max(1, result.shape.length),
      shape95: result.shape.length ? pct(result.shape, 0.95) : 0,
      tris: result.tris,
      calls: result.calls,
      px: result.px,
      cubesLeft: result.cubes,
    });
    await context.close();
  }
} finally {
  await browser?.close();
  server.kill();
}

console.log(
  '| Level | Frames | Ø ms | p50 ms | p95 ms | CPU p50 | CPU p95 | Shape-Updates | Shape ms Ø | Shape ms p95 | Dreiecke max | Draw calls max | Pixelratio | Würfel übrig |',
);
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of rows) {
  console.log(
    `| ${r.level} | ${r.frames} | ${r.mean.toFixed(1)} | ${r.p50.toFixed(1)} | ${r.p95.toFixed(1)} | ${r.cpu50.toFixed(2)} | ${r.cpu95.toFixed(2)} | ${r.shapeN} | ${r.shapeMean.toFixed(2)} | ${r.shape95.toFixed(2)} | ${r.tris} | ${r.calls} | ${r.px.toFixed(2)} | ${r.cubesLeft} |`,
  );
}
