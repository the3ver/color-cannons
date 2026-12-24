// @vitest-environment jsdom
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BALANCE } from '../src/core/balance';
import { bonusReward } from '../src/core/coins';
import { attentiveAct } from '../src/core/eval';
import {
  BONUS_TICKS,
  DECAY_TICKS,
  ROCKET_TICKS,
  TICK_HZ,
  createGame,
  discard,
  starsForBonus,
  step,
  tapFront,
  launchDecay,
  useItem,
  type GameState,
} from '../src/core/game';
import { validateLevelFormat } from '../src/core/level';
import { getBonusDemoLevel } from '../src/levels/bonus-demo';
import { checkLevel } from '../src/levels/check';
import { CubeInstances } from '../src/render/cube-instances';
import { PROGRESS_KEY, loadProgress } from '../src/ui/progress';
import { loadWallet, saveWallet } from '../src/ui/wallet';

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => false, isPluginAvailable: () => false },
  registerPlugin: () => ({ vibrate: vi.fn(async () => {}) }),
}));

vi.mock('@capacitor/app', () => ({
  App: { addListener: vi.fn(() => Promise.resolve({ remove: () => {} })), exitApp: vi.fn() },
}));

vi.mock('../src/render/view', () => ({
  GameView: class {
    contextLost = false;
    renderer = { info: { render: { calls: 0, triangles: 0 } }, getPixelRatio: () => 1 };
    resize() {}
    setState() {}
    setColorSymbols() {}
    cubeSymbolStatus() {
      return { enabled: true, active: true, cubePx: 40, minPx: 14, withSymbol: 10, total: 10 };
    }
    setPulseGlow() {}
    render() {}
    adaptPixelRatio() {}
    screenToWorld() {
      return { x: 0, y: 0, z: 0 };
    }
    worldToScreen() {
      return { x: 0, y: 0 };
    }
    cubeScreen() {
      return { x: 100, y: 100 };
    }
    burst() {}
    explosion() {}
    fizzle() {}
    cubesRemoved() {}
    cubesInfected() {}
    decay() {}
    quakeStart() {}
    icicle() {}
    wave() {}
    quake() {}
    shockwaveActive() {
      return false;
    }
    pickCube() {
      return null;
    }
    setAim() {}
  },
}));
// The map's 3D side needs WebGL; the screen itself runs for real.
vi.mock('../src/render/map/world-map-view', () => ({
  WorldMapView: class {
    setWorld() {}
    setForm() {}
    resize() {}
    render() {}
  },
}));

import { App } from '../src/ui/app';

