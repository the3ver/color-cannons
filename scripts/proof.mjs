// Builds nothing itself: run via `npm run proof` (vite build first).
// Serves dist/ with `vite preview`, drives the game in Chromium at phone size
// and writes screenshots to proof/.
import { spawn, spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import {
  acquireLock,
  formatTimings,
  installProofExitGuard,
  parseOnly,
  parseShard,
  pauseClock,
  pickMechanicLevels,
  pickProofLevels,
  planSections,
  shardCount,
  shardFailures,
  splitShards,
} from './proof-lib.ts';

const exitGuard = installProofExitGuard();

async function loadProofLevels() {
  // No HMR websocket: parallel shards would all claim its port.
  const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
  try {
    const { LEVEL_SPECS } = await vite.ssrLoadModule('/src/levels/index.ts');
    const { STORAGE_VERSION } = await vite.ssrLoadModule('/src/ui/storage-version.ts');
    const bonus = LEVEL_SPECS.filter((s) => s.kind === 'bonus');
    const bonusChainTime = bonus.find((s) => s.mechanics?.coinChain && s.mechanics?.marks?.includes('time'))?.id;
    const bonusChainRocket = bonus.find((s) => s.mechanics?.chainRockets)?.id;
    const bonusTreasure = bonus.find((s) => s.mechanics?.marks?.includes('treasure'))?.id;
    if (!bonusChainTime || !bonusChainRocket || !bonusTreasure) {
      throw new Error('proof requires bonus levels covering coinChain+time, chainRockets, and treasure');
    }
    const funResonance = LEVEL_SPECS.find(
      (s) => s.kind === 'fun' && s.mechanics?.marks?.includes('resonance') && !s.mechanics?.marks?.includes('drill'),
    )?.id;
    const funDrill = LEVEL_SPECS.find((s) => s.kind === 'fun' && s.mechanics?.marks?.includes('drill'))?.id;
    if (!funResonance || !funDrill) {
      throw new Error('proof requires fun levels covering resonance and drill');
    }
    const { BALANCE } = await vite.ssrLoadModule('/src/core/balance.ts');
    const { ITEM_IDS, ITEMS } = await vite.ssrLoadModule('/src/core/items.ts');
    const { WORLDS } = await vite.ssrLoadModule('/src/levels/worlds.ts');
    const { SPECIAL_LEVEL_SPECS } = await vite.ssrLoadModule('/src/levels/special.ts');
    // First level of each world that is not a bonus level (bonus levels skip the shop); Shop C unlocks follow WORLDS.
    const shopLevels = WORLDS.map((w) => LEVEL_SPECS.find((s) => s.id >= w.start && s.id <= w.end && s.kind !== 'bonus').id);
    const twoStage = LEVEL_SPECS.find((s) => s.mechanics?.twoStage)?.id;
    if (!twoStage) throw new Error('proof requires a twoStage level');
    const largeLevel = LEVEL_SPECS.find((s) => Math.max(s.size.x, s.size.y, s.size.z) >= 20)?.id;
    // Muschel: first scheduled clam level; until its levels exist (PR C2) a plain level of about 800 cubes with `&clams=1`
    // (cubes large enough to read the shells on 412 px).
    const clamSpec = LEVEL_SPECS.find((s) => s.mechanics?.clams);
    const { previewLevel } = await vite.ssrLoadModule('/src/levels/generator.ts');
    const cubes = (s) => previewLevel(s).voxels.length;
    const plain = LEVEL_SPECS.filter(
      (s) => s.kind !== 'bonus' && !s.mechanics && s.pattern !== 'pinata' && s.pattern !== 'niche-shells',
    ).sort((a, b) => Math.abs(cubes(a) - 800) - Math.abs(cubes(b) - 800) || a.id - b.id)[0];
    const clam = clamSpec ? { id: clamSpec.id, query: '' } : { id: plain?.id, query: '&clams=1' };
    if (!clam.id) throw new Error('proof requires a clam level or a plain level for ?clams=1');
    // Kraftfeld: first scheduled shield level; until its levels exist a plain level of about 2700 cubes with `&shields=1`.
    const shieldSpec = LEVEL_SPECS.find((s) => s.mechanics?.shields);
    const shield = shieldSpec
      ? { id: shieldSpec.id, query: '' }
      : {
          id: LEVEL_SPECS.filter((s) => s.kind !== 'bonus' && !s.mechanics && s.pattern !== 'pinata' && s.pattern !== 'niche-shells').sort(
            (a, b) => Math.abs(cubes(a) - 2700) - Math.abs(cubes(b) - 2700) || a.id - b.id,
          )[0]?.id,
          query: '&shields=1',
        };
    if (!shield.id) throw new Error('proof requires a shield level or a plain level for ?shields=1');
    if (!largeLevel) throw new Error('proof requires a large level (>= 20 cubes edge)');
    return {
      ...pickProofLevels(LEVEL_SPECS),
      ...pickMechanicLevels(LEVEL_SPECS),
      storageVersion: STORAGE_VERSION,
      prices: BALANCE.items.prices,
      // Items the shop sells (unlockWorld 0 = not sold yet).
      itemIds: ITEM_IDS.filter((id) => ITEMS[id].unlockWorld > 0),
      netMax: BALANCE.items.net.maxCubes,
      worldStarts: WORLDS.map((w) => w.start),
      worlds: WORLDS.map(({ id, name, start, end }) => ({
        id,
        name,
        start,
        end,
        firstPuzzle: LEVEL_SPECS.find((s) => s.id >= start && s.id <= end && s.kind === 'puzzle')?.id,
      })),
      levelCount: LEVEL_SPECS.length,
      specialCount: SPECIAL_LEVEL_SPECS.length,
      specials: [...SPECIAL_LEVEL_SPECS]
        .sort((a, b) => a.worldId - b.worldId)
        .map(({ id, slug, worldId, mode }) => ({ id, slug, world: worldId, worldId: String(worldId), mode })),
      shopLevels,
      keyLevels: LEVEL_SPECS.filter((s) => s.mechanics?.lockStones || s.mechanics?.lockedColumn).map((s) => s.id),
      lockedColumnSpec: LEVEL_SPECS.find((s) => s.mechanics?.lockedColumn)?.mechanics.lockedColumn,
      pinata: LEVEL_SPECS.find((s) => s.pattern === 'pinata' && s.shape === 'cube')?.id,
      twoStage,
      largeLevel,
      clam,
      shield,
      bonusChainTime,
      bonusChainRocket,
      bonusTreasure,
      funResonance,
      funDrill,
    };
  } finally {
    await vite.close();
  }
}

const PROOF_LEVELS = await loadProofLevels();
const itemsText = (counts = {}) => PROOF_LEVELS.itemIds.map((id) => `${id}:${counts[id] ?? 0}`).join(',');

const PORT = Number(process.env.PROOF_PORT ?? 4179);
const BASE = `http://127.0.0.1:${PORT}/`;
const OUT = 'proof';
mkdirSync(OUT, { recursive: true });
// `npm run proof -- --only 17,18` or PROOF_ONLY=17,18: only these sections plus BASE_SECTIONS.
const only = parseOnly(process.argv.slice(2), process.env.PROOF_ONLY);
/** Always run: level list loads (1), a level starts and is won (3). */
const BASE_SECTIONS = ['1', '3'];

// A full run starts several child processes of this script (`PROOF_SHARD=i/n`), each with its own browser and a
// share of the sections. The parent holds the lock and the preview server for all of them.
const shard = parseShard(process.env.PROOF_SHARD);
const shards = shard ? 1 : shardCount(process.env.PROOF_SHARDS, only);
let server;
if (!shard) {
  // One proof at a time per machine: a second run would slow this one down until timeouts hit.
  const LOCK = process.env.PROOF_LOCK ?? '/tmp/color-cannons-proof.lock';
  const releaseLock = await acquireLock(LOCK, {
    onWait: (pid) => console.log(`[proof] wartet auf Proof PID ${pid} (${LOCK})`),
  });
  process.on('exit', releaseLock);

  server = spawn('node_modules/.bin/vite', ['preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1', '--bypass-lock'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((resolve, reject) => {
    server.stdout.on('data', (d) => String(d).includes(String(PORT)) && resolve());
    server.on('exit', (code) => reject(new Error(`vite preview exited ${code}`)));
  });
}
const children = [];
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    for (const c of children) c.kill(sig);
    server?.kill();
    process.exit(130);
  });
}

// Wall-clock durations (node process, not the page's fake clock), printed per section and as a table at the end.
const startedAt = performance.now();
const timings = [];
const timed = async (label, fn) => {
  const t0 = performance.now();
  try {
    return await fn();
  } finally {
    const s = (performance.now() - t0) / 1000;
    timings.push({ label, s });
    console.log(`[proof] ${label}: ${s.toFixed(1)} s`);
  }
};
const elapsed = () => (performance.now() - startedAt) / 1000;
const printTimings = (list) => {
  if (list.length) for (const line of formatTimings(list, elapsed())) console.log(line);
};

const readShardResult = (file) => {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    console.error(`[proof] unreadable shard result ${file}: ${err.message}`);
    return null;
  }
};

/** Starts one child per shard, forwards their output line by line, and returns the exit code of the whole run. */
const runShards = async () => {
  const dir = mkdtempSync(join(tmpdir(), 'proof-shards-'));
  const forward = (stream, prefix, out) => createInterface({ input: stream }).on('line', (l) => out.write(`${prefix} ${l}\n`));
  try {
    const results = await Promise.all(
      Array.from({ length: shards }, (_, i) => {
        const file = join(dir, `shard-${i}.json`);
        const child = spawn(process.execPath, process.argv.slice(1), {
          env: { ...process.env, PROOF_SHARD: `${i}/${shards}`, PROOF_RESULT: file },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        children.push(child);
        forward(child.stdout, `s${i + 1}`, process.stdout);
        forward(child.stderr, `s${i + 1}`, process.stderr);
        return new Promise((resolve) => {
          // A shard that cannot start or leaves a broken result file counts as failed, the others still finish.
          child.on('error', (err) => {
            console.error(`[proof] shard ${i + 1}: ${err.message}`);
            resolve({ code: null, result: null });
          });
          child.on('close', (code) => resolve({ code, result: readShardResult(file) }));
        });
      }),
    );
    printTimings(results.flatMap((r) => r.result?.timings ?? []));
    const failures = shardFailures(results);
    for (const f of failures) console.error(`[proof] FATAL: ${f}`);
    exitGuard.markCompleted();
    if (!failures.length) console.log(`proof screenshots in ${OUT}/`);
    return failures.length ? 1 : 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
if (shards > 1) {
  let code = 1;
  try {
    code = await runShards();
  } finally {
    for (const c of children) c.kill();
    server.kill();
  }
  process.exit(code);
}

/** Proof sections in run order. `id` is the number in comments and screenshot names; one id may have several entries. */
const sections = [];
/** `ctx`: 'page' (real clock, `page`) or 'game' (fake clock, `gp`). Each section gets a fresh context of that kind. */
const section = (id, name, ctx, fn) => sections.push({ id, name, ctx, fn });

let browser;
/** Sections of this process still to finish. */
let pending = [];
try {
  browser = await timed('browser start', () =>
    chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] }),
  );
  browser.on('disconnected', () => exitGuard.onBrowserDisconnected());
  // Checks run at device pixel ratio 1 (a quarter of the pixels for SwiftShader); `capture` switches to 2 for each screenshot.
  const phone = { viewport: { width: 412, height: 915 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true };
  const errors = [];
  const watch = (p) => {
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    return p;
  };
  /** Every proof context comes from here, so defaults for all pages have one place. */
  // Pages start without WebGL draws (SwiftShader would render every rAF frame); `capture` draws the frame it needs
  // with `__redraw()`. Sections that need the live frame loop to draw switch it on with `setLiveRender` after each load.
  const newContext = async (options) => {
    const ctx = await browser.newContext(options);
    await ctx.addInitScript(() => {
      window.__skipRenderAtStart = true;
    });
    return ctx;
  };
  const setLiveRender = (p, on = true) => p.evaluate((live) => window.__setSkipRender(!live), on);
  // Evidence screenshots at device pixel ratio 2 (824 px wide at 412 CSS px). Playwright fixes the ratio per context,
  // so switch it over CDP for the capture only, redraw the canvas without advancing time (`__redraw`), and clear the override again.
  // Page coordinates (`clip`) stay CSS pixels. `animations: 'disabled'` finishes running animations first.
  const cdpSessions = new WeakMap();
  // One capture per page at a time: a capture that timed out in `shot` keeps running, and a retry that overlaps it
  // sets and clears the DPR override in between, which left the page laid out at 824x1830.
  const lastCapture = new WeakMap();
  const capture = (p, opts) => {
    const next = (lastCapture.get(p) ?? Promise.resolve()).catch(() => {}).then(() => captureNow(p, opts));
    lastCapture.set(p, next);
    return next;
  };
  const captureNow = async (p, { path, clip, animations, dpr = 2 } = {}) => {
    if (!cdpSessions.has(p)) cdpSessions.set(p, await p.context().newCDPSession(p));
    const cdp = cdpSessions.get(p);
    const { width, height } = p.viewportSize();
    // The page must lay out at the Playwright viewport, or clips and the DPR override use the wrong size.
    const inner = await p.evaluate(() => [window.innerWidth, window.innerHeight, window.devicePixelRatio]);
    if (inner[0] !== width || inner[1] !== height) {
      throw new Error(`viewport drift before ${path}: page ${inner[0]}x${inner[1]}, Playwright ${width}x${height}`);
    }
    const overrideDpr = dpr !== 1;
    if (!overrideDpr && inner[2] !== 1) {
      throw new Error(`expected device pixel ratio 1 before ${path}, got ${inner[2]}`);
    }
    let restoredDpr = 1;
    let captureFailed = false;
    try {
      if (overrideDpr) {
        await cdp.send('Emulation.setDeviceMetricsOverride', {
          width,
          height,
          deviceScaleFactor: dpr,
          mobile: true,
          screenWidth: width,
          screenHeight: height,
          screenOrientation: { angle: 0, type: 'portraitPrimary' },
          dontSetVisibleSize: true,
        });
      }
      await p.evaluate((finish) => {
        if (finish) for (const a of document.getAnimations()) if (a.effect?.getTiming().iterations !== Infinity) a.finish();
        window.__redraw?.();
      }, animations === 'disabled');
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
      writeFileSync(path, Buffer.from(data, 'base64'));
    } catch (err) {
      captureFailed = true;
      throw err;
    } finally {
      if (overrideDpr) {
        // Clear DPR override and re-sync Playwright if clearing reverted Chromium to a previous viewport.
        await cdp.send('Emulation.clearDeviceMetricsOverride');
        const [iw, ih] = await p.evaluate(() => [window.innerWidth, window.innerHeight]);
        if (iw !== width || ih !== height) {
          await p.setViewportSize({ width, height: height + 1 });
          await p.setViewportSize({ width, height });
        }
        restoredDpr = await p.evaluate(() => window.devicePixelRatio);
      }
    }
    if (!captureFailed && overrideDpr && restoredDpr !== 1) {
      throw new Error(`checks after ${path} would run at device pixel ratio ${restoredDpr}, not 1`);
    }
  };
  // Empty storage except a seen tutorial: a fresh player would auto-start the tutorial instead of the level list.
  const resetStorageTutorialSeen = async (p) => {
    await p.goto(BASE);
    await p.evaluate(() => {
      localStorage.clear();
      localStorage.setItem('color-cannons.tutorial.v1', JSON.stringify({ status: 'skipped' }));
    });
    await p.reload();
  };
  // Level list with a seen tutorial plus the given wallet/progress: start state of a section whose predecessor did not run.
  // Progress with every level before `levelId` cleared (3 stars): opens `levelId` and the worlds up to it.
  const clearedBefore = (levelId) => ({ stars: Object.fromEntries(Array.from({ length: levelId - 1 }, (_, i) => [i + 1, 3])) });
  const PRICES = PROOF_LEVELS.prices;
  const seedStorage = async (p, { wallet, progress }) => {
    await p.goto(BASE);
    await p.evaluate(
      ([w, pr]) => {
        localStorage.clear();
        localStorage.setItem('color-cannons.tutorial.v1', JSON.stringify({ status: 'skipped' }));
        localStorage.setItem('color-cannons.wallet.v1', w);
        localStorage.setItem('color-cannons.progress.v1', pr);
      },
      [JSON.stringify(wallet), JSON.stringify(progress)],
    );
    await p.reload();
    await p.waitForSelector('.level-btn');
  };
  // Intro cards pause the game on first sight of a mechanic; sections other than 45 start from "everything seen"
  // (`*`, see src/ui/seen.ts). The script also re-seeds after a section's `localStorage.clear()` + reload.
  // Contexts that seed their own seen list still need the storage version, or main.ts wipes their seed.
  const seedStorageVersion = (ctx) =>
    ctx.addInitScript((v) => localStorage.setItem('color-cannons.storage', String(v)), PROOF_LEVELS.storageVersion);
  const seedSeenAll = (ctx) =>
    ctx.addInitScript((storageVersion) => {
      localStorage.setItem('color-cannons.storage', String(storageVersion));
      if (localStorage.getItem('color-cannons.seen.v1') === null) {
        localStorage.setItem('color-cannons.seen.v1', JSON.stringify(['*']));
      }
    }, PROOF_LEVELS.storageVersion);
  // Every section starts from its own context (see the runner at the end), so none depends on what ran before it
  // or on which other sections share its process. `context` and `page` belong to the running 'page' section.
  let context;
  let page;
  const openPage = async () => {
    context = await newContext(phone);
    await seedSeenAll(context);
    page = watch(await context.newPage());
    await resetStorageTutorialSeen(page);
  };
  const closePage = async () => {
    await context?.close();
    context = undefined;
    page = undefined;
  };
  section('1', 'level-list', 'page', async () => {
    // 1. Level list with some progress.
    await page.goto(BASE);
    await page.evaluate(() => localStorage.setItem('color-cannons.progress.v1', JSON.stringify({ stars: { 1: 3, 2: 2, 3: 3, 4: 1 } })));
    await page.reload();
    await page.waitForSelector('.level-btn');
    await capture(page, { path: `${OUT}/1-level-list.png` });
  });

  section('11', 'settings', 'page', async () => {
    // 11. Settings dialog from the level list: screenshot, toggle Vibration off and Leistungsanzeige on, reload, persists, toggle off removes overlay.
    await page.tap('.list .settings-btn');
    await page.waitForSelector('.settings-dialog');
    const soundInitial = await page.getAttribute('.settings-toggle[data-setting="sound"]', 'aria-checked');
    const vibInitial = await page.getAttribute('.settings-toggle[data-setting="vibration"]', 'aria-checked');
    const perfInitial = await page.getAttribute('.settings-toggle[data-setting="perf"]', 'aria-checked');
    if (soundInitial !== 'true' || vibInitial !== 'true' || perfInitial !== 'false') {
      throw new Error(`expected settings defaults true/true/false, got sound=${soundInitial} vibration=${vibInitial} perf=${perfInitial}`);
    }
    if (await page.$('.perf-overlay')) throw new Error('perf overlay should be off by default');
    const pkgVersion = JSON.parse(readFileSync('package.json', 'utf8')).version;
    const checkVersionLine = async (tag) => {
      const info = await page.evaluate(() => {
        const v = document.querySelector('.settings-dialog .settings-version');
        if (!v) return null;
        const r = v.getBoundingClientRect();
        const card = document.querySelector('.settings-card').getBoundingClientRect();
        const others = [...document.querySelectorAll('.settings-dialog .settings-card button, .settings-dialog .settings-card h2')].map(
          (e) => e.getBoundingClientRect(),
        );
        const overlap = others.some((o) => r.left < o.right && r.right > o.left && r.top < o.bottom && r.bottom > o.top);
        const lineH = parseFloat(getComputedStyle(v).lineHeight) || r.height;
        return {
          text: v.textContent,
          overlap,
          oneLine: r.height <= lineH * 1.5,
          inCard: r.left >= card.left && r.right <= card.right && r.top >= card.top && r.bottom <= card.bottom,
          inViewport: r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight,
        };
      });
      if (!info || info.text !== `Version ${pkgVersion}` || info.overlap || !info.oneLine || !info.inCard || !info.inViewport) {
        throw new Error(`version line check failed (${tag}): ${JSON.stringify(info)} expected Version ${pkgVersion}`);
      }
    };
    await checkVersionLine('412');
    await capture(page, { path: `${OUT}/11-settings.png` });
    await page.tap('.settings-toggle[data-setting="vibration"]');
    if ((await page.getAttribute('.settings-toggle[data-setting="vibration"]', 'aria-checked')) !== 'false') {
      throw new Error('vibration toggle did not switch off');
    }
    await page.tap('.settings-toggle[data-setting="perf"]');
    if ((await page.getAttribute('.settings-toggle[data-setting="perf"]', 'aria-checked')) !== 'true') {
      throw new Error('perf toggle did not switch on');
    }
    if (!(await page.$('.perf-overlay'))) throw new Error('perf overlay did not appear immediately');
    const perfCheck = await page.evaluate(() => {
      const vpMeta = document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '';
      const el = document.querySelector('.perf-overlay');
      const r = el.getBoundingClientRect();
      let usesSafeArea = false;
      for (const sheet of document.styleSheets) {
        let rules;
        try {
          rules = sheet.cssRules;
        } catch {
          continue;
        }
        for (const rule of rules) {
          if (rule instanceof CSSStyleRule && rule.selectorText === '.perf-overlay') {
            usesSafeArea = rule.style.bottom.includes('safe-area-inset-bottom');
          }
        }
      }
      return {
        viewportFitCover: vpMeta.includes('viewport-fit=cover'),
        usesSafeArea,
        inViewport:
          r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight && r.width > 0 && r.height > 0,
        rect: [r.left, r.top, r.right, r.bottom, window.innerWidth, window.innerHeight],
      };
    });
    if (!perfCheck.viewportFitCover || !perfCheck.usesSafeArea || !perfCheck.inViewport) {
      throw new Error(`perf overlay safe-area/viewport check failed: ${JSON.stringify(perfCheck)}`);
    }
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
    console.log(
      'settings dialog: defaults true/true/false, vibration off and perf on persist across reload, perf overlay toggles immediately',
    );

    // Game page at a mid-sized fun level on the real clock: HUD layout, populated perf overlay in viewport, and pause via settings.
    await page.goto(`${BASE}?level=${PROOF_LEVELS.fun}&perf=1`);
    await page.waitForSelector('#app[data-screen="game"]');
    await setLiveRender(page);
    await page.waitForFunction(() => (document.querySelector('.perf-overlay')?.textContent?.trim().length ?? 0) > 0, null, {
      timeout: 5000,
    });
    const gamePerfRect = await page.evaluate(() => {
      const r = document.querySelector('.perf-overlay').getBoundingClientRect();
      return {
        inViewport:
          r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight && r.width > 0 && r.height > 0,
        rect: [r.left, r.top, r.right, r.bottom, window.innerWidth, window.innerHeight],
      };
    });
    if (!gamePerfRect.inViewport) {
      throw new Error(`in-game perf overlay outside viewport: ${JSON.stringify(gamePerfRect)}`);
    }
    // Check 360 px phone HUD layout: on < 600 px `.hud-stars` sits in the top-right corner of `.hud-mid`,
    // clear of `.hud-name` (right margin) and `.hud-sub` (second line), and the whole card stays clear of back and gear.
    await page.setViewportSize({ width: 360, height: 800 });
    const hudLayout = await page.evaluate(() => {
      const overlaps = (a, b) => a.right > b.left + 1 && a.left < b.right - 1 && a.bottom > b.top + 1 && a.top < b.bottom - 1;
      const hud = document.querySelector('.hud').getBoundingClientRect();
      const back = document.querySelector('.hud-back').getBoundingClientRect();
      const mid = document.querySelector('.hud-mid').getBoundingClientRect();
      const name = document.querySelector('.hud-name').getBoundingClientRect();
      const sub = document.querySelector('.hud-sub').getBoundingClientRect();
      const stars = document.querySelector('.hud-stars').getBoundingClientRect();
      const gear = document.querySelector('.hud .settings-btn').getBoundingClientRect();
      return {
        backRight: back.right,
        midLeft: mid.left,
        midRight: mid.right,
        starsLeft: stars.left,
        starsRight: stars.right,
        starsInMid:
          stars.left >= mid.left - 1 && stars.right <= mid.right + 1 && stars.top >= hud.top - 1 && stars.bottom <= hud.bottom + 1,
        nameHitsStars: overlaps(name, stars),
        subHitsStars: overlaps(sub, stars),
        gearLeft: gear.left,
        gearRight: gear.right,
        w: window.innerWidth,
      };
    });
    if (
      hudLayout.backRight > hudLayout.midLeft + 1 ||
      !hudLayout.starsInMid ||
      hudLayout.nameHitsStars ||
      hudLayout.subHitsStars ||
      hudLayout.midRight > hudLayout.gearLeft + 1 ||
      hudLayout.starsRight > hudLayout.gearLeft + 1 ||
      hudLayout.gearRight > hudLayout.w
    ) {
      throw new Error(`HUD overlap at 360px: ${JSON.stringify(hudLayout)}`);
    }
    await page.tap('.hud .settings-btn');
    await page.waitForSelector('.settings-dialog');
    if ((await page.getAttribute('#app', 'data-paused')) !== 'true') throw new Error('opening settings in-game did not pause');
    await checkVersionLine('360');
    await capture(page, { path: `${OUT}/11-settings-360.png` });
    await page.tap('.settings-close');
    if ((await page.getAttribute('#app', 'data-paused')) !== 'false') throw new Error('closing settings in-game did not resume');
    await page.setViewportSize(phone.viewport);
    console.log('in-game settings: 360px HUD non-overlapping, open pauses and close resumes');
  });

  // Game sections run on a fake clock (own context). The game, its long-press timers and the
  // rAF loop only advance when the proof calls `run`/`until`, so gestures never race the simulation
  // and load (SwiftShader) cannot change what a gesture sees. Waiting is on state, not on wall time.
  let gameContext;
  let gp;
  const openGame = async () => {
    gameContext = await newContext(phone);
    await seedSeenAll(gameContext);
    gp = watch(await gameContext.newPage());
    await gp.clock.install({ time: 0 });
  };
  const closeGame = async () => {
    await gameContext?.close();
    gameContext = undefined;
    gp = undefined;
  };
  const load = async (query) => {
    await gp.goto(`${BASE}${query}`);
    await gp.waitForSelector('#app[data-screen="game"]');
    await pauseClock(gp);
  };
  // Advance the fake clock without WebGL draws (see `newContext`), so SwiftShader never
  // queues intermediate frames and no `gl.readPixels` drain is needed. Running WAAPI animations (card FLIPs,
  // `.found-icon`) use Chromium's real compositor clock, so advance those that were already running in lockstep.
  const run = async (ms) => {
    const active = await gp.evaluate(() => {
      const anims = document.getAnimations().filter((a) => a.playState === 'running' && typeof a.currentTime === 'number');
      window.__proofAnims = anims;
      return anims.length;
    });
    await gp.clock.runFor(ms);
    if (active > 0) {
      await gp.evaluate((dt) => {
        for (const a of window.__proofAnims ?? []) {
          if (a.playState === 'running' && typeof a.currentTime === 'number') a.currentTime += dt;
        }
        window.__proofAnims = null;
      }, ms);
    }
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
  const withTimeout = (promise, ms, what) =>
    Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms).unref()),
    ]);
  const shot = async (opts) => {
    for (let attempt = 1; ; attempt++) {
      try {
        return await withTimeout(capture(gp, opts), 30000, 'screenshot');
      } catch (e) {
        console.log(`[proof] screenshot ${opts.path} attempt ${attempt} failed: ${e.message}`);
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
  // Losing the pointer capture on an element (no pointerup).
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

  const ds = app;
  const swipe = swipeOn;
  const ROCKET_SLOT = '.item-slot[data-item="rocket"]';
  /** Press on the rocket slot and wait until it holds the pointer capture (see lostCapture). */
  const pressRocket = async (sel = ROCKET_SLOT) => {
    const b = await (await gp.$(sel)).boundingBox();
    await gp.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await gp.evaluate((sel) => {
      window.__got = false;
      document.querySelector(sel).addEventListener('gotpointercapture', () => (window.__got = true), { once: true });
    }, sel);
    await gp.mouse.down();
    await gp.mouse.move(b.x + b.width / 2 + 1, b.y + b.height / 2);
    await gp.waitForFunction(() => window.__got, null, { polling: 25 });
  };

  const findAimPoint = async (mark) => {
    const pt = await gp.evaluate((m) => window.__pickableCubeScreen?.(m), mark);
    if (!pt) throw new Error('no pickable surface cube found on screen');
    return { x: pt.x, y: pt.y + 48 };
  };

  section('2', 'game-projectiles', 'game', async () => {
    // 2. Running game: real taps on the first front cannons, then the bot keeps going.
    await load(`?level=${PROOF_LEVELS.fun}`);
    const lanes = await gp.locator('.row-front .cell').count();
    for (let c = 0; c < lanes; c++) {
      await gp.tap(`.row-front .cell[data-col="${c}"]`);
    }
    await until(() => Number(document.getElementById('app').dataset.projectiles) >= 3, '3 projectiles');
    await run(150);
    await shot({ path: `${OUT}/2-game-projectiles.png` });
  });

  section('5', 'outer-lanes', 'game', async () => {
    // 5. Only the outer lanes fire: their projectiles must come in from the flanks.
    await load(`?level=${PROOF_LEVELS.fun}`);
    const lanes = await gp.locator('.row-front .cell').count();
    for (let c = 0; c < lanes; c++) {
      await gp.tap(`.row-front .cell[data-col="${c}"]`);
    }
    for (let s = 1; s < lanes - 1; s++) await swipeOn(`.slot[data-slot="${s}"]`, 70);
    await until(() => Number(document.getElementById('app').dataset.projectiles) >= 2, '2 projectiles');
    await run(75);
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
  });

  section('35', 'three-slots', 'game', async () => {
    // 35. Level with mechanics.slots = 3 (proof param ?slots=3): 3 slots and 3 waiting columns,
    // every lane fires and each projectile starts inside its cannon. Cells keep the size and the
    // outer columns keep the place they have with 4 lanes.
    const lanePoses = () =>
      gp.evaluate(() =>
        ['.slot', '.row-front .cell', '.row-back .cell'].map((sel) =>
          [...document.querySelectorAll(sel)].map((e) => ({ x: e.offsetLeft, w: e.offsetWidth, h: e.offsetHeight })),
        ),
      );
    const sizes = [];
    for (const [width, height] of [
      [360, 640],
      [412, 915],
    ]) {
      await gp.setViewportSize({ width, height });
      await load(`?level=${PROOF_LEVELS.fun}`);
      const four = await lanePoses();
      await load(`?level=${PROOF_LEVELS.fun}&slots=3`);
      const three = await lanePoses();
      const near = (p, q) => Math.abs(p - q) <= 1;
      const same = three.every((cells, r) => {
        const ref = four[r];
        return (
          cells.length === 3 &&
          ref.length === 4 &&
          cells.every((c) => near(c.w, ref[0].w) && near(c.h, ref[0].h)) &&
          near(cells[0].x, ref[0].x) &&
          near(cells[2].x, ref[3].x) &&
          near(cells[1].x - cells[0].x, cells[2].x - cells[1].x)
        );
      });
      if (!same)
        throw new Error(`three-slots size at ${width}x${height}: 4 lanes ${JSON.stringify(four)}, 3 lanes ${JSON.stringify(three)}`);
      sizes.push(`${width}px: ${three[0][0].w}/${four[0][0].w}`);
    }
    const counts = await gp.evaluate(() => ({
      slots: document.querySelectorAll('.slot').length,
      front: document.querySelectorAll('.row-front .cell').length,
      back: document.querySelectorAll('.row-back .cell').length,
    }));
    if (counts.slots !== 3 || counts.front !== 3 || counts.back !== 3) throw new Error(`three-slots: ${JSON.stringify(counts)}`);
    for (let c = 0; c < 3; c++) await gp.tap(`.row-front .cell[data-col="${c}"]`);
    await until(() => Number(document.getElementById('app').dataset.projectiles) >= 3, '3 projectiles');
    await run(150);
    await shot({ path: `${OUT}/35-three-slots.png` });
    const origins = await gp.evaluate(() => {
      const starts = JSON.parse(document.getElementById('app').dataset.origins);
      return [...document.querySelectorAll('.slot')].map((s, i) => {
        const r = s.getBoundingClientRect();
        const [x, y] = starts[i];
        return { i, x, y, inside: x >= r.left && x <= r.right && y >= r.top && y <= r.bottom };
      });
    });
    const outside = origins.filter((o) => !o.inside);
    if (origins.length !== 3 || outside.length) throw new Error(`three-slots origins: ${JSON.stringify(origins)}`);
    console.log(
      `three-slots: ${JSON.stringify(counts)}, 3 projectile starts inside their cannons, cell width 3/4 lanes ${sizes.join(', ')}`,
    );
  });

  section('6', 'drag-gestures', 'game', async () => {
    // 6. Free 2D drag (rotate + tilt without axis lock): stays at dragged pose for 2 s after release,
    //    then carousel auto-spin resumes while tilt persists until changed again.
    await load(`?level=${PROOF_LEVELS.funAlt}`);
    const drag = async () => Number(await app('drag'));
    const tilt = async () => Number(await app('tilt'));
    const dragPause = async () => Number(await app('dragPause'));
    const spin = async () => Number(await app('spin'));
    await shot({ path: `${OUT}/6a-drag-before.png` });
    await gp.mouse.move(110, 300);
    await gp.mouse.down();
    for (let i = 1; i <= 10; i++) await gp.mouse.move(110 + i * 20, 300 + i * 12);
    const spinWhileHeld = await spin();
    await run(400);
    if ((await spin()) !== spinWhileHeld) throw new Error('shape drag: auto-spin advanced while held');
    const heldDrag = await drag();
    const heldTilt = await tilt();
    if (heldDrag < 1) throw new Error(`shape drag: expected about 1.5 rad horizontal while held, got ${heldDrag}`);
    if (heldTilt < 0.5 || heldTilt > 0.75) {
      throw new Error(`shape drag: expected positive tilt clamped near 0.733 rad, got ${heldTilt}`);
    }
    const pickTilted = await gp.evaluate(() => window.__pickableCubeScreen?.() ?? null);
    if (!pickTilted) throw new Error('shape drag: pickCube failed while shape is tilted');
    await shot({ path: `${OUT}/6b-drag-held.png` });
    await gp.mouse.up();
    await run(50);
    const spinAtRelease = await spin();
    if ((await dragPause()) <= 0) throw new Error('shape drag: expected 2 s pause after release');
    await run(1500);
    if ((await spin()) !== spinAtRelease) throw new Error('shape drag: auto-spin resumed before 2 s pause ended');
    if (Math.abs((await drag()) - heldDrag) > 0.01) throw new Error('shape drag: angle snapped back after release');
    if (Math.abs((await tilt()) - heldTilt) > 0.01) throw new Error('shape drag: tilt reset after release');
    await run(1000);
    if ((await dragPause()) !== 0) throw new Error('shape drag: pause did not finish after 2.5 s');
    if ((await spin()) <= spinAtRelease) throw new Error('shape drag: auto-spin did not resume after 2 s pause');
    if (Math.abs((await tilt()) - heldTilt) > 0.01) throw new Error('shape drag: tilt did not persist after spin resumed');
    await shot({ path: `${OUT}/6c-drag-released.png` });
    // Dragging up clamps tilt at MIN_TILT (~ -0.489 rad, 0 deg effective elevation).
    await gp.mouse.move(200, 420);
    await gp.mouse.down();
    for (let i = 1; i <= 10; i++) await gp.mouse.move(200, 420 - i * 24);
    await run(100);
    const lowTilt = await tilt();
    await shot({ path: `${OUT}/6d-drag-min-tilt.png` });
    await gp.mouse.up();
    if (lowTilt > -0.45 || lowTilt < -0.5) throw new Error(`shape drag: expected tilt clamped near -0.489 rad, got ${lowTilt}`);
    // Losing the pointer capture mid-drag (no pointerup) must let go too, and a new drag must work.
    await run(2500);
    const dragBeforeLost = await drag();
    await gp.evaluate(() => {
      window.__lost = false;
      document.querySelector('.game').addEventListener('lostpointercapture', () => (window.__lost = true), { once: true });
    });
    await gp.mouse.move(110, 380);
    await gp.mouse.down();
    await gp.mouse.move(200, 385);
    await gp.evaluate(() => document.querySelector('.game').releasePointerCapture(1));
    // Chromium dispatches lostpointercapture with the next pointer event or real frame, not on the fake clock.
    // A 1 px move flushes it; without it there is no lost event and the drag never ends.
    await gp.mouse.move(201, 385);
    await gp.waitForFunction(() => window.__lost, null, { polling: 25 });
    await run(50);
    const dragAfterLost = await drag();
    if (dragAfterLost - dragBeforeLost < 0.3) {
      throw new Error(`shape drag before lost capture: expected a turn, got delta ${dragAfterLost - dragBeforeLost}`);
    }
    if ((await dragPause()) <= 0) throw new Error('shape drag: lost pointer capture did not release drag');
    await gp.mouse.up();
    await gp.mouse.move(110, 380);
    await gp.mouse.down();
    await gp.mouse.move(200, 385);
    await run(200);
    const afterLostDrag = await drag();
    await gp.mouse.up();
    if (afterLostDrag - dragAfterLost < 0.3) {
      throw new Error(`shape drag after lost capture: expected a new turn, got delta ${afterLostDrag - dragAfterLost}`);
    }
    console.log(
      `shape drag ok (held drag=${heldDrag} tilt=${heldTilt}, 2s pause then spin resumed with tilt persisted, lowTilt=${lowTilt}, lost capture releases)`,
    );

    // Holding a slot and sliding sideways must not discard (no star lost).
    // Slow motion so the auto-firing cannon cannot run empty meanwhile.
    await load(`?level=${PROOF_LEVELS.funAlt}&speed=0.25`);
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
    await load(`?level=${PROOF_LEVELS.funAlt}&speed=0.25`);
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
  });

  section('7', 'rockets', 'game', async () => {
    // 7. Rockets as items, the real chain on a fun level in slow motion. ?rocketdemo=1 puts rockets into every surface
    // cube in the colour of lane 1's first cannon, so its first hit releases one whenever it fires.
    await load(`?level=${PROOF_LEVELS.fun}&rocketdemo=1&speed=0.25`);
    await run(600);
    if (!(await gp.$(`${ROCKET_SLOT}.empty`))) throw new Error('rocket item slot not greyed out at 0');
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
    const inv = await ds('items');
    if (inv !== itemsText({ rocket: found })) throw new Error(`found ${found} rockets but inventory is ${inv}`);
    if ((await ds('slots')).includes('rocket') || (await gp.$('.board .rocket-card'))) throw new Error('a rocket landed in the lanes');
    if (await gp.$(`${ROCKET_SLOT}.empty`)) throw new Error('rocket item slot still greyed out');
    if ((await gp.textContent(`${ROCKET_SLOT} .item-count`)) !== String(found))
      throw new Error('item count does not show the found rockets');
    await run(100);
    await shot({ path: `${OUT}/7c-item-bar.png` });
    console.log(`rockets: ${found} found, all in the item bar (${inv}), lanes hold only cannons`);

    // Aim: drag from the rocket slot onto the shape. Crosshair 48 px above the finger, cube under it highlighted.
    const vp = gp.viewportSize();
    await pressRocket();
    const target1 = await findAimPoint();
    await gp.mouse.move(target1.x, target1.y, { steps: 8 });
    await run(50);
    await gp.waitForFunction(() => /^\d+,\d+,\d+$/.test(document.getElementById('app').dataset.aim ?? ''), null, {
      timeout: 5000,
      polling: 25,
    });
    const aimed = await ds('aim');
    if (!(await gp.$('.crosshair.on-target:not([hidden])'))) throw new Error('crosshair not shown on target');
    const tickAim = Number(await ds('tick'));
    const spinAim = await gp.evaluate(() => document.getElementById('app').dataset.spin);
    await run(400);
    if (Number(await ds('tick')) <= tickAim) throw new Error('game time stopped while aiming');
    if ((await gp.evaluate(() => document.getElementById('app').dataset.spin)) !== spinAim)
      throw new Error('shape kept spinning while aiming');
    if ((await ds('aim')) !== aimed) throw new Error('aimed cube changed while the finger rested');
    await shot({ path: `${OUT}/7d-rocket-aim.png` });
    console.log(`aiming: crosshair on cube ${aimed}, spin paused while aiming`);

    // Release: the rocket flies from the item slot to that cube. Film flight and explosion, 250 ms (game: 62 ms) per frame.
    const cubesBefore = Number(await ds('cubes'));
    await gp.mouse.up();
    await run(20);
    if ((await ds('items')) !== itemsText({ rocket: found - 1 })) throw new Error(`release did not use a rocket: ${await ds('items')}`);
    const frames = [];
    let boomAt = -1;
    for (let i = 0; i < 24; i++) {
      await run(250);
      const f = `${OUT}/seq-${String(i).padStart(2, '0')}-${(i * 0.25).toFixed(2)}s.png`;
      await shot({ path: f, clip: { x: 0, y: 60, width: vp.width, height: 640 }, dpr: 1 });
      frames.push(f);
      if (i === 3) await shot({ path: `${OUT}/7e-rocket-flight.png` });
      if (boomAt < 0 && Number(await ds('explosions')) >= 1) boomAt = i;
      if (boomAt >= 0 && i - boomAt >= 5) break;
    }
    if (boomAt < 0) throw new Error('rocket did not explode');
    if ((await ds('boom')) !== aimed) throw new Error(`explosion at ${await ds('boom')}, aimed at ${aimed}`);
    const cubesAfter = Number(await ds('cubes'));
    if (cubesBefore - cubesAfter < 10) throw new Error(`explosion removed only ${cubesBefore - cubesAfter} cubes`);
    // Crater once the debris settled, before the shape turned it away.
    await run(1500);
    await shot({ path: `${OUT}/7f-rocket-crater.png` });
    console.log(`rocket from the item bar exploded at the aimed cube ${aimed} (frame ${boomAt})`);
    console.log(`explosion removed ${cubesBefore - cubesAfter} cubes (${cubesBefore} -> ${cubesAfter})`);
    const picked = frames.slice(-16);
    const montage = spawnSync('python3', ['scripts/montage.py', '--scale', '1', `${OUT}/8-rocket-montage.png`, '4', ...picked], {
      stdio: 'inherit',
    });
    if (montage.status !== 0) throw new Error('montage failed');

    // Release beside the shape: nothing happens, the rocket stays in the inventory.
    await load(`?level=${PROOF_LEVELS.fun}&items=rocket:3&speed=0.25`);
    await pressRocket();
    await gp.mouse.move(vp.width - 40, 150, { steps: 8 });
    await run(50);
    if ((await ds('aim')) !== '-') throw new Error(`expected no cube beside the shape, aim=${await ds('aim')}`);
    await shot({ path: `${OUT}/7g-aim-miss.png` });
    await gp.mouse.up();
    await run(800);
    if ((await ds('items')) !== itemsText({ rocket: 3 }) || (await ds('explosions')) !== '0' || (await ds('projectiles')) !== '0') {
      throw new Error(`release beside the shape had an effect: items=${await ds('items')} explosions=${await ds('explosions')}`);
    }
    await shot({ path: `${OUT}/7h-miss-unchanged.png` });
    console.log('release beside the shape: no rocket, inventory stays rocket:3');
    // Lost capture while aiming must end the aim, and a new aim must work.
    await lostCapture(ROCKET_SLOT);
    await run(50);
    if ((await ds('aim')) !== '' || !(await gp.$('.crosshair[hidden]'))) throw new Error('aim not ended by lost pointer capture');
    await pressRocket();
    const target2 = await findAimPoint();
    await gp.mouse.move(target2.x, target2.y, { steps: 8 });
    await run(50);
    await gp.waitForFunction(() => /^\d+,\d+,\d+$/.test(document.getElementById('app').dataset.aim ?? ''), null, {
      timeout: 5000,
      polling: 25,
    });
    if (!/^\d+,\d+,\d+$/.test(await ds('aim'))) throw new Error('item slot blocked after lost pointer capture');
    await gp.mouse.up();
    await run(20);
    if ((await ds('items')) !== itemsText({ rocket: 2 })) throw new Error(`aim after lost capture did not fire: ${await ds('items')}`);
    console.log('lost pointer capture on the item slot ends aiming, next aim fires');
  });

  section('9', 'item-bar', 'game', async () => {
    // Item bar must stay below the back button/HUD and clear of lanes across short and large phone
    // viewports (360x640, 360x700, 360x780, 412x732, 412x915) with safe-area-inset-top at 0 px and 24 px,
    // keeping every slot >= 44 px. On very short viewports (<= 700 px tall), 7 slots wrap into 2 columns
    // while 6 slots stay a single column.
    const allItemsQuery = itemsText(Object.fromEntries(PROOF_LEVELS.itemIds.map((id) => [id, id === 'rocket' ? 2 : 1])));
    const sixIds = PROOF_LEVELS.itemIds.filter((id) => id !== 'tractor');
    const sixItemsQuery = itemsText(Object.fromEntries(sixIds.map((id) => [id, id === 'rocket' ? 2 : 1])));
    const itemBarCases = [
      { width: 412, height: 915, safeTop: 0, query: allItemsQuery, expectedSlots: PROOF_LEVELS.itemIds.length, expectedCols: 1 },
      {
        width: 412,
        height: 915,
        safeTop: 24,
        query: allItemsQuery,
        expectedSlots: PROOF_LEVELS.itemIds.length,
        expectedCols: 1,
        shotName: '9a-items-412-safe24.png',
      },
      { width: 412, height: 732, safeTop: 0, query: allItemsQuery, expectedSlots: PROOF_LEVELS.itemIds.length, expectedCols: 1 },
      {
        width: 412,
        height: 732,
        safeTop: 24,
        query: allItemsQuery,
        expectedSlots: PROOF_LEVELS.itemIds.length,
        expectedCols: 1,
        shotName: '9d-items-412x732.png',
      },
      { width: 360, height: 780, safeTop: 0, query: allItemsQuery, expectedSlots: PROOF_LEVELS.itemIds.length, expectedCols: 1 },
      {
        width: 360,
        height: 780,
        safeTop: 24,
        query: allItemsQuery,
        expectedSlots: PROOF_LEVELS.itemIds.length,
        expectedCols: 1,
        shotName: '9-items-360.png',
      },
      { width: 360, height: 700, safeTop: 0, query: allItemsQuery, expectedSlots: PROOF_LEVELS.itemIds.length, expectedCols: 2 },
      {
        width: 360,
        height: 700,
        safeTop: 24,
        query: allItemsQuery,
        expectedSlots: PROOF_LEVELS.itemIds.length,
        expectedCols: 2,
        shotName: '9c-items-360x700.png',
      },
      { width: 360, height: 640, safeTop: 0, query: allItemsQuery, expectedSlots: PROOF_LEVELS.itemIds.length, expectedCols: 2 },
      {
        width: 360,
        height: 640,
        safeTop: 24,
        query: allItemsQuery,
        expectedSlots: PROOF_LEVELS.itemIds.length,
        expectedCols: 2,
        shotName: '9b-items-360x640.png',
      },
      { width: 360, height: 640, safeTop: 0, query: sixItemsQuery, expectedSlots: sixIds.length, expectedCols: 1 },
      { width: 360, height: 640, safeTop: 24, query: sixItemsQuery, expectedSlots: sixIds.length, expectedCols: 1 },
      { width: 360, height: 700, safeTop: 24, query: sixItemsQuery, expectedSlots: sixIds.length, expectedCols: 1 },
    ];
    for (const tc of itemBarCases) {
      await gp.setViewportSize({ width: tc.width, height: tc.height });
      await load(`?level=${PROOF_LEVELS.fun}&items=${tc.query}`);
      await gp.evaluate((px) => {
        document.documentElement.style.setProperty('--safe-top', `${px}px`);
      }, tc.safeTop);
      await run(100);
      const overlap = await gp.evaluate(() => {
        const bar = document.querySelector('.item-bar').getBoundingClientRect();
        const slots = [...document.querySelectorAll('.item-bar .item-slot:not([hidden])')].map((e) => e.getBoundingClientRect());
        const back = document.querySelector('.hud-back').getBoundingClientRect();
        const hud = document.querySelector('.hud').getBoundingClientRect();
        const lanes = [...document.querySelectorAll('.slot, .row .cell')].map((e) => e.getBoundingClientRect());
        const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        const minSlotPx = Math.min(...slots.map((r) => Math.min(r.width, r.height)));
        const cols = new Set(slots.map((r) => Math.round(r.left))).size;
        return {
          back: hit(bar, back),
          hud: hit(bar, hud),
          lanes: lanes.some((l) => hit(bar, l)),
          slots: slots.length,
          cols,
          minSlotPx: Math.round(minSlotPx),
          slotsInBar: slots.every(
            (r) => r.left >= bar.left - 1 && r.right <= bar.right + 1 && r.top >= bar.top - 1 && r.bottom <= bar.bottom + 1,
          ),
          belowBack: bar.top >= back.bottom,
          bar: [Math.round(bar.left), Math.round(bar.top), Math.round(bar.right), Math.round(bar.bottom)],
          backBox: [Math.round(back.left), Math.round(back.top), Math.round(back.right), Math.round(back.bottom)],
        };
      });
      if (tc.shotName) await shot({ path: `${OUT}/${tc.shotName}` });
      if (
        overlap.back ||
        overlap.hud ||
        overlap.lanes ||
        !overlap.belowBack ||
        overlap.slots !== tc.expectedSlots ||
        overlap.cols !== tc.expectedCols ||
        overlap.minSlotPx < 44 ||
        !overlap.slotsInBar
      ) {
        throw new Error(
          `item bar layout mismatch at ${tc.width}x${tc.height} safe-top=${tc.safeTop}px (${tc.expectedSlots} slots, expected ${tc.expectedCols} col): ${JSON.stringify(overlap)}`,
        );
      }
      console.log(
        `${tc.width}x${tc.height} safe-top=${tc.safeTop}px: item bar ${JSON.stringify(overlap.bar)} (${overlap.slots} slots, ${overlap.cols} col, min ${overlap.minSlotPx}px) clear of back ${JSON.stringify(overlap.backBox)}, HUD and lanes`,
      );
    }
    await gp.evaluate(() => document.documentElement.style.removeProperty('--safe-top'));
    await gp.setViewportSize(phone.viewport);
  });

  section('18', 'decay', 'game', async () => {
    // 18. Decay mechanic (Blüten-Sporen special level; Verfall is no shop item any more): drag from the spore slot onto a cube
    // like the rocket, the cube turns infected, the infection spreads to neighbours, infected cubes crumble 1.5 s after their infection.
    await load('?special=spores');
    const DECAY_SLOT = '.item-slot[data-item="decay"]';
    const decayCubesBefore = Number(await ds('cubes'));
    let decayAimed = '';
    // Spores are unlimited: throws at the centre of the flower (0.25 s cooldown) until the infection has spread.
    const center = JSON.parse((await ds('shapeCenter')) || '[206,339]');
    const aimPoints = [
      { x: center[0], y: center[1] - 40 },
      { x: center[0] - 28, y: center[1] - 25 },
      { x: center[0] + 28, y: center[1] - 25 },
      { x: center[0], y: center[1] },
    ];
    for (const pt of aimPoints) {
      await pressRocket(DECAY_SLOT);
      await gp.mouse.move(pt.x, pt.y + 48, { steps: 6 });
      await run(50);
      if (!/^\d+,\d+,\d+$/.test((await ds('aim')) ?? '')) {
        await gp.mouse.up();
        continue;
      }
      decayAimed = await ds('aim');
      await gp.mouse.up();
      await run(450);
      if (Number(await ds('infectedNow')) >= 2 || Number(await ds('infected')) >= 3) break;
    }
    if (!decayAimed) throw new Error('no spore found a cube to aim at');
    if ((await gp.textContent(`${DECAY_SLOT} .item-count`)) !== '∞') throw new Error('spore slot is not unlimited');
    if (await gp.$(`${DECAY_SLOT}.empty`)) throw new Error('spore slot greyed out after the throw');
    await shot({ path: `${OUT}/18b-decay-throw.png` });
    // Flight 0.6 s game time; then wait for the spread (several infected at once).
    await until(() => Number(document.getElementById('app').dataset.infectedNow) >= 1, 'the first infected cube', undefined, 5000);
    // Screenshot once many cubes are infected at the same time (spread takes a few 0.5 s beats).
    let infectedNow = Number(await ds('infectedNow'));
    for (let t = 0; t < 4000 && infectedNow < 2; t += 50) {
      await run(50);
      infectedNow = Number(await ds('infectedNow'));
    }
    if (infectedNow < 2) throw new Error(`only ${infectedNow} cubes infected at once`);
    await shot({ path: `${OUT}/18c-decay-infected.png` });
    await until(
      () => Number(document.getElementById('app').dataset.infectedNow) === 0 && Number(document.getElementById('app').dataset.decayed) > 0,
      'decay to finish',
      undefined,
      20000,
    );
    await run(400);
    const decayed = Number(await ds('decayed'));
    const infectedTotal = Number(await ds('infected'));
    await shot({ path: `${OUT}/18d-decay-crater.png` });
    if (decayed !== infectedTotal) throw new Error(`infected ${infectedTotal} cubes but ${decayed} crumbled`);
    if (decayCubesBefore - Number(await ds('cubes')) < decayed) throw new Error('crumbled cubes still in the grid');
    if (decayed < 3) throw new Error(`decay only took ${decayed} cubes`);
    console.log(`decay thrown at ${decayAimed}: ${infectedNow} infected at once, ${decayed} cubes crumbled in total`);
  });

  section('15', 'cannon-look', 'game', async () => {
    // 15. Cannon look (412 px and 360 px, slots + waiting rows, including Joker) & recoil over 3 frames.
    await load(`?level=${PROOF_LEVELS.fun}&items=joker:1`);
    const lanes = await gp.locator('.row-front .cell').count();
    await gp.click('.item-slot[data-item="joker"]');
    for (let c = 1; c < lanes; c++) {
      await gp.tap(`.row-front .cell[data-col="${c}"]`);
    }
    await until(() => Boolean(document.querySelector('.slot[data-slot="0"][data-mode="active"]')), 'joker active');
    await run(50);
    const cannonDom = await gp.evaluate(() => {
      const all = [...document.querySelectorAll('.cannon')];
      const joker = document.querySelector('.slot[data-slot="0"] .cannon.joker');
      return {
        count: all.length,
        allHaveParts: all.every((c) => c.querySelector('.barrel') && c.querySelector('.cannon-carriage') && c.querySelector('.shots')),
        jokerHasParts: Boolean(joker?.querySelector('.barrel') && joker?.querySelector('.cannon-carriage')),
      };
    });
    if (!cannonDom.count || !cannonDom.allHaveParts || !cannonDom.jokerHasParts) {
      throw new Error(`cannon DOM incomplete: ${JSON.stringify(cannonDom)}`);
    }
    await shot({ path: `${OUT}/15a-cannons-412.png` });
    await gp.setViewportSize({ width: 360, height: 800 });
    await run(50);
    await shot({ path: `${OUT}/15b-cannons-360.png` });
    await gp.setViewportSize(phone.viewport);

    // Recoil (fake clock, 120 ms at 1x speed; seekRecoil sets currentTime directly) over 3 frames of a firing cannon.
    await load(`?level=${PROOF_LEVELS.fun}`);
    await gp.tap('.row-front .cell[data-col="0"]');
    await until(() => Boolean(document.querySelector('.slot[data-slot="0"] .cannon.recoiling')), 'recoil started');
    const boardBox = await (await gp.$('.board')).boundingBox();
    const boardClip = {
      x: 0,
      y: Math.max(0, Math.floor(boardBox.y - 36)),
      width: phone.viewport.width,
      height: Math.min(phone.viewport.height - Math.max(0, Math.floor(boardBox.y - 36)), Math.ceil(boardBox.height + 36)),
    };
    const seekRecoil = (ms) =>
      gp.evaluate((t) => {
        const card = document.querySelector('.slot[data-slot="0"] .cannon');
        const rig = card.querySelector('.cannon-rig');
        const barrel = card.querySelector('.barrel');
        const rigAnims = rig.getAnimations();
        const barrelAnims = barrel.getAnimations();
        for (const a of [...rigAnims, ...barrelAnims]) {
          a.currentTime = t;
          a.pause();
        }
        return {
          rigCount: rigAnims.length,
          barrelCount: barrelAnims.length,
          rigTransform: getComputedStyle(rig).transform,
          barrelTransform: getComputedStyle(barrel).transform,
        };
      }, ms);
    const f1 = await seekRecoil(0);
    await shot({ path: `${OUT}/15c-recoil-1.png`, clip: boardClip, dpr: 1 });
    const f2 = await seekRecoil(26);
    await shot({ path: `${OUT}/15c-recoil-2.png`, clip: boardClip, dpr: 1 });
    const f3 = await seekRecoil(67);
    await shot({ path: `${OUT}/15c-recoil-3.png`, clip: boardClip, dpr: 1 });
    if (
      f2.rigCount !== 1 ||
      f2.barrelCount !== 1 ||
      f2.rigTransform === 'none' ||
      f2.rigTransform === f1.rigTransform ||
      f2.rigTransform === f3.rigTransform
    ) {
      throw new Error(
        `recoil frames did not animate as expected: f1=${JSON.stringify(f1)} f2=${JSON.stringify(f2)} f3=${JSON.stringify(f3)}`,
      );
    }
    const recoilMontage = spawnSync(
      'python3',
      [
        'scripts/montage.py',
        '--scale',
        '1',
        `${OUT}/15c-recoil-montage.png`,
        '3',
        `${OUT}/15c-recoil-1.png`,
        `${OUT}/15c-recoil-2.png`,
        `${OUT}/15c-recoil-3.png`,
      ],
      { stdio: 'inherit' },
    );
    if (recoilMontage.status !== 0) throw new Error('recoil montage failed');
    console.log(`cannon look & recoil ok: ${cannonDom.count} cannons, peak transform ${f2.rigTransform}`);
  });

  section('4', 'context-restore', 'page', async () => {
    // Robustness: WebGL context loss + restore, then pause/resume via visibilitychange.
    await page.goto(`${BASE}?level=${PROOF_LEVELS.fun}`);
    await page.waitForSelector('#app[data-screen="game"]');
    // The frame loop must draw through loss and restore, or a broken restore would go unnoticed.
    await setLiveRender(page);
    await page.evaluate(() => {
      const gl = document.querySelector('canvas').getContext('webgl2');
      window.__loseCtx = gl.getExtension('WEBGL_lose_context');
      window.__loseCtx.loseContext();
    });
    await page.waitForSelector('#app[data-gl="lost"]');
    await page.evaluate(() => window.__loseCtx.restoreContext());
    await page.waitForSelector('#app[data-gl="ok"]');
    await page.waitForTimeout(400);
    await capture(page, { path: `${OUT}/4-after-context-restore.png` });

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
  });

  section('3', 'win', 'page', async () => {
    // 3. Win screen: bot plays level 1 at 16x speed.
    await page.goto(`${BASE}?level=1&autoplay=1&speed=16`);
    await page.waitForSelector('#app[data-status="won"]', { timeout: 120000 });
    await page.waitForSelector('.overlay:not([hidden]) .win-card');
    await page.waitForTimeout(500);
    await capture(page, { path: `${OUT}/3-win.png` });

    // Leaving right after a win must not show the old win overlay over the next level.
    await page.goto(`${BASE}?level=1&autoplay=1&speed=16`);
    await page.waitForSelector('#app[data-status="won"]', { timeout: 120000 });
    await page.click('.hud-back');
    // The shop opens from the cheapest unlocked item up (rocket); the wins above paid less.
    await page.evaluate((c) => localStorage.setItem('color-cannons.wallet.v1', JSON.stringify({ coins: c, items: {} })), PRICES.rocket);
    await page.goto(BASE);
    await page.waitForSelector('.level-btn');
    await page.click('.level-btn[data-level="1"]');
    await page.waitForSelector('#app[data-screen="shop"]');
    await page.click('.shop-start');
    await page.waitForSelector('#app[data-screen="game"]');
    await page.waitForTimeout(900);
    const stale = await page.$('#app[data-status="playing"] .overlay:not([hidden])');
    if (stale) throw new Error('old win overlay shown over a running level');
    console.log('no stale win overlay');
  });

  section('10', 'list-2', 'page', async () => {
    await resetStorageTutorialSeen(page);
    await page.waitForSelector('.level-btn');
    const lastLevel = await page.locator('.level-btn').count();
    if (lastLevel !== PROOF_LEVELS.levelCount) {
      throw new Error(`list-2 10: expected ${PROOF_LEVELS.levelCount} levels, got ${lastLevel}`);
    }
    const lastBtn = `.level-btn[data-level="${lastLevel}"]`;
    await page.waitForSelector(`${lastBtn}.locked`);
    await page.locator(lastBtn).scrollIntoViewIfNeeded();
    for (let i = 0; i < 11; i++) {
      await page.tap(lastBtn, { force: true });
    }
    await page.waitForFunction(() => document.querySelectorAll('.level-btn.locked').length === 0, null, { timeout: 5000 });
    await page.waitForSelector(`${lastBtn}:not(.locked)`);
    await page.locator(lastBtn).scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    const lastCheck = await page.evaluate((sel) => {
      const btn = document.querySelector(sel);
      const nav = document.querySelector('.world-nav');
      const rect = btn?.getBoundingClientRect();
      const navBottom = nav?.getBoundingClientRect().bottom ?? 0;
      return {
        exists: Boolean(btn),
        locked: btn?.classList.contains('locked') ?? true,
        inView: Boolean(rect && rect.top >= navBottom && rect.bottom <= window.innerHeight),
      };
    }, lastBtn);
    if (!lastCheck.exists || lastCheck.locked || !lastCheck.inView) {
      throw new Error(`list-2 10: L${lastLevel} not unlocked/visible: ${JSON.stringify(lastCheck)}`);
    }
    await capture(page, { path: `${OUT}/10-unlocked.png` });
    console.log(`list-2 10: unlocked all ${lastLevel} levels (last L${lastLevel}) ok`);
  });

  section('12', 'coins', 'page', async () => {
    // 12. Coins: first clear awards 5*B (+125 on L1), shown highlighted in overlay and in level list,
    // persists across reload, and a second win awards the repeat amount (+25 on L1 with 3 stars -> 150).
    await resetStorageTutorialSeen(page);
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

    await page.goto(`${BASE}?level=1&autoplay=1&speed=16`);
    await page.waitForSelector('#app[data-status="won"]', { timeout: 120000 });
    await page.waitForSelector('.overlay:not([hidden]) .win-card');
    const firstCoins = await page.textContent('.win-coins');
    if (!firstCoins?.includes('+125 Münzen') || !(await page.$('.win-coins.first-clear'))) {
      throw new Error(`expected highlighted +125 Münzen on first clear, got "${firstCoins}"`);
    }
    await page.waitForTimeout(500);
    await assertWinCoinsSingleLine('412px first-clear');
    await capture(page, { path: `${OUT}/12a-coins-first-win.png` });
    await page.setViewportSize({ width: 360, height: 800 });
    await assertWinCoinsSingleLine('360px first-clear');
    await page.setViewportSize(phone.viewport);

    await page.click('.win-card .btn.secondary');
    await page.waitForSelector('#app[data-screen="list"]');
    if ((await page.textContent('.coin-balance .coin-amount')) !== '125') {
      throw new Error(`expected coin balance 125 after first win, got ${await page.textContent('.coin-balance .coin-amount')}`);
    }
    await capture(page, { path: `${OUT}/12b-coins-list.png` });

    await page.goto(BASE);
    await page.reload();
    await page.waitForSelector('.level-btn');
    if ((await page.textContent('.coin-balance .coin-amount')) !== '125') {
      throw new Error(`coin balance did not persist across reload: ${await page.textContent('.coin-balance .coin-amount')}`);
    }

    await page.goto(`${BASE}?level=1&autoplay=1&speed=16`);
    await page.waitForSelector('#app[data-status="won"]', { timeout: 120000 });
    await page.waitForSelector('.overlay:not([hidden]) .win-card');
    const repeatCoins = await page.textContent('.win-coins');
    if (!repeatCoins?.includes('+25 Münzen') || (await page.$('.win-coins.first-clear'))) {
      throw new Error(`expected non-highlighted +25 Münzen on repeat clear, got "${repeatCoins}"`);
    }
    await page.waitForTimeout(500);
    await assertWinCoinsSingleLine('412px repeat-clear');
    await capture(page, { path: `${OUT}/12c-coins-repeat-win.png` });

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
  });

  section('13', 'shop', 'page', async () => {
    // 13. Shop world 1: level tap -> shop with only Rakete and Joker-Kanone (turbo is world 2), buy rocket -> 120 left,
    // joker rejected without enough coins, Start loads inventory into item bar, using the held turbo writes back,
    // balance and remaining inventory persist across reload (120 < cheapest unlocked item: shop is skipped).
    const left = 120;
    await seedStorage(page, { wallet: { coins: PRICES.rocket + left, items: { turbo: 1 } }, progress: { stars: { 1: 3 } } });
    await page.click('.level-btn[data-level="1"]');
    await page.waitForSelector('#app[data-screen="shop"]');
    if ((await page.textContent('.shop .coin-balance .coin-amount')) !== String(PRICES.rocket + left)) {
      throw new Error(`expected shop balance ${PRICES.rocket + left}, got ${await page.textContent('.shop .coin-balance .coin-amount')}`);
    }
    const w1Cards = await page.$$eval('.shop-item', (els) => els.map((e) => e.dataset.item));
    if (w1Cards.join(',') !== 'rocket,joker') throw new Error(`world 1 shop cards: ${w1Cards} (no turbo before world 2)`);
    await capture(page, { path: `${OUT}/13a-shop-before.png` });

    await page.click('.shop-buy[data-item="rocket"]');
    await page.waitForFunction((c) => document.querySelector('.shop .coin-balance .coin-amount')?.textContent === String(c), left, {
      timeout: 3000,
    });
    // Joker is dearer than what is left: aria-disabled, click rejected without changing balance or owned count.
    if ((await page.getAttribute('.shop-buy[data-item="joker"]', 'aria-disabled')) !== 'true') {
      throw new Error('expected unaffordable joker button to have aria-disabled="true"');
    }
    await page.click('.shop-buy[data-item="joker"]', { force: true });
    if ((await page.textContent('.shop .coin-balance .coin-amount')) !== String(left)) {
      throw new Error(`unaffordable joker buy changed balance to ${await page.textContent('.shop .coin-balance .coin-amount')}`);
    }
    if ((await page.textContent('.shop-item[data-item="joker"] .shop-item-owned')) !== '0×') {
      throw new Error('unaffordable joker buy incremented owned count');
    }
    await capture(page, { path: `${OUT}/13b-shop-after.png` });

    await page.click('.shop-start');
    await page.waitForSelector('#app[data-screen="game"]');
    await page.waitForFunction((exp) => document.getElementById('app').dataset.items === exp, itemsText({ turbo: 1, rocket: 1 }));
    await capture(page, { path: `${OUT}/13c-shop-in-level.png` });

    // Use turbo in level: consumption writes back to wallet.v1.items.
    await page.click('.item-slot[data-item="turbo"]');
    await page.waitForFunction(
      (exp) => document.getElementById('app').dataset.items === exp && Number(document.getElementById('app').dataset.turbo) > 0,
      itemsText({ rocket: 1 }),
    );

    await page.goto(BASE);
    await page.reload();
    await page.waitForSelector('.level-btn');
    if ((await page.textContent('.list .coin-balance .coin-amount')) !== String(left)) {
      throw new Error(
        `shop coin balance ${left} did not persist across reload: ${await page.textContent('.list .coin-balance .coin-amount')}`,
      );
    }
    await page.click('.level-btn[data-level="1"]');
    await page.waitForSelector('#app[data-screen="game"][data-level="1"]');
    await page.waitForFunction((exp) => document.getElementById('app').dataset.items === exp, itemsText({ rocket: 1 }));
    await capture(page, { path: `${OUT}/13d-shop-skip-direct.png` });
    console.log(
      `shop W1: rocket+joker only, bought rocket(${PRICES.rocket}) -> ${left} coins, joker(${PRICES.joker}) rejected, held turbo used, reload + ${left} coins skips shop with persisted items`,
    );
  });

  section('14', 'next-level-shop', 'page', async () => {
    // 14. Issue #13 & shop-skip: after winning a level, "Weiter" opens the shop when the balance reaches the cheapest
    // unlocked item (rocket - 25 + 25 repeat win) and skips directly to Level 2 below it (0 + 25), keeping owned items.
    await seedStorage(page, { wallet: { coins: PRICES.rocket - 25, items: {} }, progress: { stars: { 1: 3 } } });
    await page.goto(`${BASE}?level=1&autoplay=1&speed=16`);
    await page.waitForSelector('#app[data-status="won"]', { timeout: 120000 });
    await page.waitForSelector('.overlay:not([hidden]) .win-card');
    await page.click('.win-card .btn:not(.secondary)');
    await page.waitForSelector('#app[data-screen="shop"][data-level="2"]');
    const nextShopLevel = await page.textContent('.shop-level');
    if (!nextShopLevel?.includes('Level 2')) {
      throw new Error(`expected shop header for Level 2 after Weiter, got "${nextShopLevel}"`);
    }
    await capture(page, { path: `${OUT}/14-next-level-shop.png` });
    await page.click('.shop-start');
    await page.waitForSelector('#app[data-screen="game"][data-level="2"]');

    await page.evaluate(() => {
      localStorage.setItem('color-cannons.wallet.v1', JSON.stringify({ coins: 0, items: { rocket: 1 } }));
    });
    await page.goto(`${BASE}?level=1&autoplay=1&speed=16`);
    await page.waitForSelector('#app[data-status="won"]', { timeout: 120000 });
    await page.waitForSelector('.overlay:not([hidden]) .win-card');
    await page.click('.win-card .btn:not(.secondary)');
    await page.waitForSelector('#app[data-screen="game"][data-level="2"]');
    await page.waitForFunction((exp) => document.getElementById('app').dataset.items === exp, itemsText({ rocket: 1 }));
    await capture(page, { path: `${OUT}/14b-next-level-shop-skip.png` });
    console.log(
      `next-level shop: win (${PRICES.rocket} coins) -> Weiter -> shop L2 -> Start; win (25 coins) -> Weiter skips shop directly to L2 with owned items`,
    );
  });

  section('15', 'puzzle', 'page', async () => {
    // 15. Issue #14: puzzle levels (start with intact outer shell + exposed inner shell via autoplay).
    for (const puzzleId of PROOF_LEVELS.puzzles) {
      await page.goto(`${BASE}?level=${puzzleId}`);
      await page.waitForSelector(`#app[data-screen="game"][data-level="${puzzleId}"]`);
      const initialCubes = await page.waitForFunction(() => {
        const n = Number(document.getElementById('app')?.dataset.cubes ?? 0);
        return n > 0 ? n : null;
      });
      const startCount = await initialCubes.jsonValue();
      await page.waitForTimeout(300);
      await capture(page, { path: `${OUT}/15-l${puzzleId}a-puzzle-start.png` });

      const targetCubes = Math.floor(startCount * 0.55);
      await page.goto(`${BASE}?level=${puzzleId}&autoplay=1&speed=16`);
      await page.waitForSelector(`#app[data-screen="game"][data-level="${puzzleId}"]`);
      await page.waitForFunction(
        (limit) => {
          const app = document.getElementById('app');
          const n = Number(app?.dataset.cubes ?? Infinity);
          return n > 0 && n <= limit;
        },
        targetCubes,
        { timeout: 60000 },
      );
      const peeledCount = Number(await page.getAttribute('#app', 'data-cubes'));
      await capture(page, { path: `${OUT}/15-l${puzzleId}b-puzzle-peeled.png` });
      console.log(`puzzle L${puzzleId}: start ${startCount} cubes -> peeled ${peeledCount} cubes`);
    }
  });

  section('16', 'tutorial', 'page', async () => {
    // Tutorial bubble must stay inside the viewport, off the ring target, and off HUD, item bar, slots and cannons.
    const assertTutorialBubbleClear = async (label) => {
      const res = await page.evaluate(() => {
        const r = (e) => e.getBoundingClientRect();
        const bubble = r(document.querySelector('.tutorial-bubble'));
        const ring = r(document.querySelector('.tutorial-ring'));
        const hit = (a, b) => a.width > 0 && b.width > 0 && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        const box = (b) => [b.left, b.top, b.right, b.bottom].map(Math.round);
        const problems = [];
        if (bubble.left < 0 || bubble.top < 0 || bubble.right > innerWidth || bubble.bottom > innerHeight) {
          problems.push(`outside viewport ${innerWidth}x${innerHeight}: ${box(bubble)}`);
        }
        if (hit(bubble, ring)) problems.push(`covers ring ${box(ring)}`);
        const screen = document.getElementById('app').dataset.screen;
        const sel = screen === 'game' ? '.hud > *, .item-bar, .slot, .cannon' : '.shop-bar > *, .shop-header, .shop-start';
        for (const e of document.querySelectorAll(sel)) {
          if (e.closest('[hidden]') || e.closest('.tutorial-layer')) continue;
          if (hit(bubble, r(e))) problems.push(`overlaps ${e.className} ${box(r(e))}`);
        }
        return { bubble: box(bubble), problems };
      });
      if (res.problems.length) throw new Error(`tutorial bubble ${label} ${res.bubble}: ${res.problems.join('; ')}`);
    };

    // 16. Issue #16: Tutorial levels (T1 -> T2 -> Tutorial Shop -> T3 -> Level 1, plus Skip and Settings replay/Abort).
    // 16a: Fresh player auto-starts T1 at t1-tap-first; wrong tap blocked, col 0 advances to t1-explain-color.
    await page.goto(BASE);
    await page.evaluate(() => localStorage.clear());
    await page.goto(`${BASE}?speed=4`);
    await page.waitForSelector('#app[data-screen="game"][data-level="t1"][data-tutorial="t1-tap-first"]');
    await page.waitForSelector('.tutorial-layer:not([hidden])');
    await page.waitForTimeout(200);
    await assertTutorialBubbleClear('16a');
    await capture(page, { path: `${OUT}/16a-tutorial-t1-step1.png` });

    // Wrong column tap must be blocked.
    await page.tap('.row-front .cell[data-col="1"]');
    if ((await page.getAttribute('#app', 'data-tutorial')) !== 't1-tap-first') {
      throw new Error(`expected col 1 tap blocked in t1-tap-first, got ${await page.getAttribute('#app', 'data-tutorial')}`);
    }
    await page.tap('.row-front .cell[data-col="0"]');
    await page.waitForSelector('#app[data-tutorial="t1-explain-color"]');
    await page.waitForTimeout(200);
    await assertTutorialBubbleClear('16b');
    await capture(page, { path: `${OUT}/16b-tutorial-t1-step2.png` });

    // Finish T1: tap col 1 -> t1-free, then tap col 2 and wait for T1 win card -> Weiter -> T2.
    await page.tap('.row-front .cell[data-col="1"]');
    await page.waitForSelector('#app[data-tutorial="t1-free"]');
    await page.tap('.row-front .cell[data-col="2"]');
    await page.waitForSelector('#app[data-status="won"]', { timeout: 30000 });
    await page.waitForSelector('.overlay:not([hidden]) .tutorial-win-card');
    await page.click('.tutorial-win-card .btn:not(.secondary)');

    // 16c: T2 drag shape prompt -> drag diagonally -> t2-free -> finish T2 -> Weiter -> Tutorial Shop.
    await page.waitForSelector('#app[data-screen="game"][data-level="t2"][data-tutorial="t2-drag-shape"]');
    await page.waitForSelector('.tutorial-layer:not([hidden])');
    await page.waitForTimeout(200);
    await assertTutorialBubbleClear('16c');
    await capture(page, { path: `${OUT}/16c-tutorial-t2-drag.png` });

    await page.mouse.move(phone.viewport.width * 0.35, phone.viewport.height * 0.38);
    await page.mouse.down();
    await page.mouse.move(phone.viewport.width * 0.72, phone.viewport.height * 0.28, { steps: 10 });
    await page.mouse.up();
    await page.waitForSelector('#app[data-tutorial="t2-free"]');
    for (const col of [0, 1, 2, 3]) {
      await page.tap(`.row-front .cell[data-col="${col}"]`);
    }
    await page.waitForSelector('#app[data-status="won"]', { timeout: 30000 });
    await page.waitForSelector('.overlay:not([hidden]) .tutorial-win-card');
    await page.click('.tutorial-win-card .btn:not(.secondary)');

    // 16d: Tutorial Shop with isolated rocket-price coins -> buy rocket -> Start -> T3.
    await page.waitForSelector('#app[data-screen="shop"][data-level="tutorial"][data-tutorial="shop-buy-rocket"]');
    if ((await page.textContent('.shop .coin-balance .coin-amount')) !== String(PRICES.rocket)) {
      throw new Error(`expected tutorial shop coins ${PRICES.rocket}, got ${await page.textContent('.shop .coin-balance .coin-amount')}`);
    }
    await page.waitForTimeout(200);
    await assertTutorialBubbleClear('16d');
    await capture(page, { path: `${OUT}/16d-tutorial-shop.png` });

    await page.click('.shop-buy[data-item="rocket"]');
    await page.waitForSelector('#app[data-tutorial="shop-start"]');
    await page.waitForFunction(() => document.querySelector('.shop .coin-balance .coin-amount')?.textContent === '0', null, {
      timeout: 3000,
    });
    await page.click('.shop-start');

    // 16e: T3 rocket drag prompt (also check 360px layout non-overlap with HUD & item-bar).
    await page.waitForSelector('#app[data-screen="game"][data-level="t3"][data-tutorial="t3-use-rocket"]');
    await page.setViewportSize({ width: 360, height: 780 });
    await page.waitForTimeout(200);
    const tutOverlap = await page.evaluate(() => {
      const bubble = document.querySelector('.tutorial-bubble').getBoundingClientRect();
      const hud = document.querySelector('.hud').getBoundingClientRect();
      const bar = document.querySelector('.item-bar').getBoundingClientRect();
      const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return { hud: hit(bubble, hud), bar: hit(bubble, bar) };
    });
    if (tutOverlap.hud || tutOverlap.bar) {
      throw new Error(`tutorial bubble overlaps HUD or item-bar at 360px: ${JSON.stringify(tutOverlap)}`);
    }
    await assertTutorialBubbleClear('16e 360px');
    await capture(page, { path: `${OUT}/16e-tutorial-t3-rocket.png` });
    await page.setViewportSize(phone.viewport);
    await page.waitForTimeout(150);

    // Drag rocket from item-slot onto a pickable cube -> explosion -> t3-free -> finish T3 -> Level 1.
    const rocketSlotBox = await (await page.$('.item-slot[data-item="rocket"]')).boundingBox();
    const t3Target = await page.evaluate(() => window.__pickableCubeScreen?.());
    if (!rocketSlotBox || !t3Target) throw new Error('missing rocket slot or pickable cube in T3');
    await page.mouse.move(rocketSlotBox.x + rocketSlotBox.width / 2, rocketSlotBox.y + rocketSlotBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(t3Target.x, t3Target.y + 48, { steps: 10 });
    await page.waitForFunction(() => /^\d+,\d+,\d+$/.test(document.getElementById('app').dataset.aim ?? ''), null, { timeout: 5000 });
    await page.mouse.up();
    await page.waitForSelector('#app[data-tutorial="t3-free"]');
    for (let round = 0; round < 2; round++) {
      for (const col of [0, 1, 2, 3]) {
        if ((await page.getAttribute('#app', 'data-status')) === 'won') break;
        await page.tap(`.row-front .cell[data-col="${col}"]`);
        await page.waitForTimeout(120);
      }
    }
    await page.waitForSelector('#app[data-status="won"]', { timeout: 30000 });
    await page.waitForSelector('.overlay:not([hidden]) .tutorial-win-card');
    await page.click('.tutorial-win-card .btn:not(.secondary)');
    await page.waitForSelector('#app[data-screen="game"][data-level="1"][data-tutorial=""]');
    const postTutStorage = await page.evaluate(() => ({
      tutorial: localStorage.getItem('color-cannons.tutorial.v1'),
      wallet: localStorage.getItem('color-cannons.wallet.v1'),
      progress: localStorage.getItem('color-cannons.progress.v1'),
    }));
    if (postTutStorage.tutorial !== '{"status":"completed"}' || postTutStorage.wallet !== null || postTutStorage.progress !== null) {
      throw new Error(`unexpected storage after tutorial completion: ${JSON.stringify(postTutStorage)}`);
    }

    // 16f: Fresh start -> Skip button ("Überspringen") -> Level 1 directly + tutorial.v1=skipped.
    await page.evaluate(() => localStorage.clear());
    await page.goto(BASE);
    await page.waitForSelector('#app[data-screen="game"][data-level="t1"][data-tutorial="t1-tap-first"]');
    await page.click('.tutorial-skip-btn');
    await page.waitForSelector('#app[data-screen="game"][data-level="1"][data-tutorial=""]');
    await page.waitForTimeout(200);
    await capture(page, { path: `${OUT}/16f-tutorial-skip.png` });

    // 16g: Existing player replays from Settings -> tap col 0 -> Abort ("Abbrechen") -> Level 1 directly.
    // Wallet and progress of the existing player stay byte-identical.
    const existingWallet = JSON.stringify({ coins: 210, items: { rocket: 2, turbo: 1, joker: 0 } });
    const existingProgress = JSON.stringify({ stars: { 1: 3, 2: 1 } });
    await page.evaluate(
      ([w, p]) => {
        localStorage.setItem('color-cannons.wallet.v1', w);
        localStorage.setItem('color-cannons.progress.v1', p);
      },
      [existingWallet, existingProgress],
    );
    await page.click('.game .settings-btn');
    await page.waitForSelector('.settings-dialog');
    await page.click('.settings-tutorial');
    await page.waitForSelector('#app[data-screen="game"][data-level="t1"][data-tutorial="t1-tap-first"]');
    await page.tap('.row-front .cell[data-col="0"]');
    await page.waitForSelector('#app[data-tutorial="t1-explain-color"]');
    await page.click('.tutorial-skip-btn');
    await page.waitForSelector('#app[data-screen="game"][data-level="1"][data-tutorial=""]');
    await page.waitForTimeout(200);
    await capture(page, { path: `${OUT}/16g-tutorial-abort-settings.png` });
    const afterAbort = await page.evaluate(() => [
      localStorage.getItem('color-cannons.tutorial.v1'),
      localStorage.getItem('color-cannons.wallet.v1'),
      localStorage.getItem('color-cannons.progress.v1'),
    ]);
    if (afterAbort[0] !== '{"status":"skipped"}' || afterAbort[1] !== existingWallet || afterAbort[2] !== existingProgress) {
      throw new Error(`storage changed by tutorial abort: ${JSON.stringify(afterAbort)}`);
    }
    // Reload after abort: no tutorial, level list.
    await page.goto(BASE);
    await page.waitForSelector('#app[data-screen="list"] .level-btn');
    if ((await page.getAttribute('#app', 'data-tutorial')) || (await page.$('.tutorial-layer:not([hidden])'))) {
      throw new Error('tutorial shown again after abort + reload');
    }
    // Existing player without a tutorial record (progress only) gets no auto-start.
    await page.evaluate((p) => {
      localStorage.clear();
      localStorage.setItem('color-cannons.progress.v1', p);
    }, existingProgress);
    await page.reload();
    await page.waitForSelector('#app[data-screen="list"] .level-btn');
    if (await page.getAttribute('#app', 'data-tutorial')) throw new Error('tutorial auto-started for existing player');
    console.log(
      'tutorial 16a-16g: T1->T2->Shop(isolated rocket price)->T3(rocket)->L1, skip->L1, existing player replay+abort->L1 with wallet/progress unchanged, reload without tutorial, no auto-start with progress ok',
    );
  });

  section('17', 'special', 'page', async () => {
    // 17. Special level "Nur Raketen" inside World 4 (Vulkanwelt):
    // locked before L80, unlocked via unlock-all and after L80, skips shop,
    // World 4 theme (data-world="4"), ∞ rocket badge, hidden board/turbo/joker/decay,
    // no rocket cubes, wallet.v1.items untouched, automated rocket clear win.
    const specialWallet = JSON.stringify({ coins: 200, items: { rocket: 3, turbo: 1, joker: 0 } });
    const stars79 = Object.fromEntries(Array.from({ length: 79 }, (_, i) => [i + 1, 3]));
    const stars80 = { ...stars79, 80: 3 };
    await page.evaluate(
      ({ w, s79 }) => {
        localStorage.clear();
        localStorage.setItem('color-cannons.tutorial.v1', JSON.stringify({ status: 'completed' }));
        localStorage.setItem('color-cannons.wallet.v1', w);
        localStorage.setItem('color-cannons.progress.v1', JSON.stringify({ stars: s79 }));
      },
      { w: specialWallet, s79: stars79 },
    );
    await page.goto(BASE);
    await page.waitForSelector('.world-section[data-world="4"] .special-btn[data-special="rockets-only"].locked');
    const placement = await page.evaluate(() => ({
      hasStandaloneSection: Boolean(document.querySelector('.special-section')),
      otherWorldRockets: [1, 2, 3].reduce(
        (n, w) => n + document.querySelectorAll(`.world-section[data-world="${w}"] .special-btn[data-special="rockets-only"]`).length,
        0,
      ),
    }));
    if (placement.hasStandaloneSection || placement.otherWorldRockets !== 0) {
      throw new Error(`rockets-only card must live only in world 4: ${JSON.stringify(placement)}`);
    }
    await page.click('.world-section[data-world="4"] .special-btn[data-special="rockets-only"]', { force: true });
    if ((await page.getAttribute('#app', 'data-screen')) !== 'list') {
      throw new Error('locked special level should not open before Level 80');
    }

    // Verify unlock-all opens it even before Level 80.
    await page.evaluate(() => localStorage.setItem('color-cannons.unlock-all.v1', '1'));
    await page.reload();
    await page.waitForSelector('.world-section[data-world="4"] .special-btn[data-special="rockets-only"]:not(.locked)');

    // Verify clearing Level 80 unlocks it without unlock-all.
    await page.evaluate((s80) => {
      localStorage.removeItem('color-cannons.unlock-all.v1');
      localStorage.setItem('color-cannons.progress.v1', JSON.stringify({ stars: s80 }));
    }, stars80);
    await page.reload();
    await page.waitForSelector('.world-section[data-world="4"] .special-btn[data-special="rockets-only"]:not(.locked)');
    await page.evaluate(() => {
      document.querySelector('.world-section[data-world="4"]')?.scrollIntoView({ behavior: 'instant', block: 'start' });
    });
    await page.waitForTimeout(150);
    await capture(page, { path: `${OUT}/17a-special-list.png` });

    // Clicking unlocked special level skips shop even with 200 coins and applies World 4 theme.
    await page.click('.world-section[data-world="4"] .special-btn[data-special="rockets-only"]');
    await page.waitForSelector('#app[data-screen="game"][data-level="201"][data-mode="rockets-only"][data-world="4"]');
    await page.waitForTimeout(250);
    const specialUi = await page.evaluate(() => ({
      boardHidden: document.querySelector('.board')?.hidden ?? false,
      turboHidden: document.querySelector('.item-slot[data-item="turbo"]')?.hidden ?? false,
      jokerHidden: document.querySelector('.item-slot[data-item="joker"]')?.hidden ?? false,
      decayHidden: document.querySelector('.item-slot[data-item="decay"]')?.hidden ?? false,
      rocketEmpty: document.querySelector('.item-slot[data-item="rocket"]')?.classList.contains('empty') ?? true,
      rocketCount: document.querySelector('.item-slot[data-item="rocket"] .item-count')?.textContent ?? '',
    }));
    if (
      !specialUi.boardHidden ||
      !specialUi.turboHidden ||
      !specialUi.jokerHidden ||
      !specialUi.decayHidden ||
      specialUi.rocketEmpty ||
      specialUi.rocketCount !== '∞'
    ) {
      throw new Error(`unexpected rockets-only UI state: ${JSON.stringify(specialUi)}`);
    }
    await capture(page, { path: `${OUT}/17b-special-start.png` });

    // Launch two infinite rockets onto pickable cubes -> explosions occur, found=0, wallet untouched.
    const spRocketSlot = await (await page.$('.item-slot[data-item="rocket"]')).boundingBox();
    for (let shot = 1; shot <= 2; shot++) {
      const spTarget = await page.evaluate(() => window.__pickableCubeScreen?.());
      if (!spRocketSlot || !spTarget) throw new Error(`missing rocket slot or pickable cube in rockets-only shot ${shot}`);
      await page.mouse.move(spRocketSlot.x + spRocketSlot.width / 2, spRocketSlot.y + spRocketSlot.height / 2);
      await page.mouse.down();
      await page.mouse.move(spTarget.x, spTarget.y + 48, { steps: 8 });
      await page.waitForFunction(() => /^\d+,\d+,\d+$/.test(document.getElementById('app').dataset.aim ?? ''), null, { timeout: 10000 });
      await page.mouse.up();
      await page.waitForFunction((n) => Number(document.getElementById('app').dataset.explosions ?? 0) >= n, shot, { timeout: 10000 });
      await page.waitForTimeout(300);
    }
    const postSpecial = await page.evaluate(() => ({
      rocketsUsed: Number(document.getElementById('app').dataset.rocketsUsed ?? 0),
      found: Number(document.getElementById('app').dataset.found ?? -1),
      count: document.querySelector('.item-slot[data-item="rocket"] .item-count')?.textContent ?? '',
      wallet: localStorage.getItem('color-cannons.wallet.v1'),
    }));
    if (postSpecial.rocketsUsed < 2 || postSpecial.found !== 0 || postSpecial.count !== '∞' || postSpecial.wallet !== specialWallet) {
      throw new Error(`unexpected state after rockets-only launches: ${JSON.stringify(postSpecial)}`);
    }
    await capture(page, { path: `${OUT}/17c-special-rocket-boom.png` });

    // 360px layout check in rockets-only mode.
    await page.setViewportSize({ width: 360, height: 780 });
    await page.waitForTimeout(150);
    const spHud360 = await page.evaluate(() => {
      const hud = document.querySelector('.hud').getBoundingClientRect();
      const bar = document.querySelector('.item-bar').getBoundingClientRect();
      const left = document.querySelector('.hud .hud-left');
      const stars = document.querySelector('.hud .hud-stars');
      return {
        overlap: hud.bottom > bar.top,
        leftText: left?.textContent?.trim() ?? '',
        leftClipped: left ? left.scrollWidth > left.clientWidth + 1 : true,
        starsClipped: stars ? stars.scrollWidth > stars.clientWidth + 1 : true,
      };
    });
    if (spHud360.overlap || spHud360.leftClipped || spHud360.starsClipped) {
      throw new Error(`rockets-only 360px HUD check failed: ${JSON.stringify(spHud360)}`);
    }
    await capture(page, { path: `${OUT}/17d-special-360.png` });
    await page.setViewportSize(phone.viewport);

    // Automated rocket clear to victory at speed=8 -> win overlay, progress.v1[201] saved, wallet items untouched.
    await page.goto(`${BASE}?special=rockets-only&speed=8`);
    await page.waitForSelector('#app[data-screen="game"][data-level="201"][data-mode="rockets-only"][data-world="4"]');
    await page.waitForTimeout(150);
    const fastSlot = await (await page.$('.item-slot[data-item="rocket"]')).boundingBox();
    let aimMisses = 0;
    const MAX_AIM_MISSES = 5;
    for (let shot = 1; shot <= 50; shot++) {
      if ((await page.getAttribute('#app', 'data-status')) === 'won') break;
      const target = await page.evaluate(() => window.__pickableCubeScreen?.());
      if (!fastSlot || !target) {
        await page.waitForTimeout(80);
        continue;
      }
      const prevExplosions = Number((await page.getAttribute('#app', 'data-explosions')) ?? 0);
      await page.mouse.move(fastSlot.x + fastSlot.width / 2, fastSlot.y + fastSlot.height / 2);
      await page.mouse.down();
      await page.mouse.move(target.x, target.y + 48, { steps: 4 });
      const aim = await page.getAttribute('#app', 'data-aim');
      await page.mouse.up();
      if (!/^\d+,\d+,\d+$/.test(aim ?? '')) {
        aimMisses++;
        if (aimMisses > MAX_AIM_MISSES) {
          throw new Error(`rockets-only speed=8: ${aimMisses} failed aim throws (limit ${MAX_AIM_MISSES}) at shot ${shot}`);
        }
        await page.waitForTimeout(50);
        continue;
      }
      await page.waitForFunction(
        (n) =>
          document.getElementById('app').dataset.status === 'won' || Number(document.getElementById('app').dataset.explosions ?? 0) > n,
        prevExplosions,
        { timeout: 15000 },
      );
      await page.waitForTimeout(50);
    }
    await page.waitForSelector('#app[data-status="won"] .win-card', { timeout: 10000 });
    const winState = await page.evaluate(() => {
      const progress = JSON.parse(localStorage.getItem('color-cannons.progress.v1') ?? '{}');
      const wallet = JSON.parse(localStorage.getItem('color-cannons.wallet.v1') ?? '{}');
      return {
        stars201: progress.stars?.[201],
        items: wallet.items,
        coins: wallet.coins,
      };
    });
    if (!winState.stars201 || winState.stars201 < 1 || winState.items?.rocket !== 3 || winState.items?.turbo !== 1) {
      throw new Error(`unexpected rockets-only win state: ${JSON.stringify(winState)}`);
    }
    await capture(page, { path: `${OUT}/17e-special-win.png` });

    // Returning to Level 1 restores board, turbo/joker, and original wallet rocket count (3).
    await page.goto(`${BASE}?level=1`);
    await page.waitForSelector('#app[data-screen="game"][data-level="1"][data-mode="normal"]');
    await page.waitForFunction(
      () =>
        !document.querySelector('.board')?.hidden &&
        document.querySelector('.item-slot[data-item="rocket"] .item-count')?.textContent === '3',
    );
    console.log(
      `special 17a-17e: in world 4, locked before L80, unlock-all + L80 open, data-world=4, skips shop, ∞ rocket, 2 explosions, 360px clean, automated win (stars201=${winState.stars201}), wallet items untouched, normal level restored ok`,
    );
  });

  section('18', 'shop-world2', 'page', async () => {
    // 18a. First shop visit after world 2 opened: one unlock card per new item (turbo, recolor; rocket and joker are
    // already seen), then the shop lists four items by price. The cards are saved in seen.v1 and never come back.
    const lvl = PROOF_LEVELS.shopLevels[1];
    if (PROOF_LEVELS.worldStarts[1] > lvl) throw new Error('shop level outside world 2');
    await seedStorage(page, { wallet: { coins: 5000, items: {} }, progress: clearedBefore(lvl) });
    await page.evaluate(() => localStorage.setItem('color-cannons.seen.v1', JSON.stringify(['item:rocket', 'item:joker'])));
    await page.reload();
    await page.waitForSelector('.level-btn');
    await page.click(`.level-btn[data-level="${lvl}"]`);
    await page.waitForSelector('#app[data-screen="shop"]', { timeout: 5000 }).catch(async (e) => {
      throw new Error(
        `shop did not open for level ${lvl}: ${JSON.stringify(await page.evaluate(() => ({ ...document.getElementById('app').dataset })))} ${e.message}`,
      );
    });
    await page.waitForSelector('.mech-intro .mech-card[data-mechanic="item:turbo"]');
    if (!(await page.textContent('.mech-intro .mech-text')).includes(String(PRICES.turbo)))
      throw new Error('unlock card shows no turbo price');
    await capture(page, { path: `${OUT}/18a-shop-w2-card.png` });
    await page.click('.mech-ok');
    await page.waitForSelector('.mech-intro .mech-card[data-mechanic="item:recolor"]');
    await page.click('.mech-ok');
    await page.waitForSelector('.mech-intro', { state: 'detached' });
    const cards = await page.$$eval('.shop-item', (els) => els.map((e) => e.dataset.item));
    if (cards.join(',') !== 'turbo,rocket,joker,recolor') throw new Error(`world 2 shop cards: ${cards}`);
    const prices = await page.$$eval('.shop-buy', (els) => els.map((e) => e.querySelector('.shop-buy-price').textContent));
    if (prices.join(',') !== [PRICES.turbo, PRICES.rocket, PRICES.joker, PRICES.recolor].join(','))
      throw new Error(`world 2 prices: ${prices}`);
    await capture(page, { path: `${OUT}/18b-shop-w2.png` });
    const seen = await page.evaluate(() => JSON.parse(localStorage.getItem('color-cannons.seen.v1')));
    if (!seen.includes('item:turbo') || !seen.includes('item:recolor')) throw new Error(`seen list: ${seen}`);
    await page.reload();
    await page.waitForSelector('.level-btn');
    await page.click(`.level-btn[data-level="${lvl}"]`);
    await page.waitForSelector('#app[data-screen="shop"]');
    if (await page.$('.mech-intro')) throw new Error('unlock card shown a second time');
    console.log(`shop 18a: world 2 shop (level ${lvl}) with unlock cards turbo+recolor, prices ${prices}, cards gone after reload`);
  });

  section('57', 'shop-world3', 'page', async () => {
    // 57. Shop world 3: the Farb-Beben unlock card and shop card show up, price PRICES.quake (2000).
    // Own context: seen.v1, wallet and progress must not leak into later sections.
    const ctx = await newContext(phone);
    await seedSeenAll(ctx);
    const page = watch(await ctx.newPage());
    try {
      const lvl = PROOF_LEVELS.shopLevels[2];
      if (PROOF_LEVELS.worldStarts[2] > lvl) throw new Error('shop level outside world 3');
      await seedStorage(page, { wallet: { coins: 5000, items: {} }, progress: clearedBefore(lvl) });
      await page.evaluate(() =>
        localStorage.setItem('color-cannons.seen.v1', JSON.stringify(['item:rocket', 'item:joker', 'item:turbo', 'item:recolor'])),
      );
      await page.reload();
      await page.waitForSelector('.level-btn');
      await page.click(`.level-btn[data-level="${lvl}"]`);
      await page.waitForSelector('#app[data-screen="shop"]', { timeout: 5000 });
      await page.waitForSelector('.mech-intro .mech-card[data-mechanic="item:quake"]');
      if (!(await page.textContent('.mech-intro .mech-text')).includes(String(PRICES.quake)))
        throw new Error('unlock card shows no quake price');
      await page.click('.mech-ok');
      await page.waitForSelector('.mech-intro', { state: 'detached' });
      const quake = page.locator('.shop-item[data-item="quake"]');
      if ((await quake.count()) !== 1) throw new Error('shop world 3: no Farb-Beben card');
      await quake.scrollIntoViewIfNeeded();
      const price = await quake.locator('.shop-buy-price').textContent();
      if (price !== '2000' || PRICES.quake !== 2000)
        throw new Error(`shop world 3: quake price ${price} (PRICES ${PRICES.quake}), expected 2000`);
      await capture(page, { path: `${OUT}/57-shop-w3-quake.png` });
      console.log(`shop 57: world 3 shop (level ${lvl}) shows Farb-Beben card, price ${price}`);
    } finally {
      await ctx.close();
    }
  });

  section('54', 'recolor', 'game', async () => {
    // 54. Umfärber: tap item, tap a waiting cannon, pick a new color: the cannon keeps its shots and changes color.
    await load(`?level=${PROOF_LEVELS.fun}&items=recolor:1`);
    await gp.click('.item-slot[data-item="recolor"]');
    if ((await ds('pick')) !== 'recolor:cannon') throw new Error(`pick state ${await ds('pick')}`);
    await shot({ path: `${OUT}/54a-recolor-cannon.png` });
    const before = await gp.evaluate(() => {
      const c = document.querySelector('.row-front .cell[data-col="0"] .cannon');
      return { color: c.dataset.color, shots: c.querySelector('.shots').textContent };
    });
    await gp.click('.row-front .cell[data-col="0"]');
    if ((await ds('pick')) !== 'recolor:color') throw new Error(`pick state after cannon tap ${await ds('pick')}`);
    if ((await ds('paused')) !== 'true') throw new Error('game not paused during the color choice');
    const choices = await gp.$$eval('.pick-dialog .pick-color', (els) => els.map((e) => e.dataset.color));
    if (choices.length === 0 || choices.includes(before.color)) throw new Error(`color choices ${choices} vs own ${before.color}`);
    await shot({ path: `${OUT}/54b-recolor-pick.png` });
    // 360 px: the dialog stays inside the screen and the swatches do not overlap.
    await gp.setViewportSize({ width: 360, height: 780 });
    await run(50);
    const fit = await gp.evaluate(() => {
      const card = document.querySelector('.pick-card').getBoundingClientRect();
      const rects = [...document.querySelectorAll('.pick-color')].map((e) => e.getBoundingClientRect());
      const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const overlap = rects.some((a, i) => rects.some((b, j) => i < j && hit(a, b)));
      return { inside: card.left >= 0 && card.right <= innerWidth && card.top >= 0 && card.bottom <= innerHeight, overlap };
    });
    if (!fit.inside || fit.overlap) throw new Error(`color choice at 360 px: ${JSON.stringify(fit)}`);
    await shot({ path: `${OUT}/54c-recolor-pick-360.png` });
    await gp.setViewportSize(phone.viewport);
    await run(50);
    await gp.click(`.pick-dialog .pick-color[data-color="${choices[0]}"]`);
    await run(100);
    const after = await gp.evaluate(() => {
      const c = document.querySelector('.row-front .cell[data-col="0"] .cannon');
      const a = document.getElementById('app').dataset;
      return {
        color: c.dataset.color,
        shots: c.querySelector('.shots').textContent,
        items: a.items,
        recolors: a.recolors,
        pick: a.pick,
        paused: a.paused,
      };
    });
    if (after.color !== choices[0] || after.shots !== before.shots)
      throw new Error(`recolor result ${JSON.stringify(after)} vs ${JSON.stringify(before)}`);
    if (!after.items.includes('recolor:0') || after.recolors !== '1' || after.pick !== '' || after.paused !== 'false') {
      throw new Error(`recolor state ${JSON.stringify(after)}`);
    }
    await shot({ path: `${OUT}/54d-recolor-done.png` });
    // Cancel path: nothing used. (No stock left, so reload with a fresh stock.)
    await load(`?level=${PROOF_LEVELS.fun}&items=recolor:1`);
    await gp.click('.item-slot[data-item="recolor"]');
    await gp.click('.row-front .cell[data-col="0"]');
    await gp.click('.pick-cancel');
    if ((await ds('pick')) !== '' || !(await ds('items')).includes('recolor:1')) throw new Error('cancel consumed the Umfärber');
    console.log(
      `recolor 54: cannon ${before.color} -> ${after.color}, ${after.shots} shots kept, item used once, cancel keeps it, 360 px clean`,
    );
  });

  section('55', 'quake', 'game', async () => {
    // 55. Farb-Beben: tap item, pick a color: that color shatters outside to inside with a shockwave, then it is gone.
    await load(`?level=${PROOF_LEVELS.fun}&items=quake:1`);
    await gp.click('.item-slot[data-item="quake"]');
    if ((await ds('pick')) !== 'quake:color') throw new Error(`pick state ${await ds('pick')}`);
    const counts = (await ds('colorCounts')).split(',').map(Number);
    const color = counts.indexOf(Math.max(...counts));
    await shot({ path: `${OUT}/55a-quake-pick.png` });
    await gp.click(`.pick-dialog .pick-color[data-color="${color}"]`);
    await until(() => Number(document.getElementById('app').dataset.quakes) === 1, 'the quake to start');
    // Mid-wave: ring visible and part of the cubes gone.
    await until(
      (c) => {
        const d = document.getElementById('app').dataset;
        return d.shockwave === '1' && Number(d.quakeCubes) > 0 && Number(d.colorCounts.split(',')[c]) > 0;
      },
      'the shockwave mid-way',
      color,
      5000,
    );
    await shot({ path: `${OUT}/55b-quake-shockwave.png` });
    await until((c) => Number(document.getElementById('app').dataset.colorCounts.split(',')[c]) === 0, 'the color to be gone', color, 8000);
    await run(600);
    const after = await gp.evaluate((c) => {
      const d = document.getElementById('app').dataset;
      return {
        left: Number(d.colorCounts.split(',')[c]),
        cannons: document.querySelectorAll(`.cannon[data-color="${c}"]`).length,
        items: d.items,
        cubes: Number(d.quakeCubes),
        shockwave: d.shockwave,
      };
    }, color);
    if (after.left !== 0 || after.cannons !== 0 || !after.items.includes('quake:0') || after.cubes < counts[color]) {
      throw new Error(`quake result ${JSON.stringify(after)} (color ${color} had ${counts[color]})`);
    }
    await shot({ path: `${OUT}/55c-quake-after.png` });
    console.log(`quake 55: color ${color} (${counts[color]} cubes) shattered, shockwave seen mid-wave, its cannons gone, item used`);
  });

  section('60', 'net', 'game', async () => {
    // 60. Fischernetz: drag from the net slot onto a cube, release: the connected cubes of that color (max 40) vanish at once.
    await load(`?level=${PROOF_LEVELS.fun}&items=net:1`);
    const NET_SLOT = '.item-slot[data-item="net"]';
    if (await gp.$(`${NET_SLOT}.empty`)) throw new Error('net slot greyed out with net:1');
    const cubesBefore = Number(await ds('cubes'));
    await pressRocket(NET_SLOT);
    const target = await findAimPoint();
    await gp.mouse.move(target.x, target.y, { steps: 8 });
    await run(50);
    await gp.waitForFunction(() => /^\d+,\d+,\d+$/.test(document.getElementById('app').dataset.aim ?? ''), null, {
      timeout: 5000,
      polling: 25,
    });
    const aimed = await ds('aim');
    if (!(await gp.$('.crosshair.on-target:not([hidden])'))) throw new Error('crosshair not shown on target');
    await shot({ path: `${OUT}/60a-net-aim.png` });
    await gp.mouse.up();
    await run(50);
    const after = await gp.evaluate(() => {
      const d = document.getElementById('app').dataset;
      return { nets: Number(d.nets), caught: Number(d.netCubes), cubes: Number(d.cubes), items: d.items };
    });
    if (after.nets !== 1 || after.caught < 2 || after.caught > PROOF_LEVELS.netMax || !after.items.includes('net:0'))
      throw new Error(`net result ${JSON.stringify(after)}`);
    if (cubesBefore - after.cubes !== after.caught)
      throw new Error(`net caught ${after.caught} but cubes went ${cubesBefore} -> ${after.cubes}`);
    await run(600);
    await shot({ path: `${OUT}/60b-net-after.png` });
    console.log(`net 60: aimed at ${aimed}, caught ${after.caught} cubes (${cubesBefore} -> ${after.cubes}), item used`);
  });

  section('61', 'shop-world5', 'page', async () => {
    // 61. Shop world 5: the Fischernetz unlock card and shop card, price PRICES.net (400). Needs world 5 in WORLDS.
    const w5 = PROOF_LEVELS.worldStarts.length >= 5;
    if (!w5) {
      console.log('shop 61: skipped, world 5 not in WORLDS yet (Fischernetz stays locked)');
      return;
    }
    const ctx = await newContext(phone);
    await seedSeenAll(ctx);
    const page = watch(await ctx.newPage());
    try {
      const lvl = PROOF_LEVELS.shopLevels[4];
      if (PROOF_LEVELS.worldStarts[4] > lvl) throw new Error('shop level outside world 5');
      await seedStorage(page, { wallet: { coins: 5000, items: {} }, progress: clearedBefore(lvl) });
      await page.evaluate(() =>
        localStorage.setItem(
          'color-cannons.seen.v1',
          JSON.stringify(['item:rocket', 'item:joker', 'item:turbo', 'item:recolor', 'item:quake']),
        ),
      );
      await page.reload();
      await page.waitForSelector('.level-btn');
      await page.click(`.level-btn[data-level="${lvl}"]`);
      await page.waitForSelector('#app[data-screen="shop"]', { timeout: 5000 });
      await page.waitForSelector('.mech-intro .mech-card[data-mechanic="item:net"]');
      const cards = await page.$$eval('.mech-intro .mech-card', (els) => els.map((e) => e.dataset.mechanic));
      if (cards.join(',') !== 'item:net') throw new Error(`world 5 unlock cards: ${cards}`);
      if (!(await page.textContent('.mech-intro .mech-text')).includes(String(PRICES.net)))
        throw new Error('unlock card shows no net price');
      await capture(page, { path: `${OUT}/61a-shop-w5-card.png` });
      await page.click('.mech-ok');
      await page.waitForSelector('.mech-intro', { state: 'detached' });
      const ids = await page.$$eval('.shop-item', (els) => els.map((e) => e.dataset.item));
      if (ids.join(',') !== 'turbo,rocket,joker,recolor,net,quake') throw new Error(`world 5 shop order: ${ids}`);
      const net = page.locator('.shop-item[data-item="net"]');
      await net.scrollIntoViewIfNeeded();
      const price = await net.locator('.shop-buy-price').textContent();
      if (price !== '400' || PRICES.net !== 400) throw new Error(`shop world 5: net price ${price} (PRICES ${PRICES.net}), expected 400`);
      await capture(page, { path: `${OUT}/61b-shop-w5.png` });
      console.log(`shop 61: world 5 shop (level ${lvl}) with Fischernetz card, price ${price}, order ${ids}`);
    } finally {
      await ctx.close();
    }
  });

  section('19', 'pvp', 'page', async () => {
    // 19. Issue #19: Online PvP two-browser proof via ?pvpTransport=broadcast.
    const pvpWallet = JSON.stringify({ coins: 175, items: { rocket: 2, turbo: 1, joker: 0 } });
    const pvpProgress = JSON.stringify({ stars: { 1: 3, 2: 2, 3: 3 } });
    await page.evaluate(
      ([w, p]) => {
        localStorage.clear();
        localStorage.setItem('color-cannons.tutorial.v1', JSON.stringify({ status: 'completed' }));
        localStorage.setItem('color-cannons.wallet.v1', w);
        localStorage.setItem('color-cannons.progress.v1', p);
      },
      [pvpWallet, pvpProgress],
    );
    await page.goto(`${BASE}?pvpTransport=broadcast&autoplay=1&speed=8`);
    await page.waitForSelector('.pvp-entry-btn[data-pvp-entry="1"]');
    await page.click('.pvp-entry-btn[data-pvp-entry="1"]');
    await page.waitForSelector('#app[data-screen="pvp"][data-pvp-view="entry"]');

    // 19a: Connection tips collapsed by default, readable when expanded at 360px.
    await page.setViewportSize({ width: 360, height: 780 });
    await page.waitForTimeout(100);
    const tipsClosed = await page.evaluate(() => document.querySelector('details.pvp-tips')?.open ?? true);
    if (tipsClosed) throw new Error('expected connection tips to be collapsed by default');
    await page.click('details.pvp-tips summary');
    const tipsCheck = await page.evaluate(() => {
      const d = document.querySelector('details.pvp-tips');
      const pvp = document.querySelector('.pvp');
      return {
        open: Boolean(d?.open),
        overflow: (pvp?.scrollWidth ?? 0) > (pvp?.clientWidth ?? 0) + 1,
      };
    });
    if (!tipsCheck.open || tipsCheck.overflow) {
      throw new Error(`unexpected connection tips state at 360px: ${JSON.stringify(tipsCheck)}`);
    }
    await capture(page, { path: `${OUT}/19a-pvp-entry-tips-360.png` });
    await page.setViewportSize(phone.viewport);

    // 19b: Host opens room -> Guest joins in second page -> Host picks Level 1 (auto-ready).
    await page.click('[data-pvp-create="1"]');
    await page.waitForSelector('.pvp-room-code');
    const roomCode = (await page.textContent('.pvp-room-code'))?.trim() ?? '';
    if (roomCode.length !== 6) throw new Error(`expected 6-char room code, got "${roomCode}"`);

    const guestPage = watch(await context.newPage());
    try {
      await guestPage.goto(`${BASE}?pvpTransport=broadcast&autoplay=1&speed=2`);
      await guestPage.waitForSelector('.pvp-entry-btn[data-pvp-entry="1"]');
      await guestPage.click('.pvp-entry-btn[data-pvp-entry="1"]');
      await guestPage.waitForSelector('.pvp-code-input');
      await guestPage.fill('.pvp-code-input', roomCode);
      await guestPage.click('[data-pvp-join="1"]');

      await page.waitForSelector('#app[data-screen="pvp"][data-pvp-phase="lobby"]', { timeout: 10000 });
      await guestPage.waitForSelector('#app[data-screen="pvp"][data-pvp-phase="lobby"]', { timeout: 10000 });

      // Host proposes Level 1 -> automatically ready; Guest sees Host ready.
      await page.click('.pvp-level-btn[data-pvp-level="1"]');
      await page.waitForSelector('[data-pvp-local-ready="true"]');
      await guestPage.waitForSelector('[data-pvp-remote-ready="true"]');
      await capture(guestPage, { path: `${OUT}/19b-pvp-lobby.png` });

      // 19c: Guest confirms Ready -> both enter 3-2-1 countdown.
      await guestPage.click('[data-pvp-ready="1"]');
      await page.waitForSelector('#app[data-screen="game"][data-pvp-phase="countdown"]', { timeout: 10000 });
      await guestPage.waitForSelector('#app[data-screen="game"][data-pvp-phase="countdown"]', { timeout: 10000 });
      await guestPage.waitForSelector('.pvp-countdown:not([hidden])');
      await capture(guestPage, { path: `${OUT}/19c-pvp-countdown.png` });

      // 19d: Match starts -> Host bot clears cubes -> Guest HUD shows opponent progress cleanly at 360px.
      await page.waitForSelector('#app[data-screen="game"][data-pvp-phase="playing"]', { timeout: 10000 });
      await guestPage.waitForSelector('#app[data-screen="game"][data-pvp-phase="playing"]', { timeout: 10000 });
      await guestPage.waitForFunction(
        () => {
          const opp = document.getElementById('app')?.dataset.pvpOpponent ?? '';
          const [c, t] = opp.split('/').map(Number);
          return Number.isFinite(c) && Number.isFinite(t) && t > 0 && c > 0;
        },
        null,
        { timeout: 90000 },
      );
      await guestPage.setViewportSize({ width: 360, height: 780 });
      await guestPage.waitForTimeout(150);
      const pvpHudCheck = await guestPage.evaluate(() => {
        const hud = document.querySelector('.hud').getBoundingClientRect();
        const pvpHud = document.querySelector('.pvp-hud').getBoundingClientRect();
        const bar = document.querySelector('.item-bar').getBoundingClientRect();
        const board = document.querySelector('.board').getBoundingClientRect();
        const localTrack = document.querySelector('[data-pvp-track="local"]').getBoundingClientRect();
        const oppTrack = document.querySelector('[data-pvp-track="opponent"]').getBoundingClientRect();
        const localCount = document.querySelector('[data-pvp-count="local"]')?.textContent ?? '';
        const oppCount = document.querySelector('[data-pvp-count="opponent"]')?.textContent ?? '';
        const delta = document.querySelector('.pvp-hud-delta')?.getAttribute('data-pvp-delta') ?? '';
        const [c, t] = (document.getElementById('app')?.dataset.pvpOpponent ?? '').split('/').map(Number);
        const oppFill = document.querySelector('[data-pvp-bar="opponent"]');
        const expectedPct = Math.round((c / t) * 1000) / 10;
        return {
          localCount,
          oppCount,
          delta,
          overlapHud: hud.bottom > pvpHud.top + 1,
          overlapBar: pvpHud.bottom > bar.top + 1,
          overlapBoard: pvpHud.bottom > board.top + 1,
          sameWidth: Math.abs(localTrack.width - oppTrack.width) <= 0.5 && Math.abs(localTrack.left - oppTrack.left) <= 0.5,
          fillWidth: oppFill?.style.width ?? '',
          fillOk: Boolean(oppFill) && Math.abs(parseFloat(oppFill.style.width) - expectedPct) <= 0.15,
        };
      });
      if (
        !/^\d+\/\d+$/.test(pvpHudCheck.localCount) ||
        !/^\d+\/\d+$/.test(pvpHudCheck.oppCount) ||
        !/^[+-]?\d+$/.test(pvpHudCheck.delta) ||
        pvpHudCheck.overlapHud ||
        pvpHudCheck.overlapBar ||
        pvpHudCheck.overlapBoard ||
        !pvpHudCheck.sameWidth ||
        !pvpHudCheck.fillOk
      ) {
        throw new Error(`unexpected PvP HUD at 360px: ${JSON.stringify(pvpHudCheck)}`);
      }
      await capture(guestPage, { path: `${OUT}/19d-pvp-playing-360.png`, animations: 'disabled' });
      await guestPage.setViewportSize(phone.viewport);

      // 19e/19f: Host wins -> Host shows Gewonnen!, Guest shows Verloren, both show identical numbers, storage untouched.
      await page.waitForSelector('.pvp-result-card[data-pvp-outcome="win"]', { timeout: 60000 });
      await guestPage.waitForSelector('.pvp-result-card[data-pvp-outcome="loss"]', { timeout: 60000 });
      // Wait briefly for loser's final cube count sync to settle on winner's card
      await page.waitForTimeout(150);

      const readResult = (p) =>
        p.evaluate(() => {
          const card = document.querySelector('.pvp-result-card');
          return {
            outcome: card?.dataset.pvpOutcome ?? '',
            winnerElapsedMs: card?.dataset.winnerElapsedMs ?? '',
            localCubes: card?.dataset.localCubes ?? '',
            opponentCubes: card?.dataset.opponentCubes ?? '',
            timeText: card?.querySelector('.pvp-result-time')?.textContent ?? '',
            hudOpponent: document.getElementById('app')?.dataset.pvpOpponent ?? '',
          };
        });
      const hostRes = await readResult(page);
      const guestRes = await readResult(guestPage);
      const hostTimeVal = hostRes.timeText.split(':').slice(1).join(':').trim();
      const guestTimeVal = guestRes.timeText.split(':').slice(1).join(':').trim();
      const [loserCleared] = guestRes.localCubes.split('/').map(Number);
      if (
        hostRes.winnerElapsedMs !== guestRes.winnerElapsedMs ||
        !hostRes.winnerElapsedMs ||
        hostTimeVal !== guestTimeVal ||
        hostRes.localCubes !== guestRes.opponentCubes ||
        hostRes.opponentCubes !== guestRes.localCubes ||
        guestRes.hudOpponent !== hostRes.localCubes ||
        !(loserCleared > 0)
      ) {
        throw new Error(`PvP result mismatch (#54): host=${JSON.stringify(hostRes)} guest=${JSON.stringify(guestRes)}`);
      }
      await capture(page, { path: `${OUT}/19e-pvp-result-win.png` });
      await capture(guestPage, { path: `${OUT}/19f-pvp-result-loss.png` });

      // 19g: Issue #55: "Nochmal" keeps connection, moves both to lobby ("Gegner möchte nochmal" on guest), starts round 2 without code.
      await page.waitForSelector('[data-pvp-rematch="1"]');
      await page.click('[data-pvp-rematch="1"]');
      await page.waitForSelector('#app[data-screen="pvp"][data-pvp-phase="lobby"]', { timeout: 10000 });
      await guestPage.waitForSelector('#app[data-screen="pvp"][data-pvp-phase="lobby"]', { timeout: 10000 });
      await guestPage.waitForSelector('[data-pvp-rematch-hint="1"]', { timeout: 5000 });
      const rematchCheck = await guestPage.evaluate(
        (expectedCode) => ({
          hint: document.querySelector('[data-pvp-rematch-hint="1"]')?.textContent ?? '',
          code: document.querySelector('.pvp-code-pill')?.dataset.roomCode ?? '',
          sameCode: document.querySelector('.pvp-code-pill')?.dataset.roomCode === expectedCode,
        }),
        roomCode,
      );
      if (rematchCheck.hint !== 'Gegner möchte nochmal' || !rematchCheck.sameCode) {
        throw new Error(`unexpected PvP rematch lobby state (#55): ${JSON.stringify(rematchCheck)}`);
      }
      await capture(guestPage, { path: `${OUT}/19g-pvp-rematch-lobby.png` });

      // Start second round directly from lobby without re-entering room code
      await guestPage.click('.pvp-level-btn[data-pvp-level="2"]');
      await page.waitForSelector('[data-pvp-remote-ready="true"]', { timeout: 5000 });
      await page.click('[data-pvp-ready="1"]');
      await page.waitForSelector('#app[data-screen="game"][data-pvp-phase="playing"][data-level="2"]', { timeout: 15000 });
      await guestPage.waitForSelector('#app[data-screen="game"][data-pvp-phase="playing"][data-level="2"]', { timeout: 15000 });

      const postPvpStorage = await page.evaluate(() => ({
        wallet: localStorage.getItem('color-cannons.wallet.v1'),
        progress: localStorage.getItem('color-cannons.progress.v1'),
      }));
      if (postPvpStorage.wallet !== pvpWallet || postPvpStorage.progress !== pvpProgress) {
        throw new Error(`PvP modified persisted storage: ${JSON.stringify(postPvpStorage)}`);
      }
      console.log(
        `pvp 19a-19g: tips@360px, room ${roomCode}, auto-ready lobby, countdown, live two-bar HUD (Du ${pvpHudCheck.localCount}, Gegner ${pvpHudCheck.oppCount}, delta ${pvpHudCheck.delta}), synced win/loss (${hostTimeVal}, host ${hostRes.localCubes}, guest ${guestRes.localCubes}), rematch->L2 ok, storage untouched ok`,
      );
    } finally {
      await guestPage.close();
    }
  });

  section('20', 'worlds', 'page', async () => {
    // 20. Level list worlds, jump pills (.world-nav, --world-nav-h) for all WORLDS, and auto-scroll for returning players.
    await page.setViewportSize(phone.viewport);
    await resetStorageTutorialSeen(page);
    await page.waitForSelector('.world-nav .world-pill');
    const navCheck = await page.evaluate((expectedWorlds) => {
      const list = document.querySelector('.screen.list');
      const nav = document.querySelector('.world-nav');
      const pills = document.querySelectorAll('.world-nav .world-pill');
      const navH = nav ? Math.round(nav.getBoundingClientRect().height) : 0;
      const cssVar = list ? Number.parseFloat(getComputedStyle(list).getPropertyValue('--world-nav-h')) : Number.NaN;
      return {
        pillCount: pills.length,
        expectedWorlds,
        navH,
        cssVar,
      };
    }, PROOF_LEVELS.worldStarts.length);
    if (
      navCheck.pillCount !== navCheck.expectedWorlds ||
      navCheck.navH <= 0 ||
      !Number.isFinite(navCheck.cssVar) ||
      Math.abs(navCheck.cssVar - navCheck.navH) > 2
    ) {
      throw new Error(`world-nav check failed: ${JSON.stringify(navCheck)}`);
    }

    const verifyWorldJump = async (worldId, screenshotPath) => {
      await page.click(`.world-pill[data-world="${worldId}"]`);
      await page.waitForFunction(
        (w) => {
          const section = document.querySelector(`.world-section[data-world="${w}"]`);
          const nav = document.querySelector('.world-nav');
          const rect = section?.getBoundingClientRect();
          const navBottom = nav?.getBoundingClientRect().bottom ?? 0;
          return Boolean(rect && rect.top < window.innerHeight && rect.bottom > navBottom);
        },
        worldId,
        { timeout: 5000 },
      );
      await page.waitForTimeout(250);
      const jump = await page.evaluate((w) => {
        const pill = document.querySelector(`.world-pill[data-world="${w}"]`);
        const section = document.querySelector(`.world-section[data-world="${w}"]`);
        const nav = document.querySelector('.world-nav');
        const rect = section?.getBoundingClientRect();
        const navBottom = nav?.getBoundingClientRect().bottom ?? 0;
        return {
          active: pill?.classList.contains('active') ?? false,
          ariaCurrent: pill?.getAttribute('aria-current'),
          inView: Boolean(rect && rect.top < window.innerHeight && rect.bottom > navBottom),
        };
      }, worldId);
      if (!jump.active || jump.ariaCurrent !== 'true' || !jump.inView) {
        throw new Error(`world pill jump (W${worldId}) failed: ${JSON.stringify(jump)}`);
      }
      await capture(page, { path: screenshotPath });
    };

    await verifyWorldJump(2, `${OUT}/20a-worlds-jump.png`);

    // Jump to last world and verify section is visible below .world-nav.
    const lastWorld = PROOF_LEVELS.worldStarts.length;
    await verifyWorldJump(lastWorld, `${OUT}/20c-worlds-jump-w${lastWorld}.png`);

    // 20b: Returning player with L1..26 cleared auto-scrolls to L27 in Welt 2.
    await page.evaluate(() => {
      const stars = Object.fromEntries(Array.from({ length: 26 }, (_, i) => [i + 1, 3]));
      localStorage.setItem('color-cannons.progress.v1', JSON.stringify({ stars }));
    });
    await page.reload();
    await page.waitForSelector('.level-btn[data-level="27"].current');
    await page.waitForTimeout(200);
    const autoScrollCheck = await page.evaluate(() => {
      const list = document.querySelector('.screen.list');
      const btn = document.querySelector('.level-btn[data-level="27"]');
      const pill = document.querySelector('.world-pill[data-world="2"]');
      const rect = btn?.getBoundingClientRect();
      return {
        target: list?.getAttribute('data-auto-scroll-target'),
        pillActive: pill?.classList.contains('active') ?? false,
        inView: Boolean(rect && rect.top >= 0 && rect.bottom <= window.innerHeight),
      };
    });
    if (autoScrollCheck.target !== '27' || !autoScrollCheck.pillActive || !autoScrollCheck.inView) {
      throw new Error(`world auto-scroll failed: ${JSON.stringify(autoScrollCheck)}`);
    }
    await capture(page, { path: `${OUT}/20b-worlds-autoscroll.png` });
    console.log(
      `worlds 20a-20c: ${navCheck.pillCount} pills (--world-nav-h=${navCheck.cssVar}px, nav=${navCheck.navH}px) + jump W2/W${lastWorld} + auto-scroll L27 ok`,
    );
  });

  section('21', 'bonus', 'page', async () => {
    // 21. Issue #37 (PR 2): Bonus mode (hidden ?bonusdemo=1): coin cube markers, <10s urgent HUD timer,
    // completion card with coins credited only on win, and wallet.v1.items untouched by run-local rockets.
    await page.setViewportSize(phone.viewport);
    await resetStorageTutorialSeen(page);
    await page.evaluate(() => {
      localStorage.setItem('color-cannons.wallet.v1', JSON.stringify({ coins: 50, items: { rocket: 1 } }));
    });

    // 21a: Intact bonus construct showing golden coin cube markers & bonus HUD at 1:00.
    await page.goto(`${BASE}?bonusdemo=1`);
    await page.waitForSelector('#app[data-screen="game"][data-mode="bonus"]');
    await page.waitForFunction(() => Number(document.getElementById('app')?.dataset.coinCubes) > 0);
    await page.waitForTimeout(250);
    const startCheck = await page.evaluate(() => {
      const hud = document.querySelector('.hud').getBoundingClientRect();
      const bhud = document.querySelector('.bonus-hud').getBoundingClientRect();
      const bar = document.querySelector('.item-bar').getBoundingClientRect();
      const timer = document.querySelector('.bonus-timer');
      return {
        timerText: timer?.textContent?.trim() ?? '',
        urgent: timer?.classList.contains('urgent') ?? false,
        coinCubes: Number(document.getElementById('app')?.dataset.coinCubes ?? 0),
        overlapHud: hud.bottom > bhud.top + 1,
        overlapBar: bhud.bottom > bar.top + 1,
      };
    });
    if (
      (startCheck.timerText !== '1:00' && startCheck.timerText !== '0:59') ||
      startCheck.urgent ||
      startCheck.coinCubes <= 0 ||
      startCheck.overlapHud ||
      startCheck.overlapBar
    ) {
      throw new Error(`unexpected bonus start HUD: ${JSON.stringify(startCheck)}`);
    }
    await capture(page, { path: `${OUT}/21a-bonus-markers.png` });

    // 21b: Autoplay at 8x until timer drops under 10 s (urgent red pill), wallet still untouched before win.
    await page.goto(`${BASE}?bonusdemo=1&autoplay=1&speed=8`);
    await page.waitForSelector('#app[data-screen="game"][data-mode="bonus"]');
    await page.waitForFunction(
      () => {
        const ds = document.getElementById('app')?.dataset;
        const t = Number(ds?.bonusTime);
        return t > 0 && t <= 9 && Number(ds?.bonusCoins) > 0;
      },
      { timeout: 60000 },
    );
    const lowCheck = await page.evaluate(() => {
      const timer = document.querySelector('.bonus-timer');
      return {
        timerText: timer?.textContent?.trim() ?? '',
        urgent: timer?.classList.contains('urgent') ?? false,
        bonusCoins: Number(document.getElementById('app')?.dataset.bonusCoins ?? 0),
        wallet: JSON.parse(localStorage.getItem('color-cannons.wallet.v1') ?? '{}'),
      };
    });
    if (!/^0:0[1-9]$/.test(lowCheck.timerText) || !lowCheck.urgent || lowCheck.bonusCoins <= 0) {
      throw new Error(`unexpected bonus low-timer state: ${JSON.stringify(lowCheck)}`);
    }
    if (lowCheck.wallet.coins !== 50 || lowCheck.wallet.items?.rocket !== 1) {
      throw new Error(`wallet modified before bonus completion: ${JSON.stringify(lowCheck.wallet)}`);
    }
    await capture(page, { path: `${OUT}/21b-bonus-timer-low.png`, animations: 'disabled' });

    // 21c: Wait for timer completion -> win card with coins credited, wallet.v1.items still untouched.
    await page.waitForSelector('#app[data-status="won"]', { timeout: 60000 });
    await page.waitForSelector('.overlay:not([hidden]) .win-card');
    await page.waitForTimeout(350);
    const winCheck = await page.evaluate(() => {
      const coinsEl = document.querySelector('.win-coins');
      const summary = document.querySelector('.win-bonus-summary')?.textContent?.trim() ?? '';
      return {
        reward: Number(coinsEl?.getAttribute('data-reward') ?? 0),
        firstClear: coinsEl?.getAttribute('data-first-clear'),
        coinsText: coinsEl?.textContent?.trim() ?? '',
        summary,
        wallet: JSON.parse(localStorage.getItem('color-cannons.wallet.v1') ?? '{}'),
      };
    });
    if (winCheck.reward <= 0 || winCheck.firstClear !== 'true' || !winCheck.summary.includes('Münzwürfel')) {
      throw new Error(`unexpected bonus win card: ${JSON.stringify(winCheck)}`);
    }
    if (winCheck.wallet.coins !== 50 + winCheck.reward || winCheck.wallet.items?.rocket !== 1) {
      throw new Error(`unexpected wallet after bonus completion: ${JSON.stringify(winCheck.wallet)}`);
    }
    await capture(page, { path: `${OUT}/21c-bonus-win.png` });
    console.log(
      `bonus 21a-21c: coin markers (${startCheck.coinCubes}), urgent timer (${lowCheck.timerText}), win card (+${winCheck.reward} coins, wallet.v1.items untouched) ok`,
    );
  });

  // 22. Issue #38: tablet layouts. Portrait: board centred and at most 35 % of the height. Landscape: shape left,
  // board right, clear of item bar, HUD and the shape centre. Projectile starts inside their cannons everywhere.
  const TABLETS = [
    { width: 768, height: 1024, tag: '768x1024', portrait: true },
    { width: 1024, height: 768, tag: '1024x768', portrait: false },
    { width: 1280, height: 800, tag: '1280x800', portrait: false },
  ];
  section('22', 'tablet-list-shop', 'page', async () => {
    for (const [i, t] of TABLETS.entries()) {
      await page.setViewportSize({ width: t.width, height: t.height });
      await seedStorage(page, { wallet: { coins: 500, items: {} }, progress: { stars: { 1: 3, 2: 2, 3: 3, 4: 1 } } });
      const cols = await page.evaluate(() => getComputedStyle(document.querySelector('.level-grid')).gridTemplateColumns.split(' ').length);
      const wantCols = t.width >= 960 ? 4 : 3;
      if (cols !== wantCols) throw new Error(`level list at ${t.tag}: ${cols} columns, want ${wantCols}`);
      await capture(page, { path: `${OUT}/22${'abc'[i]}1-tablet-${t.tag}-list.png` });
      await page.click('.level-btn[data-level="1"]');
      await page.waitForSelector('#app[data-screen="shop"]');
      const shopCols = await page.evaluate(
        () => getComputedStyle(document.querySelector('.shop-items')).gridTemplateColumns.split(' ').length,
      );
      if (shopCols !== 2) throw new Error(`shop at ${t.tag}: ${shopCols} item columns, want 2`);
      await capture(page, { path: `${OUT}/22${'abc'[i]}2-tablet-${t.tag}-shop.png` });
      console.log(`tablet ${t.tag}: level list ${cols} columns, shop 2 columns`);
    }
    await page.setViewportSize(phone.viewport);
  });

  section('22', 'tablet-game', 'game', async () => {
    for (const [i, t] of TABLETS.entries()) {
      await gp.setViewportSize({ width: t.width, height: t.height });
      await load(`?level=${PROOF_LEVELS.fun}&items=${itemsText({ turbo: 1, rocket: 2, joker: 1 })}`);
      const lanes = await gp.locator('.row-front .cell').count();
      for (let c = 0; c < lanes; c++) await gp.tap(`.row-front .cell[data-col="${c}"]`);
      await until(() => Number(document.getElementById('app').dataset.projectiles) >= 3, '3 projectiles');
      await run(150);
      const m = await gp.evaluate(() => {
        const box = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
        const union = (els) =>
          els
            .map((e) => e.getBoundingClientRect())
            .filter((r) => r.width > 0)
            .reduce(
              (a, r) => ({
                left: Math.min(a.left, r.left),
                top: Math.min(a.top, r.top),
                right: Math.max(a.right, r.right),
                bottom: Math.max(a.bottom, r.bottom),
              }),
              { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity },
            );
        const board = union([...document.querySelectorAll('.board, .slot, .cell')]);
        const app = document.getElementById('app');
        const starts = JSON.parse(app.dataset.origins || '[]');
        const slots = [...document.querySelectorAll('.slot')].map((s, i) => {
          const r = s.getBoundingClientRect();
          const [x, y] = starts[i] ?? [NaN, NaN];
          return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
        });
        return {
          board,
          bar: box(document.querySelector('.item-bar').getBoundingClientRect()),
          hud: box(document.querySelector('.hud').getBoundingClientRect()),
          center: JSON.parse(app.dataset.shapeCenter || 'null'),
          origins: starts.length,
          startsInside: slots.length > 0 && slots.every(Boolean),
        };
      });
      const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const r = (b) => [b.left, b.top, b.right, b.bottom].map(Math.round);
      if (m.origins !== lanes || !m.startsInside)
        throw new Error(`tablet ${t.tag}: projectile starts not in their cannons: ${JSON.stringify(m)}`);
      if (t.portrait) {
        const share = (m.board.bottom - m.board.top) / t.height;
        if (share > 0.35) throw new Error(`tablet ${t.tag}: board takes ${(share * 100).toFixed(1)} % of the height (max 35 %)`);
        console.log(`tablet ${t.tag}: board ${r(m.board)} = ${(share * 100).toFixed(1)} % of the height, shape centre ${m.center}`);
      } else {
        const [cx, cy] = m.center;
        const centerInBoard = cx >= m.board.left && cx <= m.board.right && cy >= m.board.top && cy <= m.board.bottom;
        if (hit(m.board, m.bar) || hit(m.board, m.hud) || centerInBoard || cx >= m.board.left) {
          throw new Error(`tablet ${t.tag}: board overlaps item bar, HUD or shape: ${JSON.stringify(m)}`);
        }
        console.log(`tablet ${t.tag}: board ${r(m.board)} clear of item bar ${r(m.bar)}, HUD ${r(m.hud)} and shape centre ${m.center}`);
      }
      await shot({ path: `${OUT}/22${'abc'[i]}3-tablet-${t.tag}-game.png` });
    }
    // Bonus HUD on a landscape tablet: below the HUD, clear of board and item bar, shape centre below it.
    await gp.setViewportSize({ width: 1024, height: 768 });
    await load('?bonusdemo=1');
    await until(() => document.getElementById('app').dataset.mode === 'bonus', 'bonus mode');
    await run(500);
    const b = await gp.evaluate(() => {
      const box = (sel) => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, height: r.height };
      };
      const lanes = [...document.querySelectorAll('.board, .slot, .cell')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
      return {
        bonus: box('.bonus-hud'),
        hud: box('.hud'),
        bar: box('.item-bar'),
        lanes: lanes.map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })),
        center: JSON.parse(document.getElementById('app').dataset.shapeCenter || 'null'),
      };
    });
    const hitB = (a, c) => a.left < c.right && c.left < a.right && a.top < c.bottom && c.top < a.bottom;
    if (
      b.bonus.height === 0 ||
      hitB(b.bonus, b.bar) ||
      hitB(b.bonus, b.hud) ||
      b.lanes.some((l) => hitB(b.bonus, l)) ||
      b.center[1] <= b.bonus.bottom
    ) {
      throw new Error(`bonus HUD at 1024x768 overlaps HUD, item bar or board, or the shape sits under it: ${JSON.stringify(b)}`);
    }
    console.log(
      `tablet 1024x768 bonus: HUD ${[b.bonus.left, b.bonus.top, b.bonus.right, b.bonus.bottom].map(Math.round)} clear of item bar, board and HUD, shape centre ${b.center}`,
    );
    await shot({ path: `${OUT}/22d-tablet-1024x768-bonus.png` });
    await gp.setViewportSize(phone.viewport);
  });

  section('23', 'level-time', 'page', async () => {
    // 23. Level time & best time (Issue #36 E1): legacy save without bestTimeMs loads cleanly,
    // first manual clear records bestTimeMs and displays it in win overlay + level list (persists across reload),
    // faster repeat clear shows "Neue Bestzeit!", slower repeat clear keeps old best time.
    async function playLevel1Manually() {
      await page.goto(`${BASE}?level=1&speed=16`);
      await page.waitForSelector('.row-front .cell .cannon');
      const deadline = Date.now() + 60000;
      let col = 0;
      while (Date.now() < deadline) {
        const status = await page.getAttribute('#app', 'data-status');
        if (status === 'won') break;
        const sel = `.row-front .cell[data-col="${col % 4}"]`;
        col++;
        if (await page.locator(`${sel} .cannon`).count()) {
          await page.tap(sel).catch(() => {});
        }
        await page.waitForTimeout(80);
      }
      await page.waitForSelector('#app[data-status="won"]', { timeout: 10000 });
      await page.waitForSelector('.overlay:not([hidden]) .win-card');
    }

    await seedStorage(page, { progress: { stars: { 2: 3 } } });
    const legacyOk = await page.evaluate(() => {
      const l2 = document.querySelector('.level-btn[data-level="2"]');
      return l2?.querySelector('.level-stars')?.textContent === '★★★' && l2.querySelector('.level-time') === null;
    });
    if (!legacyOk) throw new Error('legacy progress.v1 without bestTimeMs did not render cleanly');

    await playLevel1Manually();
    const first = await page.evaluate(() => {
      const el = document.querySelector('.win-time');
      return {
        text: el?.textContent?.trim() ?? '',
        timeMs: Number(el?.getAttribute('data-time-ms') ?? '0'),
        newBest: el?.getAttribute('data-new-best'),
      };
    });
    if (!/^Zeit: \d+:\d{2}$/.test(first.text) || !(first.timeMs > 0) || first.newBest !== 'false') {
      throw new Error(`unexpected first-clear .win-time: ${JSON.stringify(first)}`);
    }
    await page.waitForTimeout(500);
    await capture(page, { path: `${OUT}/23a-time-first-win.png` });

    await page.click('.win-card .btn.secondary');
    await page.waitForSelector('#app[data-screen="list"]');
    const listTime = await page.evaluate(() => {
      const el = document.querySelector('.level-btn[data-level="1"] .level-time');
      return { text: el?.textContent?.trim() ?? '', bestMs: Number(el?.getAttribute('data-best-time-ms') ?? '0') };
    });
    if (listTime.bestMs !== first.timeMs || !/^\d+:\d{2}$/.test(listTime.text)) {
      throw new Error(`unexpected level list .level-time: ${JSON.stringify(listTime)} vs ${first.timeMs}`);
    }
    await capture(page, { path: `${OUT}/23b-time-list.png` });

    await page.goto(BASE);
    await page.reload();
    await page.waitForSelector('.level-btn');
    const reloadedMs = await page.evaluate(() =>
      Number(document.querySelector('.level-btn[data-level="1"] .level-time')?.getAttribute('data-best-time-ms') ?? '0'),
    );
    if (reloadedMs !== first.timeMs) throw new Error(`bestTimeMs did not persist across reload: ${reloadedMs} vs ${first.timeMs}`);

    // Faster repeat clear -> Neue Bestzeit!
    const slowerSeedMs = first.timeMs + 60000;
    await seedStorage(page, { progress: { stars: { 1: 3 }, bestTimeMs: { 1: slowerSeedMs } } });
    await playLevel1Manually();
    const faster = await page.evaluate(() => {
      const el = document.querySelector('.win-time');
      return {
        isNewBest: el?.classList.contains('new-best') ?? false,
        badge: el?.querySelector('.win-time-badge')?.textContent?.trim() ?? '',
        bestMs: Number(el?.getAttribute('data-best-ms') ?? '0'),
      };
    });
    if (!faster.isNewBest || faster.badge !== 'Neue Bestzeit!' || !(faster.bestMs > 0 && faster.bestMs < slowerSeedMs)) {
      throw new Error(`expected Neue Bestzeit! on faster clear, got ${JSON.stringify(faster)}`);
    }
    await page.waitForTimeout(500);
    await capture(page, { path: `${OUT}/23c-time-new-best.png` });

    // Slower repeat clear -> keeps 0:01 best time.
    await seedStorage(page, { progress: { stars: { 1: 3 }, bestTimeMs: { 1: 1000 } } });
    await playLevel1Manually();
    const slower = await page.evaluate(() => {
      const el = document.querySelector('.win-time');
      const saved = JSON.parse(localStorage.getItem('color-cannons.progress.v1') || '{}');
      return {
        isNewBest: el?.classList.contains('new-best') ?? false,
        bestLabel: el?.querySelector('.win-time-best')?.textContent?.trim() ?? '',
        savedBestMs: saved.bestTimeMs?.[1],
      };
    });
    if (slower.isNewBest || slower.bestLabel !== 'Bestzeit: 0:01' || slower.savedBestMs !== 1000) {
      throw new Error(`expected preserved 0:01 best time on slower clear, got ${JSON.stringify(slower)}`);
    }
    console.log(`level-time: first=${first.text} (${first.timeMs} ms), list=${listTime.text}, new-best + slower-preserved ok`);
  });

  section('24', 'pvp-bars', 'page', async () => {
    // 24. Issue #53: Two-bar PvP progress HUD ("Du" / "Gegner") with equal bar tracks, counts and delta badge.
    // Verified across start (0/N), mid-match (diverging progress), near-end, and viewports 360px, 412px, tablet landscape.
    async function inspectPvpBars(targetPage) {
      return targetPage.evaluate(() => {
        const overlaps = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
        const hudEl = document.querySelector('.hud');
        const pvpEl = document.querySelector('.pvp-hud');
        const itemBarEl = document.querySelector('.item-bar');
        const boardEl = document.querySelector('.board');
        const localTrackEl = document.querySelector('[data-pvp-track="local"]');
        const oppTrackEl = document.querySelector('[data-pvp-track="opponent"]');
        const localFillEl = document.querySelector('[data-pvp-bar="local"]');
        const oppFillEl = document.querySelector('[data-pvp-bar="opponent"]');
        const localCountEl = document.querySelector('[data-pvp-count="local"]');
        const oppCountEl = document.querySelector('[data-pvp-count="opponent"]');
        const deltaEl = document.querySelector('.pvp-hud-delta');
        const leadEl = document.querySelector('[data-pvp-lead-text="1"]');
        const labels = [...document.querySelectorAll('.pvp-hud-label')].map((n) => n.textContent?.trim());

        const hud = hudEl.getBoundingClientRect();
        const pvp = pvpEl.getBoundingClientRect();
        const itemBar = itemBarEl.getBoundingClientRect();
        const board = boardEl.getBoundingClientRect();
        const localTrack = localTrackEl.getBoundingClientRect();
        const oppTrack = oppTrackEl.getBoundingClientRect();

        const [lc, lt] = (document.getElementById('app')?.dataset.pvpLocal ?? '').split('/').map(Number);
        const [oc, ot] = (document.getElementById('app')?.dataset.pvpOpponent ?? '').split('/').map(Number);
        const expectedLocalPct = lt > 0 ? Math.round((lc / lt) * 1000) / 10 : 0;
        const expectedOppPct = ot > 0 ? Math.round((oc / ot) * 1000) / 10 : 0;

        return {
          viewport: { w: window.innerWidth, h: window.innerHeight },
          labels,
          localCleared: lc,
          opponentCleared: oc,
          total: lt,
          localCount: localCountEl?.textContent?.trim() ?? '',
          oppCount: oppCountEl?.textContent?.trim() ?? '',
          delta: deltaEl?.getAttribute('data-pvp-delta') ?? '',
          deltaState: deltaEl?.getAttribute('data-pvp-delta-state') ?? '',
          deltaText: deltaEl?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
          leadText: leadEl?.textContent?.trim() ?? '',
          leadState: leadEl?.getAttribute('data-pvp-lead-state') ?? '',
          localFillPct: parseFloat(localFillEl?.style.width ?? 'NaN'),
          oppFillPct: parseFloat(oppFillEl?.style.width ?? 'NaN'),
          expectedLocalPct,
          expectedOppPct,
          pvpHidden: pvpEl.hidden,
          overflowX: pvpEl.scrollWidth > pvpEl.clientWidth + 1 || pvp.left < -0.5 || pvp.right > window.innerWidth + 0.5,
          overlapHud: overlaps(pvp, hud) || hud.bottom > pvp.top + 1,
          overlapItemBar: overlaps(pvp, itemBar),
          overlapBoard: overlaps(pvp, board),
          tracksAligned:
            localTrack.width >= 48 &&
            Math.abs(localTrack.width - oppTrack.width) <= 0.5 &&
            Math.abs(localTrack.left - oppTrack.left) <= 0.5 &&
            localTrack.bottom <= oppTrack.top + 1,
          trackWidth: Math.round(localTrack.width),
        };
      });
    }

    function assertBarsClean(info, label) {
      if (
        info.pvpHidden ||
        info.labels.join(',') !== 'Du,Gegner' ||
        info.overflowX ||
        info.overlapHud ||
        info.overlapItemBar ||
        info.overlapBoard ||
        !info.tracksAligned ||
        Math.abs(info.localFillPct - info.expectedLocalPct) > 0.15 ||
        Math.abs(info.oppFillPct - info.expectedOppPct) > 0.15
      ) {
        throw new Error(`PvP bars check failed (${label}): ${JSON.stringify(info)}`);
      }
    }

    async function tapFrontOnce(targetPage, startCol = 0) {
      for (let i = 0; i < 4; i++) {
        const sel = `.row-front .cell[data-col="${(startCol + i) % 4}"]`;
        if (await targetPage.locator(`${sel} .cannon`).count()) {
          await targetPage.tap(sel).catch(() => {});
          return true;
        }
      }
      return false;
    }

    await seedStorage(page, { progress: { stars: { 1: 3 } } });
    await page.setViewportSize(phone.viewport);
    await page.goto(`${BASE}?pvpTransport=broadcast&speed=6`);
    await page.waitForSelector('.pvp-entry-btn[data-pvp-entry="1"]');
    await page.click('.pvp-entry-btn[data-pvp-entry="1"]');
    await page.waitForSelector('[data-pvp-create="1"]');
    await page.click('[data-pvp-create="1"]');
    await page.waitForSelector('.pvp-room-code');
    const roomCode = (await page.textContent('.pvp-room-code'))?.trim() ?? '';

    const guestPage = watch(await context.newPage());
    try {
      await guestPage.setViewportSize(phone.viewport);
      await guestPage.goto(`${BASE}?pvpTransport=broadcast&speed=6`);
      await guestPage.waitForSelector('.pvp-entry-btn[data-pvp-entry="1"]');
      await guestPage.click('.pvp-entry-btn[data-pvp-entry="1"]');
      await guestPage.waitForSelector('.pvp-code-input');
      await guestPage.fill('.pvp-code-input', roomCode);
      await guestPage.click('[data-pvp-join="1"]');

      await page.waitForSelector('#app[data-screen="pvp"][data-pvp-phase="lobby"]', { timeout: 10000 });
      await guestPage.waitForSelector('#app[data-screen="pvp"][data-pvp-phase="lobby"]', { timeout: 10000 });
      await page.click('.pvp-level-btn[data-pvp-level="1"]');
      await guestPage.waitForSelector('[data-pvp-remote-ready="true"]');
      await guestPage.click('[data-pvp-ready="1"]');

      await page.waitForSelector('#app[data-screen="game"][data-pvp-phase="playing"]', { timeout: 10000 });
      await guestPage.waitForSelector('#app[data-screen="game"][data-pvp-phase="playing"]', { timeout: 10000 });

      // 24a: Start (0/N vs 0/N, delta 0, "Gleichauf") at 412x915.
      const startInfo = await inspectPvpBars(page);
      assertBarsClean(startInfo, 'start@412');
      if (
        startInfo.localCleared !== 0 ||
        startInfo.opponentCleared !== 0 ||
        startInfo.delta !== '0' ||
        startInfo.deltaState !== 'tied' ||
        startInfo.leadText !== 'Gleichauf' ||
        startInfo.leadState !== 'tied'
      ) {
        throw new Error(`expected 0/N tied start state ("Gleichauf"): ${JSON.stringify(startInfo)}`);
      }
      await capture(page, { path: `${OUT}/24a-pvp-bars-start.png`, animations: 'disabled' });

      // 24b: Diverging progress (Host fires 3 cannons, Guest fires 1 cannon) -> inspect at 360x780.
      for (let i = 0; i < 3; i++) {
        await tapFrontOnce(page, i);
        await page.waitForTimeout(80);
      }
      await tapFrontOnce(guestPage, 0);
      await page.waitForFunction(
        () => {
          const [lc] = (document.getElementById('app')?.dataset.pvpLocal ?? '').split('/').map(Number);
          const [oc] = (document.getElementById('app')?.dataset.pvpOpponent ?? '').split('/').map(Number);
          return lc > oc && oc > 0;
        },
        null,
        { timeout: 15000 },
      );
      await guestPage.waitForFunction(
        () => {
          const [lc] = (document.getElementById('app')?.dataset.pvpLocal ?? '').split('/').map(Number);
          const [oc] = (document.getElementById('app')?.dataset.pvpOpponent ?? '').split('/').map(Number);
          return oc > lc && lc > 0;
        },
        null,
        { timeout: 15000 },
      );

      await page.setViewportSize({ width: 360, height: 780 });
      await guestPage.setViewportSize({ width: 360, height: 780 });
      await page.waitForTimeout(250);
      const midHost360 = await inspectPvpBars(page);
      const midGuest360 = await inspectPvpBars(guestPage);
      assertBarsClean(midHost360, 'mid-host@360');
      assertBarsClean(midGuest360, 'mid-guest@360');
      const expectedHostLead = `Du liegst ${midHost360.localCleared - midHost360.opponentCleared} Würfel vorn`;
      const expectedGuestLead = `Gegner liegt ${midGuest360.opponentCleared - midGuest360.localCleared} Würfel vorn`;
      if (
        midHost360.deltaState !== 'ahead' ||
        !midHost360.delta.startsWith('+') ||
        midHost360.leadText !== expectedHostLead ||
        midGuest360.deltaState !== 'behind' ||
        !midGuest360.delta.startsWith('-') ||
        midGuest360.leadText !== expectedGuestLead
      ) {
        throw new Error(
          `expected opposite lead states & Klartext: host=${JSON.stringify(midHost360)} guest=${JSON.stringify(midGuest360)}`,
        );
      }
      await capture(page, { path: `${OUT}/24b-pvp-bars-mid-360.png`, animations: 'disabled' });
      await capture(guestPage, { path: `${OUT}/24b2-pvp-bars-behind-360.png`, animations: 'disabled' });

      // 24c: Near end (>= 70% local, < 100%) at 412x915, then 24d at Tablet landscape (1024x768).
      await page.setViewportSize(phone.viewport);
      let col = 0;
      const nearDeadline = Date.now() + 20000;
      while (Date.now() < nearDeadline) {
        const [lc, lt] = ((await page.getAttribute('#app', 'data-pvp-local')) ?? '0/1').split('/').map(Number);
        if (lt > 0 && lc / lt >= 0.72) break;
        await tapFrontOnce(page, col++);
        await page.waitForTimeout(120);
      }
      await page.waitForTimeout(250);
      const near412 = await inspectPvpBars(page);
      assertBarsClean(near412, 'near-end@412');
      if (!(near412.localFillPct >= 70 && near412.localFillPct < 100)) {
        throw new Error(`expected near-end fill in [70, 100): ${JSON.stringify(near412)}`);
      }
      await capture(page, { path: `${OUT}/24c-pvp-bars-near-end-412.png`, animations: 'disabled' });

      await page.setViewportSize({ width: 1024, height: 768 });
      await page.waitForTimeout(250);
      const tabletInfo = await inspectPvpBars(page);
      assertBarsClean(tabletInfo, 'tablet@1024x768');
      await capture(page, { path: `${OUT}/24d-pvp-bars-tablet-landscape.png`, animations: 'disabled' });

      await page.setViewportSize(phone.viewport);
      console.log(
        `pvp-bars 24a-24d: start=${startInfo.localCount}/${startInfo.oppCount} (${startInfo.delta}), ` +
          `mid@360 host=${midHost360.localCount} vs ${midHost360.oppCount} (${midHost360.delta}, track ${midHost360.trackWidth}px) / guest=${midGuest360.delta}, ` +
          `near@412=${near412.localFillPct}% vs ${near412.oppFillPct}%, tablet@1024x768 track ${tabletInfo.trackWidth}px ok`,
      );
    } finally {
      await guestPage.close();
    }
  });

  // 25. Endspurt (Issue #60): automatic turbo fire rate on the last remaining color.
  section('25', 'endspurt', 'game', async () => {
    await load('?level=1&autoplay=1&speed=16&items=turbo:1&telemetry=1');

    // Verify initial state: no endspurt, banner hidden, no board turbo-fire.
    const before = await gp.evaluate(() => {
      const app = document.getElementById('app');
      const banner = document.querySelector('.endspurt-banner');
      const board = document.querySelector('.board');
      return {
        endspurt: app?.dataset.endspurt,
        turbo: app?.dataset.turbo,
        items: app?.dataset.items,
        bannerHidden: banner ? banner.hidden : null,
        boardTurbo: board ? board.classList.contains('turbo-fire') : null,
      };
    });
    if (before.endspurt !== '0' || before.bannerHidden !== true || before.boardTurbo !== false) {
      throw new Error(`unexpected initial endspurt state: ${JSON.stringify(before)}`);
    }

    // Fast-forward in coarse fake-clock steps until Endspurt starts, then fine steps until a cannon fires.
    let reached = false;
    for (let i = 0; i < 120; i++) {
      const st = await gp.evaluate(() => ({
        status: document.getElementById('app')?.dataset.status,
        endspurt: document.getElementById('app')?.dataset.endspurt,
        activeSlots: document.querySelectorAll('.slot[data-mode="active"]').length,
      }));
      if (st.status === 'won') break;
      if (st.endspurt === '1' && st.activeSlots > 0) {
        reached = true;
        break;
      }
      await run(st.endspurt === '1' ? 20 : 200);
    }
    if (!reached) {
      throw new Error('level finished without reaching active endspurt state');
    }

    const during = await gp.evaluate(() => {
      const app = document.getElementById('app');
      const banner = document.querySelector('.endspurt-banner');
      const board = document.querySelector('.board');
      const hud = document.querySelector('.hud');
      const itemBar = document.querySelector('.item-bar');
      const slots = document.querySelector('.slots');
      const toBox = (el) => {
        if (!el || el.hidden) return null;
        const r = el.getBoundingClientRect();
        return {
          x: Math.round(r.x),
          y: Math.round(r.y),
          r: Math.round(r.right),
          b: Math.round(r.bottom),
          w: Math.round(r.width),
          h: Math.round(r.height),
        };
      };
      const overlaps = (a, b) => a && b && a.x < b.r && a.r > b.x && a.y < b.b && a.b > b.y;
      const bBox = toBox(banner);
      return {
        status: app?.dataset.status,
        endspurt: app?.dataset.endspurt,
        turbo: app?.dataset.turbo,
        items: app?.dataset.items,
        activeSlots: document.querySelectorAll('.slot[data-mode="active"]').length,
        bannerHidden: banner ? banner.hidden : null,
        bannerText: banner?.textContent?.trim() ?? '',
        boardTurbo: board ? board.classList.contains('turbo-fire') : null,
        bannerBox: bBox,
        viewport: { w: window.innerWidth, h: window.innerHeight },
        overlapsHud: overlaps(bBox, toBox(hud)),
        overlapsItemBar: overlaps(bBox, toBox(itemBar)),
        overlapsSlots: overlaps(bBox, toBox(slots)),
      };
    });
    if (
      during.status !== 'playing' ||
      during.endspurt !== '1' ||
      during.activeSlots < 1 ||
      during.bannerHidden !== false ||
      !during.bannerText.includes('Endspurt!') ||
      during.boardTurbo !== true ||
      during.turbo !== '0' ||
      !String(during.items).includes('turbo:1') ||
      !during.bannerBox ||
      during.bannerBox.x < 0 ||
      during.bannerBox.r > during.viewport.w ||
      during.bannerBox.y < 0 ||
      during.overlapsHud ||
      during.overlapsItemBar ||
      during.overlapsSlots
    ) {
      throw new Error(`endspurt UI/geometry check failed: ${JSON.stringify(during)}`);
    }
    await shot({ path: `${OUT}/25a-endspurt.png`, animations: 'disabled' });

    // Finish the level and verify exact per-cannon fire-rate jump + cleanup + untouched turbo item.
    for (let i = 0; i < 200; i++) {
      await run(100);
      if ((await gp.getAttribute('#app', 'data-status')) === 'won') break;
    }
    const afterWin = await gp.evaluate(() => {
      const app = document.getElementById('app');
      return {
        status: app?.dataset.status,
        normalRate: Number(app?.dataset.fireRateNormal ?? 0),
        endspurtRate: Number(app?.dataset.fireRateEndspurt ?? 0),
        bannerHidden: document.querySelector('.endspurt-banner')?.hidden ?? null,
        boardTurbo: document.querySelector('.board')?.classList.contains('turbo-fire') ?? null,
        items: app?.dataset.items,
      };
    });
    const ratio = afterWin.normalRate > 0 ? afterWin.endspurtRate / afterWin.normalRate : 0;
    if (
      afterWin.status !== 'won' ||
      !(afterWin.normalRate >= 4.5 && afterWin.normalRate <= 5.2 && afterWin.endspurtRate >= 9.0 && ratio >= 1.9)
    ) {
      throw new Error(
        `endspurt fire rate check failed: status=${afterWin.status}, normal=${afterWin.normalRate.toFixed(2)}/s, ` +
          `endspurt=${afterWin.endspurtRate.toFixed(2)}/s, ratio=${ratio.toFixed(2)}`,
      );
    }
    if (afterWin.bannerHidden !== true || afterWin.boardTurbo !== false || !String(afterWin.items).includes('turbo:1')) {
      throw new Error(`unexpected post-win endspurt state: ${JSON.stringify(afterWin)}`);
    }
    console.log(
      `endspurt 25a: normal=${afterWin.normalRate.toFixed(2)} shots/s, ` +
        `endspurt=${afterWin.endspurtRate.toFixed(2)} shots/s (${ratio.toFixed(2)}x), ` +
        `banner "${during.bannerText}" clean, turbo item untouched`,
    );
  });

  section('26', 'shop-feedback', 'page', async () => {
    // 26. Issue #61: Shop purchase & rejection feedback with Fake-Clock mid-animation screenshots,
    // class addition/removal checks, visible coin countdown, and prefers-reduced-motion check.
    const ctx = await newContext(phone);
    await seedSeenAll(ctx);
    const sp = watch(await ctx.newPage());
    try {
      await sp.clock.install({ time: 0 });
      await seedStorage(sp, { wallet: { coins: PRICES.rocket + 40, items: {} }, progress: { stars: { 1: 3 } } });
      await pauseClock(sp);

      await sp.click('.level-btn[data-level="1"]');
      await sp.waitForSelector('#app[data-screen="shop"]');

      // 1. Successful purchase: Rocket from rocket+40 -> 40 coins.
      await sp.click('.shop-buy[data-item="rocket"]');
      const buyStart = await sp.evaluate(() => ({
        cardPurchased: document.querySelector('.shop-item[data-item="rocket"]')?.classList.contains('is-purchased') ?? false,
        ownedPop: document.querySelector('.shop-item[data-item="rocket"] .shop-item-owned')?.classList.contains('is-pop') ?? false,
        spending: document.querySelector('.shop .coin-balance')?.classList.contains('is-spending') ?? false,
        floatPlus: document.querySelector('.shop-item[data-item="rocket"] .shop-float-plus')?.textContent ?? null,
        coinDelta: document.querySelector('.shop .coin-balance .shop-coin-delta')?.textContent ?? null,
      }));
      if (
        !buyStart.cardPurchased ||
        !buyStart.ownedPop ||
        !buyStart.spending ||
        buyStart.floatPlus !== '+1' ||
        buyStart.coinDelta !== `-${PRICES.rocket}`
      ) {
        throw new Error(`shop-feedback buy start failed: ${JSON.stringify(buyStart)}`);
      }

      // Advance fake clock into the middle of the animation (160 ms) and freeze CSS animations at 160 ms.
      await sp.clock.runFor(160);
      await sp.evaluate(() => {
        for (const anim of document.getAnimations()) {
          anim.pause();
          anim.currentTime = 160;
        }
      });
      const buyMidCoins = Number(await sp.textContent('.shop .coin-balance .coin-amount'));
      if (!(buyMidCoins > 40 && buyMidCoins < PRICES.rocket + 40)) {
        throw new Error(`expected mid-countdown coin balance strictly between 40 and ${PRICES.rocket + 40}, got ${buyMidCoins}`);
      }
      await sp.screenshot({ path: `${OUT}/26a-shop-buy-anim.png` });

      // Resume animations and advance past cleanup (600 ms).
      await sp.evaluate(() => {
        for (const anim of document.getAnimations()) anim.play();
      });
      await sp.clock.runFor(600);
      const buyAfter = await sp.evaluate(() => ({
        coins: document.querySelector('.shop .coin-balance .coin-amount')?.textContent ?? '',
        cardPurchased: document.querySelector('.shop-item[data-item="rocket"]')?.classList.contains('is-purchased') ?? false,
        ownedPop: document.querySelector('.shop-item[data-item="rocket"] .shop-item-owned')?.classList.contains('is-pop') ?? false,
        spending: document.querySelector('.shop .coin-balance')?.classList.contains('is-spending') ?? false,
        floatPlus: document.querySelector('.shop-item[data-item="rocket"] .shop-float-plus') !== null,
        coinDelta: document.querySelector('.shop .coin-balance .shop-coin-delta') !== null,
      }));
      if (
        buyAfter.coins !== '40' ||
        buyAfter.cardPurchased ||
        buyAfter.ownedPop ||
        buyAfter.spending ||
        buyAfter.floatPlus ||
        buyAfter.coinDelta
      ) {
        throw new Error(`shop-feedback buy cleanup failed: ${JSON.stringify(buyAfter)}`);
      }

      // 2. Rejected purchase: Joker with 40 coins left.
      await sp.click('.shop-buy[data-item="joker"]', { force: true });
      const rejectStart = await sp.evaluate(() => ({
        cardRejected: document.querySelector('.shop-item[data-item="joker"]')?.classList.contains('is-rejected') ?? false,
        btnRejected: document.querySelector('.shop-buy[data-item="joker"]')?.classList.contains('is-rejected') ?? false,
        floatPlus: document.querySelector('.shop-item[data-item="joker"] .shop-float-plus') !== null,
      }));
      if (!rejectStart.cardRejected || !rejectStart.btnRejected || rejectStart.floatPlus) {
        throw new Error(`shop-feedback reject start failed: ${JSON.stringify(rejectStart)}`);
      }

      // Advance fake clock to peak shake (120 ms) and freeze CSS animations at 120 ms.
      await sp.clock.runFor(120);
      await sp.evaluate(() => {
        for (const anim of document.getAnimations()) {
          anim.pause();
          anim.currentTime = 120;
        }
      });
      await sp.screenshot({ path: `${OUT}/26b-shop-reject-anim.png` });

      await sp.evaluate(() => {
        for (const anim of document.getAnimations()) anim.play();
      });
      await sp.clock.runFor(500);
      const rejectAfter = await sp.evaluate(() => ({
        coins: document.querySelector('.shop .coin-balance .coin-amount')?.textContent ?? '',
        cardRejected: document.querySelector('.shop-item[data-item="joker"]')?.classList.contains('is-rejected') ?? false,
        btnRejected: document.querySelector('.shop-buy[data-item="joker"]')?.classList.contains('is-rejected') ?? false,
      }));
      if (rejectAfter.coins !== '40' || rejectAfter.cardRejected || rejectAfter.btnRejected) {
        throw new Error(`shop-feedback reject cleanup failed: ${JSON.stringify(rejectAfter)}`);
      }

      // 3. Reduced motion: immediate coin update, no floating badges, class still added & removed.
      await sp.emulateMedia({ reducedMotion: 'reduce' });
      await sp.clock.resume();
      await seedStorage(sp, { wallet: { coins: PRICES.joker + 50, items: {} }, progress: { stars: { 1: 3 } } });
      await pauseClock(sp);
      await sp.click('.level-btn[data-level="1"]');
      await sp.waitForSelector('#app[data-screen="shop"]');
      await sp.click('.shop-buy[data-item="joker"]');
      const reducedStart = await sp.evaluate(() => ({
        coins: document.querySelector('.shop .coin-balance .coin-amount')?.textContent ?? '',
        cardPurchased: document.querySelector('.shop-item[data-item="joker"]')?.classList.contains('is-purchased') ?? false,
        floatPlus: document.querySelector('.shop-item[data-item="joker"] .shop-float-plus') !== null,
        coinDelta: document.querySelector('.shop .coin-balance .shop-coin-delta') !== null,
      }));
      if (reducedStart.coins !== '50' || !reducedStart.cardPurchased || reducedStart.floatPlus || reducedStart.coinDelta) {
        throw new Error(`shop-feedback reduced-motion check failed: ${JSON.stringify(reducedStart)}`);
      }
      await sp.clock.runFor(600);
      const reducedCleared = await sp.evaluate(
        () => !(document.querySelector('.shop-item[data-item="joker"]')?.classList.contains('is-purchased') ?? true),
      );
      if (!reducedCleared) throw new Error('shop-feedback reduced-motion class did not clear');

      console.log(
        `shop-feedback 26: buy mid-countdown=${buyMidCoins} (rocket+40->40), +1 & -60 & glow clean, ` +
          `reject shake clean, reduced-motion immediate (joker+50->50)`,
      );
    } finally {
      await ctx.close();
    }
  });

  section('27', 'world-themes', 'page', async () => {
    // 27. Level worlds (WORLDS): own background (data-world, CSS) and cube/cannon palette per world.
    await page.setViewportSize(phone.viewport);
    await seedStorage(page, { wallet: { coins: 0, items: {} }, progress: { stars: {} } });
    const listTitles = await page.$$eval('.world-title', (els) => els.map((e) => e.textContent));
    for (const { name } of PROOF_LEVELS.worlds) {
      if (!listTitles.some((t) => t?.includes(name))) throw new Error(`world title ${name} missing: ${listTitles}`);
    }
    const listWorld = await page.getAttribute('#app', 'data-world');
    if (listWorld !== null) throw new Error(`level list must not carry a world theme, got ${listWorld}`);
    await capture(page, { path: `${OUT}/27a-world-list.png` });

    // First non-bonus level of each world (bonus levels run a different flow).
    const worlds = PROOF_LEVELS.worlds.map((w, i) => [w.id, PROOF_LEVELS.shopLevels[i]]);
    for (const [world, level] of worlds) {
      await page.goto(`${BASE}?level=${level}&autoplay=1&speed=16`);
      await page.waitForSelector(`#app[data-screen="game"][data-level="${level}"][data-world="${world}"]`);
      const start = Number(
        await (await page.waitForFunction(() => Number(document.getElementById('app')?.dataset.cubes ?? 0) || null)).jsonValue(),
      );
      await page.waitForFunction(
        (limit) => {
          const n = Number(document.getElementById('app')?.dataset.cubes ?? Infinity);
          return n > 0 && n <= limit;
        },
        Math.floor(start * 0.85),
        { timeout: 120000 },
      );
      const look = await page.evaluate(() => {
        const app = document.getElementById('app');
        const cs = getComputedStyle(app);
        const cannons = [...document.querySelectorAll('.cannon:not(.joker)')].map((c) => c.style.getPropertyValue('--c'));
        return { bg: cs.backgroundImage, top: cs.getPropertyValue('--bg-top').trim(), cannons };
      });
      if (!look.bg.includes('svg') || !look.bg.includes('gradient'))
        throw new Error(`world ${world}: no themed background: ${look.bg.slice(0, 120)}`);
      if (look.cannons.length === 0) throw new Error(`world ${world}: no cannons on the board`);
      await capture(page, { path: `${OUT}/27${String.fromCharCode(97 + world)}-world${world}-level${level}.png` });
      console.log(`world-themes 27: world ${world} level ${level}: bg-top ${look.top}, cannons ${[...new Set(look.cannons)].join(' ')}`);
    }
    // Cannon colors come from the world palette (checked against src/core/palette.ts in tests/app.test.ts).
    await page.click('.game .hud-back');
    await page.waitForSelector('#app[data-screen="list"]');
    const backWorld = await page.getAttribute('#app', 'data-world');
    if (backWorld !== null) throw new Error(`world theme sticks to the level list after leaving level ${worlds.at(-1)[1]}: ${backWorld}`);
  });

  section('28', 'level-labels', 'page', async () => {
    // 28. Level labels: every level card (1..LEVEL_COUNT + special) and in-game HUD shows exactly one
    // filled-background badge (Fun, Bonus, Spezial, Rätsel) with icon, clean at 412px and 360px.
    const ctx = await newContext(phone);
    await seedSeenAll(ctx);
    const lp = watch(await ctx.newPage());
    try {
      // All levels cleared so every level 1..LEVEL_COUNT can be opened directly from the list.
      const starsAll = Object.fromEntries(Array.from({ length: PROOF_LEVELS.levelCount }, (_, i) => [i + 1, 3]));
      await seedStorage(lp, { wallet: { coins: 0, items: {} }, progress: { stars: starsAll } });
      await lp.waitForSelector(`.level-btn[data-level="${PROOF_LEVELS.levelCount}"]`);

      const listCheck = await lp.evaluate(() => {
        const levelBtns = [...document.querySelectorAll('.level-btn')];
        const specialBtns = [...document.querySelectorAll('.special-btn')];
        const bad = [];
        const bgs = new Map();
        for (const btn of [...specialBtns, ...levelBtns]) {
          const labels = btn.querySelectorAll('.level-label');
          if (labels.length !== 1) {
            bad.push({ level: btn.dataset.level, count: labels.length });
            continue;
          }
          const el = labels[0];
          const id = el.dataset.levelLabel;
          const text = el.querySelector('.level-label-text')?.textContent?.trim();
          const hasSvg = Boolean(el.querySelector('.level-label-icon svg'));
          const bg = getComputedStyle(el).backgroundColor;
          const clipped = el.scrollWidth > el.clientWidth + 1; // label text must not overflow its badge
          if (!id || !text || !hasSvg || bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent' || clipped) {
            bad.push({ level: btn.dataset.level, id, text, hasSvg, bg, clipped });
          } else {
            bgs.set(id, bg);
          }
        }
        return {
          levelCount: levelBtns.length,
          specialCount: specialBtns.length,
          bad,
          distinctBgs: new Set(bgs.values()).size,
          labels: Object.fromEntries(bgs),
        };
      });
      if (
        listCheck.levelCount !== PROOF_LEVELS.levelCount ||
        listCheck.specialCount < 1 ||
        listCheck.bad.length > 0 ||
        listCheck.distinctBgs !== 4
      ) {
        throw new Error(`level-labels list check failed: ${JSON.stringify(listCheck)}`);
      }
      // Scroll to top so Special + Welt 1 (Fun, Rätsel) are clearly visible.
      await lp.evaluate(() => {
        document.querySelector('.screen.list')?.scrollTo({ top: 0, behavior: 'instant' });
      });
      await capture(lp, { path: `${OUT}/28a-labels-list.png` });

      const hudCheckFailures = [];
      const checkGameLabel = async (selector, expectedId, expectedText, shotFile, expectedWorld = null, shot360File = null) => {
        await lp.setViewportSize({ width: 412, height: 915 });
        await lp.locator(selector).scrollIntoViewIfNeeded();
        await lp.click(selector);
        await lp.waitForSelector('#app[data-screen="game"]');
        await lp.waitForTimeout(250);
        const world = await lp.getAttribute('#app', 'data-world');
        if (world !== expectedWorld) throw new Error(`level-labels: ${selector} expected world ${expectedWorld}, got ${world}`);

        const measureRegularHud = () =>
          lp.evaluate(() => {
            const hud = document.querySelector('.hud').getBoundingClientRect();
            const mid = document.querySelector('.hud-mid').getBoundingClientRect();
            const nameEl = document.querySelector('.hud .hud-name');
            const name = nameEl.getBoundingClientRect();
            const sub = document.querySelector('.hud .hud-sub').getBoundingClientRect();
            const badge = document.querySelector('.hud .hud-label');
            const badgeRect = badge.getBoundingClientRect();
            const textEl = badge.querySelector('.level-label-text');
            const left = document.querySelector('.hud .hud-left');
            const starsEl = document.querySelector('.hud-stars');
            const stars = starsEl.getBoundingClientRect();
            const infoEl = document.querySelector('.hud .info-btn');
            const infoRightBound = infoEl && !infoEl.hidden ? infoEl.getBoundingClientRect().left : null;
            const gear = document.querySelector('.game .settings-btn').getBoundingClientRect();
            const rightBound = infoRightBound ?? gear.left;
            const bg = badge ? getComputedStyle(badge).backgroundColor : '';
            const touchTargets = [...document.querySelectorAll('.hud button:not([hidden])')].map((el) => {
              const r = el.getBoundingClientRect();
              return { cls: el.className, w: Math.round(r.width), h: Math.round(r.height) };
            });
            const minTouch = touchTargets.reduce((acc, t) => Math.min(acc, t.w, t.h), Infinity);
            const nameOverlapsStars =
              !starsEl.hidden && name.right > stars.left + 1 && name.top < stars.bottom - 1 && name.bottom > stars.top + 1;
            const subOverlapsStars =
              !starsEl.hidden && sub.right > stars.left + 1 && sub.top < stars.bottom - 1 && sub.bottom > stars.top + 1;
            return {
              hudHeight: Math.round(hud.height),
              hidden: badge ? badge.hidden : true,
              id: badge?.dataset.levelLabel ?? null,
              text: textEl?.textContent?.trim() ?? '',
              textVisible: textEl ? getComputedStyle(textEl).display !== 'none' : false,
              ariaLabel: badge?.getAttribute('aria-label') ?? null,
              hasSvg: Boolean(badge?.querySelector('.level-label-icon svg')),
              bg,
              badgeClipped: badge ? badge.scrollWidth > badge.clientWidth + 1 : true,
              badgeInsideMid: badgeRect.right <= mid.right + 1,
              leftText: left?.textContent?.trim() ?? '',
              leftScrollWidth: left?.scrollWidth ?? 0,
              leftClientWidth: left?.clientWidth ?? 0,
              leftClipped: left ? left.scrollWidth > left.clientWidth + 1 : true,
              nameText: nameEl?.textContent?.trim() ?? '',
              nameClientWidth: Math.round(name.width),
              starsClipped: starsEl.scrollWidth > starsEl.clientWidth + 1,
              starsRight: Math.round(stars.right),
              rightBound: Math.round(rightBound),
              nameOverlapsStars,
              subOverlapsStars,
              minTouch,
            };
          });

        const info412 = await measureRegularHud();
        await capture(lp, { path: `${OUT}/${shotFile}` });
        if (
          info412.hidden ||
          info412.id !== expectedId ||
          info412.text !== expectedText ||
          !info412.textVisible ||
          info412.ariaLabel !== expectedText ||
          !info412.hasSvg ||
          info412.bg === 'rgba(0, 0, 0, 0)' ||
          info412.badgeClipped ||
          !info412.badgeInsideMid ||
          info412.leftClipped ||
          info412.starsClipped ||
          info412.starsRight > info412.rightBound + 1 ||
          info412.nameOverlapsStars ||
          info412.subOverlapsStars ||
          info412.nameText === '' ||
          info412.hudHeight > 56 ||
          info412.minTouch < 44
        ) {
          hudCheckFailures.push({ selector, vp: '412x915', ...info412 });
        }

        // Verify HUD text readability & no overlap at narrow 360px viewport.
        await lp.setViewportSize({ width: 360, height: 800 });
        await lp.waitForTimeout(100);
        const info360 = await measureRegularHud();
        if (shot360File) {
          await capture(lp, { path: `${OUT}/${shot360File}` });
        }
        if (
          info360.hidden ||
          info360.id !== expectedId ||
          info360.text !== expectedText ||
          !info360.textVisible ||
          info360.ariaLabel !== expectedText ||
          !info360.hasSvg ||
          info360.badgeClipped ||
          !info360.badgeInsideMid ||
          info360.leftClipped ||
          info360.starsClipped ||
          info360.starsRight > info360.rightBound + 1 ||
          info360.nameOverlapsStars ||
          info360.subOverlapsStars ||
          info360.nameText === '' ||
          info360.hudHeight > 56 ||
          info360.minTouch < 44
        ) {
          hudCheckFailures.push({ selector, vp: '360x800', ...info360 });
        }
        await lp.click('.hud-back');
        await lp.waitForSelector('#app[data-screen="list"]');
      };

      await checkGameLabel('.level-btn[data-level="1"]', 'fun', 'Fun', '28j-labels-world1-fun.png', '1');
      await checkGameLabel('.level-btn[data-level="15"]', 'bonus', 'Bonus', '28b-labels-game-bonus.png', '1');
      await checkGameLabel(
        '.level-btn[data-level="4"]',
        'puzzle',
        'Rätsel',
        '28c-labels-game-puzzle.png',
        '1',
        '28c-labels-game-puzzle-360.png',
      );
      await checkGameLabel('.level-btn[data-level="26"]', 'bonus', 'Bonus', '28e-labels-world2-bonus.png', '2');
      await checkGameLabel('.level-btn[data-level="53"]', 'fun', 'Fun', '28f-labels-world3-fun.png', '3');
      await checkGameLabel('.level-btn[data-level="77"]', 'puzzle', 'Rätsel', '28g-labels-world4-puzzle.png', '4');
      for (const w of PROOF_LEVELS.worlds.filter((world) => world.id >= 5)) {
        await checkGameLabel(
          `.level-btn[data-level="${w.firstPuzzle}"]`,
          'puzzle',
          'Rätsel',
          `28k-labels-world${w.id}-puzzle.png`,
          String(w.id),
        );
      }

      // Check all key levels (lockStones / lockedColumn) in the same page context at 360x640 and 412x915
      // (all LEVEL_COUNT levels exceeded the ~60s budget due to 3D level generation; badge types & worlds are covered above).
      // Verifies .hud-left not clipped, .key-hud chips fully visible inside .hud-mid, badge inside .hud-mid,
      // no overlap with stars or buttons, HUD <= 56px, touch targets >= 44px.
      const keyLevelsFailures = [];
      const measureLevelHud = () =>
        lp.evaluate(() => {
          const hud = document.querySelector('.hud').getBoundingClientRect();
          const mid = document.querySelector('.hud-mid').getBoundingClientRect();
          const nameEl = document.querySelector('.hud .hud-name');
          const name = nameEl.getBoundingClientRect();
          const sub = document.querySelector('.hud .hud-sub').getBoundingClientRect();
          const left = document.querySelector('.hud .hud-left');
          const keyHud = document.querySelector('.hud .key-hud');
          const keyChips =
            keyHud && !keyHud.hidden
              ? [...keyHud.querySelectorAll('.key-chip')].map((c) => {
                  const r = c.getBoundingClientRect();
                  return {
                    clipped: c.scrollWidth > c.clientWidth + 1,
                    insideMid: r.left >= mid.left - 1 && r.right <= mid.right + 1 && r.top >= mid.top - 1 && r.bottom <= mid.bottom + 1,
                    w: Math.round(r.width),
                  };
                })
              : [];
          const badge = document.querySelector('.hud .hud-label');
          const badgeRect = badge.getBoundingClientRect();
          const starsEl = document.querySelector('.hud-stars');
          const stars = starsEl.getBoundingClientRect();
          const buttons = [...document.querySelectorAll('.hud button:not([hidden])')].map((el) => el.getBoundingClientRect());
          const overlaps = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
          const minTouch = buttons.reduce((acc, r) => Math.min(acc, Math.round(r.width), Math.round(r.height)), Infinity);
          const nameOverlapsStars = !starsEl.hidden && overlaps(name, stars);
          const subOverlapsStars = !starsEl.hidden && overlaps(sub, stars);
          const badgeOverlapsButton = buttons.some((b) => overlaps(badgeRect, b));
          const keyOverlapsButton = keyHud && !keyHud.hidden ? buttons.some((b) => overlaps(keyHud.getBoundingClientRect(), b)) : false;
          return {
            hudHeight: Math.round(hud.height),
            leftText: left?.textContent?.trim() ?? '',
            leftScrollWidth: left?.scrollWidth ?? 0,
            leftClientWidth: left?.clientWidth ?? 0,
            leftClipped: left ? left.scrollWidth > left.clientWidth + 1 : true,
            keyCount: keyChips.length,
            keyClipped: keyChips.some((c) => c.clipped),
            keyOutsideMid: keyChips.some((c) => !c.insideMid),
            keyOverlapsButton,
            badgeHidden: badge.hidden,
            badgeAria: badge.getAttribute('aria-label') ?? null,
            badgeClipped: badge.scrollWidth > badge.clientWidth + 1,
            badgeInsideMid: badgeRect.left >= mid.left - 1 && badgeRect.right <= mid.right + 1,
            badgeOverlapsButton,
            starsClipped: starsEl.scrollWidth > starsEl.clientWidth + 1,
            nameOverlapsStars,
            subOverlapsStars,
            minTouch,
          };
        });
      const vp360 = { width: 360, height: 640 };
      const vp412 = { width: 412, height: 915 };
      await lp.setViewportSize(vp360);
      for (let idx = 0; idx < PROOF_LEVELS.keyLevels.length; idx++) {
        const id = PROOF_LEVELS.keyLevels[idx];
        await lp.evaluate((n) => document.querySelector(`.level-btn[data-level="${n}"]`)?.click(), id);
        await lp.waitForSelector(`#app[data-screen="game"][data-level="${id}"]`);
        await lp.evaluate(() => new Promise((r) => requestAnimationFrame(() => r())));
        const firstVp = idx % 2 === 0 ? vp360 : vp412;
        const secondVp = idx % 2 === 0 ? vp412 : vp360;
        const checkVp = async (vp) => {
          const m = await measureLevelHud();
          if (id === 111 && vp.width === 360) {
            await capture(lp, { path: `${OUT}/28m-key-l111-360x640.png` });
          }
          if (id === 121 && vp.width === 360) {
            await capture(lp, { path: `${OUT}/28n-key-l121-360x640.png` });
          }
          if (id === 111 && vp.width === 412) {
            await capture(lp, { path: `${OUT}/28o-key-l111-412x915.png` });
          }
          if (
            m.hudHeight > 56 ||
            m.leftClipped ||
            m.keyCount === 0 ||
            m.keyClipped ||
            m.keyOutsideMid ||
            m.keyOverlapsButton ||
            m.badgeHidden ||
            !m.badgeAria ||
            m.badgeClipped ||
            !m.badgeInsideMid ||
            m.badgeOverlapsButton ||
            m.starsClipped ||
            m.nameOverlapsStars ||
            m.subOverlapsStars ||
            m.minTouch < 44
          ) {
            keyLevelsFailures.push({ level: id, vp: `${vp.width}x${vp.height}`, ...m });
          }
          return m;
        };
        await checkVp(firstVp);
        await lp.setViewportSize(secondVp);
        await checkVp(secondVp);
        await lp.evaluate(() => document.querySelector('.hud .hud-back')?.click());
        await lp.waitForSelector('#app[data-screen="list"]');
      }

      // Verify all special levels for HUD text clipping and board bottom fit on compact viewports.
      const specialViewports = [
        { width: 360, height: 640 },
        { width: 360, height: 700 },
        { width: 412, height: 700 },
        { width: 412, height: 732 },
      ];
      const specialFailures = [];
      const specialMeasurements = [];
      for (const { slug, worldId } of PROOF_LEVELS.specials) {
        const selector = `.special-btn[data-special="${slug}"]`;
        await lp.setViewportSize({ width: 412, height: 915 });
        await lp.locator(selector).scrollIntoViewIfNeeded();
        await lp.click(selector);
        await lp.waitForSelector('#app[data-screen="game"]');
        await lp.waitForTimeout(200);
        const world = await lp.getAttribute('#app', 'data-world');
        if (world !== worldId) {
          throw new Error(`level-labels: ${selector} expected world ${worldId}, got ${world}`);
        }
        if (slug === 'rockets-only') {
          await capture(lp, { path: `${OUT}/28d-labels-game-special.png` });
        }
        for (const vp of specialViewports) {
          await lp.setViewportSize(vp);
          await lp.waitForTimeout(100);
          const m = await lp.evaluate(() => {
            const hud = document.querySelector('.hud').getBoundingClientRect();
            const mid = document.querySelector('.hud-mid').getBoundingClientRect();
            const nameEl = document.querySelector('.hud .hud-name');
            const name = nameEl.getBoundingClientRect();
            const sub = document.querySelector('.hud .hud-sub').getBoundingClientRect();
            const starsEl = document.querySelector('.hud-stars');
            const stars = starsEl.getBoundingClientRect();
            const infoEl = document.querySelector('.hud .info-btn');
            const infoLeft = infoEl && !infoEl.hidden ? infoEl.getBoundingClientRect().left : null;
            const gear = document.querySelector('.game .settings-btn').getBoundingClientRect();
            const rightBound = infoLeft ?? gear.left;
            const badge = document.querySelector('.hud .hud-label');
            const badgeRect = badge.getBoundingClientRect();
            const textEl = badge.querySelector('.level-label-text');
            const left = document.querySelector('.hud .hud-left');
            const itemBar = document.querySelector('.item-bar')?.getBoundingClientRect();
            const boardEl = document.querySelector('.board');
            const visibleCells =
              boardEl && !boardEl.hidden
                ? [...document.querySelectorAll('.board .cell')].filter((c) => {
                    const r = c.getBoundingClientRect();
                    return r.width > 0 && r.height > 0;
                  })
                : [];
            const maxCellBottom = visibleCells.reduce((acc, c) => Math.max(acc, c.getBoundingClientRect().bottom), 0);
            const touchTargets = [
              ...document.querySelectorAll('.hud button:not([hidden])'),
              ...document.querySelectorAll('.item-bar .item-slot:not([hidden])'),
            ].map((el) => {
              const r = el.getBoundingClientRect();
              return { cls: el.className, w: Math.round(r.width), h: Math.round(r.height) };
            });
            const minTouch = touchTargets.reduce((acc, t) => Math.min(acc, t.w, t.h), Infinity);
            const nameOverlapsStars =
              !starsEl.hidden && name.right > stars.left + 1 && name.top < stars.bottom - 1 && name.bottom > stars.top + 1;
            const subOverlapsStars =
              !starsEl.hidden && sub.right > stars.left + 1 && sub.top < stars.bottom - 1 && sub.bottom > stars.top + 1;
            return {
              innerHeight: window.innerHeight,
              hudHeight: Math.round(hud.height),
              hudBottom: Math.round(hud.bottom),
              itemBarTop: itemBar ? Math.round(itemBar.top) : null,
              badgeHidden: badge.hidden,
              badgeId: badge.dataset.levelLabel ?? null,
              badgeText: textEl?.textContent?.trim() ?? '',
              badgeTextVisible: textEl ? getComputedStyle(textEl).display !== 'none' : false,
              ariaLabel: badge.getAttribute('aria-label') ?? null,
              hasSvg: Boolean(badge.querySelector('.level-label-icon svg')),
              badgeClipped: badge.scrollWidth > badge.clientWidth + 1,
              badgeInsideMid: badgeRect.right <= mid.right + 1,
              nameText: nameEl?.textContent?.trim() ?? '',
              nameOverlapsStars,
              subOverlapsStars,
              leftText: left?.textContent?.trim() ?? '',
              leftScrollWidth: left?.scrollWidth ?? 0,
              leftClientWidth: left?.clientWidth ?? 0,
              leftClipped: left ? left.scrollWidth > left.clientWidth + 1 : true,
              starsClipped: starsEl.scrollWidth > starsEl.clientWidth + 1,
              starsRight: Math.round(stars.right),
              rightBound: Math.round(rightBound),
              cellCount: visibleCells.length,
              maxCellBottom: Math.round(maxCellBottom),
              minTouch,
            };
          });
          if (slug === 'sandstorm' && vp.width === 360 && vp.height === 640) {
            await capture(lp, { path: `${OUT}/28h-special-sandstorm-360x640.png` });
          } else if (slug === 'sandstorm' && vp.width === 412 && vp.height === 732) {
            await capture(lp, { path: `${OUT}/28i-special-sandstorm-412x732.png` });
          }
          const hudOverlapsBar = m.itemBarTop !== null && m.hudBottom > m.itemBarTop + 1;
          const cellOverflow = m.cellCount > 0 && m.maxCellBottom > m.innerHeight + 1;
          const badgeTextRequired = vp.width >= 400;
          specialMeasurements.push(
            `${slug}@${vp.width}x${vp.height}:hud=${m.hudHeight},bottom=${m.maxCellBottom}/${m.innerHeight},left=${m.leftScrollWidth}/${m.leftClientWidth},touch>=${m.minTouch}`,
          );
          if (
            m.badgeHidden ||
            m.badgeId !== 'special' ||
            m.badgeText !== 'Spezial' ||
            (badgeTextRequired && !m.badgeTextVisible) ||
            m.ariaLabel !== 'Spezial' ||
            !m.hasSvg ||
            m.badgeClipped ||
            !m.badgeInsideMid ||
            m.nameText === '' ||
            m.nameOverlapsStars ||
            m.subOverlapsStars ||
            m.leftClipped ||
            m.starsClipped ||
            m.starsRight > m.rightBound + 1 ||
            m.hudHeight > 56 ||
            hudOverlapsBar ||
            cellOverflow ||
            m.minTouch < 44
          ) {
            specialFailures.push({ slug, vp: `${vp.width}x${vp.height}`, ...m, hudOverlapsBar, cellOverflow });
          }
        }
        await lp.click('.hud-back');
        await lp.waitForSelector('#app[data-screen="list"]');
      }

      // Verify PvP board bottom fit and HUD on compact phone viewports (and unchanged slot size at 412x915).
      const pvpFailures = [];
      const pvpMeasurements = [];
      const pvpGuest = await ctx.newPage();
      try {
        await lp.setViewportSize({ width: 412, height: 915 });
        await lp.goto(`${BASE}?pvpTransport=broadcast&speed=1`);
        await lp.waitForSelector('.pvp-entry-btn[data-pvp-entry="1"]');
        await lp.click('.pvp-entry-btn[data-pvp-entry="1"]');
        await lp.waitForSelector('[data-pvp-create="1"]');
        await lp.click('[data-pvp-create="1"]');
        await lp.waitForSelector('.pvp-room-code');
        const roomCode = (await lp.textContent('.pvp-room-code'))?.trim() ?? '';
        await pvpGuest.goto(`${BASE}?pvpTransport=broadcast&speed=1`);
        await pvpGuest.waitForSelector('.pvp-entry-btn[data-pvp-entry="1"]');
        await pvpGuest.click('.pvp-entry-btn[data-pvp-entry="1"]');
        await pvpGuest.waitForSelector('.pvp-code-input');
        await pvpGuest.fill('.pvp-code-input', roomCode);
        await pvpGuest.click('[data-pvp-join="1"]');
        await lp.waitForSelector('#app[data-screen="pvp"][data-pvp-phase="lobby"]', { timeout: 10000 });
        await pvpGuest.waitForSelector('#app[data-screen="pvp"][data-pvp-phase="lobby"]', { timeout: 10000 });
        await lp.click('.pvp-level-btn[data-pvp-level="1"]');
        await pvpGuest.waitForSelector('[data-pvp-remote-ready="true"]');
        await pvpGuest.click('[data-pvp-ready="1"]');
        await lp.waitForSelector('#app[data-screen="game"][data-pvp-phase="playing"]', { timeout: 10000 });
        await lp.waitForTimeout(200);

        const pvpViewports = [
          { width: 360, height: 640 },
          { width: 360, height: 700 },
          { width: 412, height: 700 },
          { width: 412, height: 732 },
          { width: 412, height: 915 },
        ];
        for (const vp of pvpViewports) {
          await lp.setViewportSize(vp);
          await lp.waitForTimeout(100);
          const m = await lp.evaluate(() => {
            const hud = document.querySelector('.hud').getBoundingClientRect();
            const left = document.querySelector('.hud .hud-left');
            const firstSlot = document.querySelector('.item-bar .item-slot:not([hidden])');
            const slotSize = firstSlot ? Math.round(firstSlot.getBoundingClientRect().height) : null;
            const visibleCells = [...document.querySelectorAll('.board .cell')].filter((c) => {
              const r = c.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            });
            const maxCellBottom = visibleCells.reduce((acc, c) => Math.max(acc, c.getBoundingClientRect().bottom), 0);
            const touchTargets = [
              ...document.querySelectorAll('.hud button:not([hidden])'),
              ...document.querySelectorAll('.item-bar .item-slot:not([hidden])'),
            ].map((el) => {
              const r = el.getBoundingClientRect();
              return { cls: el.className, w: Math.round(r.width), h: Math.round(r.height) };
            });
            const minTouch = touchTargets.reduce((acc, t) => Math.min(acc, t.w, t.h), Infinity);
            return {
              innerHeight: window.innerHeight,
              hudHeight: Math.round(hud.height),
              leftClipped: left ? left.scrollWidth > left.clientWidth + 1 : true,
              slotSize,
              cellCount: visibleCells.length,
              maxCellBottom: Math.round(maxCellBottom),
              minTouch,
            };
          });
          if (vp.width === 360 && vp.height === 700) {
            await capture(lp, { path: `${OUT}/28l-pvp-360x700.png` });
          }
          const cellOverflow = m.cellCount > 0 && m.maxCellBottom > m.innerHeight + 1;
          const largeSlotChanged = vp.height >= 915 && m.slotSize !== null && m.slotSize !== 52;
          pvpMeasurements.push(
            `pvp@${vp.width}x${vp.height}:hud=${m.hudHeight},bottom=${m.maxCellBottom}/${m.innerHeight},slot=${m.slotSize},touch>=${m.minTouch}`,
          );
          if (m.hudHeight > 56 || m.leftClipped || cellOverflow || m.minTouch < 44 || largeSlotChanged) {
            pvpFailures.push({ vp: `${vp.width}x${vp.height}`, ...m, cellOverflow, largeSlotChanged });
          }
        }
      } finally {
        await pvpGuest.close();
      }

      if (hudCheckFailures.length > 0 || keyLevelsFailures.length > 0 || specialFailures.length > 0 || pvpFailures.length > 0) {
        const parts = [];
        if (hudCheckFailures.length > 0) parts.push(`regular HUD:\n${hudCheckFailures.map((f) => JSON.stringify(f)).join('\n')}`);
        if (keyLevelsFailures.length > 0)
          parts.push(
            `key-levels HUD (${keyLevelsFailures.length} failures):\n${keyLevelsFailures.map((f) => JSON.stringify(f)).join('\n')}`,
          );
        if (specialFailures.length > 0) parts.push(`special HUD/board:\n${specialFailures.map((f) => JSON.stringify(f)).join('\n')}`);
        if (pvpFailures.length > 0) parts.push(`pvp HUD/board:\n${pvpFailures.map((f) => JSON.stringify(f)).join('\n')}`);
        throw new Error(`section 28 HUD/board checks failed:\n${parts.join('\n')}`);
      }

      console.log(
        `level-labels 28: ${listCheck.levelCount} levels + ${listCheck.specialCount} special cards (4 distinct filled badges), ` +
          `HUD Fun/Bonus/Rätsel (W1-W${PROOF_LEVELS.worlds.length}) + all ${PROOF_LEVELS.keyLevels.length} key levels (360x640 & 412x915), ` +
          `${PROOF_LEVELS.specials.length} Spezial-Level (360x640/360x700/412x700/412x732) + PvP clean\n` +
          `  special metrics: ${specialMeasurements.join(' | ')}\n` +
          `  pvp metrics: ${pvpMeasurements.join(' | ')}`,
      );
    } finally {
      await ctx.close();
    }
  });

  section('29', 'world-list-themes', 'page', async () => {
    // 29. Level list world themes: each .world-section carries its data-world (WORLDS) with its themed
    // banner (SVG scenery + gradient) and palette-accented cards, verified on phone (29a-29d, then 29f..,
    // letter e skipped) and tablet 768x1024 (29e, last world).
    const ctx = await newContext(phone);
    await seedSeenAll(ctx);
    const wp = watch(await ctx.newPage());
    try {
      // Stars up to the 5th level of the last world unlock every world section.
      const lastWorld = PROOF_LEVELS.worlds.at(-1);
      const starred = lastWorld.start + 4;
      const stars = Object.fromEntries(Array.from({ length: starred }, (_, i) => [i + 1, (i % 3) + 1]));
      const bestTimeMs = Object.fromEntries(Array.from({ length: starred }, (_, i) => [i + 1, 18000 + i * 250]));
      await seedStorage(wp, { wallet: { coins: 120, items: {} }, progress: { stars, bestTimeMs } });
      await wp.waitForSelector(`.world-section[data-world="${lastWorld.id}"] .level-btn[data-level="${PROOF_LEVELS.levelCount}"]`);

      const appWorld = await wp.getAttribute('#app', 'data-world');
      if (appWorld !== null) throw new Error(`world-list 29: #app must not have data-world on list, got ${appWorld}`);

      // 29e stays the tablet shot, so world files skip the letter e.
      const worlds = PROOF_LEVELS.worlds.map((w, i) => [w.id, w.name, `29${'abcdfghijk'[i]}-world-list-w${w.id}.png`]);
      for (const [id, name, file] of worlds) {
        await wp.click(`.world-pill[data-world="${id}"]`);
        const info = await wp.evaluate((wid) => {
          const sec = document.querySelector(`.world-section[data-world="${wid}"]`);
          if (!sec) return null;
          sec.scrollIntoView({ behavior: 'instant', block: 'start' });
          const header = sec.querySelector('.world-header');
          const nav = document.querySelector('.world-nav');
          const theme = sec.querySelector('.world-theme')?.textContent?.trim() ?? '';
          const headerCs = header ? getComputedStyle(header) : null;
          const card = sec.querySelector('.level-btn');
          const cardCs = card ? getComputedStyle(card) : null;
          const headerRect = header?.getBoundingClientRect();
          const navRect = nav?.getBoundingClientRect();
          return {
            world: sec.dataset.world,
            theme,
            bgImage: headerCs?.backgroundImage ?? '',
            headerHeight: headerRect ? Math.round(headerRect.height) : 0,
            headerBelowNav: headerRect && navRect ? headerRect.top >= navRect.bottom - 2 : true,
            cardBg: cardCs?.backgroundColor ?? '',
            wc0: sec.style.getPropertyValue('--wc0').trim(),
          };
        }, id);
        if (
          !info ||
          info.world !== String(id) ||
          info.theme !== name ||
          !info.bgImage.includes('svg') ||
          !info.bgImage.includes('gradient') ||
          info.headerHeight < 90 ||
          !info.headerBelowNav ||
          !info.wc0
        ) {
          throw new Error(`world-list 29 world ${id} check failed: ${JSON.stringify(info)}`);
        }
        await capture(wp, { path: `${OUT}/${file}` });
      }

      // 29e: Tablet portrait 768x1024 (3-column grid + themed world banners).
      await wp.setViewportSize({ width: 768, height: 1024 });
      await wp.waitForTimeout(100);
      const tablet = await wp.evaluate((wid) => {
        const sec = document.querySelector(`.world-section[data-world="${wid}"]`);
        sec?.scrollIntoView({ behavior: 'instant', block: 'start' });
        const grid = sec?.querySelector('.level-grid');
        const header = sec?.querySelector('.world-header');
        const cols = grid ? getComputedStyle(grid).gridTemplateColumns.trim().split(/\s+/).length : 0;
        const rect = header?.getBoundingClientRect();
        return {
          cols,
          bgImage: header ? getComputedStyle(header).backgroundImage : '',
          fitsViewport: rect ? rect.left >= 0 && rect.right <= window.innerWidth : false,
        };
      }, lastWorld.id);
      if (tablet.cols !== 3 || !tablet.bgImage.includes('svg') || !tablet.fitsViewport) {
        throw new Error(`world-list 29e tablet check failed: ${JSON.stringify(tablet)}`);
      }
      await capture(wp, { path: `${OUT}/29e-world-list-tablet.png` });
      console.log(`world-list 29: worlds 1-${lastWorld.id} themed banners (SVG + gradient) + tablet 768x1024 (3 cols) ok`);
    } finally {
      await ctx.close();
    }
  });

  section('30', 'world-jump', 'page', async () => {
    // 30. World-pill jump: tapping each world pill 1..4 scrolls its .world-header cleanly below
    // the sticky .world-nav (top >= nav.bottom - 1 px) on both phone (412x915) and tablet (768x1024),
    // with safe-area-inset-top 0 px and 48 px (Android status bar / cutout).
    const ctx = await newContext({ ...phone, reducedMotion: 'reduce' });
    await seedSeenAll(ctx);
    const jp = watch(await ctx.newPage());
    try {
      const lastWorld = PROOF_LEVELS.worlds.at(-1);
      const stars = Object.fromEntries(Array.from({ length: lastWorld.start + 4 }, (_, i) => [i + 1, (i % 3) + 1]));
      await seedStorage(jp, { wallet: { coins: 120, items: {} }, progress: { stars, bestTimeMs: {} } });
      await jp.waitForSelector(`.world-section[data-world="${lastWorld.id}"] .level-btn[data-level="${PROOF_LEVELS.levelCount}"]`);

      const checkCase = async (label, width, height, safeTopPx, shotWorld, shotFile) => {
        await jp.setViewportSize({ width, height });
        await jp.evaluate((px) => {
          document.documentElement.style.setProperty('--safe-top', `${px}px`);
        }, safeTopPx);
        await jp.waitForTimeout(100);
        const failures = [];
        const summary = [];
        for (const { id: wid } of PROOF_LEVELS.worlds) {
          await jp.click(`.world-pill[data-world="${wid}"]`);
          // Wait for layout & scroll to settle.
          await jp.evaluate(async () => {
            const list = document.querySelector('.screen.list');
            let prev = list?.scrollTop ?? -1;
            for (let i = 0; i < 10; i++) {
              await new Promise((r) => requestAnimationFrame(r));
              const cur = list?.scrollTop ?? -1;
              if (i >= 1 && cur === prev) break;
              prev = cur;
            }
          });
          const m = await jp.evaluate((id) => {
            const nav = document.querySelector('.world-nav');
            const header = document.querySelector(`.world-section[data-world="${id}"] .world-header`);
            if (!nav || !header) return null;
            const nr = nav.getBoundingClientRect();
            const hr = header.getBoundingClientRect();
            return {
              world: id,
              navBottom: Math.round(nr.bottom * 10) / 10,
              navHeight: Math.round(nr.height * 10) / 10,
              headerTop: Math.round(hr.top * 10) / 10,
              gap: Math.round((hr.top - nr.bottom) * 10) / 10,
            };
          }, wid);
          if (!m) {
            failures.push(`${label} W${wid}: missing .world-nav or .world-header`);
          } else {
            summary.push(`W${wid}:gap=${m.gap}px`);
            if (m.headerTop < m.navBottom - 1) {
              failures.push(
                `${label} W${wid}: header.top (${m.headerTop}) < nav.bottom (${m.navBottom}) [navH=${m.navHeight}, gap=${m.gap}px]`,
              );
            }
          }
          if (wid === shotWorld && shotFile) {
            await capture(jp, { path: `${OUT}/${shotFile}` });
          }
        }
        return { failures, summary };
      };

      const cases = [
        await checkCase('phone 412x915 safe0', 412, 915, 0, null, null),
        await checkCase('phone 412x915 safe48', 412, 915, 48, 3, '30b-world-jump-phone.png'),
        await checkCase('tablet 768x1024 safe0', 768, 1024, 0, null, null),
        await checkCase('tablet 768x1024 safe48', 768, 1024, 48, 3, '30c-world-jump-tablet.png'),
      ];
      const allFailures = cases.flatMap((c) => c.failures);
      if (allFailures.length) {
        throw new Error(`world-jump 30 failed:\n  ${allFailures.join('\n  ')}`);
      }
      console.log(
        `world-jump 30: phone 412x915 safe0 (${cases[0].summary.join(', ')}), safe48 (${cases[1].summary.join(', ')}) + ` +
          `tablet 768x1024 safe0 (${cases[2].summary.join(', ')}), safe48 (${cases[3].summary.join(', ')}) ok`,
      );
    } finally {
      await ctx.close();
    }
  });

  section('36', 'bonus-pack', 'game', async () => {
    // 36. Bonus Pack B1–B4 on real shipped bonus levels:
    //  - 36a: B1 coin-chain multiplier x3 in HUD (L15 Münzrausch)
    //  - 36b: B2 hourglass time-cube "+5 s" toast in HUD (L15 Münzrausch)
    //  - 36c: B3 chain-rocket follow-up explosion from a single launch (L38 Münzsturm)
    //  - 36d: B4 gold treasure core exposed inside the shape (L27 Goldkammer)

    const launchRocketAtShape = async (mark) => {
      await pressRocket();
      try {
        const aimPt = await findAimPoint(mark);
        await gp.mouse.move(aimPt.x, aimPt.y, { steps: 5 });
        await run(40);
        await gp.waitForFunction(() => /^\d+,\d+,\d+$/.test(document.getElementById('app')?.dataset.aim ?? ''), null, {
          timeout: 4000,
          polling: 25,
        });
      } finally {
        await gp.mouse.up();
      }
    };

    // 36a & 36b: L15 (B1 coinChain + B2 time cubes) with autoplay
    await load(`?level=${PROOF_LEVELS.bonusChainTime}&autoplay=1&speed=4`);
    await until(
      () => document.getElementById('app')?.dataset.coinChain === '3' && !document.querySelector('.bonus-chain')?.hidden,
      'B1 coin chain x3 in HUD',
      undefined,
      30000,
    );
    const chainText = await gp.textContent('.bonus-chain');
    if (chainText?.trim() !== 'x3') throw new Error(`B1 chain badge expected x3, got ${chainText}`);
    await shot({ path: `${OUT}/36a-bonus-chain-x3.png` });

    // 36b: B2 hourglass time-cube "+5 s" toast in HUD (L15 Münzrausch)
    // Start fresh with rockets (no autoplay so player rocket input is enabled) and aim toward a buried time cube.
    await load(`?level=${PROOF_LEVELS.bonusChainTime}&items=rocket:20&speed=1`);
    let gotToast = false;
    let lastRocketLaunch = 0;
    for (let stepIdx = 0; stepIdx < 400; stepIdx++) {
      const stateInfo = await gp.evaluate(() => {
        const timerEl = document.querySelector('.bonus-timer');
        const toastEl = document.querySelector('.bonus-time-toast');
        const tr = timerEl?.getBoundingClientRect();
        const br = toastEl?.getBoundingClientRect();
        return {
          timeBonuses: Number(document.getElementById('app')?.dataset.timeBonuses ?? 0),
          toastVisible: !toastEl?.hidden,
          toastText: toastEl?.textContent?.trim() ?? '',
          status: document.getElementById('app')?.dataset.status ?? '',
          items: document.getElementById('app')?.dataset.items ?? '',
          timerRect: tr ? { left: tr.left, right: tr.right, top: tr.top, bottom: tr.bottom } : null,
          toastRect: br ? { left: br.left, right: br.right, top: br.top, bottom: br.bottom } : null,
        };
      });
      if (stateInfo.timeBonuses >= 1 && stateInfo.toastVisible && stateInfo.toastText.includes('+5 s')) {
        if (!stateInfo.timerRect || !stateInfo.toastRect) {
          throw new Error(`B2 missing rects: timer=${JSON.stringify(stateInfo.timerRect)} toast=${JSON.stringify(stateInfo.toastRect)}`);
        }
        const overlaps =
          stateInfo.timerRect.left < stateInfo.toastRect.right &&
          stateInfo.timerRect.right > stateInfo.toastRect.left &&
          stateInfo.timerRect.top < stateInfo.toastRect.bottom &&
          stateInfo.timerRect.bottom > stateInfo.toastRect.top;
        if (overlaps) {
          throw new Error(
            `B2 time toast overlaps bonus timer: timer=${JSON.stringify(stateInfo.timerRect)} toast=${JSON.stringify(stateInfo.toastRect)}`,
          );
        }
        gotToast = true;
        await shot({ path: `${OUT}/36b-bonus-time-toast.png` });
        break;
      }
      if (stateInfo.status === 'won') throw new Error(`L15 ended before a time cube was destroyed (timeBonuses=${stateInfo.timeBonuses})`);
      const m = stateInfo.items.match(/rocket:(\d+)/);
      if (m && Number(m[1]) > 0 && stepIdx - lastRocketLaunch >= 4) {
        lastRocketLaunch = stepIdx;
        await launchRocketAtShape('time').catch(() => {});
      }
      await run(30);
    }
    const toastText = await gp.textContent('.bonus-time-toast');
    if (!gotToast) {
      throw new Error(`B2 time toast never became visible (+5 s), last text=${toastText}`);
    }

    // 36c: L38 (B3 chainRockets) — harvest 1 rocket from surface rocket cubes, launch it once,
    // verify chain explosion triggers >= 2 explosions total from a single launch.
    await load(`?level=${PROOF_LEVELS.bonusChainRocket}&rocketdemo=1&speed=0.5`);
    await gp.tap('.row-front .cell[data-col="1"]');
    await until(() => Number(document.getElementById('app')?.dataset.found ?? 0) >= 1, 'L38 found rocket', undefined, 15000);
    // Stop cannon so only our rocket fires next.
    if ((await ds('slots')).split(',')[0] === 'cannon') await swipe('.slot[data-slot="0"]', 70);
    await until(() => document.getElementById('app')?.dataset.projectiles === '0', 'L38 projectiles clear', undefined, 10000);
    await launchRocketAtShape();
    await until(
      () => Number(document.getElementById('app')?.dataset.explosions ?? 0) >= 2,
      'B3 chain rocket follow-up explosion',
      undefined,
      15000,
    );
    const chainExplosions = Number(await ds('explosions'));
    await shot({ path: `${OUT}/36c-bonus-chain-rocket.png` });

    // 36d: L27 (B4 treasure core) — pause rotation with a small drag and strip covering layers along the camera ray
    // until the gold treasure core is directly camera-visible inside the crater.
    await load(`?level=${PROOF_LEVELS.bonusTreasure}&items=rocket:20&speed=2`);
    let treasureVis = 0;
    for (let stepIdx = 0; stepIdx < 120; stepIdx++) {
      const info = await gp.evaluate(() => ({
        tv: Number(document.getElementById('app')?.dataset.treasureVisible ?? 0),
        proj: Number(document.getElementById('app')?.dataset.projectiles ?? 0),
        status: document.getElementById('app')?.dataset.status ?? '',
        items: document.getElementById('app')?.dataset.items ?? '',
      }));
      treasureVis = info.tv;
      if (treasureVis >= 1) break;
      if (info.status === 'won') throw new Error(`L27 ended before treasure core was visible (visible=${treasureVis})`);
      const m = info.items.match(/rocket:(\d+)/);
      if (m && Number(m[1]) > 0 && info.proj === 0) {
        // Keep the shape paused (2 s drag-release pause) so consecutive rockets carve a straight tunnel to the core.
        await gp.mouse.move(206, 240);
        await gp.mouse.down();
        await gp.mouse.move(214, 240, { steps: 3 });
        await gp.mouse.up();
        await launchRocketAtShape('treasure').catch(() => {});
      }
      await run(50);
    }
    if (treasureVis < 1) throw new Error(`B4 treasure core not camera-visible (visible=${treasureVis})`);
    await shot({ path: `${OUT}/36d-bonus-treasure-core.png` });

    console.log(
      `bonus-pack 36a-36d: B1 (${chainText?.trim()}), B2 (${toastText?.trim()}), B3 (${chainExplosions} chain explosions), B4 (${treasureVis} treasure cubes exposed) ok`,
    );
  });

  section('31', 'fun-motifs', 'page', async () => {
    // 31. Fun world motifs (flower W1, cactus W2, penguin W3, volcano W4) + Piñata core uncovered.
    await page.setViewportSize(phone.viewport);
    const motifs = [
      [1, 12, '31a-w1-flower.png'],
      [2, 34, '31b-w2-cactus.png'],
      [3, 55, '31c-w3-penguin.png'],
      [4, 79, '31d-w4-volcano.png'],
    ];
    for (const [world, level, file] of motifs) {
      await page.goto(`${BASE}?level=${level}`);
      await page.waitForSelector(`#app[data-screen="game"][data-level="${level}"][data-world="${world}"]`);
      const cubes = Number(
        await (await page.waitForFunction(() => Number(document.getElementById('app')?.dataset.cubes ?? 0) || null)).jsonValue(),
      );
      if (cubes <= 0) throw new Error(`fun-motifs 31: W${world} L${level} rendered 0 cubes`);
      await page.waitForTimeout(250);
      await capture(page, { path: `${OUT}/${file}` });
      console.log(`fun-motifs 31: W${world} L${level} (${file}) cubes=${cubes}`);
    }

    // Piñata (L17 Herzens-Piñata, 14x14x14): capture full form at start, then peel all non-heart
    // shell cannons (not #bf0062). When all 4 front cannons are heart-colored, dig by placing the
    // red cannon and swiping it down (discard) so the upright red 3D heart stands alone and intact.
    const pinataId = PROOF_LEVELS.pinata;
    await page.goto(`${BASE}?level=${pinataId}&speed=8`);
    await page.waitForSelector(`#app[data-screen="game"][data-level="${pinataId}"]`);
    const startCubes = Number(
      await (await page.waitForFunction(() => Number(document.getElementById('app')?.dataset.cubes ?? 0) || null)).jsonValue(),
    );
    await page.waitForTimeout(250);
    await capture(page, { path: `${OUT}/31e-pinata-start.png` });
    console.log(`fun-motifs 31: L${pinataId} pinata full start (31e-pinata-start.png) cubes=${startCubes}`);
    const heartHex = '#bf0062';
    const swipeSlotDown = async (slotIdx) => {
      const b = await page.locator(`.slots .slot[data-slot="${slotIdx}"]`).boundingBox();
      if (!b) return;
      const cx = b.x + b.width / 2;
      const cy = b.y + b.height / 2;
      await page.mouse.move(cx, cy);
      await page.mouse.down();
      await page.mouse.move(cx, cy + 75, { steps: 3 });
      await page.mouse.up();
    };
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      const state = await page.evaluate((hex) => {
        const app = document.getElementById('app');
        const cubes = Number(app?.dataset.cubes ?? Infinity);
        const status = app?.dataset.status ?? '';
        const slotEls = [...document.querySelectorAll('.slots .slot')];
        const freeSlotIdx = slotEls.findIndex((s) => !s.querySelector('.cannon'));
        const heartSlotIdx = slotEls.findIndex((s) => {
          const c = s.querySelector('.cannon');
          return c && getComputedStyle(c).getPropertyValue('--c').trim().toLowerCase() === hex;
        });
        const activeSlots = slotEls.filter((s) => s.querySelector('.cannon')).length;
        const readRow = (sel) =>
          [...document.querySelectorAll(sel)]
            .map((cell) => {
              const cannon = cell.querySelector('.cannon');
              if (!cannon) return null;
              return {
                col: Number(cell.dataset.col),
                color: getComputedStyle(cannon).getPropertyValue('--c').trim().toLowerCase(),
              };
            })
            .filter(Boolean);
        const front = readRow('.row-front .cell');
        const back = readRow('.row-back .cell');
        const backNonHeartCols = new Set(back.filter((c) => c.color !== hex).map((c) => c.col));
        const bestNonHeart =
          front.find((c) => c.color !== hex && backNonHeartCols.has(c.col)) ?? front.find((c) => c.color !== hex) ?? null;
        const digCol = front.find((c) => backNonHeartCols.has(c.col))?.col ?? null;
        return {
          cubes,
          status,
          freeSlotIdx,
          heartSlotIdx,
          activeSlots,
          nonHeartFrontCol: bestNonHeart?.col ?? null,
          digCol,
        };
      }, heartHex);
      if (state.status !== 'playing') break;
      if (state.heartSlotIdx >= 0) {
        await swipeSlotDown(state.heartSlotIdx);
        continue;
      }
      if (state.nonHeartFrontCol === null && state.digCol === null && state.activeSlots === 0) break;
      if (state.freeSlotIdx >= 0) {
        if (state.nonHeartFrontCol !== null) {
          await page.tap(`.row-front .cell[data-col="${state.nonHeartFrontCol}"]`);
        } else if (state.digCol !== null) {
          await page.tap(`.row-front .cell[data-col="${state.digCol}"]`);
          await swipeSlotDown(state.freeSlotIdx);
          continue;
        }
      }
      await page.waitForTimeout(30);
    }
    const peeledCubes = Number(await page.getAttribute('#app', 'data-cubes'));
    if (peeledCubes <= 0 || peeledCubes >= startCubes * 0.25) {
      throw new Error(`fun-motifs 31: L${pinataId} expected peeled heart core (<25%), got ${peeledCubes}/${startCubes}`);
    }
    await capture(page, { path: `${OUT}/31f-pinata-core.png` });
    console.log(`fun-motifs 31: L${pinataId} pinata peeled ${startCubes} -> ${peeledCubes} cubes (31f-pinata-core.png)`);
  });

  section('32', 'puzzle-niches', 'page', async () => {
    // 32. Niche puzzle levels: before tilting (default 28°), inner niche color is hidden;
    // after tilting to MAX_TILT (70°), inner niche floor/color is clearly visible.
    await page.setViewportSize(phone.viewport);
    const nicheCases = [
      [1, 11, '32a-l11-atrium-flat.png', '32b-l11-atrium-tilted.png'],
      [3, 54, '32c-l54-chalice-flat.png', '32d-l54-chalice-tilted.png'],
      [2, 33, '32e-l33-pavilion-flat.png', '32f-l33-pavilion-tilted.png'],
    ];
    for (const [world, level, flatFile, tiltedFile] of nicheCases) {
      await page.goto(`${BASE}?level=${level}`);
      await page.waitForSelector(`#app[data-screen="game"][data-level="${level}"][data-world="${world}"]`);
      const cubes = Number(
        await (await page.waitForFunction(() => Number(document.getElementById('app')?.dataset.cubes ?? 0) || null)).jsonValue(),
      );
      if (cubes <= 0) throw new Error(`puzzle-niches 32: L${level} rendered 0 cubes`);
      await page.waitForTimeout(250);
      const flatTilt = Number(await page.getAttribute('#app', 'data-tilt'));
      if (Math.abs(flatTilt) > 0.05) throw new Error(`puzzle-niches 32: L${level} expected flat tilt ~0, got ${flatTilt}`);
      await capture(page, { path: `${OUT}/${flatFile}` });

      // Drag downward to tilt to MAX_TILT (~0.733 rad, 70° effective elevation).
      await page.mouse.move(180, 220);
      await page.mouse.down();
      for (let i = 1; i <= 12; i++) await page.mouse.move(180, 220 + i * 20);
      await page.mouse.up();
      await page.waitForTimeout(250);
      const highTilt = Number(await page.getAttribute('#app', 'data-tilt'));
      if (highTilt < 0.7) throw new Error(`puzzle-niches 32: L${level} expected tilt >= 0.7 rad, got ${highTilt}`);
      await capture(page, { path: `${OUT}/${tiltedFile}` });
      console.log(
        `puzzle-niches 32: W${world} L${level} cubes=${cubes} tilt ${flatTilt.toFixed(2)} -> ${highTilt.toFixed(2)} (${flatFile}, ${tiltedFile})`,
      );
    }
  });

  section('37', 'two-stage-ice', 'page', async () => {
    // 37. R1 two-stage cubes (before/after first hits) + Frost-Panzer special level (Welt 3 card, start, ice break, autoplay win).
    await page.setViewportSize(phone.viewport);

    // 37a: R1 two-stage level (first twoStage level) at start — outer cubes with inner-color core dots.
    const r1LevelId = PROOF_LEVELS.twoStage;
    await page.goto(`${BASE}?level=${r1LevelId}`);
    await page.waitForSelector(`#app[data-screen="game"][data-level="${r1LevelId}"]`);
    const r1Start = await (
      await page.waitForFunction(() => {
        const app = document.getElementById('app');
        const left = Number(app?.dataset.twoStageLeft ?? 0);
        return left > 0 ? { left, hits: Number(app?.dataset.stageHits ?? 0) } : null;
      })
    ).jsonValue();
    if (r1Start.left <= 0 || r1Start.hits !== 0) {
      throw new Error(`two-stage-ice 37a: expected twoStageLeft>0 & stageHits=0, got ${JSON.stringify(r1Start)}`);
    }
    await page.waitForTimeout(250);
    await capture(page, { path: `${OUT}/37a-r1-before.png` });

    // 37b: that level with autoplay after first stage hits — inner colors revealed.
    await page.goto(`${BASE}?level=${r1LevelId}&autoplay=1&speed=4`);
    await page.waitForSelector(`#app[data-screen="game"][data-level="${r1LevelId}"]`);
    const r1After = await (
      await page.waitForFunction(
        (startLeft) => {
          const app = document.getElementById('app');
          const hits = Number(app?.dataset.stageHits ?? 0);
          const left = Number(app?.dataset.twoStageLeft ?? 0);
          return hits >= 15 && left < startLeft ? { hits, left } : null;
        },
        r1Start.left,
        { timeout: 25000 },
      )
    ).jsonValue();
    await capture(page, { path: `${OUT}/37b-r1-after-hit.png` });

    // 37c: Frost-Panzer in Welt 3 (Eiswelt) of the level list: locked before L55, unlocked at L55 with its own ice icon.
    await page.evaluate(() => {
      localStorage.setItem('color-cannons.tutorial.v1', JSON.stringify({ status: 'done' }));
      localStorage.setItem('color-cannons.progress.v1', JSON.stringify({ stars: { 54: 3 }, bestTimeMs: {} }));
    });
    await page.goto(BASE);
    await page.waitForSelector('#app[data-screen="list"]');
    const lockedBefore = await page.locator('.world-section[data-world="3"] .special-btn[data-special="frost-armor"].locked').count();
    if (lockedBefore !== 1) {
      throw new Error(`two-stage-ice 37c: expected frost-armor locked in world 3 before L55, got ${lockedBefore}`);
    }
    await page.evaluate(() => {
      localStorage.setItem('color-cannons.progress.v1', JSON.stringify({ stars: { 55: 3 }, bestTimeMs: {} }));
    });
    await page.goto(BASE);
    await page.waitForSelector('#app[data-screen="list"]');
    const frostBtn = page.locator('.world-section[data-world="3"] .special-btn[data-special="frost-armor"]:not(.locked)');
    if ((await frostBtn.count()) !== 1) {
      throw new Error('two-stage-ice 37c: expected frost-armor unlocked in world 3 after L55');
    }
    const frostIconSvg = await frostBtn.locator('.special-icon').innerHTML();
    if (!frostIconSvg.includes('polygon')) {
      throw new Error(`two-stage-ice 37c: expected ice crystal SVG icon, got ${frostIconSvg.slice(0, 80)}`);
    }
    await frostBtn.scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    await capture(page, { path: `${OUT}/37c-frost-list-w3.png` });

    // 37d: Frost-Panzer start (?special=frost-armor) — frosted outer shell in Welt 3 theme.
    await page.goto(`${BASE}?special=frost-armor`);
    await page.waitForSelector('#app[data-screen="game"][data-level="202"][data-world="3"]');
    const frostStart = await (
      await page.waitForFunction(() => {
        const app = document.getElementById('app');
        const ice = Number(app?.dataset.iceLeft ?? 0);
        return ice > 0 ? { ice, breaks: Number(app?.dataset.iceBreaks ?? 0) } : null;
      })
    ).jsonValue();
    if (frostStart.ice <= 0 || frostStart.breaks !== 0) {
      throw new Error(`two-stage-ice 37d: expected iceLeft>0 & iceBreaks=0, got ${JSON.stringify(frostStart)}`);
    }
    await page.waitForTimeout(250);
    await capture(page, { path: `${OUT}/37d-frost-start.png` });

    // 37e: Frost-Panzer mid-game — ice shells breaking on first hits.
    await page.goto(`${BASE}?special=frost-armor&autoplay=1&speed=4`);
    await page.waitForSelector('#app[data-screen="game"][data-level="202"]');
    const frostMid = await (
      await page.waitForFunction(
        (startIce) => {
          const app = document.getElementById('app');
          const breaks = Number(app?.dataset.iceBreaks ?? 0);
          const ice = Number(app?.dataset.iceLeft ?? 0);
          return breaks >= 25 && ice > 0 && ice < startIce ? { breaks, ice } : null;
        },
        frostStart.ice,
        { timeout: 25000 },
      )
    ).jsonValue();
    await capture(page, { path: `${OUT}/37e-frost-ice-break.png` });

    // 37f: Frost-Panzer autoplay win (fast-forward, `capture` draws the end frame).
    await page.goto(`${BASE}?special=frost-armor&autoplay=1&speed=8`);
    await page.waitForSelector('#app[data-screen="game"][data-level="202"]');
    await page.waitForSelector('#app[data-status="won"]', { timeout: 60000 });
    await page.waitForSelector('.overlay:not([hidden]) .win-card', { timeout: 10000 });
    const frostWin = await page.evaluate(() => ({
      cubes: Number(document.getElementById('app')?.dataset.cubes ?? -1),
      iceLeft: Number(document.getElementById('app')?.dataset.iceLeft ?? -1),
      iceBreaks: Number(document.getElementById('app')?.dataset.iceBreaks ?? 0),
      hasWinRockets: Boolean(document.querySelector('.overlay:not([hidden]) .win-rockets')),
    }));
    if (frostWin.cubes !== 0 || frostWin.iceLeft !== 0 || frostWin.iceBreaks <= 0 || frostWin.hasWinRockets) {
      throw new Error(`two-stage-ice 37f: unexpected win state ${JSON.stringify(frostWin)}`);
    }
    await page.waitForTimeout(200);
    await capture(page, { path: `${OUT}/37f-frost-win.png` });
    console.log(
      `two-stage-ice 37a-37f: R1 ${r1Start.left}->${r1After.left} (${r1After.hits} stageHits), Frost-Panzer ice ${frostStart.ice}->${frostMid.ice}->0 (${frostWin.iceBreaks} iceBreaks, win) ok`,
    );
  });

  section('38', 'fun-resonance-drill', 'game', async () => {
    // 38. Fun F1 Resonance & F2 Drill on real shipped Fun levels:
    //  - 38a: L29 (Kolosseum) start showing resonance marker icon
    //  - 38b: L29 resonance cascade in action (flash + burst + >= 3 connected same-color cubes cleared)
    //  - 38c: L23 (Obelisk) start showing drill marker icon
    //  - 38d: L23 drill tunnel in action (glowing bore beam + spinning drill cone + >= 5 tunnel cubes cleared)

    // 38a: resonance level start with resonance marker
    await load(`?level=${PROOF_LEVELS.funResonance}&speed=1`);
    await run(120);
    await shot({ path: `${OUT}/38a-resonance-mark.png` });

    // 38b: resonance cascade (speed 3 reaches the first resonance cube quickly while capturing the burst)
    await load(`?level=${PROOF_LEVELS.funResonance}&autoplay=1&speed=3`);
    await until(
      () =>
        Number(document.getElementById('app')?.dataset.resonances ?? 0) >= 1 &&
        Number(document.getElementById('app')?.dataset.resonanceCubes ?? 0) >= 3,
      'F1 resonance cascade triggered',
      undefined,
      45000,
    );
    const resonances = Number(await ds('resonances'));
    const resonanceCubes = Number(await ds('resonanceCubes'));
    await shot({ path: `${OUT}/38b-resonance-cascade.png` });

    // 38c: drill level start with drill marker
    await load(`?level=${PROOF_LEVELS.funDrill}&speed=1`);
    await run(120);
    await shot({ path: `${OUT}/38c-drill-mark.png` });

    // 38d: drill mid-bore. Speed 1 so the 0.55 s drill run is observable: stop ~0.2 s after the event.
    const drillMid = async (name) => {
      await until(() => Number(document.getElementById('app')?.dataset.drills ?? 0) >= 1, 'F2 drill triggered', undefined, 120000);
      await run(60);
      await shot({ path: `${OUT}/${name}` });
    };
    await load(`?level=${PROOF_LEVELS.funDrill}&autoplay=1&speed=1`);
    await drillMid('38d-drill-tunnel.png');
    // Order: cubes of the tunnel vanish while the tip passes, not all at once or before it. Early image above (~60 ms),
    // late image ~120 ms later; held tunnel cubes (still drawn, already gone from the grid) must fall between them and end at 0. The instance total is only logged: walls exposed by the tunnel add instances while tunnel cubes leave, so it does not fall monotonically.
    const early = await gp.evaluate(() => window.__cubeStats());
    await run(120);
    await shot({ path: `${OUT}/38f-drill-late.png` });
    const late = await gp.evaluate(() => window.__cubeStats());
    await run(600);
    const done = await gp.evaluate(() => window.__cubeStats());
    if (!(early.held >= 2 && late.held < early.held && done.held === 0)) {
      throw new Error(`drill 38: held tunnel cubes early/late/done ${early.held}/${late.held}/${done.held} (need early >= 2, falling, 0)`);
    }
    console.log(
      `drill 38 order: instances ${early.shown} -> ${late.shown} -> ${done.shown}, held ${early.held} -> ${late.held} -> ${done.held}`,
    );
    const drills = Number(await ds('drills'));
    const drillCubes = Number(await ds('drillCubes'));
    // 38e: same at 360 px width
    await gp.setViewportSize({ width: 360, height: 780 });
    await load(`?level=${PROOF_LEVELS.funDrill}&autoplay=1&speed=1`);
    await drillMid('38e-drill-tunnel-360.png');
    await gp.setViewportSize(phone.viewport);

    console.log(`fun-resonance-drill 38a-38d: F1 (${resonances}x, ${resonanceCubes} cubes), F2 (${drills}x, ${drillCubes} cubes) ok`);
  });

  section('39', 'special-sandstorm', 'page', async () => {
    // 39. Sandsturm special level (id 203, Wüste / Welt 2):
    //  - 39a: Card in World 2 locked before L30, unlocked via unlock-all with its own icon
    //  - 39b: Start before storm (calm, multi-color cubes & cannons, countdown banner)
    //  - 39c: During storm (uniform sand color on cubes & cannons, "Sandsturm!" banner, veil + reduced-motion check)
    //  - 39d: Autoplay win (3 stars, >= 1 storm experienced)
    await page.setViewportSize(phone.viewport);

    // 39a: Locked before L30, unlocked with unlock-all in World 2.
    await page.evaluate(() => {
      localStorage.removeItem('color-cannons.unlock-all.v1');
      localStorage.setItem('color-cannons.tutorial.v1', JSON.stringify({ status: 'done' }));
      localStorage.setItem('color-cannons.progress.v1', JSON.stringify({ stars: { 29: 3 }, bestTimeMs: {} }));
    });
    await page.goto(BASE);
    await page.waitForSelector('#app[data-screen="list"]');
    const lockedBefore = await page.locator('.world-section[data-world="2"] .special-btn[data-special="sandstorm"].locked').count();
    if (lockedBefore !== 1) {
      throw new Error(`special-sandstorm 39a: expected sandstorm locked in world 2 before L30, got ${lockedBefore}`);
    }
    await page.evaluate(() => {
      localStorage.setItem('color-cannons.unlock-all.v1', '1');
    });
    await page.goto(BASE);
    await page.waitForSelector('#app[data-screen="list"]');
    const sandBtn = page.locator('.world-section[data-world="2"] .special-btn[data-special="sandstorm"]:not(.locked)');
    if ((await sandBtn.count()) !== 1) {
      throw new Error('special-sandstorm 39a: expected sandstorm unlocked in world 2 with unlock-all');
    }
    const sandIconSvg = await sandBtn.locator('.special-icon').innerHTML();
    if (!sandIconSvg.includes('<path') || !sandIconSvg.includes('#c88c32')) {
      throw new Error(`special-sandstorm 39a: expected sandstorm SVG icon, got ${sandIconSvg.slice(0, 80)}`);
    }
    await sandBtn.scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    await capture(page, { path: `${OUT}/39a-sandstorm-list-w2.png` });

    // Clean unlock-all so subsequent sections start cleanly.
    await page.evaluate(() => localStorage.removeItem('color-cannons.unlock-all.v1'));

    // 39b: Start (?special=sandstorm) — calm phase before first storm.
    await page.goto(`${BASE}?special=sandstorm`);
    await page.waitForSelector('#app[data-screen="game"][data-level="203"][data-world="2"][data-sandstorm="calm"]');
    await page.waitForTimeout(250);
    const beforeInfo = await page.evaluate(() => {
      const app = document.getElementById('app');
      const cannons = [...document.querySelectorAll('.cannon:not(.joker)')].map((c) => c.style.getPropertyValue('--c').trim());
      const banner = document.querySelector('.sandstorm-banner');
      const veil = document.querySelector('.sandstorm-veil');
      return {
        cubeColors: Number(app?.dataset.cubeColors ?? 0),
        cannonColors: [...new Set(cannons.filter(Boolean))],
        bannerVisible: banner ? !banner.closest('.sandstorm-hud')?.hidden : false,
        bannerText: banner?.textContent?.trim() ?? '',
        veilHidden: veil ? veil.hidden : true,
      };
    });
    if (
      beforeInfo.cubeColors < 3 ||
      beforeInfo.cannonColors.length < 2 ||
      !beforeInfo.bannerVisible ||
      !beforeInfo.bannerText.includes('Sandsturm') ||
      !beforeInfo.veilHidden
    ) {
      throw new Error(`special-sandstorm 39b: unexpected pre-storm state ${JSON.stringify(beforeInfo)}`);
    }
    await capture(page, { path: `${OUT}/39b-sandstorm-before.png` });

    // 39c: During sandstorm (?special=sandstorm&autoplay=1&speed=4) — uniform sand color on cubes & cannons.
    await page.goto(`${BASE}?special=sandstorm&autoplay=1&speed=4`);
    await page.waitForSelector('#app[data-screen="game"][data-level="203"][data-sandstorm="on"]', { timeout: 20000 });
    await page.waitForTimeout(120);
    const duringInfo = await page.evaluate(() => {
      const app = document.getElementById('app');
      const cannons = [...document.querySelectorAll('.cannon:not(.joker)')].map((c) => c.style.getPropertyValue('--c').trim());
      const banner = document.querySelector('.sandstorm-banner');
      const veil = document.querySelector('.sandstorm-veil');
      return {
        sandstorm: app?.dataset.sandstorm ?? '',
        cubeColors: Number(app?.dataset.cubeColors ?? 0),
        cannonCount: cannons.length,
        cannonColors: [...new Set(cannons.filter(Boolean))],
        bannerActive: banner?.classList.contains('active') ?? false,
        bannerText: banner?.textContent?.trim() ?? '',
        veilHidden: veil ? veil.hidden : true,
      };
    });
    if (
      duringInfo.sandstorm !== 'on' ||
      duringInfo.cubeColors !== 1 ||
      duringInfo.cannonCount === 0 ||
      duringInfo.cannonColors.length !== 1 ||
      !duringInfo.bannerActive ||
      !duringInfo.bannerText.includes('Sandsturm!') ||
      duringInfo.veilHidden
    ) {
      throw new Error(`special-sandstorm 39c: unexpected storm state ${JSON.stringify(duringInfo)}`);
    }
    await capture(page, { path: `${OUT}/39c-sandstorm-during.png` });

    // Accessibility: prefers-reduced-motion dampens sandstorm particles and stops drift animations.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const reducedInfo = await page.evaluate(() => {
      const veil = document.querySelector('.sandstorm-veil');
      if (!veil) return null;
      const before = getComputedStyle(veil, '::before');
      return { animationName: before.animationName, opacity: Number(before.opacity) };
    });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    if (reducedInfo?.animationName !== 'none' || reducedInfo.opacity > 0.3) {
      throw new Error(`special-sandstorm 39c reduced-motion check failed: ${JSON.stringify(reducedInfo)}`);
    }

    // Post-storm calm phase: colors must be restored on both cubes and cannons.
    await page.waitForSelector('#app[data-screen="game"][data-level="203"][data-sandstorm="calm"]', { timeout: 15000 });
    await page.waitForTimeout(120);
    const afterInfo = await page.evaluate(() => {
      const app = document.getElementById('app');
      const cannons = [...document.querySelectorAll('.cannon:not(.joker)')].map((c) => c.style.getPropertyValue('--c').trim());
      const veil = document.querySelector('.sandstorm-veil');
      return {
        sandstorm: app?.dataset.sandstorm ?? '',
        sandstormEnds: Number(app?.dataset.sandstormEnds ?? 0),
        cubeColors: Number(app?.dataset.cubeColors ?? 0),
        cannonColors: [...new Set(cannons.filter(Boolean))],
        veilHidden: veil ? veil.hidden : true,
      };
    });
    if (
      afterInfo.sandstorm !== 'calm' ||
      afterInfo.sandstormEnds < 1 ||
      afterInfo.cubeColors < 3 ||
      afterInfo.cannonColors.length < 2 ||
      !afterInfo.veilHidden
    ) {
      throw new Error(`special-sandstorm 39c post-storm calm check failed: ${JSON.stringify(afterInfo)}`);
    }

    // 39d: Autoplay win (fast-forward, `capture` draws the end frame).
    await page.goto(`${BASE}?special=sandstorm&autoplay=1&speed=8`);
    await page.waitForSelector('#app[data-screen="game"][data-level="203"]');
    await page.waitForSelector('#app[data-status="won"]', { timeout: 60000 });
    await page.waitForSelector('.overlay:not([hidden]) .win-card', { timeout: 10000 });
    const winInfo = await page.evaluate(() => ({
      cubes: Number(document.getElementById('app')?.dataset.cubes ?? -1),
      sandstormStarts: Number(document.getElementById('app')?.dataset.sandstormStarts ?? 0),
      veilHidden: document.querySelector('.sandstorm-veil')?.hidden ?? false,
      stars: document.querySelectorAll('.overlay:not([hidden]) .win-stars .star.lit').length,
    }));
    if (winInfo.cubes !== 0 || winInfo.sandstormStarts < 1 || !winInfo.veilHidden) {
      throw new Error(`special-sandstorm 39d: unexpected win state ${JSON.stringify(winInfo)}`);
    }
    await page.waitForTimeout(200);
    await capture(page, { path: `${OUT}/39d-sandstorm-win.png` });
    console.log(
      `special-sandstorm 39a-39d: W2 locked/unlock-all ok, pre cubeColors=${beforeInfo.cubeColors} cannons=${beforeInfo.cannonColors.length} -> storm cubeColors=${duringInfo.cubeColors} cannons=${duringInfo.cannonColors[0]} (reduced-motion opacity=${reducedInfo.opacity}) -> calm cubeColors=${afterInfo.cubeColors} cannons=${afterInfo.cannonColors.length}, win (${winInfo.sandstormStarts} storms) ok`,
    );
  });

  // 40. Spezial Blumenwiese: Blüten-Sporen (Welt 1 Kachel gesperrt vor L5 / offen ab L5, Start, Wurf+Ausbreitung, Autoplay-Sieg).
  section('40', 'special-spores', 'page', async () => {
    await resetStorageTutorialSeen(page);
    const sporeWallet = JSON.stringify({ coins: 200, items: { rocket: 2, turbo: 1, joker: 0 } });
    // 40a: Locked before Level 5, unlocked after Level 5 in World 1.
    await page.evaluate((w) => {
      localStorage.setItem('color-cannons.wallet.v1', w);
      localStorage.setItem('color-cannons.progress.v1', JSON.stringify({ stars: { 4: 3 }, bestTimeMs: {} }));
    }, sporeWallet);
    await page.goto(BASE);
    await page.waitForSelector('#app[data-screen="list"]');
    const lockedBefore = await page.locator('.world-section[data-world="1"] .special-btn[data-special="spores"].locked').count();
    if (lockedBefore !== 1) {
      throw new Error(`special-spores 40a: expected spores locked in world 1 before L5, got ${lockedBefore}`);
    }
    await page.evaluate(() => {
      localStorage.setItem('color-cannons.progress.v1', JSON.stringify({ stars: { 5: 3 }, bestTimeMs: {} }));
    });
    await page.goto(BASE);
    await page.waitForSelector('#app[data-screen="list"]');
    const sporeBtn = page.locator('.world-section[data-world="1"] .special-btn[data-special="spores"]:not(.locked)');
    if ((await sporeBtn.count()) !== 1) {
      throw new Error('special-spores 40a: expected spores unlocked in world 1 after L5');
    }
    const sporeIconSvg = await sporeBtn.locator('.special-icon').innerHTML();
    if (!sporeIconSvg.includes('<circle') || !sporeIconSvg.includes('#ffd84a')) {
      throw new Error(`special-spores 40a: expected spores SVG icon, got ${sporeIconSvg.slice(0, 80)}`);
    }
    await sporeBtn.scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    await capture(page, { path: `${OUT}/40a-spores-list-w1.png` });

    // 40b: Clicking unlocked card skips shop even with 200 coins, shows only decay slot with ∞, hides board.
    await sporeBtn.click();
    await page.waitForSelector('#app[data-screen="game"][data-level="204"][data-mode="spores-only"][data-world="1"]');
    await page.waitForTimeout(200);
    const startUi = await page.evaluate(() => ({
      boardHidden: document.querySelector('.board')?.hidden ?? false,
      rocketHidden: document.querySelector('.item-slot[data-item="rocket"]')?.hidden ?? false,
      turboHidden: document.querySelector('.item-slot[data-item="turbo"]')?.hidden ?? false,
      jokerHidden: document.querySelector('.item-slot[data-item="joker"]')?.hidden ?? false,
      decayHidden: document.querySelector('.item-slot[data-item="decay"]')?.hidden ?? true,
      decayEmpty: document.querySelector('.item-slot[data-item="decay"]')?.classList.contains('empty') ?? true,
      decayCount: document.querySelector('.item-slot[data-item="decay"] .item-count')?.textContent?.trim() ?? '',
      cubes: Number(document.getElementById('app')?.dataset.cubes ?? 0),
    }));
    if (
      !startUi.boardHidden ||
      !startUi.rocketHidden ||
      !startUi.turboHidden ||
      !startUi.jokerHidden ||
      startUi.decayHidden ||
      startUi.decayEmpty ||
      startUi.decayCount !== '∞' ||
      startUi.cubes < 100
    ) {
      throw new Error(`special-spores 40b: unexpected start UI ${JSON.stringify(startUi)}`);
    }
    await capture(page, { path: `${OUT}/40b-spores-start.png` });

    // 40c: Drag spores onto the flower and observe infection + golden pollen spread, wallet untouched.
    const decaySlot = await (await page.$('.item-slot[data-item="decay"]')).boundingBox();
    if (!decaySlot) throw new Error('special-spores 40c: missing decay slot');
    const center = await page.evaluate(() => JSON.parse(document.getElementById('app')?.dataset.shapeCenter ?? '[206,339]'));
    const aimPoints = [
      { x: center[0], y: center[1] - 40 },
      { x: center[0] - 28, y: center[1] - 25 },
      { x: center[0] + 28, y: center[1] - 25 },
      { x: center[0], y: center[1] },
    ];
    let throwsDone = 0;
    for (const pt of aimPoints) {
      await page.mouse.move(decaySlot.x + decaySlot.width / 2, decaySlot.y + decaySlot.height / 2);
      await page.mouse.down();
      let aimed = false;
      for (const candidate of [pt, await page.evaluate(() => window.__pickableCubeScreen?.())]) {
        if (!candidate) continue;
        await page.mouse.move(candidate.x, candidate.y + 48, { steps: 6 });
        await page.waitForTimeout(80);
        const aimVal = await page.getAttribute('#app', 'data-aim');
        if (/^\d+,\d+,\d+$/.test(aimVal ?? '')) {
          aimed = true;
          break;
        }
      }
      await page.mouse.up();
      if (!aimed) continue;
      throwsDone++;
      await page.waitForFunction((n) => Number(document.getElementById('app')?.dataset.sporesUsed ?? 0) >= n, throwsDone, {
        timeout: 10000,
      });
      await page.waitForTimeout(450);
      const infNow = Number((await page.getAttribute('#app', 'data-infected-now')) ?? 0);
      const infTot = Number((await page.getAttribute('#app', 'data-infected')) ?? 0);
      if (infNow >= 3 || infTot >= 4) break;
    }
    try {
      await page.waitForFunction(() => Number(document.getElementById('app')?.dataset.infected ?? 0) >= 3, undefined, { timeout: 15000 });
    } catch (err) {
      const snap = await page.evaluate(() => ({ ...document.getElementById('app')?.dataset }));
      throw new Error(`special-spores 40c timeout waiting for infected>=3: ${JSON.stringify(snap)} (${err.message})`);
    }
    const spreadInfo = await page.evaluate(() => ({
      sporesUsed: Number(document.getElementById('app')?.dataset.sporesUsed ?? 0),
      infected: Number(document.getElementById('app')?.dataset.infected ?? 0),
      infectedNow: Number(document.getElementById('app')?.dataset.infectedNow ?? 0),
      infectionTint: document.getElementById('app')?.dataset.infectionTint ?? '',
      count: document.querySelector('.item-slot[data-item="decay"] .item-count')?.textContent?.trim() ?? '',
      wallet: localStorage.getItem('color-cannons.wallet.v1'),
    }));
    if (
      spreadInfo.sporesUsed < 1 ||
      spreadInfo.infected < 2 ||
      spreadInfo.infectionTint !== '#ffd84a' ||
      spreadInfo.count !== '∞' ||
      spreadInfo.wallet !== sporeWallet
    ) {
      throw new Error(`special-spores 40c: unexpected spread state ${JSON.stringify(spreadInfo)}`);
    }
    await capture(page, { path: `${OUT}/40c-spores-spread.png` });

    // 40e: Transition spores-only -> level list -> normal Level 1 restores board, full item bar, and original decay stock.
    await page.click('.hud-back');
    await page.waitForSelector('#app[data-screen="list"]');
    await page.click('.level-btn[data-level="1"]');
    await page.waitForSelector('.shop-start');
    await page.click('.shop-start');
    await page.waitForSelector('#app[data-screen="game"][data-level="1"][data-mode="normal"]');
    await page.waitForTimeout(200);
    const normalUi = await page.evaluate(() => {
      const decaySlot = document.querySelector('.item-slot[data-item="decay"]');
      const decayCountEl = decaySlot?.querySelector('.item-count');
      return {
        boardHidden: document.querySelector('.board')?.hidden ?? true,
        rocketHidden: document.querySelector('.item-slot[data-item="rocket"]')?.hidden ?? true,
        turboHidden: document.querySelector('.item-slot[data-item="turbo"]')?.hidden ?? true,
        jokerHidden: document.querySelector('.item-slot[data-item="joker"]')?.hidden ?? true,
        decayHidden: decaySlot?.hidden ?? true,
        decayInfinite: decayCountEl?.classList.contains('infinite') ?? true,
        decayCount: decayCountEl?.textContent?.trim() ?? '',
        decayLabel: decaySlot?.getAttribute('aria-label') ?? '',
        decayIconHasPollen: decaySlot?.querySelector('svg')?.outerHTML.includes('#ffd84a') ?? true,
        sporesUsed: Number(document.getElementById('app')?.dataset.sporesUsed ?? -1),
        wallet: localStorage.getItem('color-cannons.wallet.v1'),
      };
    });
    if (
      normalUi.boardHidden ||
      normalUi.rocketHidden ||
      normalUi.turboHidden ||
      normalUi.jokerHidden ||
      !normalUi.decayHidden ||
      normalUi.decayInfinite ||
      normalUi.decayCount !== '0' ||
      normalUi.decayLabel !== 'Blüten-Sporen' ||
      normalUi.sporesUsed !== 0 ||
      normalUi.wallet !== sporeWallet
    ) {
      throw new Error(`special-spores 40e: normal level not restored after spores ${JSON.stringify(normalUi)}`);
    }
    await capture(page, { path: `${OUT}/40e-spores-to-normal.png` });

    // 40e (part 2): Transition spores-only (World 1, pollen tint) -> World 2 level (L28) resets data-infection-tint to DECAY_TINT (#2e6b0f).
    await page.evaluate(() => localStorage.setItem('color-cannons.unlock-all.v1', '1'));
    await page.goto(BASE);
    await page.waitForSelector('#app[data-screen="list"]');
    await page.locator('.world-section[data-world="1"] .special-btn[data-special="spores"]:not(.locked)').click();
    await page.waitForSelector('#app[data-screen="game"][data-level="204"][data-mode="spores-only"][data-world="1"]');
    const beforeW2Tint = await page.getAttribute('#app', 'data-infection-tint');
    if (beforeW2Tint !== '#ffd84a') {
      throw new Error(`special-spores 40e: expected pollen tint #ffd84a in spores before W2 switch, got ${beforeW2Tint}`);
    }
    await page.click('.hud-back');
    await page.waitForSelector('#app[data-screen="list"]');
    await page.click('.level-btn[data-level="28"]');
    await page.waitForSelector('.shop-start');
    await page.click('.shop-start');
    await page.waitForSelector('#app[data-screen="game"][data-level="28"][data-mode="normal"][data-world="2"]');
    await page.waitForTimeout(200);
    const w2Ui = await page.evaluate(() => ({
      world: document.getElementById('app')?.dataset.world ?? '',
      infectionTint: document.getElementById('app')?.dataset.infectionTint ?? '',
      boardHidden: document.querySelector('.board')?.hidden ?? true,
      decayCount: document.querySelector('.item-slot[data-item="decay"] .item-count')?.textContent?.trim() ?? '',
      wallet: localStorage.getItem('color-cannons.wallet.v1'),
    }));
    if (
      w2Ui.world !== '2' ||
      w2Ui.infectionTint !== '#2e6b0f' ||
      w2Ui.boardHidden ||
      w2Ui.decayCount !== '0' ||
      w2Ui.wallet !== sporeWallet
    ) {
      throw new Error(`special-spores 40e: World 2 level did not reset infection tint after spores ${JSON.stringify(w2Ui)}`);
    }
    await capture(page, { path: `${OUT}/40e-spores-to-w2.png` });
    await page.evaluate(() => localStorage.removeItem('color-cannons.unlock-all.v1'));

    // 40d: Autoplay win at speed=8 -> win card, progress.v1[204] saved, wallet.v1.items untouched.
    await page.goto(`${BASE}?special=spores&autoplay=1&speed=8`);
    await page.waitForSelector('#app[data-screen="game"][data-level="204"][data-mode="spores-only"]');
    await page.waitForSelector('#app[data-status="won"]', { timeout: 60000 });
    await page.waitForSelector('.overlay:not([hidden]) .win-card', { timeout: 10000 });
    const winInfo = await page.evaluate(() => {
      const app = document.getElementById('app');
      const progress = JSON.parse(localStorage.getItem('color-cannons.progress.v1') ?? '{}');
      const wallet = JSON.parse(localStorage.getItem('color-cannons.wallet.v1') ?? '{}');
      return {
        cubes: Number(app?.dataset.cubes ?? -1),
        sporesUsed: Number(app?.dataset.sporesUsed ?? 0),
        decayed: Number(app?.dataset.decayed ?? 0),
        stars204: progress.stars?.[204],
        walletItems: wallet.items,
        hasWinSpores: Boolean(document.querySelector('.overlay:not([hidden]) .win-spores')),
        hasWinRockets: Boolean(document.querySelector('.overlay:not([hidden]) .win-rockets')),
      };
    });
    if (
      winInfo.cubes !== 0 ||
      winInfo.sporesUsed < 1 ||
      winInfo.decayed !== startUi.cubes ||
      !winInfo.stars204 ||
      winInfo.stars204 < 1 ||
      winInfo.walletItems?.decay !== undefined ||
      winInfo.walletItems?.rocket !== 2 ||
      !winInfo.hasWinSpores ||
      winInfo.hasWinRockets
    ) {
      throw new Error(`special-spores 40d: unexpected win state ${JSON.stringify(winInfo)}`);
    }
    await page.waitForTimeout(200);
    await capture(page, { path: `${OUT}/40d-spores-win.png` });
    console.log(
      `special-spores 40a-40e: W1 locked<L5 / open>=L5 ok, skips shop, ∞ decay, pollen tint=${spreadInfo.infectionTint}, spread infected=${spreadInfo.infected}, switch->normal restores board+items+decay=2, switch->W2 resets tint=${w2Ui.infectionTint}, autoplay win (${winInfo.sporesUsed} spores, ${winInfo.stars204}*, .win-spores, wallet items untouched) ok`,
    );
  });

  // 41. All worlds special-level overview: show each world's special level in the list and win each automatically.
  section('41', 'all-specials-4worlds', 'page', async () => {
    await resetStorageTutorialSeen(page);
    await page.evaluate(() => {
      localStorage.setItem('color-cannons.unlock-all.v1', '1');
    });
    const specials = PROOF_LEVELS.specials.map((sp) => ({
      ...sp,
      auto: sp.mode === 'rockets-only' ? 'rockets' : 'bot',
    }));
    await page.goto(BASE);
    await page.waitForSelector('#app[data-screen="list"]');
    const counts = await page.evaluate(() => ({
      regular: document.querySelectorAll('.level-btn').length,
      special: document.querySelectorAll('.special-btn').length,
    }));
    if (counts.regular !== PROOF_LEVELS.levelCount || counts.special !== PROOF_LEVELS.specialCount) {
      throw new Error(
        `all-specials-4worlds 41: expected ${PROOF_LEVELS.levelCount} regular + ${PROOF_LEVELS.specialCount} special cards, got ${JSON.stringify(counts)}`,
      );
    }
    if (specials.length !== PROOF_LEVELS.specialCount) {
      throw new Error(`all-specials-4worlds 41: proof covers ${specials.length} of ${PROOF_LEVELS.specialCount} special levels`);
    }
    const summary = [];
    for (const sp of specials) {
      await page.goto(BASE);
      await page.waitForSelector('#app[data-screen="list"]');
      const card = page.locator(`.world-section[data-world="${sp.world}"] .special-btn[data-special="${sp.slug}"]:not(.locked)`);
      if ((await card.count()) !== 1) {
        throw new Error(`all-specials-4worlds 41: missing unlocked ${sp.slug} in world ${sp.world}`);
      }
      await card.scrollIntoViewIfNeeded();
      await page.waitForTimeout(120);
      await capture(page, { path: `${OUT}/41-w${sp.world}-list-${sp.slug}.png` });

      if (sp.auto === 'bot') {
        await page.goto(`${BASE}?special=${sp.slug}&autoplay=1&speed=8`);
        await page.waitForSelector(`#app[data-screen="game"][data-level="${sp.id}"][data-world="${sp.world}"]`);
        await page.waitForSelector('#app[data-status="won"]', { timeout: 60000 });
        await page.waitForSelector('.overlay:not([hidden]) .win-card', { timeout: 10000 });
      } else {
        await page.goto(`${BASE}?special=${sp.slug}&speed=8`);
        await page.waitForSelector(`#app[data-screen="game"][data-level="${sp.id}"][data-world="${sp.world}"]`);
        await page.waitForTimeout(150);
        const rSlot = await (await page.$('.item-slot[data-item="rocket"]')).boundingBox();
        for (let shot = 1; shot <= 50; shot++) {
          if ((await page.getAttribute('#app', 'data-status')) === 'won') break;
          if (!rSlot) {
            await page.waitForTimeout(80);
            continue;
          }
          const prevEx = Number((await page.getAttribute('#app', 'data-explosions')) ?? 0);
          await page.mouse.move(rSlot.x + rSlot.width / 2, rSlot.y + rSlot.height / 2);
          await page.mouse.down();
          const target = await page.evaluate(() => window.__pickableCubeScreen?.());
          if (!target) {
            await page.mouse.up();
            await page.waitForTimeout(80);
            continue;
          }
          await page.mouse.move(target.x, target.y + 48, { steps: 4 });
          await page.mouse.up();
          await page.waitForFunction(
            (n) =>
              document.getElementById('app').dataset.status === 'won' || Number(document.getElementById('app').dataset.explosions ?? 0) > n,
            prevEx,
            { timeout: 15000 },
          );
          await page.waitForTimeout(50);
        }
        await page.waitForSelector('#app[data-status="won"] .win-card', { timeout: 10000 });
      }
      const stars = await page.evaluate((id) => {
        const p = JSON.parse(localStorage.getItem('color-cannons.progress.v1') ?? '{}');
        return p.stars?.[id] ?? 0;
      }, sp.id);
      if (stars < 1) throw new Error(`all-specials-4worlds 41: ${sp.slug} did not save stars`);
      await page.waitForTimeout(150);
      await capture(page, { path: `${OUT}/41-w${sp.world}-win-${sp.slug}.png` });
      summary.push(`W${sp.world}:${sp.slug}=${stars}*`);
    }
    await page.evaluate(() => localStorage.removeItem('color-cannons.unlock-all.v1'));
    console.log(`all-specials-4worlds 41: ${counts.regular} regular + ${counts.special} special (${summary.join(', ')}) ok`);
  });

  // 42: R2 lock stones (first lockStones level): visible gray lock stones before unlock, unlocked & vanished after key color cleared, autoplay win.
  section('42', 'lock-stones', 'page', async () => {
    const lockLevelId = PROOF_LEVELS.lockStones;
    await page.setViewportSize(phone.viewport);
    await page.goto(`${BASE}?level=${lockLevelId}`);
    await page.waitForSelector(`#app[data-screen="game"][data-level="${lockLevelId}"]`);
    await page.waitForTimeout(250);
    const beforeInfo = await page.evaluate(() => {
      const app = document.getElementById('app');
      return {
        cubes: Number(app?.dataset.cubes ?? 0),
        lockStonesLeft: Number(app?.dataset.lockStonesLeft ?? 0),
        lockStonesUnlocked: Number(app?.dataset.lockStonesUnlocked ?? 0),
      };
    });
    if (beforeInfo.lockStonesLeft <= 0 || beforeInfo.lockStonesUnlocked !== 0) {
      throw new Error(`lock-stones 42a: expected locked stones at start, got ${JSON.stringify(beforeInfo)}`);
    }
    await capture(page, { path: `${OUT}/42a-lock-stones-before.png` });

    // 42b: Autoplay clears the key color -> all lock stones unlock & vanish, exposing the core.
    await page.goto(`${BASE}?level=${lockLevelId}&autoplay=1&speed=16`);
    await page.waitForSelector(`#app[data-screen="game"][data-level="${lockLevelId}"]`);
    await page.waitForFunction(
      () => {
        const app = document.getElementById('app');
        return Number(app?.dataset.lockStonesUnlocked ?? 0) > 0 && Number(app?.dataset.lockStonesLeft ?? -1) === 0;
      },
      null,
      { timeout: 120000 },
    );
    await page.waitForTimeout(120);
    const unlockedInfo = await page.evaluate(() => {
      const app = document.getElementById('app');
      return {
        cubes: Number(app?.dataset.cubes ?? -1),
        lockStonesLeft: Number(app?.dataset.lockStonesLeft ?? -1),
        lockStonesUnlocked: Number(app?.dataset.lockStonesUnlocked ?? 0),
      };
    });
    if (unlockedInfo.lockStonesLeft !== 0 || unlockedInfo.lockStonesUnlocked !== beforeInfo.lockStonesLeft) {
      throw new Error(`lock-stones 42b: expected all ${beforeInfo.lockStonesLeft} stones unlocked, got ${JSON.stringify(unlockedInfo)}`);
    }
    await capture(page, { path: `${OUT}/42b-lock-stones-unlocked.png` });

    // 42c: Autoplay finishes the level after unlocking.
    await page.waitForSelector('#app[data-status="won"]', { timeout: 60000 });
    await page.waitForSelector('.overlay:not([hidden]) .win-card', { timeout: 10000 });
    const winInfo = await page.evaluate(() => ({
      cubes: Number(document.getElementById('app')?.dataset.cubes ?? -1),
      lockStonesLeft: Number(document.getElementById('app')?.dataset.lockStonesLeft ?? -1),
      stars: Number(document.getElementById('app')?.dataset.stars ?? 0),
    }));
    if (winInfo.cubes !== 0 || winInfo.lockStonesLeft !== 0) {
      throw new Error(`lock-stones 42c: unexpected win state ${JSON.stringify(winInfo)}`);
    }
    await page.waitForTimeout(200);
    await capture(page, { path: `${OUT}/42c-lock-stones-win.png` });
    console.log(
      `lock-stones 42a-42c: L${lockLevelId} start stones=${beforeInfo.lockStonesLeft} -> unlocked=${unlockedInfo.lockStonesUnlocked} (cubes left=${unlockedInfo.cubes}) -> win ok`,
    );
  });

  // 43. F5 Farb-Combo (Fun): L5 (Zauberwürfel) triggers Farb-Combo banner + glowing combo slots, then autoplay wins with 3*.
  section('46', 'mechanic-markers', 'game', async () => {
    // 46: cell markers are camera-facing symbols (>= 24 CSS px on screen at 412 px), readable on any cube colour.
    const cases = [
      ['a', 'resonance', `?level=${PROOF_LEVELS.funResonance}&speed=1`],
      ['b', 'drill', `?level=${PROOF_LEVELS.funDrill}&speed=1`],
      ['c', 'coin', `?level=${PROOF_LEVELS.bonusChainTime}&speed=1`],
      ['d', 'treasure', `?level=${PROOF_LEVELS.bonusTreasure}&speed=2`],
      ['e', 'rocket', `?level=${PROOF_LEVELS.fun}&rocketdemo=1&speed=1`],
    ];
    const seen = [];
    for (const [letter, mark, query] of cases) {
      await load(query);
      await run(150);
      const sizes = await gp.evaluate(() => window.__markerSizes?.() ?? []);
      const mine = sizes.filter((s) => s.mark === mark);
      if (mine.length === 0) throw new Error(`markers 46${letter}: no ${mark} symbol shown (${JSON.stringify(sizes.slice(0, 3))})`);
      const min = Math.min(...mine.map((s) => s.px));
      if (min < 24) throw new Error(`markers 46${letter}: ${mark} symbol only ${min.toFixed(1)} px (< 24)`);
      seen.push(`${mark} n=${mine.length} min ${min.toFixed(1)} px`);
      await shot({ path: `${OUT}/46${letter}-marker-${mark}.png` });
    }
    console.log(`markers 46a-46e: ${seen.join('; ')}`);
  });

  section('47', 'mechanic-locks', 'page', async () => {
    // 47: locked column (first lockedColumn level) shows a cage + "noch N", cage falls away on unlock; lock stones (first lockStones level) show the HUD counter.
    const keyChips = (p) =>
      p.evaluate(() => ({
        chips: [...document.querySelectorAll('.key-chip')].map((c) => ({
          color: Number(c.dataset.keyColor),
          left: Number(c.dataset.keyLeft),
          text: c.textContent.trim(),
        })),
        counts: (document.getElementById('app')?.dataset.colorCounts ?? '').split(',').map(Number),
        badge: document.querySelector('.cell[data-col].col-locked .key-left')?.textContent ?? null,
        grids: document.querySelectorAll('.cell.col-locked > .col-lock-grid').length,
      }));
    const layout = (p) =>
      p.evaluate(() => {
        const overlaps = (a, b) => a.right > b.left + 1 && a.left < b.right - 1 && a.bottom > b.top + 1 && a.top < b.bottom - 1;
        const hud = document.querySelector('.hud')?.getBoundingClientRect();
        const barEl = document.querySelector('.item-bar');
        const bar = barEl && !barEl.hidden ? barEl.getBoundingClientRect() : null;
        const slots = [...document.querySelectorAll('.slots .slot')].map((e) => e.getBoundingClientRect());
        const chips = [...document.querySelectorAll('.key-chip')].map((e) => e.getBoundingClientRect());
        const badge = document.querySelector('.col-lock-badge')?.getBoundingClientRect();
        const grids = [...document.querySelectorAll('.cell.col-locked > .col-lock-grid')].map((e) => e.getBoundingClientRect());
        const other = [...document.querySelectorAll('.row-front .cell:not(.col-locked), .row-back .cell:not(.col-locked)')].map((e) =>
          e.getBoundingClientRect(),
        );
        const inHud = (r) =>
          hud && r.left >= hud.left - 1 && r.right <= hud.right + 1 && r.top >= hud.top - 1 && r.bottom <= hud.bottom + 1;
        return {
          chipsInHud: chips.every(inHud),
          chipsClear: chips.every((c) => !(bar && overlaps(c, bar))),
          gridsClear: grids.every(
            (g) =>
              !slots.some((s) => overlaps(g, s)) &&
              !other.some((o) => overlaps(g, o)) &&
              !(bar && overlaps(g, bar)) &&
              !(hud && overlaps(g, hud)),
          ),
          badgeInGrid:
            !badge ||
            grids.some(
              (g) => badge.left >= g.left - 1 && badge.right <= g.right + 1 && badge.top >= g.top - 1 && badge.bottom <= g.bottom + 1,
            ),
          nChips: chips.length,
          nGrids: grids.length,
        };
      });
    const vps = [
      { width: 412, height: 915, tag: '412x915' },
      { width: 360, height: 780, tag: '360x780' },
      { width: 1024, height: 768, tag: '1024x768' },
    ];
    const colLevel = PROOF_LEVELS.lockedColumn;
    const stoneLevel = PROOF_LEVELS.lockStones;
    // 47a/b: L16 locked column, then unlock via autoplay.
    await page.setViewportSize(phone.viewport);
    await page.goto(`${BASE}?level=${colLevel}`);
    await page.waitForSelector(`#app[data-screen="game"][data-level="${colLevel}"]`);
    await page.waitForTimeout(300);
    const start = await keyChips(page);
    const key = Number(await page.evaluate(() => document.getElementById('app').dataset.lockedColumnColor));
    if (
      start.grids !== 2 ||
      start.chips.length !== 1 ||
      start.chips[0].color !== key ||
      start.chips[0].left !== start.counts[key] ||
      start.badge !== `noch ${start.counts[key]}` ||
      start.counts[key] <= 0
    ) {
      throw new Error(`locks 47a: unexpected start ${JSON.stringify(start)}`);
    }
    await capture(page, { path: `${OUT}/47a-locked-column-cage.png` });
    for (const vp of vps) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(150);
      const l = await layout(page);
      if (!l.chipsInHud || !l.chipsClear || !l.gridsClear || !l.badgeInGrid || l.nChips !== 1 || l.nGrids !== 2) {
        throw new Error(`locks 47a (${vp.tag}): layout ${JSON.stringify(l)}`);
      }
      if (vp.width !== 412) await capture(page, { path: `${OUT}/47a-locked-column-${vp.tag}.png` });
    }
    await page.setViewportSize(phone.viewport);
    await page.goto(`${BASE}?level=${colLevel}&autoplay=1&speed=16`);
    await page.waitForSelector(`#app[data-screen="game"][data-level="${colLevel}"]`);
    await page.waitForFunction(() => Number(document.getElementById('app')?.dataset.columnUnlocks ?? 0) >= 1, null, { timeout: 90000 });
    await page.waitForFunction(() => document.querySelectorAll('.col-lock-grid').length === 0, null, { timeout: 5000 });
    const after = await keyChips(page);
    if (after.chips.length !== 0) throw new Error(`locks 47b: key chip stays after unlock ${JSON.stringify(after)}`);
    await capture(page, { path: `${OUT}/47b-locked-column-open.png` });
    // 47c: L10 lock stones counter.
    await page.goto(`${BASE}?level=${stoneLevel}`);
    await page.waitForSelector(`#app[data-screen="game"][data-level="${stoneLevel}"]`);
    await page.waitForTimeout(300);
    const stones = await keyChips(page);
    if (
      stones.chips.length < 1 ||
      stones.chips.some((c) => c.left !== stones.counts[c.color] || c.left <= 0 || c.text !== `noch ${c.left}`)
    ) {
      throw new Error(`locks 47c: unexpected stone counter ${JSON.stringify(stones)}`);
    }
    for (const vp of vps) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.waitForTimeout(150);
      const l = await layout(page);
      if (!l.chipsInHud || !l.chipsClear) throw new Error(`locks 47c (${vp.tag}): layout ${JSON.stringify(l)}`);
      if (vp.width !== 412) await capture(page, { path: `${OUT}/47c-lock-stones-${vp.tag}.png` });
    }
    await page.setViewportSize(phone.viewport);
    await page.waitForTimeout(150);
    await capture(page, { path: `${OUT}/47c-lock-stones-counter.png` });
    console.log(
      `locks 47a-47c: L${colLevel} key ${key} noch ${start.counts[key]} (cage x2, gone after unlock); L${stoneLevel} chips ${JSON.stringify(stones.chips)}`,
    );
  });

  section('43', 'fun-color-combo', 'page', async () => {
    const comboLevelId = PROOF_LEVELS.colorCombo;
    // Tap two same-color front-row cannons (picking the color pair with the most shots so the combo holds for seconds,
    // avoiding a race against the bot's brief 0.4 s opening window on L8 under SwiftShader).
    const tapSameColorPair = async (p) => {
      const cols = await p.evaluate(() => {
        const byColor = new Map();
        for (const cell of document.querySelectorAll('.row-front .cell')) {
          const cannon = cell.querySelector('.cannon[data-color]');
          if (!cannon || cannon.dataset.color === '') continue;
          const color = cannon.dataset.color;
          const shots = Number(cannon.querySelector('.shots')?.textContent ?? 0);
          const list = byColor.get(color) ?? [];
          list.push({ col: cell.dataset.col, shots });
          byColor.set(color, list);
        }
        let best = null;
        for (const list of byColor.values()) {
          if (list.length < 2) continue;
          list.sort((a, b) => b.shots - a.shots);
          const score = Math.min(list[0].shots, list[1].shots);
          if (!best || score > best.score) best = { score, cols: [list[0].col, list[1].col] };
        }
        return best?.cols ?? null;
      });
      if (!cols) throw new Error(`fun-color-combo: no same-color pair in front row of L${comboLevelId}`);
      for (const col of cols) await p.tap(`.row-front .cell[data-col="${col}"]`);
    };
    await resetStorageTutorialSeen(page);
    await page.goto(`${BASE}?level=${comboLevelId}`);
    await page.waitForSelector(`#app[data-screen="game"][data-level="${comboLevelId}"]`);
    await tapSameColorPair(page);
    await page.waitForFunction(
      () =>
        Number(document.getElementById('app')?.dataset.colorCombo ?? 0) >= 2 &&
        !document.querySelector('.combo-banner')?.hidden &&
        document.querySelectorAll('.slot.combo-fire').length >= 2,
      undefined,
      { timeout: 10000 },
    );
    const activeInfo = await page.evaluate(() => ({
      colorCombo: Number(document.getElementById('app')?.dataset.colorCombo ?? 0),
      colorCombos: Number(document.getElementById('app')?.dataset.colorCombos ?? 0),
      bannerText: document.querySelector('.combo-banner')?.textContent?.trim() ?? '',
      comboSlots: document.querySelectorAll('.slot.combo-fire').length,
    }));
    if (activeInfo.colorCombo < 2 || activeInfo.comboSlots < 2 || !activeInfo.bannerText.includes('Farb-Combo')) {
      throw new Error(`fun-color-combo 43a: expected active color combo, got ${JSON.stringify(activeInfo)}`);
    }
    await capture(page, { path: `${OUT}/43a-color-combo-active.png` });

    // 43a-360: Verify combo banner fits without overlapping HUD, item bar, or slots at 360 px width.
    const p360 = watch(await context.newPage());
    try {
      await p360.setViewportSize({ width: 360, height: 780 });
      await p360.goto(`${BASE}?level=${comboLevelId}`);
      await p360.waitForSelector(`#app[data-screen="game"][data-level="${comboLevelId}"]`);
      await tapSameColorPair(p360);
      await p360.waitForFunction(
        () => Number(document.getElementById('app')?.dataset.colorCombo ?? 0) >= 2 && !document.querySelector('.combo-banner')?.hidden,
        undefined,
        { timeout: 10000 },
      );
      const layout360 = await p360.evaluate(() => {
        const overlaps = (a, b) => a.right > b.left + 1 && a.left < b.right - 1 && a.bottom > b.top + 1 && a.top < b.bottom - 1;
        const banner = document.querySelector('.combo-banner').getBoundingClientRect();
        const hud = document.querySelector('.hud').getBoundingClientRect();
        const slots = document.querySelector('.slots').getBoundingClientRect();
        const itemBarEl = document.querySelector('.item-bar');
        const itemBar = itemBarEl && !itemBarEl.hidden ? itemBarEl.getBoundingClientRect() : null;
        return {
          w: window.innerWidth,
          h: window.innerHeight,
          banner: { left: banner.left, right: banner.right, top: banner.top, bottom: banner.bottom },
          inViewport: banner.left >= 0 && banner.right <= window.innerWidth && banner.top >= 0 && banner.bottom <= window.innerHeight,
          overlapsHud: overlaps(banner, hud),
          overlapsSlots: overlaps(banner, slots),
          overlapsItemBar: itemBar && itemBar.width > 0 && itemBar.height > 0 ? overlaps(banner, itemBar) : false,
        };
      });
      if (!layout360.inViewport || layout360.overlapsHud || layout360.overlapsSlots || layout360.overlapsItemBar) {
        throw new Error(`fun-color-combo 43a-360: banner overlap/overflow at 360px: ${JSON.stringify(layout360)}`);
      }
    } finally {
      await p360.close();
    }

    // 43b: Autoplay wins L5 with 3 stars and >= 1 triggered colorCombo.
    await page.goto(`${BASE}?level=${comboLevelId}&autoplay=1&speed=16`);
    await page.waitForSelector(`#app[data-screen="game"][data-level="${comboLevelId}"]`);
    await page.waitForSelector('#app[data-status="won"]', { timeout: 60000 });
    await page.waitForSelector('.overlay:not([hidden]) .win-card', { timeout: 10000 });
    const winInfo = await page.evaluate(() => {
      const starsText = document.querySelector('.overlay:not([hidden]) .win-stars')?.textContent?.trim() ?? '';
      return {
        cubes: Number(document.getElementById('app')?.dataset.cubes ?? -1),
        colorCombos: Number(document.getElementById('app')?.dataset.colorCombos ?? 0),
        bannerHidden: document.querySelector('.combo-banner')?.hidden ?? false,
        stars: (starsText.match(/★/g) ?? []).length,
      };
    });
    if (winInfo.cubes !== 0 || winInfo.colorCombos < 1 || !winInfo.bannerHidden || winInfo.stars !== 3) {
      throw new Error(`fun-color-combo 43b: unexpected win state ${JSON.stringify(winInfo)}`);
    }
    await page.waitForTimeout(200);
    await capture(page, { path: `${OUT}/43b-color-combo-win.png` });
    console.log(
      `fun-color-combo 43a-43b: L5 active combo=${activeInfo.bannerText} (slots=${activeInfo.comboSlots}) -> win (${winInfo.colorCombos} combos, ${winInfo.stars}*) ok`,
    );
  });

  section('44', 'locked-column-slots', 'page', async () => {
    const levelId = PROOF_LEVELS.lockedColumn; // first locked-column level (4 lanes)
    const { column: lockCol, keyColor: lockKey } = PROOF_LEVELS.lockedColumnSpec;
    await page.setViewportSize(phone.viewport);
    await page.goto(`${BASE}?level=${levelId}`);
    await page.waitForSelector(`#app[data-screen="game"][data-level="${levelId}"]`);
    await page.waitForTimeout(250);
    const beforeInfo = await page.evaluate(() => {
      const app = document.getElementById('app');
      return {
        slotCount: document.querySelectorAll('.slots .slot').length,
        frontCount: document.querySelectorAll('.row-front .cell').length,
        lockedColumn: app?.dataset.lockedColumn ?? '',
        lockedColumnColor: app?.dataset.lockedColumnColor ?? '',
        columnUnlocks: Number(app?.dataset.columnUnlocks ?? 0),
        hasBadge: Boolean(document.querySelector('.row-front .cell.col-locked .col-lock-badge svg')),
        slots: app?.dataset.slots ?? '',
      };
    });
    if (
      beforeInfo.slotCount !== 4 ||
      beforeInfo.frontCount !== 4 ||
      beforeInfo.lockedColumn !== String(lockCol) ||
      beforeInfo.lockedColumnColor !== String(lockKey) ||
      beforeInfo.columnUnlocks !== 0 ||
      !beforeInfo.hasBadge
    ) {
      throw new Error(`locked-column 44a: unexpected start state ${JSON.stringify(beforeInfo)}`);
    }
    // Tapping the locked column must not release its cannon.
    await page.locator(`.row-front .cell[data-col="${lockCol}"]`).click({ force: true });
    await page.waitForTimeout(120);
    const afterBlockedTap = await page.evaluate(() => document.getElementById('app')?.dataset.slots ?? '');
    if (afterBlockedTap !== '-,-,-,-') {
      throw new Error(`locked-column 44a: tap on locked column changed slots to ${afterBlockedTap}`);
    }
    await capture(page, { path: `${OUT}/44a-locked-column-before.png` });

    // Check .col-lock-badge geometry & zero overlap at 412px, 360px and tablet landscape (1024x768)
    // on a dedicated page so `page` never suffers CDP viewport drift across later captures.
    const lockViewports = [
      { width: phone.viewport.width, height: phone.viewport.height, tag: '412x915' },
      { width: 360, height: 780, tag: '360x780' },
      { width: 1024, height: 768, tag: '1024x768' },
    ];
    const vpPage = watch(await context.newPage());
    try {
      await vpPage.goto(`${BASE}?level=${levelId}`);
      await vpPage.waitForSelector(`#app[data-screen="game"][data-level="${levelId}"]`);
      for (const vp of lockViewports) {
        await vpPage.setViewportSize({ width: vp.width, height: vp.height });
        await vpPage.waitForTimeout(120);
        const badgeCheck = await vpPage.evaluate(() => {
          const overlaps = (a, b) => a.right > b.left + 1 && a.left < b.right - 1 && a.bottom > b.top + 1 && a.top < b.bottom - 1;
          const cell = document.querySelector('.row-front .cell.col-locked');
          const badge = cell?.querySelector('.col-lock-badge');
          const svg = badge?.querySelector('svg');
          if (!cell || !badge || !svg) return { missing: true };
          const cr = cell.getBoundingClientRect();
          const br = badge.getBoundingClientRect();
          const sr = svg.getBoundingClientRect();
          const hud = document.querySelector('.hud')?.getBoundingClientRect();
          const barEl = document.querySelector('.item-bar');
          const bar = barEl && !barEl.hidden ? barEl.getBoundingClientRect() : null;
          const slots = [...document.querySelectorAll('.slots .slot')].map((e) => e.getBoundingClientRect());
          const siblingFrontCells = [...document.querySelectorAll('.row-front .cell')]
            .filter((e) => e !== cell)
            .map((e) => e.getBoundingClientRect());
          const otherCells = [...document.querySelectorAll('.row-front .cell, .row-back .cell')]
            .filter((e) => e !== cell)
            .map((e) => e.getBoundingClientRect());
          return {
            missing: false,
            inViewport: br.left >= 0 && br.right <= window.innerWidth && br.top >= 0 && br.bottom <= window.innerHeight,
            insideCell: br.left >= cr.left - 1 && br.right <= cr.right + 1 && br.top >= cr.top - 1 && br.bottom <= cr.bottom + 1,
            svgVisible: sr.width > 8 && sr.height > 8,
            overlapsHud: hud ? overlaps(br, hud) : false,
            overlapsItemBar: bar && bar.width > 0 && bar.height > 0 ? overlaps(br, bar) : false,
            overlapsSlots: slots.some((r) => overlaps(br, r)),
            overlapsSiblingFront: siblingFrontCells.some((r) => overlaps(br, r)),
            svgOverlapsOtherCells: otherCells.some((r) => overlaps(sr, r)),
            box: [Math.round(br.left), Math.round(br.top), Math.round(br.right), Math.round(br.bottom)],
          };
        });
        if (
          badgeCheck.missing ||
          !badgeCheck.inViewport ||
          !badgeCheck.insideCell ||
          !badgeCheck.svgVisible ||
          badgeCheck.overlapsHud ||
          badgeCheck.overlapsItemBar ||
          badgeCheck.overlapsSlots ||
          badgeCheck.overlapsSiblingFront ||
          badgeCheck.svgOverlapsOtherCells
        ) {
          throw new Error(`locked-column 44a (${vp.tag}): .col-lock-badge layout failed: ${JSON.stringify(badgeCheck)}`);
        }
      }
    } finally {
      await vpPage.close();
    }

    // 44b: Autoplay clears keyColor -> column unlocks.
    await page.goto(`${BASE}?level=${levelId}&autoplay=1&speed=16`);
    await page.waitForSelector(`#app[data-screen="game"][data-level="${levelId}"]`);
    await page.waitForFunction(
      () => {
        const app = document.getElementById('app');
        return (
          Number(app?.dataset.columnUnlocks ?? 0) >= 1 &&
          (app?.dataset.lockedColumn ?? '') === '' &&
          document.querySelectorAll('.col-lock-badge').length === 0
        );
      },
      null,
      { timeout: 45000 },
    );
    await page.waitForTimeout(120);
    const unlockedInfo = await page.evaluate(() => {
      const app = document.getElementById('app');
      return {
        cubes: Number(app?.dataset.cubes ?? -1),
        lockedColumn: app?.dataset.lockedColumn ?? '',
        columnUnlocks: Number(app?.dataset.columnUnlocks ?? 0),
        lockedCells: document.querySelectorAll('.cell.col-locked').length,
      };
    });
    if (unlockedInfo.lockedColumn !== '' || unlockedInfo.columnUnlocks !== 1 || unlockedInfo.lockedCells !== 0) {
      throw new Error(`locked-column 44b: unexpected unlocked state ${JSON.stringify(unlockedInfo)}`);
    }
    await capture(page, { path: `${OUT}/44b-locked-column-unlocked.png` });

    // 44c: Autoplay wins the level after unlocking.
    await page.waitForSelector('#app[data-status="won"]', { timeout: 90000 });
    await page.waitForSelector('.overlay:not([hidden]) .win-card', { timeout: 10000 });
    const winInfo = await page.evaluate(() => ({
      cubes: Number(document.getElementById('app')?.dataset.cubes ?? -1),
      lockedColumn: document.getElementById('app')?.dataset.lockedColumn ?? '',
      columnUnlocks: Number(document.getElementById('app')?.dataset.columnUnlocks ?? 0),
    }));
    if (winInfo.cubes !== 0 || winInfo.lockedColumn !== '' || winInfo.columnUnlocks !== 1) {
      throw new Error(`locked-column 44c: unexpected win state ${JSON.stringify(winInfo)}`);
    }
    await page.waitForTimeout(200);
    await capture(page, { path: `${OUT}/44c-locked-column-win.png` });
    console.log(
      `locked-column 44a-44c: L${levelId} (4 slots, col ${lockCol} locked key=${lockKey}) -> unlocked (cubes left=${unlockedInfo.cubes}) -> win ok`,
    );
  });

  section('48', 'projectile-muzzle', 'page', async () => {
    // 48: shots start at the muzzle of their cannon even when the level opens behind an intro card
    // (game paused, no render after setState: a stale camera matrix put the starts far above the cannons).
    // Own context with real time and fresh storage, so the intro card shows; dpr 1 captures, because a DPR
    // switch resizes the view and recomputes the starts, which would hide the bug.
    for (const [viewport, tag] of [
      [phone.viewport, '412'],
      [{ width: 360, height: 780 }, '360'],
    ]) {
      const ctx = await newContext({ ...phone, viewport });
      await seedStorageVersion(ctx);
      const p = watch(await ctx.newPage());
      try {
        await p.goto(BASE);
        await p.evaluate(() => {
          localStorage.clear();
          localStorage.setItem('color-cannons.tutorial.v1', JSON.stringify({ status: 'skipped' }));
        });
        const cardLevel = 4; // first level with an intro card (a puzzle level; the card is the point)
        await p.goto(`${BASE}?level=${cardLevel}&speed=0.05`);
        await p.waitForSelector('.mech-ok');
        await setLiveRender(p);
        while (await p.locator('.mech-ok').count()) await p.click('.mech-ok');
        const lanes = await p.locator('.row-front .cell').count();
        for (let c = 0; c < lanes; c++) await p.tap(`.row-front .cell[data-col="${c}"]`);
        const firstShots = async (maxK) => {
          for (let t = 0; t < 400; t++) {
            const s = await p.evaluate(() => window.__shotScreens?.() ?? []);
            if (s.length > 0 && s.some((x) => x.k <= maxK)) return s;
            await p.waitForTimeout(25);
          }
          throw new Error('projectile-muzzle 48: no shot in flight');
        };
        const shots = await firstShots(0.08);
        await capture(p, { path: `${OUT}/48a-shot-at-muzzle-${tag}.png`, dpr: 1 });
        const slots = await p.evaluate(() =>
          [...document.querySelectorAll('.slot')].map((s) => {
            const r = s.getBoundingClientRect();
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
          }),
        );
        // A fresh shot (flight share <= 8 %) must still sit on its cannon: inside the slot box, 24 px margin for the arc.
        const off = shots
          .filter((x) => x.k <= 0.08)
          .filter((x) => {
            const r = slots[x.slot];
            return !r || x.x < r.left - 24 || x.x > r.right + 24 || x.y < r.top - 24 || x.y > r.bottom + 24;
          });
        if (off.length) throw new Error(`projectile-muzzle 48: fresh shots off their cannon: ${JSON.stringify({ off, slots })}`);
        await p.waitForFunction(() => (window.__shotScreens?.() ?? []).some((x) => x.k >= 0.4 && x.k <= 0.7), null, { timeout: 30000 });
        await capture(p, { path: `${OUT}/48b-shot-on-the-way-${tag}.png`, dpr: 1 });
        console.log(`projectile-muzzle ${tag}: ${shots.length} fresh shots start on their cannon after the intro card`);
      } finally {
        await ctx.close();
      }
    }
  });

  section('49', 'ice-shell-look', 'page', async () => {
    // 49: Frost-Panzer ice cubes get a glossy translucent shell (bright bevel border, facets, Fresnel rim, glint),
    // one instanced draw. Text line: ice cells, draw calls, triangles at 412 and 360 px.
    for (const [viewport, tag] of [
      [phone.viewport, '412'],
      [{ width: 360, height: 780 }, '360'],
    ]) {
      await page.setViewportSize(viewport);
      await page.goto(`${BASE}?special=frost-armor&perf=1`);
      await page.waitForSelector('#app[data-screen="game"][data-level="202"]');
      const ice = Number(await page.evaluate(() => document.getElementById('app')?.dataset.iceLeft ?? 0));
      if (ice <= 0) throw new Error(`ice-shell-look 49: no ice cells at ${tag}`);
      await setLiveRender(page);
      await page.waitForFunction(
        () =>
          Boolean(
            document.querySelector('.perf-overlay')?.dataset.perf &&
              JSON.parse(document.querySelector('.perf-overlay').dataset.perf).calls > 0,
          ),
        null,
        { timeout: 15000 },
      );
      await page.waitForTimeout(600);
      const perf = await page.evaluate(() => JSON.parse(document.querySelector('.perf-overlay').dataset.perf));
      await capture(page, { path: `${OUT}/49-ice-shell-${tag}.png` });
      console.log(`ice-shell-look ${tag}: ${ice} ice cells, ${perf.calls} draw calls, ${perf.triangles} triangles`);
    }
  });

  section('50', 'two-stage-look', 'page', async () => {
    // 50: two-stage cubes (R1) show a glass shell in color A around a smaller dark-outlined core in color B, one instanced draw.
    // Text line: two-stage cells, draw calls, triangles at 412 and 360 px.
    for (const [viewport, tag] of [
      [phone.viewport, '412'],
      [{ width: 360, height: 780 }, '360'],
    ]) {
      await page.setViewportSize(viewport);
      await page.goto(`${BASE}?level=${PROOF_LEVELS.twoStage}&perf=1`);
      await page.waitForSelector(`#app[data-screen="game"][data-level="${PROOF_LEVELS.twoStage}"]`);
      const cells = Number(await page.evaluate(() => document.getElementById('app')?.dataset.twoStageLeft ?? 0));
      if (cells <= 0) throw new Error(`two-stage-look 50: no two-stage cells at ${tag}`);
      await setLiveRender(page);
      await page.waitForFunction(
        () =>
          Boolean(
            document.querySelector('.perf-overlay')?.dataset.perf &&
              JSON.parse(document.querySelector('.perf-overlay').dataset.perf).calls > 0,
          ),
        null,
        { timeout: 15000 },
      );
      await page.waitForTimeout(600);
      const perf = await page.evaluate(() => JSON.parse(document.querySelector('.perf-overlay').dataset.perf));
      await capture(page, { path: `${OUT}/50-two-stage-${tag}.png` });
      console.log(`two-stage-look ${tag}: ${cells} two-stage cells, ${perf.calls} draw calls, ${perf.triangles} triangles`);
    }
  });

  section('51', 'lock-stone-look', 'page', async () => {
    // 51: R2 lock stones (first lockStones level): dark cracked stone body that overhangs its cube, padlock in the key color with a glyph per key colour.
    // Measured: (a) padlock quad >= 26 CSS px (like proof 46), (b) body edge >= 1.1 cube edges, (c) share of dark neutral stone pixels
    // around the front stones >= STONE_MIN (the body must show next to the padlock), (d) glyph per key colour is distinct in HUD chips.
    // Measured median dark-stone share (proof 51, level 27 Festung, 1272 cubes, 2026-12-19): 0.06 at 412 px (on the earlier small level 10: 0.42 / 0.39).
    // The lower value is the reference; the check fails below 75 % of it (0.045), so render noise (+-0.03) passes
    // but a body that no longer shows beside the padlock fails.
    // Own context with fresh storage: nothing from earlier sections (seen.v1, wallet, progress) leaks in.
    const ctx = await newContext(phone);
    await seedSeenAll(ctx);
    const page = watch(await ctx.newPage());
    try {
      // The share depends on the view angle, so the best value over STONE_SAMPLES fixed angles (evenly spread) is checked.
      const STONE_MIN = 0.2; // best p90 over the 8 fixed angles; measured 0.34 (412) / 0.36 (360), 2026-12-23
      const STONE_SAMPLES = 8;
      const lockLevel = PROOF_LEVELS.lockStones;
      for (const [viewport, tag] of [
        [phone.viewport, '412'],
        [{ width: 360, height: 780 }, '360'],
      ]) {
        await page.setViewportSize(viewport);
        await page.goto(`${BASE}?level=${lockLevel}&perf=1`);
        await page.waitForSelector(`#app[data-screen="game"][data-level="${lockLevel}"]`);
        await setLiveRender(page);
        const stones = Number(await page.evaluate(() => document.getElementById('app')?.dataset.lockStonesLeft ?? 0));
        if (stones <= 0) throw new Error(`lock-stone-look 51: no lock stones at ${tag}`);
        await page.waitForFunction(
          () =>
            Boolean(
              document.querySelector('.perf-overlay')?.dataset.perf &&
                JSON.parse(document.querySelector('.perf-overlay').dataset.perf).calls > 0,
            ),
          null,
          { timeout: 15000 },
        );
        await page.waitForTimeout(600);
        const perf = await page.evaluate(() => JSON.parse(document.querySelector('.perf-overlay').dataset.perf));
        await setLiveRender(page, false);
        const file = `${OUT}/51-lock-stone-${tag}.png`;
        let minSymbol = Infinity;
        let overhang = Infinity;
        let median = 0;
        for (let sample = 0; sample < STONE_SAMPLES; sample++) {
          await page.evaluate((angle) => window.__setShapeAngle(angle), (sample * 2 * Math.PI) / STONE_SAMPLES);
          await capture(page, { path: file });
          const screens = await page.evaluate(() => window.__lockStoneScreens());
          const front = screens.slice(0, 12);
          minSymbol = Math.min(minSymbol, ...front.map((s) => s.symbol));
          overhang = Math.min(overhang, ...front.map((s) => s.body / s.cube));
          const png = readFileSync(file).toString('base64');
          const shares = await page.evaluate(
            async ([b64, pts, scale]) => {
              const img = new Image();
              img.src = `data:image/png;base64,${b64}`;
              await img.decode();
              const c = document.createElement('canvas');
              c.width = img.width;
              c.height = img.height;
              const g = c.getContext('2d');
              g.drawImage(img, 0, 0);
              return pts.map((s) => {
                const half = Math.round((s.cube * scale) / 2);
                const x0 = Math.max(0, Math.round(s.x * scale) - half);
                const y0 = Math.max(0, Math.round(s.y * scale) - half);
                const d = g.getImageData(x0, y0, half * 2, half * 2).data;
                let dark = 0;
                for (let i = 0; i < d.length; i += 4) {
                  const mx = Math.max(d[i], d[i + 1], d[i + 2]);
                  const mn = Math.min(d[i], d[i + 1], d[i + 2]);
                  if (mx < 110 && mx - mn < 40) dark++;
                }
                return dark / (d.length / 4);
              });
            },
            [png, front, 2],
          );
          shares.sort((a, b) => a - b);
          median = Math.max(median, shares[Math.floor(shares.length * 0.9)]); // 90th percentile: at least one front stone shows its body
        }
        if (minSymbol < 25.9) throw new Error(`lock-stone-look 51 ${tag}: padlock only ${minSymbol.toFixed(1)} px (< 26)`);
        if (overhang < 1.1) throw new Error(`lock-stone-look 51 ${tag}: stone body ${overhang.toFixed(2)} cube edges (< 1.1)`);
        if (median < STONE_MIN)
          throw new Error(`lock-stone-look 51 ${tag}: best dark stone share p90 ${median.toFixed(2)} (< ${STONE_MIN})`);
        console.log(
          `lock-stone-look ${tag}: ${stones} lock stones, padlock min ${minSymbol.toFixed(1)} px, body ${overhang.toFixed(2)}x cube, stone share p90 ${median.toFixed(2)}, ${perf.calls} draw calls, ${perf.triangles} triangles`,
        );
      }
      // Key chips: one glyph per key colour, all different.
      const chips = await page.evaluate(() =>
        [...document.querySelectorAll('.key-chip')].map((c) => c.querySelector('.key-glyph path')?.getAttribute('d') ?? ''),
      );
      if (chips.length === 0 || chips.some((d) => !d) || new Set(chips).size !== chips.length) {
        throw new Error(`lock-stone-look 51: key chips without distinct glyphs ${JSON.stringify(chips)}`);
      }
    } finally {
      await ctx.close();
    }
  });

  section('52', 'mechanic-pulse', 'page', async () => {
    // 52: after the intro cards the cells of each new mechanic pulse for 2 s with a speech bubble; once per mechanic. Fresh storage.
    const must = (cond, msg) => {
      if (!cond) throw new Error(`mechanic-pulse 52: ${msg}`);
    };
    const data = (p, key) => p.evaluate((k) => document.getElementById('app')?.dataset[k] ?? '', key);
    const pulseLevel = PROOF_LEVELS.lockStones; // Schloss-Steine + Raketen-Würfel
    const PULSE_MIN_LUMA_DIFF = 60; // 0..255, mean over the pulsing cells
    const avoid = ['.hud', '.item-bar', '.slots .slot', '.row-front .cell', '.row-back .cell', '.board'];
    const run = async (width, height, tag) => {
      const ctx = await newContext({ ...phone, viewport: { width, height } });
      await seedStorageVersion(ctx);
      const p = watch(await ctx.newPage());
      try {
        await p.goto(BASE);
        await p.evaluate(() => {
          localStorage.clear();
          localStorage.setItem('color-cannons.tutorial.v1', JSON.stringify({ status: 'skipped' }));
        });
        await p.goto(`${BASE}?level=${pulseLevel}&speed=0.5`);
        await p.waitForSelector('.info-dialog .mech-card[data-mechanic="lock-stone"]');
        must((await data(p, 'pulse')) === '', 'pulse before the card is confirmed');
        await p.click('.mech-ok');
        await p.waitForSelector('.info-dialog .mech-card[data-mechanic="rocket-cube"]');
        await p.click('.mech-ok');
        await p.waitForSelector('.info-dialog', { state: 'detached' });
        await p.waitForFunction(
          () => {
            const d = document.getElementById('app')?.dataset;
            return d?.pulse === 'lock-stone' && Number(d.pulseProgress) >= 0.48 && Number(d.pulseProgress) <= 0.53;
          },
          undefined,
          { timeout: 15000, polling: 30 },
        );
        await p.evaluate(() => window.__pulseForce(1));
        await p.waitForTimeout(80);
        const cells = Number(await data(p, 'pulseCells'));
        const bubble = await data(p, 'pulseBubble');
        must(cells > 0, `no pulsing cells (${cells})`);
        {
          // Rings are thinned: at most 8, centres >= 0.75 ring diameters (72 px) apart, never more rings than cells.
          const ringPts = await p.evaluate(() =>
            [...document.querySelectorAll('.pulse-ring')]
              .filter((e) => !e.hidden)
              .map((e) => {
                const r = e.getBoundingClientRect();
                return [r.left + r.width / 2, r.top + r.height / 2];
              }),
          );
          must(ringPts.length >= 1 && ringPts.length <= 8 && ringPts.length <= cells, `${ringPts.length} rings for ${cells} cells (max 8)`);
          must(Number(await data(p, 'pulseRings')) === ringPts.length, 'data-pulse-rings differs from the visible rings');
          for (let a = 0; a < ringPts.length; a++)
            for (let b = a + 1; b < ringPts.length; b++) {
              const d = Math.hypot(ringPts[a][0] - ringPts[b][0], ringPts[a][1] - ringPts[b][1]);
              must(d >= 72 - 1, `rings ${a}/${b} only ${d.toFixed(0)} px apart (cells ${cells})`);
            }
          console.log(`[proof] 52 ${tag}: ${cells} cells -> ${ringPts.length} rings`);
        }
        must(bubble === 'Schloss-Stein', `bubble text "${bubble}"`);
        const box = await p.evaluate(
          ([avoidSels]) => {
            const b = document.querySelector('.pulse-bubble');
            if (!b || b.hidden) return { missing: true };
            const r = b.getBoundingClientRect();
            const hits = [];
            for (const a of avoidSels) {
              for (const o of document.querySelectorAll(a)) {
                const q = o.getBoundingClientRect();
                if (
                  q.width > 0 &&
                  q.height > 0 &&
                  r.right > q.left + 1 &&
                  r.left < q.right - 1 &&
                  r.bottom > q.top + 1 &&
                  r.top < q.bottom - 1
                )
                  hits.push(a);
              }
            }
            const rings = [...document.querySelectorAll('.pulse-ring')].filter((e) => !e.hidden && Number(e.style.opacity) > 0.3).length;
            return {
              missing: false,
              hits,
              rings,
              inside: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight,
              x: Math.round(r.left),
              y: Math.round(r.top),
              w: Math.round(r.width),
              h: Math.round(r.height),
            };
          },
          [avoid],
        );
        must(!box.missing && box.inside && box.hits.length === 0, `bubble ${JSON.stringify(box)}`);
        // Contrast: mean luminance of the cell regions with the glow at its peak vs switched off; rings hidden, canvas only.
        await p.evaluate(() => {
          document.querySelector('.pulse-layer').style.visibility = 'hidden';
        });
        const centers = await p.evaluate(() =>
          [...document.querySelectorAll('.pulse-ring')]
            .filter((e) => !e.hidden)
            .map((e) => {
              const r = e.getBoundingClientRect();
              return [r.left + r.width / 2, r.top + r.height / 2];
            }),
        );
        const lumaOf = async (buf) =>
          p.evaluate(
            async ([b64, pts]) => {
              const img = new Image();
              img.src = `data:image/png;base64,${b64}`;
              await img.decode();
              const c = document.createElement('canvas');
              c.width = img.width;
              c.height = img.height;
              const g = c.getContext('2d');
              g.drawImage(img, 0, 0);
              const k = img.width / innerWidth;
              let sum = 0;
              let n = 0;
              for (const [x, y] of pts) {
                const d = g.getImageData(Math.round((x - 8) * k), Math.round((y - 8) * k), Math.round(16 * k), Math.round(16 * k)).data;
                for (let i = 0; i < d.length; i += 4) {
                  sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
                  n++;
                }
              }
              return sum / n;
            },
            [buf.toString('base64'), centers],
          );
        await p.evaluate(() => window.__redraw());
        const onPng = await p.screenshot();
        await p.evaluate(() => window.__pulseForce(0));
        await p.waitForTimeout(80);
        await p.evaluate(() => window.__redraw());
        const offPng = await p.screenshot();
        await p.evaluate(() => {
          document.querySelector('.pulse-layer').style.visibility = '';
        });
        const lumaOn = await lumaOf(onPng);
        const lumaOff = await lumaOf(offPng);
        console.log(
          `mechanic-pulse 52 ${tag}: cell luminance glow on ${lumaOn.toFixed(1)}, off ${lumaOff.toFixed(1)}, diff ${(lumaOn - lumaOff).toFixed(1)} (${centers.length} cells)`,
        );
        must(lumaOn - lumaOff >= PULSE_MIN_LUMA_DIFF, `glow contrast too low: ${(lumaOn - lumaOff).toFixed(1)} < ${PULSE_MIN_LUMA_DIFF}`);
        await p.evaluate(() => window.__pulseForce(1));
        await p.waitForTimeout(80);
        await capture(p, { path: `${OUT}/52-${tag}-pulse-lock-stone.png` });
        await p.evaluate(() => window.__pulseForce(null));
        const releaseTick = Number(await data(p, 'tick'));
        console.log(
          `mechanic-pulse 52 ${tag}: pulse ${cells} cells, bubble "${bubble}" at ${box.x},${box.y} ${box.w}x${box.h}, ${box.rings} bright rings, clear of HUD/item bar/lanes/board`,
        );
        await p.waitForFunction(
          () => {
            const d = document.getElementById('app')?.dataset;
            if (d?.pulse === 'rocket-cube' && !window.__sawRocket) window.__sawRocket = `${d.pulseCells} cells`;
            return d?.pulse === '';
          },
          undefined,
          { timeout: 15000, polling: 20 },
        );
        const endTick = Number(await data(p, 'tick'));
        const left = endTick - releaseTick;
        const sawRocket = await p.evaluate(() => window.__sawRocket);
        must(!sawRocket?.startsWith('0 '), `rocket-cube step started without a visible cell (dead 2 s), saw ${sawRocket}`);
        must(left <= 190, `after the peak at most 1 s + one 2 s step remain, saw ${left} ticks`);
        must((await p.locator('.pulse-bubble:visible').count()) === 0, 'bubble still visible after the pulse');
        console.log(
          `mechanic-pulse 52 ${tag}: pulse ended ${left} ticks after the peak, no dead step (rocket-cube: ${sawRocket ?? 'skipped'}), bubble gone`,
        );
        await p.reload();
        await p.waitForSelector(`#app[data-screen="game"][data-level="${pulseLevel}"]`);
        await p.waitForTimeout(1200);
        must(
          (await data(p, 'pulse')) === '' && (await p.locator('.pulse-bubble:visible, .pulse-ring:visible').count()) === 0,
          'pulse after reload',
        );
        console.log(`mechanic-pulse 52 ${tag}: no pulse after reload`);
      } finally {
        await ctx.close();
      }
    };
    await run(phone.viewport.width, phone.viewport.height, '412');
    await run(360, 780, '360');
    await run(768, 1024, '768x1024');
    await run(1024, 768, '1024x768');
  });

  section('53', 'mechanic-tile-icons', 'page', async () => {
    // 53: mechanic symbols on level tiles (max 3 + "+N", new = highlighted) and the shop row "Neu in diesem Level:".
    // Own contexts: empty seen list, wallet with coins (shop opens), unlock-all (tiles open).
    const must = (cond, msg) => {
      if (!cond) throw new Error(`mechanic-tile-icons 53: ${msg}`);
    };
    const open = async (viewport, seen) => {
      const ctx = await newContext({ ...phone, viewport });
      await seedStorageVersion(ctx);
      const p = watch(await ctx.newPage());
      await p.goto(BASE);
      await p.evaluate((seenValue) => {
        localStorage.clear();
        localStorage.setItem('color-cannons.tutorial.v1', JSON.stringify({ status: 'skipped' }));
        localStorage.setItem('color-cannons.wallet.v1', JSON.stringify({ coins: 500, items: {} }));
        localStorage.setItem('color-cannons.unlock-all.v1', '1');
        if (seenValue) localStorage.setItem('color-cannons.seen.v1', seenValue);
      }, seen);
      await p.goto(BASE);
      await p.waitForSelector(`.level-btn[data-level="${PROOF_LEVELS.lockStones}"]`);
      return { ctx, p };
    };
    // Tile checks in the page: symbols >= 24 px, inside the tile, clear of stars/time/number/name/label, no horizontal overflow.
    const tileReport = (p, selector) =>
      p.evaluate((sel) => {
        const tile = document.querySelector(sel);
        const t = tile.getBoundingClientRect();
        const overlaps = (a, b) => a.right > b.left + 1 && a.left < b.right - 1 && a.bottom > b.top + 1 && a.top < b.bottom - 1;
        const icons = [...tile.querySelectorAll('.level-mech')].map((e) => ({
          id: e.dataset.mechanic,
          isNew: e.hasAttribute('data-new'),
          label: e.getAttribute('aria-label'),
          rect: e.getBoundingClientRect(),
        }));
        const more = tile.querySelector('.level-mech-more');
        const parts = [...icons.map((i) => i.rect), ...(more ? [more.getBoundingClientRect()] : [])];
        const others = [...tile.querySelectorAll('.level-num, .level-name, .level-label, .level-stars, .level-time, .level-meta > *')]
          .filter((e) => !e.hidden)
          .map((e) => e.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height > 0);
        return {
          tile: { w: t.width, h: t.height },
          ids: icons.map((i) => i.id),
          newIds: icons.filter((i) => i.isNew).map((i) => i.id),
          labels: icons.map((i) => i.label),
          minSize: Math.min(...icons.map((i) => Math.min(i.rect.width, i.rect.height))),
          more: more ? more.textContent : '',
          inside: parts.every(
            (r) => r.left >= t.left - 0.5 && r.right <= t.right + 0.5 && r.top >= t.top - 0.5 && r.bottom <= t.bottom + 0.5,
          ),
          hits: parts.flatMap((r) => others.filter((o) => overlaps(r, o))).length,
          overflowX: tile.scrollWidth > tile.clientWidth + 1,
        };
      }, selector);
    const clipTile = async (p, selector, path) => {
      await p.evaluate((sel) => document.querySelector(sel).scrollIntoView({ block: 'center' }), selector);
      await p.waitForTimeout(150);
      const b = await p.locator(selector).boundingBox();
      const vw = p.viewportSize().width;
      await capture(p, { path, clip: { x: 0, y: Math.max(0, b.y - 60), width: vw, height: b.height + 120 } });
    };

    for (const [tag, viewport] of [
      ['412', phone.viewport],
      ['360', { width: 360, height: 800 }],
      ['768', { width: 768, height: 1024 }],
    ]) {
      // Item unlock cards are seen already, so only the level rules are new in the shop.
      const itemsSeen = JSON.stringify(PROOF_LEVELS.itemIds.map((id) => `item:${id}`));
      const c = await open(viewport, itemsSeen);
      try {
        const p = c.p;
        const t10 = await tileReport(p, `.level-btn[data-level="${PROOF_LEVELS.lockStones}"]`);
        must(t10.ids.join() === 'lock-stone,rocket-cube', `${tag} lock-stone level symbols: ${t10.ids}`);
        must(t10.newIds.join() === 'lock-stone', `${tag} lock-stone level expected only lock-stone new, got ${t10.newIds}`);
        // Noise check with empty seen: highlighted tiles 1..30 = tiles with any symbol besides rocket-cube (derived from the rendered ids).
        const noise = await p.evaluate(() => {
          const tiles = [...document.querySelectorAll('.level-btn')].filter((b) => Number(b.dataset.level) <= 30);
          const ids = (b) => [...b.querySelectorAll('.level-mech')].map((e) => e.dataset.mechanic);
          const lit = tiles.filter((b) => b.querySelector('.level-mech[data-new]')).map((b) => Number(b.dataset.level));
          const expected = tiles.filter((b) => ids(b).some((i) => i !== 'rocket-cube')).map((b) => Number(b.dataset.level));
          const rocketLit = tiles.filter((b) => b.querySelector('.level-mech[data-mechanic="rocket-cube"][data-new]')).length;
          return { total: tiles.length, lit, expected, rocketLit };
        });
        must(noise.rocketLit === 0, `${tag} rocket-cube highlighted on ${noise.rocketLit} tiles`);
        must(
          noise.lit.join() === noise.expected.join() && noise.lit.includes(PROOF_LEVELS.lockStones) && noise.lit.length < noise.total,
          `${tag} highlighted tiles ${noise.lit} vs expected ${noise.expected}`,
        );
        console.log(
          `mechanic-tile-icons 53 ${tag} px noise: ${noise.lit.length} of ${noise.total} tiles highlighted (threshold ${noise.expected.length}, derived from rendered symbols), lock-stone level among them, rocket-cube highlighted on ${noise.rocketLit}`,
        );
        // First tile with "+N" (>= 4 mechanics).
        const bigLevel = await p.evaluate(
          () => document.querySelector('.level-btn .level-mech-more')?.closest('.level-btn')?.dataset.level,
        );
        must(bigLevel, `${tag} no tile with +N`);
        const big = await tileReport(p, `.level-btn[data-level="${bigLevel}"]`);
        must(big.ids.length === 3 && /^\+\d+$/.test(big.more), `${tag} big tile ${bigLevel}: ${big.ids} ${big.more}`);
        for (const [name, r] of [
          [String(PROOF_LEVELS.lockStones), t10],
          [bigLevel, big],
        ]) {
          must(r.minSize >= 24, `${tag} tile ${name}: symbol ${r.minSize.toFixed(1)} px < 24`);
          must(r.inside && r.hits === 0 && !r.overflowX, `${tag} tile ${name} overflows/overlaps: ${JSON.stringify(r)}`);
        }
        console.log(
          `mechanic-tile-icons 53 ${tag} px: tile ${PROOF_LEVELS.lockStones} [${t10.ids}] new=${t10.newIds.length}, tile ${bigLevel} [${big.ids}] ${big.more}, symbol >= ${Math.min(t10.minSize, big.minSize).toFixed(0)} px, tile ${t10.tile.w.toFixed(0)}x${t10.tile.h.toFixed(0)}, inside and clear of number/name/stars/time`,
        );
        await clipTile(p, `.level-btn[data-level="${PROOF_LEVELS.lockStones}"]`, `${OUT}/53a-tile-lock-${tag}.png`);
        await clipTile(p, `.level-btn[data-level="${bigLevel}"]`, `${OUT}/53b-tile-${bigLevel}-${tag}.png`);

        // Special tile.
        const sp = await p.evaluate(() => document.querySelectorAll('.special-btn .level-mech').length);
        must(sp > 0, `${tag} special tile without symbols`);

        // Shop before the first lockStones level.
        await p.evaluate(
          (id) => document.querySelector(`.level-btn[data-level="${id}"]`).scrollIntoView({ block: 'center' }),
          PROOF_LEVELS.lockStones,
        );
        await p.click(`.level-btn[data-level="${PROOF_LEVELS.lockStones}"]`);
        await p.waitForSelector('#app[data-screen="shop"] .shop-fresh');
        const shop = await p.evaluate(() => {
          const row = document.querySelector('.shop-fresh').getBoundingClientRect();
          const title = document.querySelector('.shop-title').getBoundingClientRect();
          const first = document.querySelector('.shop-item, .shop-items > *').getBoundingClientRect();
          return {
            label: document.querySelector('.shop-fresh-label').textContent,
            items: [...document.querySelectorAll('.shop-fresh-item')].map((e) => `${e.dataset.mechanic}:${e.textContent}`),
            inside: row.left >= 0 && row.right <= window.innerWidth,
            below: row.top >= title.bottom - 1,
            above: row.bottom <= first.top + 1,
            iconPx: Math.min(...[...document.querySelectorAll('.shop-fresh-icon')].map((e) => e.getBoundingClientRect().width)),
          };
        });
        must(
          shop.label === 'Neu in diesem Level:' && shop.items.length === 1 && shop.items[0].startsWith('lock-stone:'),
          `${tag} shop row: ${JSON.stringify(shop)}`,
        );
        must(shop.inside && shop.below && shop.above, `${tag} shop row misplaced: ${JSON.stringify(shop)}`);
        console.log(`mechanic-tile-icons 53 ${tag} px shop: "${shop.label}" ${shop.items.join(' | ')}, icon ${shop.iconPx.toFixed(0)} px`);
        await capture(p, { path: `${OUT}/53c-shop-${tag}.png` });
        if (tag === '412') {
          await p.click('.shop-fresh-item[data-mechanic="lock-stone"]');
          await p.waitForSelector('.info-dialog .mech-card[data-mechanic="lock-stone"]');
          const seenAfter = await p.evaluate(() => localStorage.getItem('color-cannons.seen.v1'));
          must(seenAfter === itemsSeen, `card in shop wrote seen.v1: ${seenAfter}`);
          await capture(p, { path: `${OUT}/53d-shop-card-${tag}.png` });
          await p.click('.mech-close');
          await p.waitForSelector('.info-dialog', { state: 'detached' });
        }
      } finally {
        await c.ctx.close();
      }
    }

    // Everything seen: tiles known (no highlight), no shop row.
    const k = await open(phone.viewport, '["*"]');
    try {
      const p = k.p;
      const r = await tileReport(p, `.level-btn[data-level="${PROOF_LEVELS.lockStones}"]`);
      must(r.ids.length === 2 && r.newIds.length === 0, `seen: expected known symbols, got new=${r.newIds}`);
      await clipTile(p, `.level-btn[data-level="${PROOF_LEVELS.lockStones}"]`, `${OUT}/53e-tile-lock-known-412.png`);
      await p.click(`.level-btn[data-level="${PROOF_LEVELS.lockStones}"]`);
      await p.waitForSelector('#app[data-screen="shop"]');
      must((await p.locator('.shop-fresh').count()) === 0, 'shop row still shown after "seen"');
      await capture(p, { path: `${OUT}/53f-shop-known-412.png` });
      console.log('mechanic-tile-icons 53 seen=*: symbols known (no highlight), shop row gone');
    } finally {
      await k.ctx.close();
    }
  });

  section('45', 'mechanic-intro', 'page', async () => {
    // 45: intro cards on first sight of a mechanic, lexicon, HUD info button, trigger toasts. Own contexts: fresh storage, no "all seen" seed.
    const fresh = async (viewport) => {
      const ctx = await newContext({ ...phone, viewport });
      await seedStorageVersion(ctx);
      const p = watch(await ctx.newPage());
      await p.goto(BASE);
      await p.evaluate(() => {
        localStorage.clear();
        localStorage.setItem('color-cannons.tutorial.v1', JSON.stringify({ status: 'skipped' }));
      });
      return { ctx, p };
    };
    const tickOf = (p) => p.evaluate(() => Number(document.getElementById('app')?.dataset.tick ?? -1));
    // Box checks run in the page: a rect inside the viewport and clear of the named elements.
    const layoutCheck = (p, selector, avoid) =>
      p.evaluate(
        ([sel, avoidSels]) => {
          const overlaps = (a, b) => a.right > b.left + 1 && a.left < b.right - 1 && a.bottom > b.top + 1 && a.top < b.bottom - 1;
          const el = document.querySelector(sel);
          if (!el || el.hidden) return { missing: true };
          const r = el.getBoundingClientRect();
          const hits = [];
          for (const a of avoidSels) {
            for (const other of document.querySelectorAll(a)) {
              if (other.hidden || other === el || el.contains(other)) continue;
              const o = other.getBoundingClientRect();
              if (o.width > 0 && o.height > 0 && overlaps(r, o)) hits.push(a);
            }
          }
          const inside = r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight;
          return { missing: false, inside, hits };
        },
        [selector, avoid],
      );
    const lockLevel = PROOF_LEVELS.lockStones; // Schloss-Steine + Raketen-Würfel
    const comboLevel = PROOF_LEVELS.colorCombo; // Farb-Combo
    const must = (cond, msg) => {
      if (!cond) throw new Error(`mechanic-intro 45: ${msg}`);
    };
    const toastAvoid = ['.hud', '.item-bar', '.slots .slot', '.row-front .cell', '.row-back .cell', '.endspurt-banner', '.combo-banner'];

    // 45a/45b/45c at 412 px: fresh save, first lockStones level (lock stones + rocket cubes).
    const a = await fresh(phone.viewport);
    try {
      const p = a.p;
      await p.goto(`${BASE}?level=${lockLevel}`);
      await p.waitForSelector('.info-dialog .mech-card[data-mechanic="lock-stone"]');
      await p.waitForTimeout(400);
      const t0 = await tickOf(p);
      await p.waitForTimeout(500);
      const paused = await p.evaluate(() => document.getElementById('app')?.dataset.paused);
      must(
        (await tickOf(p)) === t0 && paused === 'true',
        `game must stand still behind the card (tick ${t0} -> ${await tickOf(p)}, paused=${paused})`,
      );
      await capture(p, { path: `${OUT}/45a-intro-lock-stone.png` });

      await p.click('.mech-ok'); // next card: rocket cube
      await p.waitForSelector('.info-dialog .mech-card[data-mechanic="rocket-cube"]');
      await capture(p, { path: `${OUT}/45a2-intro-rocket-cube.png` });
      await p.click('.mech-ok');
      await p.waitForSelector('.info-dialog', { state: 'detached' });
      const t1 = await tickOf(p);
      await p.waitForFunction((t) => Number(document.getElementById('app')?.dataset.tick) > t + 20, t1, { timeout: 10000 });
      const seen = await p.evaluate(() => localStorage.getItem('color-cannons.seen.v1'));
      must(seen === '["lock-stone","rocket-cube"]', `seen.v1 after both cards: ${seen}`);
      await capture(p, { path: `${OUT}/45b-running-after-ok.png` });

      await p.reload();
      await p.waitForSelector(`#app[data-screen="game"][data-level="${lockLevel}"]`);
      await p.waitForTimeout(600);
      must((await p.locator('.info-dialog').count()) === 0, 'card shown again after reload');
      const r1 = await tickOf(p);
      await p.waitForTimeout(300);
      must((await tickOf(p)) > r1, 'level must run after reload without card');
      await capture(p, { path: `${OUT}/45b-after-reload-no-card.png` });

      // 45c: lexicon in settings, then the HUD "i" (also pauses).
      await p.click('.game .settings-btn');
      await p.click('.settings-lexicon');
      await p.waitForSelector('.mech-lexicon .mech-card');
      const lex = await p.evaluate(() => [...document.querySelectorAll('.mech-lexicon .mech-card')].map((c) => c.dataset.mechanic));
      must(lex.join() === 'lock-stone,rocket-cube', `lexicon cards ${lex}`);
      await capture(p, { path: `${OUT}/45c-lexicon.png` });
      await p.click('.mech-close');
      await p.click('.info-btn');
      await p.waitForSelector('.mech-info .mech-card[data-mechanic="lock-stone"]');
      must((await p.evaluate(() => document.getElementById('app')?.dataset.paused)) === 'true', 'info dialog must pause');
      await capture(p, { path: `${OUT}/45c-hud-info.png` });
      await p.click('.mech-close');
      console.log('mechanic-intro 45a-45c: card pauses, Verstanden runs, no card after reload, lexicon and HUD info ok');
    } finally {
      await a.ctx.close();
    }

    // 45e: 360 px: card, lexicon, HUD info button without overlap.
    const c = await fresh({ width: 360, height: 780 });
    try {
      const p = c.p;
      await p.goto(`${BASE}?level=${lockLevel}`);
      await p.waitForSelector('.info-dialog .mech-card[data-mechanic="lock-stone"]');
      const card = await layoutCheck(p, '.mech-dialog', []);
      must(!card.missing && card.inside, `intro card outside the 360 px screen: ${JSON.stringify(card)}`);
      await capture(p, { path: `${OUT}/45e-360-intro-card.png` });
      await p.click('.mech-ok');
      await p.click('.mech-ok');
      await p.waitForSelector('.info-dialog', { state: 'detached' });
      const info = await layoutCheck(p, '.info-btn', ['.hud-back', '.hud-mid', '.hud-stars', '.settings-btn']);
      must(!info.missing && info.inside && info.hits.length === 0, `360 px info button overlaps: ${JSON.stringify(info)}`);
      await p.click('.game .settings-btn');
      await p.click('.settings-lexicon');
      await p.waitForSelector('.mech-lexicon .mech-card');
      const lex = await layoutCheck(p, '.mech-dialog', []);
      must(!lex.missing && lex.inside, `lexicon outside the 360 px screen: ${JSON.stringify(lex)}`);
      await capture(p, { path: `${OUT}/45e-360-lexicon.png` });
      console.log('mechanic-intro 45e: 360 px card, info button and lexicon fit');
    } finally {
      await c.ctx.close();
    }

    // 45d/45e toast: level 5 (Farb-Combo) under autoplay with a fake clock, so the screenshot catches the toast.
    for (const [viewport, tag] of [
      [phone.viewport, '412'],
      [{ width: 360, height: 780 }, '360'],
    ]) {
      const t = await fresh(viewport);
      try {
        const p = t.p;
        await p.clock.install({ time: 0 });
        await p.goto(`${BASE}?level=${comboLevel}&autoplay=1&speed=8`);
        await p.waitForSelector(`#app[data-screen="game"][data-level="${comboLevel}"]`);
        must((await p.locator('.info-dialog').count()) === 0, 'autoplay must not show cards');
        await pauseClock(p);
        let text = '';
        for (let i = 0; i < 600 && !text; i++) {
          await p.clock.runFor(100);
          text = await p.evaluate(() => {
            const el = document.querySelector('.mech-toast');
            return el && !el.hidden ? (el.textContent ?? '') : '';
          });
        }
        must(/^Combo ×\d$/.test(text), `expected a "Combo ×n" toast, got "${text}"`);
        await p.clock.runFor(30);
        const box = await layoutCheck(p, '.mech-toast', toastAvoid);
        must(!box.missing && box.inside && box.hits.length === 0, `${tag} px toast overlaps: ${JSON.stringify(box)}`);
        await capture(p, { path: `${OUT}/45${tag === '412' ? 'd' : 'e'}-toast-${tag}.png` });
        console.log(`mechanic-intro 45 toast ${tag} px: "${text}" clear of HUD, item bar, slots and rows`);
      } finally {
        await t.ctx.close();
      }
    }

    // 45f: autoplay URL shows no card and writes nothing.
    const f = await fresh(phone.viewport);
    try {
      await f.p.goto(`${BASE}?level=${lockLevel}&autoplay=1`);
      await f.p.waitForSelector(`#app[data-screen="game"][data-level="${lockLevel}"]`);
      await f.p.waitForTimeout(500);
      must((await f.p.locator('.info-dialog').count()) === 0, 'autoplay showed a card');
      must((await f.p.evaluate(() => localStorage.getItem('color-cannons.seen.v1'))) === null, 'autoplay wrote seen.v1');
      await capture(f.p, { path: `${OUT}/45f-autoplay-no-card.png` });
      console.log('mechanic-intro 45f: autoplay URL without card');
    } finally {
      await f.ctx.close();
    }
  });

  section('56', 'color-symbols', 'page', async () => {
    const GLYPH_NAMES = ['circle', 'triangle', 'square', 'diamond', 'star', 'plus'];
    const ctx = await newContext({ ...phone });
    await ctx.addInitScript((v) => {
      localStorage.setItem('color-cannons.storage', String(v));
      localStorage.setItem('color-cannons.seen.v1', '["*"]');
      localStorage.setItem('color-cannons.tutorial.v1', 'done');
    }, PROOF_LEVELS.storageVersion);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(`color-symbols pageerror: ${e.message}`));
    p.on('console', (m) => m.type() === 'error' && errors.push(`color-symbols console: ${m.text()}`));
    const readPerf = async () => {
      // Without draws the overlay reports 0 calls, and comparing two such readings would check nothing.
      await p.waitForFunction(() => JSON.parse(document.querySelector('.perf-overlay')?.dataset.perf ?? '{}').calls > 0, null, {
        timeout: 15000,
      });
      return p.evaluate(() => JSON.parse(document.querySelector('.perf-overlay').dataset.perf));
    };
    const checkCannons = async (expectOn) =>
      p.evaluate(
        ({ expectOn: on, glyphNames }) => {
          const cannons = [...document.querySelectorAll('.cannon[data-color]')].filter((c) => c.dataset.color !== '');
          const bad = [];
          for (const c of cannons) {
            const sym = c.querySelector('.cannon-symbol');
            if (!on) {
              if (sym) bad.push(`unexpected symbol on color=${c.dataset.color}`);
              continue;
            }
            const expected = glyphNames[Number(c.dataset.color)];
            if (!sym || sym.dataset.glyph !== expected) {
              bad.push(`color=${c.dataset.color} expected=${expected} got=${sym?.dataset.glyph ?? 'none'}`);
              continue;
            }
            const sr = sym.getBoundingClientRect();
            const nr = c.querySelector('.shots')?.getBoundingClientRect();
            if (sr.width < 10 || sr.height < 10) bad.push(`tiny symbol ${sr.width}x${sr.height}`);
            if (nr && sr.left < nr.right && sr.right > nr.left && sr.top < nr.bottom && sr.bottom > nr.top) {
              bad.push(`symbol overlaps shots on color=${c.dataset.color}`);
            }
          }
          return { count: cannons.length, bad };
        },
        { expectOn, glyphNames: GLYPH_NAMES },
      );

    try {
      // 56a: L1 phone with color symbols ON (default); measure perf while idle so cube count stays constant.
      await p.goto(`${BASE}?level=1&perf=1`);
      await p.waitForSelector('#app[data-screen="game"][data-level="1"]');
      await setLiveRender(p);
      await p.waitForTimeout(350);
      const perfOn = await readPerf();
      const attrOn = await p.getAttribute('#app', 'data-color-symbols');
      if (attrOn !== 'true') throw new Error(`expected data-color-symbols="true", got ${attrOn}`);
      const cubesOn = await p.evaluate(() => window.__cubeSymbols?.());
      if (!cubesOn?.enabled || !cubesOn.active || cubesOn.cubePx < cubesOn.minPx || cubesOn.withSymbol <= 0) {
        throw new Error(`L1 cube symbols expected active, got ${JSON.stringify(cubesOn)}`);
      }

      // 56b: Toggle Farbsymbole OFF while still idle -> immediately removes cannon & cube symbols, draw calls & tris unchanged.
      await p.tap('.game .settings-btn');
      await p.waitForSelector('.settings-dialog');
      const toggle = p.locator('.settings-toggle[data-setting="colorSymbols"]');
      if ((await toggle.getAttribute('aria-checked')) !== 'true') {
        throw new Error('expected colorSymbols toggle default true');
      }
      await toggle.tap();
      if ((await toggle.getAttribute('aria-checked')) !== 'false') {
        throw new Error('colorSymbols toggle did not switch off');
      }
      await p.tap('.settings-close');
      await p.waitForSelector('.settings-dialog', { state: 'detached' });
      await p.waitForTimeout(350);
      const attrOff = await p.getAttribute('#app', 'data-color-symbols');
      if (attrOff !== 'false') throw new Error(`expected data-color-symbols="false", got ${attrOff}`);
      const cannonsOff = await checkCannons(false);
      if (cannonsOff.bad.length > 0) throw new Error(`L1 cannon symbols not cleared: ${JSON.stringify(cannonsOff)}`);
      const cubesOff = await p.evaluate(() => window.__cubeSymbols?.());
      if (!cubesOff || cubesOff.enabled || cubesOff.active || cubesOff.withSymbol !== 0) {
        throw new Error(`L1 cube symbols expected off, got ${JSON.stringify(cubesOff)}`);
      }
      const perfOff = await readPerf();
      if (perfOn.calls !== perfOff.calls || perfOn.triangles !== perfOff.triangles) {
        throw new Error(`perf changed when toggling symbols: on=${JSON.stringify(perfOn)} off=${JSON.stringify(perfOff)}`);
      }
      await capture(p, { path: `${OUT}/56b-color-symbols-l1-off.png` });

      // Persists across reload.
      await p.reload();
      await p.waitForSelector('#app[data-screen="game"][data-level="1"]');
      if ((await p.getAttribute('#app', 'data-color-symbols')) !== 'false') {
        throw new Error('colorSymbols=false did not persist across reload');
      }

      // Re-enable Farbsymbole, tap one front cannon so 56a shows symbols on both active slot & waiting rows + cubes.
      await p.tap('.game .settings-btn');
      await p.waitForSelector('.settings-dialog');
      await p.tap('.settings-toggle[data-setting="colorSymbols"]');
      await p.tap('.settings-close');
      await p.waitForSelector('.settings-dialog', { state: 'detached' });
      await p.tap('.row-front .cell .cannon');
      await p.waitForSelector('.slot .cannon');
      await p.waitForTimeout(350);
      const cannonsOn = await checkCannons(true);
      if (cannonsOn.count === 0 || cannonsOn.bad.length > 0) {
        throw new Error(`L1 cannon symbols failed: ${JSON.stringify(cannonsOn)}`);
      }
      await capture(p, { path: `${OUT}/56a-color-symbols-l1-on.png` });

      // 56c: Large level (>= 20 cubes edge): cubes below threshold have no symbols, cannons still do.
      await p.goto(`${BASE}?level=${PROOF_LEVELS.largeLevel}`);
      await p.waitForSelector(`#app[data-screen="game"][data-level="${PROOF_LEVELS.largeLevel}"]`);
      await p.waitForTimeout(300);
      const cubesLarge = await p.evaluate(() => window.__cubeSymbols?.());
      if (!cubesLarge?.enabled || cubesLarge.active || cubesLarge.cubePx >= cubesLarge.minPx || cubesLarge.withSymbol !== 0) {
        throw new Error(`L${PROOF_LEVELS.largeLevel} cubes expected below threshold, got ${JSON.stringify(cubesLarge)}`);
      }
      const cannonsLarge = await checkCannons(true);
      if (cannonsLarge.count === 0 || cannonsLarge.bad.length > 0) {
        throw new Error(`L${PROOF_LEVELS.largeLevel} cannon symbols failed: ${JSON.stringify(cannonsLarge)}`);
      }
      await capture(p, { path: `${OUT}/56c-color-symbols-large-below-threshold.png` });
      console.log(
        `color-symbols 56: L1 on=${cubesOn.withSymbol}/${cubesOn.total} (${cubesOn.cubePx}px, ${perfOn.calls} calls, ${perfOn.triangles} tris), off=0, L${PROOF_LEVELS.largeLevel}=${cubesLarge.cubePx}px (<${cubesLarge.minPx}px) -> 0 cube symbols`,
      );
    } finally {
      await ctx.close();
    }
  });

  section('58', 'hidden-back-row', 'page', async () => {
    const ctx = await newContext({ ...phone });
    await ctx.addInitScript((v) => {
      localStorage.setItem('color-cannons.storage', String(v));
      localStorage.setItem('color-cannons.seen.v1', '["*"]');
      localStorage.setItem('color-cannons.tutorial.v1', 'done');
    }, PROOF_LEVELS.storageVersion);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(`hidden-back-row pageerror: ${e.message}`));
    p.on('console', (m) => m.type() === 'error' && errors.push(`hidden-back-row console: ${m.text()}`));
    const inspectRows = () =>
      p.evaluate(() => {
        const read = (sel) =>
          [...document.querySelectorAll(sel)].map((c) => ({
            hidden: c.dataset.hidden === 'true',
            hasHiddenClass: c.classList.contains('cannon-hidden'),
            color: c.dataset.color ?? '',
            shots: c.querySelector('.shots')?.textContent?.trim() ?? '',
            hasSymbol: Boolean(c.querySelector('.cannon-symbol')),
          }));
        return {
          front: read('.row-front .cell .cannon'),
          back: read('.row-back .cell .cannon'),
        };
      });
    const assertState = (rows, label) => {
      if (rows.front.length === 0 || rows.back.length === 0) {
        throw new Error(`${label}: expected cannons in both rows, got ${JSON.stringify(rows)}`);
      }
      for (const c of rows.front) {
        if (c.hidden || c.hasHiddenClass || !/^[0-5]$/.test(c.color) || !/^\d+$/.test(c.shots) || !c.hasSymbol) {
          throw new Error(`${label}: front cannon must be visible with color, shots & symbol: ${JSON.stringify(c)}`);
        }
      }
      for (const c of rows.back) {
        if (!c.hidden || !c.hasHiddenClass || c.color !== '' || c.shots !== '?' || c.hasSymbol) {
          throw new Error(`${label}: back cannon must be hidden "?": ${JSON.stringify(c)}`);
        }
      }
    };
    try {
      const id = PROOF_LEVELS.hiddenBackRow;
      await p.goto(`${BASE}?level=${id}`);
      await p.waitForSelector(`#app[data-screen="game"][data-level="${id}"]`);
      await p.waitForTimeout(350);
      const before = await inspectRows();
      assertState(before, `L${id} initial`);
      await capture(p, { path: `${OUT}/58a-hidden-back-row.png` });

      await p.tap('.row-front .cell .cannon');
      await p.waitForSelector('.slot .cannon');
      await p.waitForTimeout(450);
      const after = await inspectRows();
      assertState(after, `L${id} after advance`);
      await capture(p, { path: `${OUT}/58b-hidden-back-row-revealed.png` });
      console.log(`hidden-back-row 58: L${id} front=${before.front.length} visible, back=${before.back.length} "?", advance reveals front`);
    } finally {
      await ctx.close();
    }
  });

  section('59', 'clam', 'page', async () => {
    const ctx = await newContext({ ...phone });
    // Only the clam card is new (rocket cubes already known).
    await ctx.addInitScript((v) => {
      localStorage.setItem('color-cannons.storage', String(v));
      localStorage.setItem('color-cannons.seen.v1', '["rocket-cube"]');
      localStorage.setItem('color-cannons.tutorial.v1', 'done');
    }, PROOF_LEVELS.storageVersion);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(`clam pageerror: ${e.message}`));
    p.on('console', (m) => m.type() === 'error' && errors.push(`clam console: ${m.text()}`));
    const must = (cond, msg) => {
      if (!cond) throw new Error(`clam 59: ${msg}`);
    };
    const data = () =>
      p.evaluate(() => {
        const d = document.getElementById('app')?.dataset ?? {};
        return { tick: Number(d.tick), clams: Number(d.clams), open: Number(d.clamsOpen), paused: d.paused, toast: d.mechToast ?? '' };
      });
    try {
      const { id, query } = PROOF_LEVELS.clam;
      await p.goto(`${BASE}?level=${id}${query}`);
      await p.waitForSelector('.info-dialog .mech-card[data-mechanic="clam"]');
      await p.waitForTimeout(400);
      const d0 = await data();
      await p.waitForTimeout(500);
      const d1 = await data();
      must(d1.tick === d0.tick && d1.paused === 'true', `game must stand still behind the card (tick ${d0.tick} -> ${d1.tick})`);
      const cards = await p.evaluate(() => [...document.querySelectorAll('.info-dialog .mech-card')].map((c) => c.dataset.mechanic));
      must(cards.join() === 'clam', `cards ${cards}`);
      await capture(p, { path: `${OUT}/59a-intro-clam.png` });
      await p.click('.mech-ok');
      await p.waitForSelector('.info-dialog', { state: 'detached' });
      const seen = await p.evaluate(() => localStorage.getItem('color-cannons.seen.v1'));
      must(seen === '["rocket-cube","clam"]', `seen.v1 after card: ${seen}`);

      // Spielbild after the intro pulse: some clams open, some closed at the same moment.
      await p.waitForSelector('.pulse-layer', { state: 'hidden', timeout: 10000 });
      await p.waitForFunction(
        () => {
          const d = document.getElementById('app')?.dataset ?? {};
          const open = Number(d.clamsOpen);
          return Number(d.clams) > 0 && open > 0 && open < Number(d.clams) && Number(d.tick) > 30;
        },
        null,
        { timeout: 15000 },
      );
      const a = await data();
      await capture(p, { path: `${OUT}/59b-clams-open-closed.png` });
      // The beat moves on: the open count changes within one beat, without any shot needed.
      await p.waitForFunction((n) => Number(document.getElementById('app')?.dataset.clamsOpen) !== n, a.open, { timeout: 8000 });
      await p.waitForFunction(() => document.getElementById('app')?.dataset.mechToast === 'Muschel offen!', null, { timeout: 8000 });
      const b = await data();
      await capture(p, { path: `${OUT}/59c-clams-later.png` });
      console.log(
        `clam 59: L${id}${query} card pauses, seen ok; clams=${a.clams} open ${a.open} -> ${b.open} (tick ${a.tick} -> ${b.tick}), toast "${b.toast}"`,
      );
    } catch (e) {
      console.error(`clam 59 failed: ${e.message}`, await data().catch(() => null));
      throw e;
    } finally {
      await ctx.close();
    }
  });

  // 62: World 5 special level "Netz-Fang" (id 205, slug net-catch, mode nets-only): list card, before/after net cast, autoplay win + stars.
  section('62', 'special-net-catch', 'page', async () => {
    await resetStorageTutorialSeen(page);
    await page.setViewportSize(phone.viewport);
    // Locked before L105.
    await page.evaluate(() => {
      localStorage.setItem('color-cannons.progress.v1', JSON.stringify({ stars: { 104: 3 }, bestTimeMs: {} }));
    });
    await page.goto(BASE);
    await page.waitForSelector('#app[data-screen="list"]');
    const lockedCount = await page.locator('.world-section[data-world="5"] .special-btn[data-special="net-catch"].locked').count();
    if (lockedCount !== 1) throw new Error(`special-net-catch 62a: expected locked card before L105, got ${lockedCount}`);

    // Unlocked at L105 + seeded wallet to verify wallet.v1.items stays untouched.
    await page.evaluate(() => {
      localStorage.setItem('color-cannons.progress.v1', JSON.stringify({ stars: { 105: 3 }, bestTimeMs: {} }));
      localStorage.setItem(
        'color-cannons.wallet.v1',
        JSON.stringify({ coins: 500, items: { rocket: 1, turbo: 1, joker: 1, recolor: 1, net: 2, quake: 1 } }),
      );
    });
    await page.goto(BASE);
    await page.waitForSelector('#app[data-screen="list"]');
    const openCard = page.locator('.world-section[data-world="5"] .special-btn[data-special="net-catch"]:not(.locked)');
    if ((await openCard.count()) !== 1) throw new Error('special-net-catch 62a: expected unlocked card at L105');
    await openCard.scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    await capture(page, { path: `${OUT}/62a-net-catch-list.png` });

    // Click card -> skips shop, opens level 205 in World 5 nets-only mode.
    await openCard.click();
    await page.waitForSelector('#app[data-screen="game"][data-level="205"][data-mode="nets-only"][data-world="5"]');
    await page.waitForTimeout(250);
    const before = await page.evaluate(() => {
      const app = document.getElementById('app');
      const board = document.querySelector('.board');
      const visibleItems = [...document.querySelectorAll('.item-slot')]
        .filter((el) => !el.hidden)
        .map((el) => `${el.dataset.item}:${el.querySelector('.item-count')?.textContent?.trim()}`);
      return {
        cubes: Number(app?.dataset.cubes ?? 0),
        netsUsed: Number(app?.dataset.netsUsed ?? -1),
        boardHidden: Boolean(board?.hidden),
        visibleItems,
      };
    });
    if (!before.boardHidden || before.cubes <= 0 || before.netsUsed !== 0 || before.visibleItems.join(',') !== 'net:∞') {
      throw new Error(`special-net-catch 62b: unexpected initial UI: ${JSON.stringify(before)}`);
    }
    await capture(page, { path: `${OUT}/62b-net-catch-before.png` });

    // Drag net from item slot onto a visible cube.
    const netSlot = await (await page.$('.item-slot[data-item="net"]')).boundingBox();
    const target = await page.evaluate(() => window.__pickableCubeScreen?.());
    if (!netSlot || !target) throw new Error(`special-net-catch 62c: missing net slot or pickable cube`);
    await page.mouse.move(netSlot.x + netSlot.width / 2, netSlot.y + netSlot.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x, target.y + 48, { steps: 6 });
    await page.mouse.up();
    await page.waitForFunction(() => Number(document.getElementById('app')?.dataset.netsUsed ?? 0) >= 1, null, { timeout: 10000 });
    await page.waitForTimeout(150);
    const after = await page.evaluate(() => {
      const app = document.getElementById('app');
      return {
        cubes: Number(app?.dataset.cubes ?? 0),
        netsUsed: Number(app?.dataset.netsUsed ?? 0),
      };
    });
    if (after.netsUsed < 1 || after.cubes >= before.cubes) {
      throw new Error(`special-net-catch 62c: net cast did not remove cubes: before=${before.cubes}, after=${JSON.stringify(after)}`);
    }
    await capture(page, { path: `${OUT}/62c-net-catch-after.png` });

    // Autoplay win at speed=8 -> .win-nets, progress.v1[205] stars saved, wallet.v1.items untouched.
    await page.goto(`${BASE}?special=net-catch&autoplay=1&speed=8`);
    await page.waitForSelector('#app[data-screen="game"][data-level="205"][data-mode="nets-only"][data-world="5"]');
    await page.waitForSelector('#app[data-status="won"]', { timeout: 60000 });
    await page.waitForSelector('.overlay:not([hidden]) .win-card', { timeout: 10000 });
    await page.waitForTimeout(150);
    const winInfo = await page.evaluate(() => {
      const app = document.getElementById('app');
      const progress = JSON.parse(localStorage.getItem('color-cannons.progress.v1') ?? '{}');
      const wallet = JSON.parse(localStorage.getItem('color-cannons.wallet.v1') ?? '{}');
      return {
        netsUsed: Number(app?.dataset.netsUsed ?? 0),
        winNetsText: document.querySelector('.win-card .win-nets')?.textContent?.trim() ?? '',
        stars205: progress.stars?.[205] ?? 0,
        walletNet: wallet.items?.net ?? -1,
      };
    });
    if (winInfo.netsUsed < 1 || !winInfo.winNetsText.includes('Netze') || winInfo.stars205 < 1 || winInfo.walletNet !== 2) {
      throw new Error(`special-net-catch 62d: unexpected win state: ${JSON.stringify(winInfo)}`);
    }
    await capture(page, { path: `${OUT}/62d-net-catch-win.png` });
    console.log(
      `special-net-catch 62a-62d: W5 locked<L105 / open>=L105 ok, skips shop, ∞ net, cast ${before.cubes}->${after.cubes} cubes, autoplay win (${winInfo.netsUsed} nets, ${winInfo.stars205}*, .win-nets, wallet items untouched) ok`,
    );
  });

  section('63', 'cube-seams', 'page', async () => {
    // 63: CUBE_EDGE = 1.0 + 4-way edge plugs seal all seams and corner channels with 0 see-through background pixels.
    const ctx = await newContext(phone);
    await ctx.addInitScript((v) => {
      localStorage.setItem('color-cannons.storage', String(v));
      localStorage.setItem('color-cannons.seen.v1', '["*"]');
      localStorage.setItem('color-cannons.tutorial.v1', 'done');
    }, PROOF_LEVELS.storageVersion);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(`cube-seams pageerror: ${e.message}`));
    p.on('console', (m) => m.type() === 'error' && errors.push(`cube-seams console: ${m.text()}`));
    try {
      const id = PROOF_LEVELS.intro;
      await p.goto(`${BASE}?level=${id}&perf=1`);
      await p.waitForSelector(`#app[data-screen="game"][data-level="${id}"]`);
      await p.waitForTimeout(400);
      const fullPath = `${OUT}/63a-cube-seams.png`;
      const zoomPath = `${OUT}/63b-cube-seams-zoom.png`;
      const cornerZoomPath = `${OUT}/63c-cube-seams-corner-zoom.png`;
      await capture(p, { path: fullPath });
      const crop = spawnSync(
        'python3',
        [
          '-c',
          `import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
w, h = im.size
mid = im.crop((int(w * 0.24), int(h * 0.29), int(w * 0.76), int(h * 0.52)))
mid.resize((mid.width * 2, mid.height * 2), Image.Resampling.NEAREST).save(sys.argv[2])
corner = im.crop((int(w * 0.36), int(h * 0.34), int(w * 0.60), int(h * 0.46)))
corner.resize((corner.width * 4, corner.height * 4), Image.Resampling.NEAREST).save(sys.argv[3])`,
          fullPath,
          zoomPath,
          cornerZoomPath,
        ],
        { stdio: 'inherit' },
      );
      if (crop.status !== 0) throw new Error('cube-seams 63 zoom crop failed');

      // See-through check across 5 angles (including straight and oblique views onto 4-way seam intersections).
      const angles = [
        { name: 'straight-channel', angle: 0.0, tilt: -0.45 },
        { name: 'slight-oblique', angle: 0.05, tilt: -0.4 },
        { name: 'oblique-corner', angle: 0.35, tilt: 0.25 },
        { name: 'diag-high', angle: 0.78, tilt: 0.35 },
        { name: 'back-diag', angle: 2.35, tilt: -0.25 },
      ];
      const canvas = p.locator('canvas').first();
      const summary = [];
      for (const a of angles) {
        await p.evaluate(({ angle, tilt }) => window.__seamInspect?.({ cubeHex: 0x20a0ff, bgHex: 0xff00ff, angle, tilt }), a);
        const inspectPath = `${OUT}/63-inspect-${a.name}.png`;
        await canvas.screenshot({ path: inspectPath });
        const check = spawnSync(
          'python3',
          [
            '-c',
            `import sys
from collections import deque
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
fw, fh = im.size
im = im.crop((0, int(fh * 0.14), fw, int(fh * 0.62)))
w, h = im.size
px = im.load()
# Magenta background (including anti-aliased bleed-through in sub-pixel cracks)
bg = [[False] * w for _ in range(h)]
bg_total = 0
for y in range(h):
    row = bg[y]
    for x in range(w):
        r, g, b = px[x, y]
        if r - g > 40 and b - g > 40:
            row[x] = True
            bg_total += 1
fg = w * h - bg_total
if fg < 5000:
    raise SystemExit(f'cube-seams 63 ({sys.argv[2]}): shape too small (fg={fg})')
# Flood-fill exterior background from image border; any remaining bg pixel is an interior see-through hole.
vis = [[False] * w for _ in range(h)]
q = deque()
for x in range(w):
    if bg[0][x]:
        vis[0][x] = True
        q.append((x, 0))
    if bg[h - 1][x]:
        vis[h - 1][x] = True
        q.append((x, h - 1))
for y in range(h):
    if bg[y][0] and not vis[y][0]:
        vis[y][0] = True
        q.append((0, y))
    if bg[y][w - 1] and not vis[y][w - 1]:
        vis[y][w - 1] = True
        q.append((w - 1, y))
while q:
    cx, cy = q.popleft()
    for nx, ny in ((cx + 1, cy), (cx - 1, cy), (cx, cy + 1), (cx, cy - 1)):
        if 0 <= nx < w and 0 <= ny < h and bg[ny][nx] and not vis[ny][nx]:
            vis[ny][nx] = True
            q.append((nx, ny))
holes = sum(1 for y in range(h) for x in range(w) if bg[y][x] and not vis[y][x])
if holes > 0:
    raise SystemExit(f'cube-seams 63 ({sys.argv[2]}): found {holes} interior see-through pixels (fg={fg})')
print(f'{sys.argv[2]}: holes=0 fg={fg}')`,
            inspectPath,
            a.name,
          ],
          { encoding: 'utf8' },
        );
        if (check.status !== 0) {
          throw new Error((check.stderr || check.stdout || `cube-seams 63 (${a.name}) failed`).trim());
        }
        summary.push(check.stdout.trim());
      }
      await p.evaluate(() => window.__seamInspect?.(null));
      console.log(`cube-seams 63: ${summary.join(', ')}`);
    } finally {
      await ctx.close();
    }
  });
  // 64: Kraftfeld: intro card, bubbles with antennas, then a destroyed generator takes its field down (412x915 and 360x640).
  section('64', 'shield', 'page', async () => {
    const must = (cond, msg) => {
      if (!cond) throw new Error(`shield 64: ${msg}`);
    };
    const { id, query } = PROOF_LEVELS.shield;
    for (const [size, suffix] of [
      [phone.viewport, ''],
      [{ width: 360, height: 640 }, '-360'],
    ]) {
      const ctx = await newContext({ ...phone, viewport: size });
      // Only the shield card is new (rocket cubes already known).
      await ctx.addInitScript((v) => {
        localStorage.setItem('color-cannons.storage', String(v));
        localStorage.setItem('color-cannons.seen.v1', '["rocket-cube"]');
        localStorage.setItem('color-cannons.tutorial.v1', 'done');
      }, PROOF_LEVELS.storageVersion);
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errors.push(`shield pageerror: ${e.message}`));
      p.on('console', (m) => m.type() === 'error' && errors.push(`shield console: ${m.text()}`));
      // Layout: the listed elements exist, lie inside the viewport, and their text is not clipped sideways.
      const fits = async (selectors) => {
        const bad = await p.evaluate((list) => {
          const out = [];
          for (const sel of list) {
            const el = document.querySelector(sel);
            const r = el?.getBoundingClientRect();
            if (!r || r.width === 0 || r.height === 0) out.push(`${sel} missing`);
            else if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5)
              out.push(`${sel} outside ${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}`);
            else if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) out.push(`${sel} overflows`);
          }
          if (document.documentElement.scrollWidth > innerWidth) out.push('page scrolls sideways');
          return out;
        }, selectors);
        must(bad.length === 0, `layout ${size.width}x${size.height}: ${bad.join(', ')}`);
      };
      const data = () =>
        p.evaluate(() => {
          const d = document.getElementById('app')?.dataset ?? {};
          return { shields: Number(d.shields), cells: Number(d.shieldCells), toast: d.mechToast ?? '' };
        });
      try {
        await p.goto(`${BASE}?level=${id}${query}`);
        await p.waitForSelector('.info-dialog .mech-card[data-mechanic="shield"]');
        await p.waitForTimeout(400);
        const cards = await p.evaluate(() => [...document.querySelectorAll('.info-dialog .mech-card')].map((c) => c.dataset.mechanic));
        must(cards.join() === 'shield', `cards ${cards}`);
        await fits(['.info-dialog .mech-card[data-mechanic="shield"]', '.mech-ok']);
        await capture(p, { path: `${OUT}/64a-intro-shield${suffix}.png` });
        await p.click('.mech-ok');
        await p.waitForSelector('.info-dialog', { state: 'detached' });
        await p.waitForSelector('.pulse-layer', { state: 'hidden', timeout: 10000 });
        await p.waitForTimeout(300);
        const on = await data();
        must(on.shields >= 3 && on.cells > 0, `fields missing: ${JSON.stringify(on)}`);
        await fits(['.board']);
        await capture(p, { path: `${OUT}/64b-shields-on${suffix}.png` });

        // Autoplay shoots a generator sooner or later: its field and antenna vanish with a toast.
        // Measure the toast rect inside the same waitForFunction: at speed=8 it stays only ~0.18 s.
        await p.goto(`${BASE}?level=${id}${query}&autoplay=1&speed=8`);
        const toastHandle = await p.waitForFunction(
          (n) => {
            const d = document.getElementById('app')?.dataset ?? {};
            if (!(Number(d.shields) < n && d.mechToast === 'Kraftfeld aus!')) return false;
            const el = document.querySelector('.mech-toast');
            const r = el?.getBoundingClientRect();
            const bad = [];
            if (!r || r.width === 0 || r.height === 0) bad.push('.mech-toast missing');
            else if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5)
              bad.push(`.mech-toast outside ${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}`);
            else if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) bad.push('.mech-toast overflows');
            return {
              shields: Number(d.shields),
              cells: Number(d.shieldCells),
              toast: d.mechToast ?? '',
              toastBad: bad,
            };
          },
          on.shields,
          { timeout: 240000, polling: 'raf' },
        );
        const off = await toastHandle.jsonValue();
        must(off.toastBad.length === 0, `layout ${size.width}x${size.height}: ${off.toastBad.join(', ')}`);
        await fits(['.board']);
        await capture(p, { path: `${OUT}/64c-shield-down${suffix}.png` });
        must(off.shields < on.shields && off.cells < on.cells, `field still up: ${JSON.stringify(off)}`);
        console.log(
          `shield 64${suffix}: L${id}${query} generators ${on.shields} -> ${off.shields}, shielded cubes ${on.cells} -> ${off.cells}`,
        );
      } catch (e) {
        console.error(`shield 64 failed: ${e.message}`, await data().catch(() => null));
        throw e;
      } finally {
        await ctx.close();
      }
    }
  });

  section('65', 'tractor', 'game', async () => {
    // 65. Traktorstrahl: fill all slots, tap tractor item, cancel with second tap (keeps stock),
    // tap again and tap slot 0 -> slot 0 cleared, deck +1, stars unchanged, tractor:0.
    await load(`?level=${PROOF_LEVELS.fun}&items=tractor:1`);
    for (let c = 0; c < 4; c++) {
      await gp.click(`.row-front .cell[data-col="${c}"]`);
      await run(50);
    }
    const slotsBefore = await ds('slots');
    if (slotsBefore.includes('-')) throw new Error(`tractor 65: expected all slots full, got ${slotsBefore}`);
    await shot({ path: `${OUT}/65a-tractor-full.png` });

    // First tap enters slot-pick mode; second tap cancels without consuming the item.
    await gp.click('.item-slot[data-item="tractor"]');
    if ((await ds('pick')) !== 'tractor:slot' || (await ds('paused')) !== 'true') {
      throw new Error(`tractor 65: pick=${await ds('pick')} paused=${await ds('paused')}`);
    }
    const hint = await gp.textContent('.pick-hint');
    if (hint !== 'Kanone auf einem Platz wählen') throw new Error(`tractor 65: unexpected hint ${hint}`);
    await gp.click('.item-slot[data-item="tractor"]');
    if ((await ds('pick')) !== '' || !(await ds('items')).includes('tractor:1')) {
      throw new Error(`tractor 65: cancel failed pick=${await ds('pick')} items=${await ds('items')}`);
    }

    const deckBefore = Number(await ds('deck'));
    const starsBefore = await ds('stars');
    await gp.click('.item-slot[data-item="tractor"]');
    if ((await ds('pick')) !== 'tractor:slot') throw new Error(`tractor 65: re-enter pick=${await ds('pick')}`);
    await gp.click('.slot[data-slot="0"]');
    await run(80);
    const after = await gp.evaluate(() => {
      const a = document.getElementById('app').dataset;
      return {
        slots: a.slots,
        deck: Number(a.deck),
        stars: a.stars,
        tractors: a.tractors,
        items: a.items,
        pick: a.pick,
        paused: a.paused,
      };
    });
    if (
      !after.slots.startsWith('-,') ||
      after.deck !== deckBefore + 1 ||
      after.stars !== starsBefore ||
      after.tractors !== '1' ||
      !after.items.includes('tractor:0') ||
      after.pick !== '' ||
      after.paused !== 'false'
    ) {
      throw new Error(
        `tractor 65: unexpected state after lift ${JSON.stringify(after)} (deckBefore=${deckBefore}, starsBefore=${starsBefore})`,
      );
    }
    await shot({ path: `${OUT}/65b-tractor-after.png` });
    console.log(
      `tractor 65: slots ${slotsBefore} -> ${after.slots}, deck ${deckBefore} -> ${after.deck}, stars ${starsBefore} unchanged, cancel keeps stock`,
    );
  });

  section('66', 'shop-world6', 'page', async () => {
    // 66. Shop world 6: Traktorstrahl unlock card and shop card, price PRICES.tractor (300). Needs world 6 in WORLDS.
    const w6 = PROOF_LEVELS.worldStarts.length >= 6;
    if (!w6) {
      console.log('shop 66: skipped, world 6 not in WORLDS yet (Traktorstrahl stays locked)');
      return;
    }
    const ctx = await newContext(phone);
    await seedSeenAll(ctx);
    const page = watch(await ctx.newPage());
    try {
      const lvl = PROOF_LEVELS.shopLevels[5];
      if (PROOF_LEVELS.worldStarts[5] > lvl) throw new Error('shop level outside world 6');
      await seedStorage(page, { wallet: { coins: 5000, items: {} }, progress: clearedBefore(lvl) });
      await page.evaluate(() =>
        localStorage.setItem(
          'color-cannons.seen.v1',
          JSON.stringify(['item:rocket', 'item:joker', 'item:turbo', 'item:recolor', 'item:net', 'item:quake']),
        ),
      );
      await page.reload();
      await page.waitForSelector('.level-btn');
      await page.click(`.level-btn[data-level="${lvl}"]`);
      await page.waitForSelector('#app[data-screen="shop"]', { timeout: 5000 });
      await page.waitForSelector('.mech-intro .mech-card[data-mechanic="item:tractor"]');
      const cards = await page.$$eval('.mech-intro .mech-card', (els) => els.map((e) => e.dataset.mechanic));
      if (cards.join(',') !== 'item:tractor') throw new Error(`world 6 unlock cards: ${cards}`);
      if (!(await page.textContent('.mech-intro .mech-text')).includes(String(PRICES.tractor))) {
        throw new Error('unlock card shows no tractor price');
      }
      await capture(page, { path: `${OUT}/66a-shop-w6-card.png` });
      await page.click('.mech-ok');
      await page.waitForSelector('.mech-intro', { state: 'detached' });
      const ids = await page.$$eval('.shop-item', (els) => els.map((e) => e.dataset.item));
      if (ids.join(',') !== PROOF_LEVELS.itemIds.join(',')) {
        throw new Error(`world 6 shop order: ${ids} (expected ${PROOF_LEVELS.itemIds})`);
      }
      const tractor = page.locator('.shop-item[data-item="tractor"]');
      await tractor.scrollIntoViewIfNeeded();
      const price = await tractor.locator('.shop-buy-price').textContent();
      if (price !== '300' || PRICES.tractor !== 300) {
        throw new Error(`shop world 6: tractor price ${price} (PRICES ${PRICES.tractor}), expected 300`);
      }
      await capture(page, { path: `${OUT}/66b-shop-w6.png` });
      console.log(`shop 66: world 6 shop (level ${lvl}) with Traktorstrahl card, price ${price}, order ${ids}`);
    } finally {
      await ctx.close();
    }
  });

  // 67: Spezial-Level "Laser-Schnitt" (id 206, Welt 6): Liste, vorher, Layout auf 4 Handygrößen, Laser-Schnitt nachher, Autoplay-Sieg.
  section('67', 'special-laser-cut', 'page', async () => {
    await resetStorageTutorialSeen(page);
    await page.setViewportSize(phone.viewport);
    // Locked before L130.
    await page.evaluate(() => {
      localStorage.setItem('color-cannons.progress.v1', JSON.stringify({ stars: { 129: 3 }, bestTimeMs: {} }));
    });
    await page.goto(BASE);
    await page.waitForSelector('#app[data-screen="list"]');
    const lockedCount = await page.locator('.world-section[data-world="6"] .special-btn[data-special="laser-cut"].locked').count();
    if (lockedCount !== 1) throw new Error(`special-laser-cut 67a: expected locked card before L130, got ${lockedCount}`);

    // Unlocked at L130 + seeded wallet to verify wallet.v1.items stays untouched.
    await page.evaluate(() => {
      localStorage.setItem('color-cannons.progress.v1', JSON.stringify({ stars: { 130: 3 }, bestTimeMs: {} }));
      localStorage.setItem(
        'color-cannons.wallet.v1',
        JSON.stringify({ coins: 500, items: { rocket: 1, turbo: 1, joker: 1, recolor: 1, tractor: 1, net: 2, quake: 1 } }),
      );
    });
    await page.goto(BASE);
    await page.waitForSelector('#app[data-screen="list"]');
    const openCard = page.locator('.world-section[data-world="6"] .special-btn[data-special="laser-cut"]:not(.locked)');
    if ((await openCard.count()) !== 1) throw new Error('special-laser-cut 67a: expected unlocked card at L130');
    await openCard.scrollIntoViewIfNeeded();
    await page.waitForTimeout(150);
    await capture(page, { path: `${OUT}/67a-laser-cut-list.png` });

    // Click card -> skips shop, opens level 206 in World 6 lasers-only mode.
    await openCard.click();
    await page.waitForSelector('#app[data-screen="game"][data-level="206"][data-mode="lasers-only"][data-world="6"]');
    await page.waitForTimeout(250);
    const before = await page.evaluate(() => {
      const app = document.getElementById('app');
      const board = document.querySelector('.board');
      const visibleItems = [...document.querySelectorAll('.item-slot')]
        .filter((el) => !el.hidden)
        .map((el) => `${el.dataset.item}:${el.querySelector('.item-count')?.textContent?.trim()}`);
      return {
        cubes: Number(app?.dataset.cubes ?? 0),
        lasersUsed: Number(app?.dataset.lasersUsed ?? -1),
        boardHidden: Boolean(board?.hidden),
        visibleItems,
      };
    });
    if (!before.boardHidden || before.cubes <= 0 || before.lasersUsed !== 0 || before.visibleItems.join(',') !== 'laser:∞') {
      throw new Error(`special-laser-cut 67b: unexpected initial UI: ${JSON.stringify(before)}`);
    }
    await capture(page, { path: `${OUT}/67b-laser-cut-before.png` });

    // Check HUD & item-bar layout across all four phone viewports without overlap or overflow.
    const viewports = [
      { width: 360, height: 640 },
      { width: 360, height: 700 },
      { width: 412, height: 732 },
      { width: 412, height: 915 },
    ];
    for (const vp of viewports) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(100);
      const issues = await page.evaluate(() => {
        const out = [];
        const hud = document.querySelector('.hud')?.getBoundingClientRect();
        const bar = document.querySelector('.item-bar')?.getBoundingClientRect();
        const hudLeft = document.querySelector('.hud-left');
        const hudStars = document.querySelector('.hud-stars');
        const overlap = (a, b) =>
          a && b && a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
        for (const [name, r] of [
          ['.hud', hud],
          ['.item-bar', bar],
        ]) {
          if (!r || r.width === 0 || r.height === 0) out.push(`${name} missing`);
          else if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5)
            out.push(`${name} outside ${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}`);
        }
        if (overlap(bar, hud)) out.push('.item-bar overlaps .hud');
        if (hudLeft && hudLeft.scrollWidth > hudLeft.clientWidth + 1) out.push('.hud-left overflows');
        if (hudStars && hudStars.scrollWidth > hudStars.clientWidth + 1) out.push('.hud-stars overflows');
        if (document.documentElement.scrollWidth > innerWidth) out.push('page scrolls sideways');
        return out;
      });
      if (issues.length > 0) {
        throw new Error(`special-laser-cut 67 layout ${vp.width}x${vp.height}: ${issues.join(', ')}`);
      }
      if (vp.width === 360 && vp.height === 640) {
        await capture(page, { path: `${OUT}/67e-laser-cut-360x640.png` });
      }
    }

    // Drag laser from item slot onto a visible cube (back on 412x915).
    const laserSlot = await (await page.$('.item-slot[data-item="laser"]')).boundingBox();
    if (!laserSlot) throw new Error('special-laser-cut 67c: missing laser slot');
    await page.mouse.move(laserSlot.x + laserSlot.width / 2, laserSlot.y + laserSlot.height / 2);
    await page.mouse.down();
    const target = await page.evaluate(() => window.__pickableCubeScreen?.());
    if (!target) {
      await page.mouse.up();
      throw new Error('special-laser-cut 67c: missing pickable cube');
    }
    await page.mouse.move(target.x, target.y + 48, { steps: 6 });
    await page.mouse.up();
    await page.waitForFunction(() => Number(document.getElementById('app')?.dataset.lasersUsed ?? 0) >= 1, null, { timeout: 10000 });
    await page.waitForTimeout(40);
    const after = await page.evaluate(() => {
      const app = document.getElementById('app');
      return {
        cubes: Number(app?.dataset.cubes ?? 0),
        lasersUsed: Number(app?.dataset.lasersUsed ?? 0),
        laserCubes: Number(app?.dataset.laserCubes ?? 0),
      };
    });
    if (after.lasersUsed < 1 || after.cubes >= before.cubes || after.laserCubes < 1) {
      throw new Error(`special-laser-cut 67c: laser cut did not remove cubes: before=${before.cubes}, after=${JSON.stringify(after)}`);
    }
    await capture(page, { path: `${OUT}/67c-laser-cut-after.png` });

    // Autoplay win at speed=8 -> .win-lasers, progress.v1[206] stars saved, wallet.v1.items untouched.
    await page.goto(`${BASE}?special=laser-cut&autoplay=1&speed=8`);
    await page.waitForSelector('#app[data-screen="game"][data-level="206"][data-mode="lasers-only"][data-world="6"]');
    await page.waitForSelector('#app[data-status="won"]', { timeout: 60000 });
    await page.waitForSelector('.overlay:not([hidden]) .win-card', { timeout: 10000 });
    await page.waitForTimeout(150);
    const winInfo = await page.evaluate(() => {
      const app = document.getElementById('app');
      const progress = JSON.parse(localStorage.getItem('color-cannons.progress.v1') ?? '{}');
      const wallet = JSON.parse(localStorage.getItem('color-cannons.wallet.v1') ?? '{}');
      return {
        lasersUsed: Number(app?.dataset.lasersUsed ?? 0),
        winLasersText: document.querySelector('.win-card .win-lasers')?.textContent?.trim() ?? '',
        stars206: progress.stars?.[206] ?? 0,
        walletNet: wallet.items?.net ?? -1,
        walletTractor: wallet.items?.tractor ?? -1,
      };
    });
    if (
      winInfo.lasersUsed < 1 ||
      !winInfo.winLasersText.includes('Laser') ||
      winInfo.stars206 < 1 ||
      winInfo.walletNet !== 2 ||
      winInfo.walletTractor !== 1
    ) {
      throw new Error(`special-laser-cut 67d: unexpected win state: ${JSON.stringify(winInfo)}`);
    }
    await capture(page, { path: `${OUT}/67d-laser-cut-win.png` });
    console.log(
      `special-laser-cut 67a-67e: W6 locked<L130 / open>=L130 ok, 4 viewports ok, skips shop, ∞ laser, cut ${before.cubes}->${after.cubes} cubes, autoplay win (${winInfo.lasersUsed} lasers, ${winInfo.stars206}*, .win-lasers, wallet items untouched) ok`,
    );
  });

  // 68: Welt 6 "Weltraum": level list section, L126/L138/L150 in-game, and L150 layout across 360x640, 360x700, 412x732, 412x915.
  section('68', 'world6', 'page', async () => {
    const must = (cond, msg) => {
      if (!cond) throw new Error(`world6 68: ${msg}`);
    };
    const w6 = PROOF_LEVELS.worlds.find((w) => w.id === 6);
    must(w6, 'world 6 missing in WORLDS');
    const firstId = w6.start;
    const midId = Math.floor((w6.start + w6.end) / 2);
    const lastId = w6.end;

    const checkLayout = async (p, label) => {
      const issues = await p.evaluate(() => {
        const out = [];
        const hud = document.querySelector('.hud')?.getBoundingClientRect();
        const board = document.querySelector('.board')?.getBoundingClientRect();
        const bar = document.querySelector('.item-bar')?.getBoundingClientRect();
        const overlap = (a, b) =>
          a && b && a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
        for (const [name, r] of [
          ['.hud', hud],
          ['.board', board],
          ['.item-bar', bar],
        ]) {
          if (!r || r.width === 0 || r.height === 0) out.push(`${name} missing`);
          else if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5)
            out.push(`${name} outside ${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}`);
        }
        if (overlap(bar, hud)) out.push('.item-bar overlaps .hud');
        if (overlap(bar, board)) out.push('.item-bar overlaps .board');
        if (document.documentElement.scrollWidth > innerWidth) out.push('page scrolls sideways');
        return out;
      });
      must(issues.length === 0, `${label}: ${issues.join(', ')}`);
    };

    const ctx = await newContext({ ...phone, viewport: phone.viewport });
    await ctx.addInitScript((v) => {
      localStorage.setItem('color-cannons.storage', String(v));
      localStorage.setItem('color-cannons.seen.v1', '["*"]');
      localStorage.setItem('color-cannons.tutorial.v1', JSON.stringify({ status: 'completed' }));
      localStorage.setItem('color-cannons.unlock-all.v1', '1');
    }, PROOF_LEVELS.storageVersion);
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(`world6 pageerror: ${e.message}`));
    p.on('console', (m) => m.type() === 'error' && errors.push(`world6 console: ${m.text()}`));
    try {
      // 68a: World 6 section in the level list
      await p.goto(BASE);
      await p.waitForSelector('#app[data-screen="list"]');
      const w6Section = p.locator('.world-section[data-world="6"]');
      await w6Section.scrollIntoViewIfNeeded();
      await p.waitForTimeout(200);
      const listInfo = await p.evaluate(() => {
        const sec = document.querySelector('.world-section[data-world="6"]');
        return {
          title: sec?.querySelector('.world-title')?.textContent?.trim() ?? '',
          count: sec?.querySelectorAll('.level-btn').length ?? 0,
          overflow: document.documentElement.scrollWidth > innerWidth,
        };
      });
      must(listInfo.title.includes(w6.name) && listInfo.count === 25 && !listInfo.overflow, `list: ${JSON.stringify(listInfo)}`);
      await capture(p, { path: `${OUT}/68a-world6-list.png` });

      // 68b-68d: L126, L138, L150 at 412x915
      for (const [id, file] of [
        [firstId, '68b-l126.png'],
        [midId, '68c-l138.png'],
        [lastId, '68d-l150.png'],
      ]) {
        await p.goto(`${BASE}?level=${id}`);
        await p.waitForSelector(`#app[data-screen="game"][data-level="${id}"][data-world="6"]`);
        await p.waitForTimeout(300);
        await checkLayout(p, `L${id} 412x915`);
        if (id === lastId) {
          const d = await p.evaluate(() => ({
            shields: Number(document.getElementById('app')?.dataset.shields ?? 0),
            shieldCells: Number(document.getElementById('app')?.dataset.shieldCells ?? 0),
          }));
          must(d.shields >= 3 && d.shieldCells > 0, `L${lastId} shields missing: ${JSON.stringify(d)}`);
        }
        await capture(p, { path: `${OUT}/${file}` });
      }

      // 68e-68g: L150 layout across the remaining three phone sizes (360x640, 360x700, 412x732)
      for (const [size, file] of [
        [{ width: 360, height: 640 }, '68e-l150-360x640.png'],
        [{ width: 360, height: 700 }, '68f-l150-360x700.png'],
        [{ width: 412, height: 732 }, '68g-l150-412x732.png'],
      ]) {
        await p.setViewportSize(size);
        await p.waitForTimeout(250);
        await checkLayout(p, `L${lastId} ${size.width}x${size.height}`);
        await capture(p, { path: `${OUT}/${file}` });
      }
      console.log(`world6 68: ${w6.name} (L${firstId}, L${midId}, L${lastId}) + 4 viewports ok`);
    } finally {
      await ctx.close();
    }
  });

  section('69', 'two-col-framing', 'game', async () => {
    // 69. Two-column item bar (7 slots) on short phones (360x640, 360x700) must not overlap the
    // projected bounding box of the shape (L147, L150) across a full rotation; slots stay >= 44 px,
    // lanes stay unchanged, and 6-slot / tall-phone layouts keep centred framing.
    const w6 = PROOF_LEVELS.worlds.find((w) => w.id === 6);
    if (!w6) throw new Error('two-col 69: world 6 missing in WORLDS');
    const prismId = w6.end - 3; // L147
    const lastId = w6.end; // L150
    const allItemsQuery = itemsText(Object.fromEntries(PROOF_LEVELS.itemIds.map((id) => [id, id === 'rocket' ? 2 : 1])));
    const sixIds = PROOF_LEVELS.itemIds.filter((id) => id !== 'tractor');
    const sixItemsQuery = itemsText(Object.fromEntries(sixIds.map((id) => [id, id === 'rocket' ? 2 : 1])));
    const cases = [
      { level: prismId, width: 360, height: 640, safeTop: 0, shotName: '69a-l147-360x640.png' },
      { level: prismId, width: 360, height: 700, safeTop: 0, shotName: '69b-l147-360x700.png' },
      { level: lastId, width: 360, height: 640, safeTop: 0, shotName: '69c-l150-360x640.png' },
      { level: lastId, width: 360, height: 700, safeTop: 24 },
    ];
    for (const tc of cases) {
      await gp.setViewportSize({ width: tc.width, height: tc.height });
      await load(`?level=${tc.level}&items=${allItemsQuery}`);
      await gp.evaluate((px) => {
        document.documentElement.style.setProperty('--safe-top', `${px}px`);
        window.__redraw?.();
      }, tc.safeTop);
      await run(100);
      const res = await gp.evaluate(() => {
        const bar = document.querySelector('.item-bar').getBoundingClientRect();
        const hud = document.querySelector('.hud').getBoundingClientRect();
        const slots = [...document.querySelectorAll('.item-bar .item-slot:not([hidden])')].map((e) => e.getBoundingClientRect());
        const lanes = [...document.querySelectorAll('.slot, .row .cell')].map((e) => e.getBoundingClientRect());
        const boardTop = Math.min(...lanes.map((r) => r.top));
        const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
        const minSlotPx = Math.min(...slots.map((r) => Math.min(r.width, r.height)));
        const cols = new Set(slots.map((r) => Math.round(r.left))).size;
        const boxes = [window.__shapeScreenBox?.()];
        for (let k = 0; k < 8; k++) boxes.push(window.__shapeScreenBox?.((k * Math.PI) / 4, 0));
        const valid = boxes.filter(Boolean);
        const worstLeft = Math.min(...valid.map((b) => b.left));
        const worstRight = Math.max(...valid.map((b) => b.right));
        const worstTop = Math.min(...valid.map((b) => b.top));
        const worstBottom = Math.max(...valid.map((b) => b.bottom));
        return {
          cols,
          minSlotPx: Math.round(minSlotPx),
          barRight: Math.round(bar.right),
          barLanes: lanes.some((l) => hit(bar, l)),
          hudBottom: Math.round(hud.bottom),
          boardTop: Math.round(boardTop),
          shape: {
            left: Math.round(worstLeft),
            top: Math.round(worstTop),
            right: Math.round(worstRight),
            bottom: Math.round(worstBottom),
          },
          overlapsBar: valid.some((b) => hit(bar, b)),
          outOfBounds: worstRight > innerWidth + 0.5 || worstTop < hud.bottom - 0.5 || worstBottom > boardTop + 0.5,
        };
      });
      if (tc.shotName) await shot({ path: `${OUT}/${tc.shotName}` });
      if (res.cols !== 2 || res.minSlotPx < 44 || res.barLanes || res.overlapsBar || res.outOfBounds) {
        throw new Error(`two-col framing failed L${tc.level} ${tc.width}x${tc.height} safe-top=${tc.safeTop}: ${JSON.stringify(res)}`);
      }
      console.log(
        `two-col 69: L${tc.level} ${tc.width}x${tc.height} safe-top=${tc.safeTop}px barRight=${res.barRight} shape=${JSON.stringify(res.shape)} ok`,
      );
    }
    // Single-column bar (6 items on 360x640) keeps centred phone framing.
    await gp.setViewportSize({ width: 360, height: 640 });
    await load(`?level=${prismId}&items=${sixItemsQuery}`);
    await gp.evaluate(() => {
      document.documentElement.style.removeProperty('--safe-top');
      window.__redraw?.();
    });
    await run(100);
    const single = await gp.evaluate(() => {
      const slots = [...document.querySelectorAll('.item-bar .item-slot:not([hidden])')].map((e) => e.getBoundingClientRect());
      const center = JSON.parse(document.getElementById('app').dataset.shapeCenter || '[0,0]');
      return { cols: new Set(slots.map((r) => Math.round(r.left))).size, centerX: center[0] };
    });
    if (single.cols !== 1 || Math.abs(single.centerX - 180) > 2) {
      throw new Error(`single-col framing changed on 360x640: ${JSON.stringify(single)}`);
    }
    await gp.setViewportSize(phone.viewport);
  });

  // 70: side scenery of Korallenriff and Weltraum stays visible during play (phones and tablet); middle stays calm.
  section('71', 'world-items', 'game', async () => {
    // 71. Wüstenwind, Eiszapfen, Flutwelle, Blüten-Sporen and Laser-Schnitt in a normal level: before, effect, after.
    const cubeItems = ['icicle', 'decay', 'laser'];
    for (const item of ['wind', 'icicle', 'wave', 'decay', 'laser']) {
      await load(`?level=${PROOF_LEVELS.fun}&items=${item}:1`);
      const slot = `.item-slot[data-item="${item}"]`;
      if (await gp.$(`${slot}.empty`)) throw new Error(`71: ${item} slot greyed out with stock 1`);
      const rows = () => gp.$$eval('.row .cell', (els) => els.map((el) => el.textContent.trim()).join('|'));
      const before = { cubes: Number(await ds('cubes')), rows: await rows() };
      await shot({ path: `${OUT}/71-${item}-1-before.png` });
      if (cubeItems.includes(item)) {
        await pressRocket(slot);
        const target = await findAimPoint();
        await gp.mouse.move(target.x, target.y, { steps: 8 });
        await run(50);
        await gp.mouse.up();
      } else {
        await gp.click(slot);
      }
      await run(item === 'decay' ? 1500 : 250);
      await shot({ path: `${OUT}/71-${item}-2-effect.png` });
      await run(item === 'decay' ? 3500 : 1300);
      await shot({ path: `${OUT}/71-${item}-3-after.png` });
      const after = { cubes: Number(await ds('cubes')), rows: await rows(), items: await ds('items') };
      if (!after.items.includes(`${item}:0`)) throw new Error(`71: ${item} not used up: ${after.items}`);
      if (item === 'wind') {
        if (after.cubes !== before.cubes) throw new Error(`71: wind removed cubes ${before.cubes} -> ${after.cubes}`);
        if (after.rows === before.rows) throw new Error('71: wind left the waiting rows unchanged');
      } else if (after.cubes >= before.cubes) {
        throw new Error(`71: ${item} removed no cubes`);
      }
      console.log(`world items 71: ${item} cubes ${before.cubes} -> ${after.cubes}`);
    }
  });

  section('70', 'side-scenery', 'page', async () => {
    const sizes = [
      [360, 640],
      [360, 700],
      [412, 732],
      [412, 915],
      [800, 1280],
      [1280, 800],
    ];
    const results = [];
    for (const world of PROOF_LEVELS.worlds.filter((w) => w.id === 5 || w.id === 6)) {
      // One page per world (loading a level under SwiftShader is the slow part); only the viewport changes.
      const ctx = await newContext(phone);
      await seedSeenAll(ctx);
      await ctx.addInitScript(() => {
        localStorage.setItem('color-cannons.tutorial.v1', JSON.stringify({ status: 'completed' }));
        localStorage.setItem('color-cannons.unlock-all.v1', '1');
      });
      const p = watch(await ctx.newPage());
      try {
        await p.goto(`${BASE}?level=${world.start}`);
        await p.waitForSelector(`#app[data-screen="game"][data-world="${world.id}"]`);
        for (const [width, height] of sizes) {
          const label = `${world.id}-${width}x${height}`;
          await p.setViewportSize({ width, height });
          await p.waitForTimeout(300);
          await capture(p, { path: `${OUT}/70-w${world.id}-${width}x${height}.png`, dpr: 1 });
          // The shape keeps turning and overlays animate: hide canvas and game UI (their boxes stay and count as covered),
          // then compare the background with and without the side layers.
          await p.evaluate(() => {
            for (const el of document.querySelectorAll('#app > *, #app .game *')) el.style.visibility = 'hidden';
          });
          const shot = async () => {
            const path = `${OUT}/70-diff.png`;
            await capture(p, { path, dpr: 1 });
            return readFileSync(path).toString('base64');
          };
          const withLayers = await shot();
          await p.evaluate(() => {
            const app = document.getElementById('app');
            app.style.setProperty('--world-edge-left', 'none');
            app.style.setProperty('--world-edge-right', 'none');
          });
          const without = await shot();
          const res = await p.evaluate(
            async ([a, b]) => {
              const pixels = async (data) => {
                const img = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
                const c = new OffscreenCanvas(img.width, img.height).getContext('2d');
                c.drawImage(img, 0, 0);
                return c.getImageData(0, 0, img.width, img.height);
              };
              const [on, off] = [await pixels(a), await pixels(b)];
              const rects = ['.hud', '.item-bar', '.board'].map((s) => document.querySelector(s).getBoundingClientRect());
              const [hud, , board] = rects;
              // Free area: below the HUD, outside item bar and board; on portrait screens only above the board.
              const bottom = board.left > innerWidth / 2 ? innerHeight : board.top;
              const covered = (x, y) => rects.some((r) => x >= r.left && x < r.right && y >= r.top && y < r.bottom);
              const side = { left: [0, 0], right: [0, 0] };
              let middle = 0;
              for (let y = Math.ceil(hud.bottom); y < bottom; y++) {
                for (let x = 0; x < on.width; x++) {
                  if (covered(x, y)) continue;
                  const i = (y * on.width + x) * 4;
                  const changed = [0, 1, 2].some((k) => Math.abs(on.data[i + k] - off.data[i + k]) > 24);
                  if (x >= on.width * 0.3 && x < on.width * 0.7) middle += changed;
                  else {
                    const s = x < on.width / 2 ? side.left : side.right;
                    s[0] += changed;
                    s[1]++;
                  }
                }
              }
              return { left: side.left[0] / side.left[1], right: side.right[0] / side.right[1], middle };
            },
            [withLayers, without],
          );
          const pct = (v) => `${(v * 100).toFixed(1)}%`;
          results.push(`${label} L${pct(res.left)} R${pct(res.right)} M${res.middle}px`);
          // Middle: a few pixels of the existing 1 px stars rasterize differently between two screenshots.
          if (res.left < 0.02 || res.right < 0.02 || res.middle > 50) {
            throw new Error(`side-scenery 70 ${label}: ${JSON.stringify(res)} (need left/right >= 2% of the free side area, middle <= 50)`);
          }
          await p.evaluate(() => {
            for (const el of document.querySelectorAll('#app > *, #app .game *')) el.style.visibility = '';
            const app = document.getElementById('app');
            app.style.removeProperty('--world-edge-left');
            app.style.removeProperty('--world-edge-right');
          });
        }
      } finally {
        await ctx.close();
      }
    }
    rmSync(`${OUT}/70-diff.png`);
    console.log(`side-scenery 70: ${results.join(', ')}`);
  });

  const label = (s) => `${s.id} ${s.name}`;
  const selected = planSections(sections, only, BASE_SECTIONS);
  const weights = JSON.parse(readFileSync('scripts/proof-weights.json', 'utf8'));
  // Unknown (new) sections count as 30 s; the weights only balance the shards.
  const plan = shard ? splitShards(selected, shard.count, (s) => weights[label(s)] ?? 30)[shard.index] : selected;
  pending = plan.map(label);
  if (only) console.log(`[proof] only ${[...only].join(',')} (+ base ${BASE_SECTIONS.join(',')}): ${plan.map((s) => s.id).join(', ')}`);
  for (const sec of plan) {
    exitGuard.setCurrentSection(`${sec.id} ${sec.name}`);
    await timed(`${sec.id} ${sec.name}`, async () => {
      await (sec.ctx === 'game' ? openGame() : openPage());
      await sec.fn();
    });
    await closeGame();
    await closePage();
    pending.shift();
  }

  if (errors.length) throw new Error(`browser errors:\n${errors.join('\n')}`);
  exitGuard.markCompleted();
  if (!shard) console.log(`proof screenshots in ${OUT}/`);
} catch (err) {
  exitGuard.onError(err);
} finally {
  await browser?.close();
  server?.kill();
  if (!shard) {
    printTimings(timings);
  } else if (process.env.PROOF_RESULT) {
    writeFileSync(process.env.PROOF_RESULT, JSON.stringify({ completed: exitGuard.isCompleted(), timings, notRun: pending }));
  }
}
