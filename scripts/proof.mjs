// Builds nothing itself: run via `npm run proof` (vite build first).
// Serves dist/ with `vite preview`, drives the game in Chromium at phone size
// and writes screenshots to proof/.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const PORT = 4179;
const BASE = `http://127.0.0.1:${PORT}/`;
const OUT = 'proof';
mkdirSync(OUT, { recursive: true });

const server = spawn('node_modules/.bin/vite', ['preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
  stdio: ['ignore', 'pipe', 'inherit'],
});
await new Promise((resolve, reject) => {
  server.stdout.on('data', (d) => String(d).includes(String(PORT)) && resolve());
  server.on('exit', (code) => reject(new Error(`vite preview exited ${code}`)));
});

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const context = await browser.newContext({
  viewport: { width: 412, height: 915 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

try {
  // 1. Level list with some progress.
  await page.goto(BASE);
  await page.evaluate(() =>
    localStorage.setItem('color-cannons.progress.v1', JSON.stringify({ stars: { 1: 3, 2: 2, 3: 3, 4: 1 } })),
  );
  await page.reload();
  await page.waitForSelector('.level-btn');
  await page.screenshot({ path: `${OUT}/1-level-list.png` });

  // 2. Running game: real taps on the first front cannons, then the bot keeps going.
  await page.goto(`${BASE}?level=5`);
  await page.waitForSelector('#app[data-screen="game"]');
  for (let c = 0; c < 5; c++) {
    await page.tap(`.row-front .cell[data-col="${c}"]`);
    await page.tap(`.slot[data-slot="${c}"]`);
  }
  await page.waitForFunction(() => Number(document.getElementById('app').dataset.projectiles) >= 3, null, { timeout: 20000 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${OUT}/2-game-projectiles.png` });

  // 3. Win screen: bot plays level 1 at 8x speed.
  await page.goto(`${BASE}?level=1&autoplay=1&speed=8`);
  await page.waitForSelector('#app[data-status="won"]', { timeout: 120000 });
  await page.waitForSelector('.overlay:not([hidden]) .win-card');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/3-win.png` });

  if (errors.length) throw new Error(`browser errors:\n${errors.join('\n')}`);
  console.log(`proof screenshots in ${OUT}/`);
} finally {
  await browser.close();
  server.kill();
}
