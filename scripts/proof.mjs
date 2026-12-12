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

  // 11. Settings dialog from the level list: screenshot, toggle Vibration off and Leistungsanzeige on, reload, persists, toggle off removes overlay.
  await page.tap('.list .settings-btn');
  await page.waitForSelector('.settings-dialog');
  const soundInitial = await page.getAttribute('.settings-toggle[data-setting="sound"]', 'aria-checked');
  const vibInitial = await page.getAttribute('.settings-toggle[data-setting="vibration"]', 'aria-checked');
  const perfInitial = await page.getAttribute('.settings-toggle[data-setting="perf"]', 'aria-checked');
  if (soundInitial !== 'true' || vibInitial !== 'true' || perfInitial !== 'false') {
    throw new Error(
      `expected settings defaults true/true/false, got sound=${soundInitial} vibration=${vibInitial} perf=${perfInitial}`,
    );
  }
  if (await page.$('.perf-overlay')) throw new Error('perf overlay should be off by default');
  await page.screenshot({ path: `${OUT}/11-settings.png` });
  await page.tap('.settings-toggle[data-setting="vibration"]');
  if ((await page.getAttribute('.settings-toggle[data-setting="vibration"]', 'aria-checked')) !== 'false') {
    throw new Error('vibration toggle did not switch off');
  }
  await page.tap('.settings-toggle[data-setting="perf"]');
  if ((await page.getAttribute('.settings-toggle[data-setting="perf"]', 'aria-checked')) !== 'true') {
    throw new Error('perf toggle did not switch on');
  }
  if (!(await page.$('.perf-overlay'))) throw new Error('perf overlay did not appear immediately');
  await page.reload();
  await page.waitForSelector('.level-btn');
  if (!(await page.$('.perf-overlay'))) throw new Error('perf overlay did not persist across reload');
  await page.tap('.list .settings-btn');
  await page.waitForSelector('.settings-dialog');
  if ((await page.getAttribute('.settings-toggle[data-setting="vibration"]', 'aria-checked')) !== 'false') {
    throw new Error('vibration setting did not persist across reload');
  }
  if ((await page.getAttribute('.settings-toggle[data-setting="perf"]', 'aria-checked')) !== 'true') {
    throw new Error('perf setting did not persist across reload');
  }
  await page.tap('.settings-toggle[data-setting="perf"]');
  if ((await page.getAttribute('.settings-toggle[data-setting="perf"]', 'aria-checked')) !== 'false') {
    throw new Error('perf toggle did not switch off');
  }
  if (await page.$('.perf-overlay')) throw new Error('perf overlay did not disappear immediately');
  await page.tap('.settings-close');
  if (await page.$('.settings-dialog')) throw new Error('settings dialog did not close');
  console.log('settings dialog: defaults true/true/false, vibration off and perf on persist across reload, perf overlay toggles immediately');

  // Game page at level 5 on the real clock: HUD layout and pause via settings.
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

  // Game sections run on a fake clock (own context). The game, its long-press timers and the
  // rAF loop only advance when the proof calls `run`/`until`, so gestures never race the simulation
  // and load (SwiftShader) cannot change what a gesture sees. Waiting is on state, not on wall time.
  const gameContext = await browser.newContext(phone);
  const gp = watch(await gameContext.newPage());
  await gp.clock.install({ time: 0 });
  const load = async (query) => {
    await gp.goto(`${BASE}${query}`);
    await gp.waitForSelector('#app[data-screen="game"]');
    await gp.clock.pauseAt((await gp.evaluate(() => Date.now())) + 20);
  };
  // Fake time runs faster than SwiftShader draws: gl.finish() after every step keeps the GPU queue
  // empty, or later screenshots and pointer events wait behind hundreds of queued frames.
  const run = async (ms) => {
    await gp.clock.runFor(ms);
    await gp.evaluate(() => document.querySelector('canvas').getContext('webgl2').finish());
  };
  /** Advance the game in 50 ms steps until `cond` (evaluated in the page) holds. */
  const until = async (cond, what, arg, maxMs = 20000) => {
    for (let t = 0; t <= maxMs; t += 50) {
      if (await gp.evaluate(cond, arg)) return;
      await run(50);
    }
    throw new Error(`timeout waiting for ${what}`);
  };
  // A screenshot waits for a real compositor frame and sometimes stalls behind SwiftShader work. It only
  // reads state (the fake clock is paused), so a retry after a short timeout is safe.
  const shot = async (opts) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await gp.screenshot({ ...opts, timeout: 10000 });
      } catch (e) {
        if (attempt >= 4) throw e;
      }
    }
  };
  const app = (key) => gp.evaluate((k) => document.getElementById('app').dataset[k], key);
  const swipeOn = async (selector, dy) => {
    const b = await (await gp.$(selector)).boundingBox();
    const x = b.x + b.width / 2;
    const y = b.y + b.height / 2;
    await gp.mouse.move(x, y);
    await gp.mouse.down();
    await gp.mouse.move(x, y + dy, { steps: 6 });
    await gp.mouse.up();
  };

  // 2. Running game: real taps on the first front cannons, then the bot keeps going.
  await load('?level=5');
  const lanes = await gp.locator('.row-front .cell').count();
  for (let c = 0; c < lanes; c++) {
    await gp.tap(`.row-front .cell[data-col="${c}"]`);
  }
  await until(() => Number(document.getElementById('app').dataset.projectiles) >= 3, '3 projectiles');
  await run(150);
  await shot({ path: `${OUT}/2-game-projectiles.png` });

  // 5. Only the outer lanes fire: their projectiles must come in from the flanks.
  // Slow motion so a projectile is mid-flight when the screenshot is taken.
  await load('?level=5&speed=0.25');
  for (let c = 0; c < lanes; c++) {
    await gp.tap(`.row-front .cell[data-col="${c}"]`);
  }
  for (let s = 1; s < lanes - 1; s++) await swipeOn(`.slot[data-slot="${s}"]`, 70);
  await until(() => Number(document.getElementById('app').dataset.projectiles) >= 2, '2 projectiles');
  await run(300);
  await shot({ path: `${OUT}/5-outer-lanes.png` });
  // Projectiles must leave from their cannon: each start point lies inside its slot on screen.
  const origins = await gp.evaluate(() => {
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
  await load('?level=8');
  const drag = async () => Number(await app('drag'));
  await shot({ path: `${OUT}/6a-drag-before.png` });
  await gp.mouse.move(110, 380);
  await gp.mouse.down();
  for (let i = 1; i <= 10; i++) await gp.mouse.move(110 + i * 20, 385);
  await run(400);
  const held = await drag();
  if (held < 1) throw new Error(`shape drag: expected about 1.5 rad while held, got ${held}`);
  await shot({ path: `${OUT}/6b-drag-held.png` });
  await gp.mouse.up();
  await until(() => Number(document.getElementById('app').dataset.drag) === 0, 'drag back to 0', null, 3000);
  await run(100);
  await shot({ path: `${OUT}/6c-drag-released.png` });
  // Losing the pointer capture mid-drag (no pointerup) must let go too, and a new drag must work.
  await gp.mouse.move(110, 380);
  await gp.mouse.down();
  await gp.mouse.move(200, 385);
  await gp.evaluate(() => document.querySelector('.game').releasePointerCapture(1));
  await until(() => Number(document.getElementById('app').dataset.drag) === 0, 'drag released on lost capture', null, 3000);
  await gp.mouse.up();
  await gp.mouse.move(110, 380);
  await gp.mouse.down();
  await gp.mouse.move(200, 385);
  await run(200);
  const again = await drag();
  await gp.mouse.up();
  if (again < 0.3) throw new Error(`shape drag after lost capture: expected a new turn, got ${again}`);
  console.log(`shape drag ok (held ${held} rad, back to 0 after release, lost capture releases, new drag ${again} rad)`);

  // Holding a slot and sliding sideways must not discard (no star lost).
  // Slow motion so the auto-firing cannon cannot run empty meanwhile.
  await load('?level=9&speed=0.25');
  await gp.tap('.row-front .cell[data-col="2"]');
  const starsBefore = await gp.textContent('.hud-stars');
  const box = await (await gp.$('.slot[data-slot="0"]')).boundingBox();
  await gp.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await gp.mouse.down();
  await gp.mouse.move(box.x + box.width / 2 + 70, box.y + box.height / 2, { steps: 5 });
  await run(800); // longer than the long-press time
  await gp.mouse.up();
  if ((await gp.textContent('.hud-stars')) !== starsBefore) throw new Error('slide + hold discarded a cannon');
  if (!(await gp.$('.slot[data-slot="0"] .cannon'))) throw new Error('cannon vanished after slide + hold');
  console.log('slide + hold keeps the cannon');

  // Losing the pointer capture on a waiting cell or a slot (no pointerup) must not block later gestures.
  await load('?level=9&speed=0.25');
  const lostCapture = async (selector) => {
    const b = await (await gp.$(selector)).boundingBox();
    await gp.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await gp.evaluate((sel) => {
      window.__got = false;
      document.querySelector(sel).addEventListener('gotpointercapture', () => (window.__got = true), { once: true });
    }, selector);
    await gp.mouse.down();
    // Chromium fires gotpointercapture with the next pointer event or real frame, not on the fake clock.
    // A 1 px move (inside the tap slop) flushes it; wait for it, or there is no lost event.
    await gp.mouse.move(b.x + b.width / 2 + 1, b.y + b.height / 2);
    await gp.waitForFunction(() => window.__got, null, { polling: 25 });
    await gp.evaluate((sel) => document.querySelector(sel).releasePointerCapture(1), selector);
    await gp.mouse.move(b.x + b.width / 2, 40);
    await gp.mouse.up();
  };
  await lostCapture('.row-front .cell[data-col="2"]');
  await gp.tap('.row-front .cell[data-col="2"]');
  await run(200);
  if ((await app('slots')).split(',')[0] !== 'cannon') {
    throw new Error('row gesture blocked after lost pointer capture: tap did not place the cannon');
  }
  await lostCapture('.slot[data-slot="0"]');
  await swipeOn('.slot[data-slot="0"]', 70);
  await run(200);
  if ((await app('slots')).split(',')[0] !== '-') {
    throw new Error('slot gesture blocked after lost pointer capture: swipe down did not discard the cannon');
  }
  console.log('lost pointer capture on row cell and slot does not block later gestures');

  // 7. Rockets, the real chain on level 4 in slow motion. ?rocketdemo=1 puts rockets into every surface
  // cube in the colour of lane 1's first cannon, so its first hit releases one whenever it fires.
  await load('?level=4&rocketdemo=1&speed=0.25');
  const ds = app;
  const swipe = swipeOn;
  await run(600);
  await shot({ path: `${OUT}/7a-rocket-cubes.png` });
  await gp.tap('.row-front .cell[data-col="1"]');
  await until(() => Number(document.getElementById('app').dataset.found) >= 1, 'a found rocket');
  await run(900);
  await shot({ path: `${OUT}/7b-rocket-found.png` });
  // Stop the cannon (swipe down = discard) so only a few rockets come out, let everything land.
  if ((await ds('slots')).split(',')[0] === 'cannon') await swipe('.slot[data-slot="0"]', 70);
  await until(() => document.getElementById('app').dataset.projectiles === '0', 'no projectiles');
  await until(() => !document.querySelector('.found-icon'), 'found icon gone');
  const found = Number(await ds('found'));
  // The lane holding the first rocket (front row, back row, or pending "+n" badge).
  const lane = await gp.evaluate(() => {
    for (const sel of ['.row-front', '.row-back']) {
      const cell = document.querySelector(`${sel} .cell:has(.rocket-card), ${sel} .cell:has(.pending-badge)`);
      if (cell) return Number(cell.dataset.col);
    }
    return -1;
  });
  if (lane < 0) throw new Error('rocket found but no rocket in any lane');
  // Bring the rocket to the front: clear slot 0 (swipe down) and pull cannons up with swipes on the back row.
  for (let i = 0; i < 8; i++) {
    const front = await gp.$(`.row-front .cell[data-col="${lane}"] .rocket-card`);
    const slotFull = (await ds('slots')).split(',')[0] !== '-';
    if (front && !slotFull) break;
    if (slotFull) await swipe('.slot[data-slot="0"]', 70);
    else await swipe(`.row-back .cell[data-col="${lane}"]`, -70);
    await run(150);
    if (i === 7) throw new Error('could not bring the rocket to the front row');
  }
  await run(100);
  await shot({ path: `${OUT}/7c-rocket-card.png` });
  // Swipe up on the rocket: it moves onto the leftmost free slot (0), it does not launch.
  await swipe(`.row-front .cell[data-col="${lane}"]`, -70);
  await run(300);
  const slotsAfterSwipe = await ds('slots');
  if (slotsAfterSwipe.split(',')[0] !== 'rocket') throw new Error(`swipe up: slot 0 holds ${slotsAfterSwipe}`);
  if ((await ds('projectiles')) !== '0') throw new Error('swipe up launched the rocket');
  await shot({ path: `${OUT}/7d-rocket-slot.png` });
  console.log(`rockets: ${found} found, swipe up moved the rocket onto slot 0 (slots ${slotsAfterSwipe})`);

  // Swipe up on the slot: launch (a tap does the same, covered by the unit tests). Film the flight and the explosion for the montage, 250 ms (game: 62 ms) per frame.
  const cubesBefore = Number(await ds('cubes'));
  await swipe('.slot[data-slot="0"]', -70);
  const frames = [];
  let boomAt = -1;
  for (let i = 0; i < 24; i++) {
    await run(250);
    const f = `${OUT}/seq-${String(i).padStart(2, '0')}-${(i * 0.25).toFixed(2)}s.png`;
    await shot({ path: f, clip: { x: 0, y: 120, width: 412, height: 580 } });
    frames.push(f);
    if (i === 3) {
      await shot({ path: `${OUT}/7e-rocket-flight.png` });
      if ((await ds('slots')).split(',')[0] !== '-') throw new Error('rocket still on its slot after the launch swipe up');
    }
    if (boomAt < 0 && Number(await ds('explosions')) >= 1) boomAt = i;
    if (boomAt >= 0 && i - boomAt >= 5) break;
  }
  if (boomAt < 0) throw new Error('rocket did not explode');
  const cubesAfter = Number(await ds('cubes'));
  if (cubesBefore - cubesAfter < 10) throw new Error(`explosion removed only ${cubesBefore - cubesAfter} cubes`);
  // Crater once the debris settled, before the shape turned it away.
  await run(1500);
  await shot({ path: `${OUT}/7f-rocket-crater.png` });
  console.log(`rocket launched by swipe up on slot 0: slot empty, explosion at frame ${boomAt}`);
  console.log(`explosion removed ${cubesBefore - cubesAfter} cubes (${cubesBefore} -> ${cubesAfter})`);
  const picked = frames.slice(-16);
  const montage = spawnSync('python3', ['scripts/montage.py', `${OUT}/8-rocket-montage.png`, '4', ...picked], { stdio: 'inherit' });
  if (montage.status !== 0) throw new Error('montage failed');
  await gameContext.close();

  // Robustness: WebGL context loss + restore, then pause/resume via visibilitychange.
  await page.goto(`${BASE}?level=5`);
  await page.waitForSelector('#app[data-screen="game"]');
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
  await page.waitForSelector('.level-btn');
  const lastLevel = await page.locator('.level-btn').count();
  const lastBtn = `.level-btn[data-level="${lastLevel}"]`;
  await page.waitForSelector(`${lastBtn}.locked`);
  await page.locator(lastBtn).scrollIntoViewIfNeeded();
  for (let i = 0; i < 11; i++) {
    await page.tap(lastBtn, { force: true });
  }
  await page.waitForFunction(() => document.querySelectorAll('.level-btn.locked').length === 0, null, { timeout: 5000 });
  await page.screenshot({ path: `${OUT}/10-unlocked.png` });

  // 12. Coins: first clear awards 5*B (+125 on L1), shown highlighted in overlay and in level list,
  // persists across reload, and a second win awards the repeat amount (+25 on L1 with 3 stars -> 150).
  await page.goto(BASE);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.waitForSelector('.level-btn');
  if ((await page.textContent('.coin-balance .coin-amount')) !== '0') {
    throw new Error(`expected initial coin balance 0, got ${await page.textContent('.coin-balance .coin-amount')}`);
  }
  const assertWinCoinsSingleLine = async (label) => {
    const { height, lineHeight, overflowsCard } = await page.evaluate(() => {
      const text = document.querySelector('.win-coins-text');
      const card = document.querySelector('.win-card');
      if (!text || !card) throw new Error('missing .win-coins-text or .win-card');
      const style = getComputedStyle(text);
      const lh = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.25;
      const textRect = text.getBoundingClientRect();
      const cardRect = card.getBoundingClientRect();
      return {
        height: textRect.height,
        lineHeight: lh,
        overflowsCard: textRect.right > cardRect.right + 0.5 || textRect.left < cardRect.left - 0.5,
      };
    });
    if (height >= 1.5 * lineHeight) {
      throw new Error(`.win-coins-text wrapped (${label}): height=${height}, lineHeight=${lineHeight}`);
    }
    if (overflowsCard) {
      throw new Error(`.win-coins-text overflows .win-card (${label})`);
    }
  };

  await page.goto(`${BASE}?level=1&autoplay=1&speed=8`);
  await page.waitForSelector('#app[data-status="won"]', { timeout: 120000 });
  await page.waitForSelector('.overlay:not([hidden]) .win-card');
  const firstCoins = await page.textContent('.win-coins');
  if (!firstCoins?.includes('+125 Münzen') || !(await page.$('.win-coins.first-clear'))) {
    throw new Error(`expected highlighted +125 Münzen on first clear, got "${firstCoins}"`);
  }
  await page.waitForTimeout(500);
  await assertWinCoinsSingleLine('412px first-clear');
  await page.screenshot({ path: `${OUT}/12a-coins-first-win.png` });
  await page.setViewportSize({ width: 360, height: 800 });
  await assertWinCoinsSingleLine('360px first-clear');
  await page.setViewportSize(phone.viewport);

  await page.click('.win-card .btn.secondary');
  await page.waitForSelector('#app[data-screen="list"]');
  if ((await page.textContent('.coin-balance .coin-amount')) !== '125') {
    throw new Error(`expected coin balance 125 after first win, got ${await page.textContent('.coin-balance .coin-amount')}`);
  }
  await page.screenshot({ path: `${OUT}/12b-coins-list.png` });

  await page.goto(BASE);
  await page.reload();
  await page.waitForSelector('.level-btn');
  if ((await page.textContent('.coin-balance .coin-amount')) !== '125') {
    throw new Error(`coin balance did not persist across reload: ${await page.textContent('.coin-balance .coin-amount')}`);
  }

  await page.goto(`${BASE}?level=1&autoplay=1&speed=8`);
  await page.waitForSelector('#app[data-status="won"]', { timeout: 120000 });
  await page.waitForSelector('.overlay:not([hidden]) .win-card');
  const repeatCoins = await page.textContent('.win-coins');
  if (!repeatCoins?.includes('+25 Münzen') || (await page.$('.win-coins.first-clear'))) {
    throw new Error(`expected non-highlighted +25 Münzen on repeat clear, got "${repeatCoins}"`);
  }
  await page.waitForTimeout(500);
  await assertWinCoinsSingleLine('412px repeat-clear');
  await page.screenshot({ path: `${OUT}/12c-coins-repeat-win.png` });

  await page.click('.win-card .btn.secondary');
  await page.waitForSelector('#app[data-screen="list"]');
  if ((await page.textContent('.coin-balance .coin-amount')) !== '150') {
    throw new Error(`expected coin balance 150 after repeat win, got ${await page.textContent('.coin-balance .coin-amount')}`);
  }
  await page.goto(BASE);
  await page.reload();
  await page.waitForSelector('.level-btn');
  if ((await page.textContent('.coin-balance .coin-amount')) !== '150') {
    throw new Error(`coin balance 150 did not persist across reload: ${await page.textContent('.coin-balance .coin-amount')}`);
  }
  console.log('coins: first clear +125 (highlighted), persists across reload, repeat clear +25 -> 150');

  if (errors.length) throw new Error(`browser errors:\n${errors.join('\n')}`);
  console.log(`proof screenshots in ${OUT}/`);
} finally {
  await browser?.close();
  server.kill();
}
