// Screenshots of generated shapes at phone size (412x915), rendered with the game's GameView.
// Usage: node scripts/shape-preview.mjs <outDir> <shape[:x,y,z[:seed[:angle]]]>...
// Example: node scripts/shape-preview.mjs proof/shapes coral:21,22,21 nautilus:20,22,18:7:0.2
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const [outDir, ...items] = process.argv.slice(2);
if (!outDir || items.length === 0) {
  console.error('usage: node scripts/shape-preview.mjs <outDir> <shape[:x,y,z[:seed[:angle]]]>...');
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const server = await createServer({ server: { port: 0, host: '127.0.0.1' }, logLevel: 'error' });
await server.listen();
const { port } = server.httpServer.address();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 412, height: 915 } });
  for (const item of items) {
    const [shape, dims = '21,21,21', seed = '100', angle = '0.6'] = item.split(':');
    const [x, y, z] = dims.split(',');
    const url = `http://127.0.0.1:${port}/scripts/shape-preview.html?shape=${shape}&x=${x}&y=${y}&z=${z}&seed=${seed}&angle=${angle}`;
    let onError;
    const pageError = new Promise((_, reject) => {
      onError = (err) => reject(new Error(`pageerror on ${item}: ${err.message}`));
      page.once('pageerror', onError);
    });
    try {
      await Promise.race([page.goto(url).then(() => page.waitForSelector('body[data-ready="1"]', { timeout: 60000 })), pageError]);
    } finally {
      page.off('pageerror', onError);
    }
    const file = `${outDir}/${shape}-${x}x${y}x${z}.png`;
    await page.screenshot({ path: file });
    console.log(file, await page.textContent('#label'));
  }
} finally {
  await browser.close();
  await server.close();
}
