// Builds nothing itself: run via `npm run proof` (vite build first).
// Serves dist/ with `vite preview`, drives the game in Chromium at phone size
// and writes screenshots to proof/.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const PORT = Number(process.env.PROOF_PORT ?? 4179);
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
  const phone = { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  const errors = [];
  const watch = (p) => {
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    return p;
  };
  const context = await browser.newContext(phone);
  const page = watch(await context.newPage());

  // 1. Level list with some progress.
  await page.goto(BASE);
  await page.evaluate(() =>
    localStorage.setItem('color-cannons.progress.v1', JSON.stringify({ stars: { 1: 3, 2: 2, 3: 3, 4: 1 } })),
  );
  await page.reload();
  await page.waitForSelector('.level-btn');
  await page.screenshot({ path: `${OUT}/1-level-list.png` });

  // 11. Settings dialog from the level list: screenshot, toggle Vibration off, reload, stays off.
  await page.tap('.list .settings-btn');
  await page.waitForSelector('.settings-dialog');
  const soundInitial = await page.getAttribute('.settings-toggle[data-setting="sound"]', 'aria-checked');
  const vibInitial = await page.getAttribute('.settings-toggle[data-setting="vibration"]', 'aria-checked');
  if (soundInitial !== 'true' || vibInitial !== 'true') {
    throw new Error(`expected settings defaults true/true, got sound=${soundInitial} vibration=${vibInitial}`);
  }
  await page.screenshot({ path: `${OUT}/11-settings.png` });
  await page.tap('.settings-toggle[data-setting="vibration"]');
  if ((await page.getAttribute('.settings-toggle[data-setting="vibration"]', 'aria-checked')) !== 'false') {
    throw new Error('vibration toggle did not switch off');
  }
  await page.reload();
  await page.waitForSelector('.level-btn');
  await page.tap('.list .settings-btn');
  await page.waitForSelector('.settings-dialog');
  if ((await page.getAttribute('.settings-toggle[data-setting="vibration"]', 'aria-checked')) !== 'false') {
    throw new Error('vibration setting did not persist across reload');
  }
  await page.tap('.settings-close');
  if (await page.$('.settings-dialog')) throw new Error('settings dialog did not close');
  console.log('settings dialog: defaults on, vibration off persists across reload');

  // 2. Running game: real taps on the first front cannons, then the bot keeps going.
  await page.goto(`${BASE}?level=5`);
  await page.waitForSelector('#app[data-screen="game"]');
  // Check 360 px HUD layout (stars left of gear, no overlap) and pause/resume via settings dialog.
  await page.setViewportSize({ width: 360, height: 800 });
  const hudLayout = await page.evaluate(() => {
    const mid = document.querySelector('.hud-mid').getBoundingClientRect();
    const stars = document.querySelector('.hud-stars').getBoundingClientRect();
    const gear = document.querySelector('.hud .settings-btn').getBoundingClientRect();
    return { midRight: mid.right, starsLeft: stars.left, starsRight: stars.right, gearLeft: gear.left, gearRight: gear.right, w: window.innerWidth };
  });
  if (hudLayout.midRight > hudLayout.starsLeft + 1 || hudLayout.starsRight > hudLayout.gearLeft + 1 || hudLayout.gearRight > hudLayout.w) {
    throw new Error(`HUD overlap at 360px: ${JSON.stringify(hudLayout)}`);
  }
  await page.tap('.hud .settings-btn');
  await page.waitForSelector('.settings-dialog');
  if ((await page.getAttribute('#app', 'data-paused')) !== 'true') throw new Error('opening settings in-game did not pause');
  await page.tap('.settings-close');
  if ((await page.getAttribute('#app', 'data-paused')) !== 'false') throw new Error('closing settings in-game did not resume');
  await page.setViewportSize(phone.viewport);
  console.log('in-game settings: 360px HUD non-overlapping, open pauses and close resumes');
  const lanes = await page.locator('.row-front .cell').count();
  for (let c = 0; c < lanes; c++) {
    await page.tap(`.row-front .cell[data-col="${c}"]`);
  }
  await page.waitForFunction(() => Number(document.getElementById('app').dataset.projectiles) >= 3, null, { timeout: 20000 });
  await page.waitForTimeout(150);
  await page.screenshot({ path: `${OUT}/2-game-projectiles.png` });

  // 5. Only the outer lanes fire: their projectiles must come in from the flanks.
  // Slow motion so a projectile is mid-flight when the screenshot is taken.
  await page.goto(`${BASE}?level=5&speed=0.25`);
  await page.waitForSelector('#app[data-screen="game"]');
  for (let c = 0; c < lanes; c++) {
    await page.tap(`.row-front .cell[data-col="${c}"]`);
  }
  for (let s = 1; s < lanes - 1; s++) {
    const b = await (await page.$(`.slot[data-slot="${s}"]`)).boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + 70, { steps: 6 });
    await page.mouse.up();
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
  // Slow motion so the auto-firing cannon cannot run empty meanwhile.
  await page.goto(`${BASE}?level=9&speed=0.25`);
  await page.waitForSelector('#app[data-screen="game"]');
  await page.tap('.row-front .cell[data-col="2"]');
  const starsBefore = await page.textContent('.hud-stars');
  const box = await (await page.$('.slot[data-slot="0"]')).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 70, box.y + box.height / 2, { steps: 5 });
  await page.waitForTimeout(800);
  await page.mouse.up();
  if ((await page.textContent('.hud-stars')) !== starsBefore) throw new Error('slide + hold discarded a cannon');
  if (!(await page.$('.slot[data-slot="0"] .cannon'))) throw new Error('cannon vanished after slide + hold');
  console.log('slide + hold keeps the cannon');

  // Losing the pointer capture on a waiting cell or a slot (no pointerup) must not block later gestures.
  await page.goto(`${BASE}?level=9&speed=0.25`);
  await page.waitForSelector('#app[data-screen="game"]');
  const lostCapture = async (selector) => {
    const b = await (await page.$(selector)).boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(150); // let gotpointercapture fire, or there is no lost event
    await page.evaluate((sel) => document.querySelector(sel).releasePointerCapture(1), selector);
    await page.mouse.move(b.x + b.width / 2, 40);
    await page.mouse.up();
  };
  await lostCapture('.row-front .cell[data-col="2"]');
  await page.tap('.row-front .cell[data-col="2"]');
  await page.waitForTimeout(200);
  if ((await page.getAttribute('#app', 'data-slots')).split(',')[0] !== 'cannon') {
    throw new Error('row gesture blocked after lost pointer capture: tap did not place the cannon');
  }
  await lostCapture('.slot[data-slot="0"]');
  const sb = await (await page.$('.slot[data-slot="0"]')).boundingBox();
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2);
  await page.mouse.down();
  await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2 + 70, { steps: 6 });
  await page.mouse.up();
  await page.waitForTimeout(200);
  if ((await page.getAttribute('#app', 'data-slots')).split(',')[0] !== '-') {
    throw new Error('slot gesture blocked after lost pointer capture: swipe down did not discard the cannon');
  }
  console.log('lost pointer capture on row cell and slot does not block later gestures');

  // 7. Rockets, the real chain on level 4 in slow motion. ?rocketdemo=1 puts rockets into every surface
  // cube in the colour of lane 1's first cannon, so its first hit releases one whenever it fires.
  // Own context: the fake clock of the launch film stays installed for the whole context.
  const rocketContext = await browser.newContext(phone);
  const rp = watch(await rocketContext.newPage());
  await rp.goto(`${BASE}?level=4&rocketdemo=1&speed=0.25`);
  await rp.waitForSelector('#app[data-screen="game"]');
  const ds = (key) => rp.evaluate((k) => document.getElementById('app').dataset[k], key);
  const swipe = async (selector, dy) => {
    const b = await (await rp.$(selector)).boundingBox();
    const x = b.x + b.width / 2;
    const y = b.y + b.height / 2;
    await rp.mouse.move(x, y);
    await rp.mouse.down();
    await rp.mouse.move(x, y + dy, { steps: 6 });
    await rp.mouse.up();
  };
  await rp.waitForTimeout(600);
  await rp.screenshot({ path: `${OUT}/7a-rocket-cubes.png` });
  await rp.tap('.row-front .cell[data-col="1"]');
  await rp.waitForFunction(() => Number(document.getElementById('app').dataset.found) >= 1, null, { timeout: 20000 });
  await rp.waitForTimeout(900);
  await rp.screenshot({ path: `${OUT}/7b-rocket-found.png` });
  // Stop the cannon (swipe down = discard) so only a few rockets come out, let everything land.
  if ((await ds('slots')).split(',')[0] === 'cannon') await swipe('.slot[data-slot="0"]', 70);
  await rp.waitForFunction(() => document.getElementById('app').dataset.projectiles === '0', null, { timeout: 20000 });
  await rp.waitForFunction(() => !document.querySelector('.found-icon'), null, { timeout: 20000 });
  const found = Number(await ds('found'));
  // The lane holding the first rocket (front row, back row, or pending "+n" badge).
  const lane = await rp.evaluate(() => {
    for (const sel of ['.row-front', '.row-back']) {
      const cell = document.querySelector(`${sel} .cell:has(.rocket-card), ${sel} .cell:has(.pending-badge)`);
      if (cell) return Number(cell.dataset.col);
    }
    return -1;
  });
  if (lane < 0) throw new Error('rocket found but no rocket in any lane');
  // Bring the rocket to the front: clear slot 0 (swipe down) and pull cannons up with swipes on the back row.
  for (let i = 0; i < 8; i++) {
    const front = await rp.$(`.row-front .cell[data-col="${lane}"] .rocket-card`);
    const slotFull = (await ds('slots')).split(',')[0] !== '-';
    if (front && !slotFull) break;
    if (slotFull) await swipe('.slot[data-slot="0"]', 70);
    else await swipe(`.row-back .cell[data-col="${lane}"]`, -70);
    await rp.waitForTimeout(150);
    if (i === 7) throw new Error('could not bring the rocket to the front row');
  }
  await rp.screenshot({ path: `${OUT}/7c-rocket-card.png` });
  // Swipe up on the rocket: it moves onto the leftmost free slot (0), it does not launch.
  await swipe(`.row-front .cell[data-col="${lane}"]`, -70);
  await rp.waitForTimeout(300);
  const slotsAfterSwipe = await ds('slots');
  if (slotsAfterSwipe.split(',')[0] !== 'rocket') throw new Error(`swipe up: slot 0 holds ${slotsAfterSwipe}`);
  if ((await ds('projectiles')) !== '0') throw new Error('swipe up launched the rocket');
  await rp.screenshot({ path: `${OUT}/7d-rocket-slot.png` });
  console.log(`rockets: ${found} found, swipe up moved the rocket onto slot 0 (slots ${slotsAfterSwipe})`);

  // Swipe up on the slot: launch (a tap does the same, covered by the unit tests). Film the flight and the explosion for the montage, 250 ms (game: 62 ms) per frame.
  // Screenshots take seconds in SwiftShader: a fake clock pauses the game and advances it frame by frame.
  const cubesBefore = Number(await ds('cubes'));
  await rp.clock.install();
  await swipe('.slot[data-slot="0"]', -70);
  await rp.clock.pauseAt((await rp.evaluate(() => Date.now())) + 20);
  const frames = [];
  let boomAt = -1;
  for (let i = 0; i < 24; i++) {
    await rp.clock.runFor(250);
    const f = `${OUT}/seq-${String(i).padStart(2, '0')}-${(i * 0.25).toFixed(2)}s.png`;
    await rp.screenshot({ path: f, clip: { x: 0, y: 120, width: 412, height: 580 } });
    frames.push(f);
    if (i === 3) {
      await rp.screenshot({ path: `${OUT}/7e-rocket-flight.png` });
      if ((await ds('slots')).split(',')[0] !== '-') throw new Error('rocket still on its slot after the launch swipe up');
    }
    if (boomAt < 0 && Number(await ds('explosions')) >= 1) boomAt = i;
    if (boomAt >= 0 && i - boomAt >= 5) break;
  }
  if (boomAt < 0) throw new Error('rocket did not explode');
  const cubesAfter = Number(await ds('cubes'));
  if (cubesBefore - cubesAfter < 10) throw new Error(`explosion removed only ${cubesBefore - cubesAfter} cubes`);
  // Crater once the debris settled, before the shape turned it away.
  await rp.clock.runFor(1500);
  await rp.screenshot({ path: `${OUT}/7f-rocket-crater.png` });
  await rp.clock.resume();
  console.log(`rocket launched by swipe up on slot ${lane}: slot empty, explosion at frame ${boomAt}`);
  console.log(`explosion removed ${cubesBefore - cubesAfter} cubes (${cubesBefore} -> ${cubesAfter})`);
  const picked = frames.slice(-16);
  const montage = spawnSync('python3', ['scripts/montage.py', `${OUT}/8-rocket-montage.png`, '4', ...picked], { stdio: 'inherit' });
  if (montage.status !== 0) throw new Error('montage failed');
  await rocketContext.close();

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

  await page.goto(BASE);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForSelector('.level-btn[data-level="20"].locked');
  await page.locator('.level-btn[data-level="20"]').scrollIntoViewIfNeeded();
  for (let i = 0; i < 11; i++) {
    await page.tap('.level-btn[data-level="20"]', { force: true });
  }
  await page.waitForFunction(() => document.querySelectorAll('.level-btn.locked').length === 0, null, { timeout: 5000 });
  await page.screenshot({ path: `${OUT}/10-unlocked.png` });

  if (errors.length) throw new Error(`browser errors:\n${errors.join('\n')}`);
  console.log(`proof screenshots in ${OUT}/`);
} finally {
  await browser?.close();
  server.kill();
}