describe('bonus mode core', () => {
  it('validates the hidden bonus demo level with checkLevel and validateLevelFormat', () => {
    const level = getBonusDemoLevel();
    expect(level.kind).toBe('bonus');
    expect(validateLevelFormat(level)).toEqual([]);
    expect(checkLevel(level)).toMatchObject({ ok: true, errors: [] });
  });

  it('ends after exactly 3600 ticks with status won and a win event', () => {
    const level = getBonusDemoLevel();
    const state = createGame(level);
    expect(state.mode).toBe('bonus');
    expect(BONUS_TICKS).toBe(3600);
    expect(state.timeLeftTicks).toBe(3600);
    expect(state.stars).toBe(0);

    for (let i = 0; i < 3599; i++) {
      state.events.length = 0;
      step(state);
    }
    expect(state.tick).toBe(3599);
    expect(state.timeLeftTicks).toBe(1);
    expect(state.status).toBe('playing');

    state.events.length = 0;
    step(state);
    expect(state.tick).toBe(3600);
    expect(state.timeLeftTicks).toBe(0);
    expect(state.status).toBe('won');
    expect(state.events.some((e) => e.type === 'win')).toBe(true);
  });

  it('spawns deterministic, disjoint coinCells and elevated rocketCells', () => {
    const level = getBonusDemoLevel();
    const a = createGame(level);
    const b = createGame(level);

    expect([...a.coinCells]).toEqual([...b.coinCells]);
    expect([...a.rocketCells]).toEqual([...b.rocketCells]);
    expect(a.coinCells.size).toBeGreaterThanOrEqual(BALANCE.bonus.minCoinCells);
    expect(a.coinCells.size).toBeLessThanOrEqual(BALANCE.bonus.maxCoinCells);
    expect(a.rocketCells.size).toBeGreaterThanOrEqual(BALANCE.bonus.minRocketCells);
    expect(a.rocketCells.size).toBeLessThanOrEqual(BALANCE.bonus.maxRocketCells);

    for (const idx of a.coinCells) {
      expect(a.rocketCells.has(idx)).toBe(false);
    }
  });

  it('collects coins on hit, rocket explosion, and decay crumble', () => {
    const level = getBonusDemoLevel();
    const state = createGame(level);

    // 1. Rocket explosion on a coin cell
    const [coinIdx1, coinIdx2] = [...state.coinCells];
    expect(coinIdx1).toBeDefined();
    expect(coinIdx2).toBeDefined();
    const decode = (idx: number) => {
      const sx = state.grid.size.x;
      const sxz = sx * state.grid.size.z;
      const y = Math.floor(idx / sxz);
      const rest = idx - y * sxz;
      const z = Math.floor(rest / sx);
      const x = rest - z * sx;
      return { x, y, z };
    };

    const target1 = decode(coinIdx1!);
    state.inventory.rocket = 1;
    expect(useItem(state, 'rocket', target1)).toBe(true);
    let coinEvents = 0;
    for (let i = 0; i < ROCKET_TICKS + 1; i++) {
      state.events.length = 0;
      step(state);
      coinEvents += state.events.filter((e) => e.type === 'coinFound').length;
    }
    expect(coinEvents).toBeGreaterThanOrEqual(1);
    expect(state.bonusCoinsCollected).toBe(coinEvents);
    expect(state.coinCells.has(coinIdx1!)).toBe(false);

    // 2. Decay crumble on another coin cell
    const remainingCoin = [...state.coinCells][0]!;
    const target2 = decode(remainingCoin);
    const beforeDecay = state.bonusCoinsCollected;
    expect(launchDecay(state, target2)).toBe(true);
    for (let i = 0; i < ROCKET_TICKS + DECAY_TICKS + 2; i++) {
      state.events.length = 0;
      step(state);
    }
    expect(state.bonusCoinsCollected).toBeGreaterThan(beforeDecay);
    expect(state.coinCells.has(remainingCoin)).toBe(false);
  });

  it('computes bonus stars from cleared share and does not lose stars on discard', () => {
    expect(starsForBonus(0, 100)).toBe(0);
    expect(starsForBonus(1, 100)).toBe(1);
    expect(starsForBonus(34, 100)).toBe(1);
    expect(starsForBonus(35, 100)).toBe(2);
    expect(starsForBonus(64, 100)).toBe(2);
    expect(starsForBonus(65, 100)).toBe(3);

    const state = createGame(getBonusDemoLevel());
    expect(tapFront(state, 0)).toBe(true);
    state.stars = 2;
    expect(discard(state, 0)).toBe(true);
    expect(state.stars).toBe(2);
  });

  it('computes bonusReward with first-clear, repeat-clear, and full-clear bonus', () => {
    expect(bonusReward(0, true)).toBe(0);
    expect(bonusReward(10, true)).toBe(50);
    expect(bonusReward(10, false)).toBe(10);
    expect(bonusReward(10, true, true)).toBe(150);
    expect(bonusReward(10, false, true)).toBe(30);
    expect(bonusReward(0, true, true)).toBe(100);
    expect(bonusReward(0, false, true)).toBe(20);
    expect(() => bonusReward(-1, true)).toThrow();
  });

  it('measures attentive bot yield on demo level 901 over 5 seeds and reaches >= 2 stars on average', () => {
    const level = getBonusDemoLevel();
    const total = level.voxels.length;
    const seeds = 5;
    let starSum = 0;
    const rows: string[] = [];

    for (let k = 0; k < seeds; k++) {
      const seed = (level.seed + k) >>> 0;
      const state = createGame(level, { seed });
      while (state.status === 'playing' && state.tick < BONUS_TICKS) {
        attentiveAct(state);
        step(state);
        state.events.length = 0;
      }
      expect(state.status).toBe('won');
      const cleared = total - state.grid.count;
      const pct = ((cleared / total) * 100).toFixed(1);
      const rewardFirst = bonusReward(state.bonusCoinsCollected, true, state.grid.count === 0);
      starSum += state.stars;
      rows.push(
        `seed=${seed}: cleared=${cleared}/${total} (${pct}%), coins=${state.bonusCoinsCollected} (+${rewardFirst}), stars=${state.stars}`,
      );
    }

    const avgStars = starSum / seeds;
    console.log(`[bonus-901 attentive 5-seed]\n${rows.join('\n')}\navgStars=${avgStars.toFixed(2)}`);
    expect(avgStars).toBeGreaterThanOrEqual(2);
  });

  it('updates coinMarkers mesh in CubeInstances', () => {
    const state = createGame(getBonusDemoLevel());
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshBasicMaterial();
    const cubes = new THREE.InstancedMesh(geo, mat, state.level.voxels.length);
    const rocketMarkers = new THREE.InstancedMesh(geo, mat, Math.max(1, state.rocketCells.size));
    const coinMarkers = new THREE.InstancedMesh(geo, mat, Math.max(1, state.coinCells.size));
    const inst = new CubeInstances(state, cubes, null, { rocket: rocketMarkers, coin: coinMarkers });
    inst.update();
    expect(coinMarkers.count).toBeGreaterThan(0);
    expect(coinMarkers.count).toBeLessThanOrEqual(state.coinCells.size);
    cubes.dispose();
    rocketMarkers.dispose();
    coinMarkers.dispose();
    geo.dispose();
    mat.dispose();
  });
});

