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

let browser;
try {
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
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
  const lanes = await page.locator('.row-front .cell').count();
  for (let c = 0; c < lanes; c++) {
    await page.tap(`.row-front .cell[data-col="${c}"]`);
    await page.tap(`.slot[data-slot="${c}"]`);
  }
  await page.waitForFunction(() => Number(document.getElementById('app').dataset.projectiles) >= 3, null, { timeout: 20000 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${OUT}/2-game-projectiles.png` });

  // 5. Only the outer lanes fire: their projectiles must come in from the flanks.
  // Slow motion so a projectile is mid-flight when the screenshot is taken.
  await page.goto(`${BASE}?level=5&speed=0.25`);
  await page.waitForSelector('#app[data-screen="game"]');
  for (const c of [0, lanes - 1]) {
    await page.tap(`.row-front .cell[data-col="${c}"]`);
    await page.tap(`.slot[data-slot="${c}"]`);
  }
  await page.waitForFunction(() => Number(document.getElementById('app').dataset.projectiles) >= 2, null, { timeout: 20000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/5-outer-lanes.png` });
  // Projectiles must leave from their cannon: each start point lies inside its slot on screen.
  const origins = await page.evaluate(() => {
    const starts = JSON.parse(document.getElementById('app').dataset.origins);
    return [...document.querySelectorAll('.slot')].map((s, i) => {
      const r = s.getBoundingClientRect();
      const [x, y] = starts[i];
      return { i, x, y, inside: x >= r.left && x <= r.right && y >= r.top && y <= r.bottom };
    });
  });
  const outside = origins.filter((o) => !o.inside);
  if (outside.length) throw new Error(`projectile starts outside their cannon: ${JSON.stringify(outside)}`);
  console.log('projectile starts inside their cannons');

  // 6. Turn the shape with a finger: held it stays turned, released it eases back and spins on.
  await page.goto(`${BASE}?level=8`);
  await page.waitForSelector('#app[data-screen="game"]');
  const drag = () => page.evaluate(() => Number(document.getElementById('app').dataset.drag));
  await page.screenshot({ path: `${OUT}/6a-drag-before.png` });
  await page.mouse.move(110, 380);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(110 + i * 20, 385);
  await page.waitForTimeout(400);
  const held = await drag();
  if (held < 1) throw new Error(`shape drag: expected about 1.5 rad while held, got ${held}`);
  await page.screenshot({ path: `${OUT}/6b-drag-held.png` });
  await page.mouse.up();
  await page.waitForFunction(() => Number(document.getElementById('app').dataset.drag) === 0, null, { timeout: 3000 });
  await page.waitForTimeout(100);
  await page.screenshot({ path: `${OUT}/6c-drag-released.png` });
  // Losing the pointer capture mid-drag (no pointerup) must let go too, and a new drag must work.
  await page.mouse.move(110, 380);
  await page.mouse.down();
  await page.mouse.move(200, 385);
  await page.evaluate(() => document.querySelector('.game').releasePointerCapture(1));
  await page.waitForFunction(() => Number(document.getElementById('app').dataset.drag) === 0, null, { timeout: 3000 });
  await page.mouse.up();
  await page.mouse.move(110, 380);
  await page.mouse.down();
  await page.mouse.move(200, 385);
  await page.waitForTimeout(200);
  const again = await drag();
  await page.mouse.up();
  if (again < 0.3) throw new Error(`shape drag after lost capture: expected a new turn, got ${again}`);
  console.log(`shape drag ok (held ${held} rad, back to 0 after release, lost capture releases, new drag ${again} rad)`);

  // Holding a slot and sliding sideways must not discard (no star lost).
  // Use a freshly placed, not activated cannon so it cannot run empty meanwhile.
  await page.goto(`${BASE}?level=9`);
  await page.waitForSelector('#app[data-screen="game"]');
  await page.tap('.row-front .cell[data-col="2"]');
  const starsBefore = await page.textContent('.hud-stars');
  const box = await (await page.$('.slot[data-slot="2"]')).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 70, box.y + box.height / 2, { steps: 5 });
  await page.waitForTimeout(800);
  await page.mouse.up();
  if ((await page.textContent('.hud-stars')) !== starsBefore) throw new Error('slide + hold discarded a cannon');
  if (!(await page.$('.slot[data-slot="2"] .cannon'))) throw new Error('cannon vanished after slide + hold');
  console.log('slide + hold keeps the cannon');

  // Robustness: WebGL context loss + restore, then pause/resume via visibilitychange.
  await page.evaluate(() => {
    const gl = document.querySelector('canvas').getContext('webgl2');
    window.__loseCtx = gl.getExtension('WEBGL_lose_context');
    window.__loseCtx.loseContext();
  });
  await page.waitForSelector('#app[data-gl="lost"]');
  await page.evaluate(() => window.__loseCtx.restoreContext());
  await page.waitForSelector('#app[data-gl="ok"]');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${OUT}/4-after-context-restore.png` });

  const setHidden = (hidden) =>
    page.evaluate((h) => {
      Object.defineProperty(document, 'hidden', { value: h, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await setHidden(true);
  const tickPaused = await page.getAttribute('#app', 'data-tick');
  await page.waitForTimeout(500);
  if ((await page.getAttribute('#app', 'data-tick')) !== tickPaused) throw new Error('game kept running while hidden');
  await setHidden(false);
  await page.waitForFunction((t) => Number(document.getElementById('app').dataset.tick) > Number(t), tickPaused);
  console.log('context loss + pause/resume ok');

  // 3. Win screen: bot plays level 1 at 8x speed.
  await page.goto(`${BASE}?level=1&autoplay=1&speed=8`);
  await page.waitForSelector('#app[data-status="won"]', { timeout: 120000 });
  await page.waitForSelector('.overlay:not([hidden]) .win-card');
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${OUT}/3-win.png` });

  // Leaving right after a win must not show the old win overlay over the next level.
  await page.goto(`${BASE}?level=1&autoplay=1&speed=8`);
  await page.waitForSelector('#app[data-status="won"]', { timeout: 120000 });
  await page.click('.hud-back');
  await page.click('.level-btn[data-level="1"]');
  await page.waitForTimeout(900);
  const stale = await page.$('#app[data-status="playing"] .overlay:not([hidden])');
  if (stale) throw new Error('old win overlay shown over a running level');
  console.log('no stale win overlay');

  if (errors.length) throw new Error(`browser errors:\n${errors.join('\n')}`);
  console.log(`proof screenshots in ${OUT}/`);
} finally {
  await browser?.close();
  server.kill();
}
