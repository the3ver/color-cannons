// Contact sheet of levels or draft shapes, rendered with the game's GameView in world colors.
// Usage: node scripts/shape-sheet.mjs <out.png> <item>...
// Items: level ids and ranges (`1-25 204`) or part shapes with a world for the palette (`mushroom@1`).
// `--angles=a,b` shows every item once per drag angle (radians, default -0.6).
// Draft shapes use the largest undistorted size (`mushroom@1:12` caps the longest side at 12).
import { dirname } from 'node:path';
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const args = process.argv.slice(2);
const angles = args.find((a) => a.startsWith('--angles='))?.slice('--angles='.length) ?? '';
const [out, ...items] = args.filter((a) => !a.startsWith('--'));
if (!out || items.length === 0) {
  console.error('usage: node scripts/shape-sheet.mjs <out.png> <1-25 | 204 | shape@world[:max]>... [--angles=-0.6,1.6]');
  process.exit(2);
}
mkdirSync(dirname(out), { recursive: true });
const server = await createServer({ server: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
await server.listen();
const { port } = server.httpServer.address();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  const failed = new Promise((_, reject) => page.once('pageerror', reject));
  failed.catch(() => {});
  await page.goto(
    `http://127.0.0.1:${port}/scripts/shape-sheet.html?items=${encodeURIComponent(items.join(','))}&angles=${encodeURIComponent(angles)}`,
  );
  await Promise.race([page.waitForSelector('body[data-ready="1"]', { timeout: 120000 }), failed]);
  await page.screenshot({ path: out, fullPage: true });
  console.log(`${out}: ${await page.locator('figure').count()} shapes`);
} finally {
  await browser.close();
  await server.close();
}