describe('bonus mode App & wallet integration', () => {
  let root: HTMLElement;
  let rafCallbacks: FrameRequestCallback[] = [];

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('color-cannons.tutorial.v1', JSON.stringify({ outcome: 'completed' }));
    root = document.createElement('div');
    root.id = 'app';
    document.body.append(root);
    rafCallbacks = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    root.remove();
  });

  function getAppState(app: App): GameState {
    return (app as unknown as { state: GameState }).state;
  }

  function consumeAppEvents(app: App): void {
    (app as unknown as { consumeEvents: () => void }).consumeEvents();
  }

  function renderAppDom(app: App): void {
    (app as unknown as { renderDom: (s: GameState) => void }).renderDom(getAppState(app));
  }

  it('keeps wallet unchanged on abort even after finding coins and rockets', () => {
    saveWallet(localStorage, { coins: 120, items: { rocket: 2, turbo: 1 } });
    const app = new App(root, { bonusDemo: true });
    const state = getAppState(app);
    expect(state.mode).toBe('bonus');
    expect(state.inventory.rocket).toBe(0); // run-local inventory starts empty

    // Simulate collecting coins and finding a rocket during the bonus run
    const coinVoxel = { x: 0, y: 0, z: 0, color: 0 as const };
    state.bonusCoinsCollected = 15;
    state.inventory.rocket = 2;
    state.events.push({ type: 'coinFound', voxel: coinVoxel }, { type: 'itemFound', item: 'rocket', voxel: coinVoxel });
    consumeAppEvents(app);

    // Wallet must still be completely untouched during play
    expect(loadWallet(localStorage)).toEqual({ coins: 120, items: { rocket: 2, turbo: 1 } });

    // Abort via back button
    const backBtn = root.querySelector<HTMLButtonElement>('.game .hud-back')!;
    backBtn.click();
    expect(root.dataset.screen).toBe('map');
    expect(loadWallet(localStorage)).toEqual({ coins: 120, items: { rocket: 2, turbo: 1 } });
    expect(loadProgress(localStorage).stars[state.level.id]).toBeUndefined();
  });

  it('credits coins on completion with first-clear factor and repeat factor, while keeping wallet.v1.items untouched', () => {
    saveWallet(localStorage, { coins: 100, items: { rocket: 1 } });
    const app = new App(root, { bonusDemo: true });
    const state = getAppState(app);

    // Collect 12 coin cubes and find 3 rockets during run
    state.bonusCoinsCollected = 12;
    state.inventory.rocket = 3;
    const sample = { x: 0, y: 0, z: 0, color: 0 as const };
    state.events.push(
      { type: 'itemFound', item: 'rocket', voxel: sample },
      { type: 'itemFound', item: 'rocket', voxel: sample },
      { type: 'itemFound', item: 'rocket', voxel: sample },
    );
    consumeAppEvents(app);

    // Use one of the run-local rockets
    const target = state.level.voxels[0]!;
    expect(useItem(state, 'rocket', target)).toBe(true);
    consumeAppEvents(app);

    // Still untouched in wallet.v1.items
    expect(loadWallet(localStorage)).toEqual({ coins: 100, items: { rocket: 1 } });

    // Trigger timer end (first clear: 12 * 5 = 60 coins)
    state.timeLeftTicks = 1;
    step(state);
    consumeAppEvents(app);
    renderAppDom(app);

    expect(state.status).toBe('won');
    expect(root.dataset.status).toBe('won');
    const firstExpected = 100 + bonusReward(12, true);
    expect(loadWallet(localStorage)).toEqual({ coins: firstExpected, items: { rocket: 1 } });
    expect(loadProgress(localStorage).stars[state.level.id]).toBeDefined();
    expect(root.querySelector('.win-coins')?.getAttribute('data-reward')).toBe(String(bonusReward(12, true)));
    expect(root.querySelector('.win-coins')?.getAttribute('data-first-clear')).toBe('true');

    // Repeat clear: restart via "Nochmal" button, collect 12 coin cubes again -> 12 * 1 = 12 coins
    const replayBtn = [...root.querySelectorAll<HTMLButtonElement>('.win-card .btn')].find((b) => b.textContent === 'Nochmal')!;
    replayBtn.click();
    const state2 = getAppState(app);
    expect(state2.mode).toBe('bonus');
    expect(state2.inventory.rocket).toBe(0);

    state2.bonusCoinsCollected = 12;
    state2.timeLeftTicks = 1;
    step(state2);
    consumeAppEvents(app);
    renderAppDom(app);

    const repeatExpected = firstExpected + bonusReward(12, false);
    expect(loadWallet(localStorage)).toEqual({ coins: repeatExpected, items: { rocket: 1 } });
    expect(root.querySelector('.win-coins')?.getAttribute('data-reward')).toBe(String(bonusReward(12, false)));
    expect(root.querySelector('.win-coins')?.getAttribute('data-first-clear')).toBe('false');
  });

  it('marks HUD timer as urgent when timeLeftTicks <= 10 s', () => {
    const app = new App(root, { bonusDemo: true });
    const state = getAppState(app);
    renderAppDom(app);
    const timer = root.querySelector<HTMLElement>('.bonus-timer')!;
    expect(timer.textContent).toBe('1:00');
    expect(timer.classList.contains('urgent')).toBe(false);

    state.timeLeftTicks = 9 * TICK_HZ;
    renderAppDom(app);
    expect(timer.textContent).toBe('0:09');
    expect(timer.classList.contains('urgent')).toBe(true);
    expect(root.dataset.bonusTime).toBe('9');
    expect(localStorage.getItem(PROGRESS_KEY)).toBeNull();
  });

  it('awards 3 stars and +100 (first) / +20 (repeat) full-clear bonus when grid empties before timeout', () => {
    saveWallet(localStorage, { coins: 50, items: {} });
    const app = new App(root, { bonusDemo: true });
    const state = getAppState(app);

    // Clear all cubes except one, then destroy the last cube via rocket well before timeout
    const last = state.level.voxels[0]!;
    for (let i = 1; i < state.level.voxels.length; i++) {
      const v = state.level.voxels[i]!;
      state.grid.remove(v.x, v.y, v.z);
      state.remaining[v.color]!--;
    }
    state.coinCells.clear();
    state.bonusCoinsCollected = 10;
    state.inventory.rocket = 1;
    expect(useItem(state, 'rocket', last)).toBe(true);
    for (let i = 0; i < ROCKET_TICKS + 1; i++) {
      step(state);
    }
    consumeAppEvents(app);
    renderAppDom(app);

    expect(state.grid.count).toBe(0);
    expect(state.timeLeftTicks).toBeGreaterThan(0);
    expect(state.status).toBe('won');
    expect(state.stars).toBe(3);
    // First clear: 10 * 5 + 100 = 150
    expect(loadWallet(localStorage).coins).toBe(50 + 150);
    expect(root.querySelector('.win-coins')?.getAttribute('data-reward')).toBe('150');
    expect(root.querySelector('.win-bonus-summary')?.textContent).toContain('+100 Räum-Bonus');

    // Repeat clear: full clear again -> 10 * 1 + 20 = 30
    const replayBtn = [...root.querySelectorAll<HTMLButtonElement>('.win-card .btn')].find((b) => b.textContent === 'Nochmal')!;
    replayBtn.click();
    const state2 = getAppState(app);
    const last2 = state2.level.voxels[0]!;
    for (let i = 1; i < state2.level.voxels.length; i++) {
      const v = state2.level.voxels[i]!;
      state2.grid.remove(v.x, v.y, v.z);
      state2.remaining[v.color]!--;
    }
    state2.coinCells.clear();
    state2.bonusCoinsCollected = 10;
    state2.inventory.rocket = 1;
    expect(useItem(state2, 'rocket', last2)).toBe(true);
    for (let i = 0; i < ROCKET_TICKS + 1; i++) {
      step(state2);
    }
    consumeAppEvents(app);
    renderAppDom(app);

    expect(state2.grid.count).toBe(0);
    expect(state2.timeLeftTicks).toBeGreaterThan(0);
    expect(state2.status).toBe('won');
    expect(state2.stars).toBe(3);
    expect(loadWallet(localStorage).coins).toBe(50 + 150 + 30);
    expect(root.querySelector('.win-coins')?.getAttribute('data-reward')).toBe('30');
    expect(root.querySelector('.win-bonus-summary')?.textContent).toContain('+20 Räum-Bonus');
  });
});
