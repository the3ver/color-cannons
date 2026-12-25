import { BALANCE } from '../src/core/balance';
import { useItem } from '../src/core/game';
import { emptyInventory, itemsText } from '../src/core/items';
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameAudio } from '../src/audio';
import { readFileSync } from 'node:fs';
import { LEVEL_COUNT } from '../src/core/types';
import { dragRadians, dragRefPx } from '../src/ui/gesture';
import { SEEN_ALL, SEEN_KEY } from '../src/ui/seen';

// --- Capacitor mocks ---
let nativePlatform = true;
const appListeners = new Map<string, Array<(payload: unknown) => void>>();
const exitApp = vi.fn();
const nativeVibrate = vi.fn(async (_opts: { pattern: number[] }) => {});

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => nativePlatform,
    isPluginAvailable: (name: string) => name === 'GameVibrator',
  },
  registerPlugin: () => ({ vibrate: nativeVibrate }),
}));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: vi.fn((event: string, cb: (payload: unknown) => void) => {
      const list = appListeners.get(event) ?? [];
      list.push(cb);
      appListeners.set(event, list);
      return Promise.resolve({ remove: () => {} });
    }),
    exitApp,
  },
}));

// --- GameView mock (no WebGL in jsdom) ---
/** Cell the mocked raycast returns (null = beside the shape) and the last highlighted cell. */
let pickResult: { x: number; y: number; z: number } | null = null;
let aimShown: { x: number; y: number; z: number } | null = null;
/** Cells passed to the mocked cubeScreen (proof helper projection). */
const projectedCells: Array<{ x: number; y: number; z: number }> = [];
/** Order of render/resolution calls on the mocked view. */
const viewCalls: string[] = [];
vi.mock('../src/render/view', () => ({
  GameView: class {
    contextLost = false;
    renderer = { info: { render: { calls: 0, triangles: 0 } }, getPixelRatio: () => 1 };
    resize() {
      viewCalls.push('resize');
    }
    setState() {}
    setColorSymbols() {}
    cubeSymbolStatus() {
      return { enabled: true, active: true, cubePx: 40, minPx: 14, withSymbol: 10, total: 10 };
    }
    setPulseGlow() {}
    render(_alpha: number, dt: number, _slots?: unknown, _items?: unknown, draw = true) {
      viewCalls.push(draw ? (dt === 0 ? 'render dt=0' : 'render') : 'render skip');
    }
    adaptPixelRatio() {
      viewCalls.push('adaptPixelRatio');
    }
    screenToWorld() {
      return { x: 0, y: 0, z: 0 };
    }
    worldToScreen() {
      return { x: 0, y: 0 };
    }
    cubeScreen(v: { x: number; y: number; z: number }) {
      projectedCells.push({ ...v });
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
      return pickResult;
    }
    setAim(cell: { x: number; y: number; z: number } | null) {
      aimShown = cell;
    }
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

// --- Audio wrapper around real createAudio ---
let lastAudio: GameAudio | null = null;
let audioSuspendSpy: ReturnType<typeof vi.spyOn> | null = null;
let audioResumeSpy: ReturnType<typeof vi.spyOn> | null = null;

vi.mock('../src/audio', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/audio')>();
  return {
    ...actual,
    createAudio: (...args: Parameters<typeof actual.createAudio>) => {
      const inst = actual.createAudio(...args);
      audioSuspendSpy = vi.spyOn(inst, 'suspend');
      audioResumeSpy = vi.spyOn(inst, 'resume');
      lastAudio = inst;
      return inst;
    },
  };
});

const { App, RECOIL_ANIM_MS } = await import('../src/ui/app');
const { setVibrationEnabled, vibrate } = await import('../src/platform');
const { PROGRESS_KEY } = await import('../src/ui/progress');
const { SETTINGS_KEY } = await import('../src/ui/settings');
const { TUTORIAL_KEY } = await import('../src/ui/tutorial');
const { WALLET_KEY } = await import('../src/ui/wallet');
const { SPECIAL_LEVEL_SPECS } = await import('../src/levels/special');
const { WORLDS } = await import('../src/levels/worlds');
const { LEVEL_SPECS } = await import('../src/levels');

// --- Helpers ---

interface StubAnim {
  el: Element;
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
  state: 'running' | 'paused' | 'finished' | 'cancelled';
  pauseCount: number;
  playCount: number;
  cancelCount: number;
  onfinish: ((this: Animation, ev: AnimationPlaybackEvent) => unknown) | null;
  oncancel: ((this: Animation, ev: AnimationPlaybackEvent) => unknown) | null;
  pause(): void;
  play(): void;
  cancel(): void;
  finish(): void;
}

function makeRect(left: number, top: number, width = 40, height = 40): DOMRect {
  return {
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    x: left,
    y: top,
    toJSON: () => ({}),
  };
}

function tapElement(target: HTMLElement, pointerId = 1): void {
  const down = new MouseEvent('pointerdown', { clientX: 10, clientY: 10, bubbles: true });
  Object.defineProperty(down, 'pointerId', { value: pointerId });
  target.dispatchEvent(down);
  const up = new MouseEvent('pointerup', { clientX: 10, clientY: 10, bubbles: true });
  Object.defineProperty(up, 'pointerId', { value: pointerId });
  target.dispatchEvent(up);
}

/** Saved progress with every level up to `levelId` cleared with 3 stars. */
function clearedUpTo(levelId: number): void {
  const stars = Object.fromEntries(Array.from({ length: levelId }, (_, i) => [i + 1, 3]));
  localStorage.setItem(PROGRESS_KEY, JSON.stringify({ stars }));
}

/** Walks the map arrows to the world of `levelId` (special levels: `worldId`) and returns its place, null while undiscovered. */
function mapPlace(r: HTMLElement, levelId: number, worldId = Math.ceil(levelId / 25)): HTMLButtonElement | null {
  const shown = () => Number(r.querySelector<HTMLElement>('.map')!.dataset.world);
  for (let i = 0; i < WORLDS.length && shown() !== worldId; i++) {
    r.querySelector<HTMLButtonElement>(shown() < worldId ? '.map-arrow-next' : '.map-arrow-prev')!.click();
  }
  return shown() === worldId ? r.querySelector<HTMLButtonElement>(`.map-place[data-level="${levelId}"]`) : null;
}

/** Selects a place on the map and starts its level (the current one starts on the first tap). */
function playFromMap(r: HTMLElement, levelId: number, worldId?: number): void {
  mapPlace(r, levelId, worldId)!.click();
  if (r.dataset.screen === 'map') r.querySelector<HTMLButtonElement>('.map-play')!.click();
}

/** Selects a place without starting it and returns the level card. */
function mapCard(r: HTMLElement, levelId: number, worldId?: number): HTMLElement {
  const place = mapPlace(r, levelId, worldId)!;
  if (!place.classList.contains('selected')) place.click();
  const card = r.querySelector<HTMLElement>('.map-card')!;
  expect(card.dataset.level).toBe(String(levelId));
  return card;
}

/** Taps "Weiter" on the win card: opens the map. */
function continueToMap(r: HTMLElement): void {
  const next = [...r.querySelectorAll<HTMLButtonElement>('.win-card .btn')].find((b) => b.textContent === 'Weiter');
  expect(next).toBeDefined();
  next!.click();
  expect(r.dataset.screen).toBe('map');
}

function parseTranslateY(transform: string): number {
  const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(transform);
  if (!m) throw new Error(`No translate() in transform: ${transform}`);
  return Number(m[2]);
}

function makeFakeAudioContext() {
  let oscCount = 0;
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
  });
  const node = () => ({ connect() {}, disconnect() {} });
  return {
    get oscCount() {
      return oscCount;
    },
    ctx: {
      currentTime: 0,
      sampleRate: 44100,
      state: 'running' as AudioContextState,
      destination: node(),
      resume: vi.fn(),
      suspend: vi.fn(),
      createGain: () => ({ ...node(), gain: param() }),
      createOscillator: () => {
        oscCount++;
        return { ...node(), type: 'sine' as OscillatorType, frequency: param(), start() {}, stop() {} };
      },
      createBuffer: (_c: number, len: number) => ({ getChannelData: () => new Float32Array(len) }),
      createBufferSource: () => ({ ...node(), buffer: null, start() {}, stop() {} }),
      createBiquadFilter: () => ({ ...node(), type: 'lowpass' as BiquadFilterType, frequency: param(), Q: param() }),
      createDynamicsCompressor: () => ({
        ...node(),
        threshold: param(),
        knee: param(),
        ratio: param(),
        attack: param(),
        release: param(),
      }),
    },
  };
}

describe('App (jsdom)', () => {
  let root: HTMLElement;
  let rafQueue: FrameRequestCallback[];
  let anims: StubAnim[];
  let origAnimate: unknown;
  let origSetPointerCapture: unknown;
  let origHasPointerCapture: unknown;
  let origAudioContext: unknown;

  function flushFrames(now: number): void {
    const batch = rafQueue.splice(0, rafQueue.length);
    for (const cb of batch) cb(now);
  }

  function stubBoardRects(r: HTMLElement): void {
    // Assign distinct vertical positions: slots at y=0, front row at y=100, back row at y=200.
    // Center columns (1, 2) have rotDeg=0, scale=0.92; we use col 1 for clean vertical deltas.
    r.querySelectorAll<HTMLElement>('.slot').forEach((el, i) => {
      el.getBoundingClientRect = () => makeRect(i * 60, 0);
    });
    r.querySelectorAll<HTMLElement>('.row-front .cell').forEach((el, i) => {
      el.getBoundingClientRect = () => makeRect(i * 60, 100);
    });
    r.querySelectorAll<HTMLElement>('.row-back .cell').forEach((el, i) => {
      el.getBoundingClientRect = () => makeRect(i * 60, 200);
    });
  }

  beforeEach(() => {
    nativePlatform = true;
    appListeners.clear();
    exitApp.mockReset();
    nativeVibrate.mockReset();
    localStorage.clear();
    localStorage.setItem(TUTORIAL_KEY, JSON.stringify({ status: 'completed' }));
    // Intro cards pause the game; tests start from "everything seen" unless they test the cards.
    localStorage.setItem(SEEN_KEY, JSON.stringify([SEEN_ALL]));
    setVibrationEnabled(true);
    lastAudio = null;
    audioSuspendSpy = null;
    audioResumeSpy = null;

    root = document.createElement('div');
    document.body.replaceChildren(root);

    rafQueue = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });

    anims = [];
    origAnimate = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = function (
      this: HTMLElement,
      keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
      options?: number | KeyframeAnimationOptions,
    ) {
      const a: StubAnim = {
        el: this,
        keyframes: Array.isArray(keyframes) ? keyframes : [],
        options: typeof options === 'object' && options ? options : {},
        state: 'running',
        pauseCount: 0,
        playCount: 0,
        cancelCount: 0,
        onfinish: null,
        oncancel: null,
        pause() {
          if (this.state === 'running') this.state = 'paused';
          this.pauseCount++;
        },
        play() {
          if (this.state === 'paused') this.state = 'running';
          this.playCount++;
        },
        cancel() {
          this.state = 'cancelled';
          this.cancelCount++;
          this.oncancel?.call(this as unknown as Animation, {} as AnimationPlaybackEvent);
        },
        finish() {
          this.state = 'finished';
          this.onfinish?.call(this as unknown as Animation, {} as AnimationPlaybackEvent);
        },
      };
      anims.push(a);
      return a as unknown as Animation;
    };

    origSetPointerCapture = HTMLElement.prototype.setPointerCapture;
    origHasPointerCapture = HTMLElement.prototype.hasPointerCapture;
    HTMLElement.prototype.setPointerCapture = () => {};
    HTMLElement.prototype.hasPointerCapture = () => true;

    origAudioContext = (globalThis as Record<string, unknown>).AudioContext;
  });

  afterEach(() => {
    HTMLElement.prototype.animate = origAnimate as typeof HTMLElement.prototype.animate;
    HTMLElement.prototype.setPointerCapture = origSetPointerCapture as typeof HTMLElement.prototype.setPointerCapture;
    HTMLElement.prototype.hasPointerCapture = origHasPointerCapture as typeof HTMLElement.prototype.hasPointerCapture;
    (globalThis as Record<string, unknown>).AudioContext = origAudioContext;
    for (const m of document.head.querySelectorAll('meta[name="app-version"]')) m.remove();
    setVibrationEnabled(true);
    vi.restoreAllMocks();
  });

  it('marks the running level with its world theme and colors cannons from the world palette', async () => {
    const { paletteHex } = await import('../src/core/palette');
    new App(root, { level: 26 });
    flushFrames(16);
    expect(root.dataset.world).toBe('2');
    const css = [...root.querySelectorAll<HTMLElement>('.cannon:not(.joker)')].map((c) => c.style.getPropertyValue('--c'));
    expect(css.length).toBeGreaterThan(0);
    const world2 = paletteHex(2).map((h) => `#${h.toString(16).padStart(6, '0')}`);
    for (const c of css) expect(world2).toContain(c);
  });

  describe('mechanic intro cards', () => {
    type Inner = { state: { tick: number; events: unknown[] } };
    const card = () => root.querySelector<HTMLElement>('.info-dialog .mech-card');
    const openSettings = () => root.querySelector<HTMLButtonElement>('.game .settings-btn')!.click();

    beforeEach(() => localStorage.removeItem(SEEN_KEY));

    const clickOk = () => root.querySelector<HTMLButtonElement>('.mech-ok')!.click();

    it('first start of a level with lock stones pauses behind a card; "Verstanden" runs it and saves the ids', () => {
      const app = new App(root, { level: 48 }) as unknown as Inner;
      flushFrames(16);
      expect(card()?.dataset.mechanic).toBe('lock-stone');
      expect(root.dataset.paused).toBe('true');
      const tick = app.state.tick;
      flushFrames(300);
      flushFrames(600);
      expect(app.state.tick).toBe(tick);
      clickOk();
      expect(card()?.dataset.mechanic).toBe('locked-column');
      expect(JSON.parse(localStorage.getItem(SEEN_KEY)!)).toEqual(['lock-stone']);
      clickOk();
      expect(root.querySelector('.info-dialog')).toBeNull();
      expect(root.dataset.paused).toBe('false');
      expect(JSON.parse(localStorage.getItem(SEEN_KEY)!)).toEqual(['lock-stone', 'locked-column']);
      flushFrames(1000);
      flushFrames(2000);
      expect(app.state.tick).toBeGreaterThan(tick);
    });

    it('does not show the card again after a reload', () => {
      new App(root, { level: 48 });
      flushFrames(16);
      clickOk();
      clickOk();
      root = document.createElement('div');
      document.body.replaceChildren(root);
      new App(root, { level: 48 });
      flushFrames(16);
      expect(card()).toBeNull();
      expect(root.dataset.paused).not.toBe('true');
    });

    it('shows one card per new mechanic, one after the other (level 48: Schloss-Steine, gesperrte Spalte, Raketen-Würfel)', () => {
      new App(root, { level: 48 });
      flushFrames(16);
      const seen: (string | undefined)[] = [];
      while (card()) {
        seen.push(card()!.dataset.mechanic);
        expect(root.dataset.paused).toBe('true');
        root.querySelector<HTMLButtonElement>('.mech-ok')!.click();
      }
      expect(seen).toEqual(['lock-stone', 'locked-column']);
      expect(root.dataset.paused).toBe('false');
    });

    it('Android back dismisses the current intro card like "Verstanden"', () => {
      new App(root, { level: 48 });
      flushFrames(16);
      for (const cb of appListeners.get('backButton') ?? []) cb({ canGoBack: false });
      expect(card()?.dataset.mechanic).toBe('locked-column');
      expect(JSON.parse(localStorage.getItem(SEEN_KEY)!)).toEqual(['lock-stone']);
      expect(root.dataset.screen).toBe('game');
    });

    it('autoplay and special-level autoplay show no card', () => {
      new App(root, { level: 27, autoplay: { allowDiscard: false } });
      flushFrames(16);
      expect(card()).toBeNull();
      expect(root.dataset.paused).not.toBe('true');
      expect(localStorage.getItem(SEEN_KEY)).toBeNull();
    });

    it('a special level introduces its own rule (Nur Raketen)', () => {
      new App(root, { special: 'rockets-only' });
      flushFrames(16);
      expect(card()?.dataset.mechanic).toBe('rockets-only');
    });

    describe('mechanic symbols on tiles and in the shop', () => {
      const card = (n: number) => mapCard(root, n);
      const cardIds = (n: number) => [...card(n).querySelectorAll<HTMLElement>('.level-mech')].map((e) => e.dataset.mechanic);

      it('the level card shows registry symbols, max 3 plus "+N", marked new while unseen', () => {
        localStorage.removeItem(SEEN_KEY);
        clearedUpTo(80);
        new App(root);
        // The current level first: once another place is selected, tapping it starts it.
        expect(cardIds(81)).toEqual(['bonus-coins', 'coin-chain', 'time-cube']);
        expect(card(81).querySelector('.level-mech-more')?.textContent).toBe('+2');
        expect(cardIds(1)).toEqual([]);
        expect(card(1).querySelector('.level-mechs')).toBeNull();
        expect(cardIds(27)).toEqual(['lock-stone']);
        expect(card(27).querySelectorAll('.level-mech[data-new]')).toHaveLength(1);
        const first = card(27).querySelector<HTMLElement>('.level-mech')!;
        expect(first.getAttribute('role')).toBe('img');
        expect(first.getAttribute('aria-label')).toContain('Schloss');
        expect(card(76).querySelectorAll('.level-mech[data-mechanic="rocket-cube"]')).toHaveLength(1);
        expect(card(76).querySelectorAll('.level-mech[data-new]')).toHaveLength(0);
        expect(mapCard(root, 201, 4).querySelector('.level-mech')).not.toBeNull();
      });

      it('seen mechanics are known (no new marker); "*" marks everything known', () => {
        clearedUpTo(80);
        localStorage.setItem(SEEN_KEY, JSON.stringify(['lock-stone']));
        new App(root);
        expect(card(27).querySelector('.level-mech[data-mechanic="lock-stone"]')?.hasAttribute('data-new')).toBe(false);
        localStorage.setItem(SEEN_KEY, JSON.stringify([SEEN_ALL]));
        root.replaceChildren();
        new App(root);
        expect(card(27).querySelectorAll('.level-mech[data-new]')).toHaveLength(0);
      });

      const openShopFor = (level: number) => {
        localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: 5000, items: {} }));
        localStorage.setItem('color-cannons.unlock-all.v1', '1');
        new App(root);
        playFromMap(root, level);
      };

      it('shop lists unseen mechanics of the level; a tap opens the card read-only, back closes the card first', () => {
        openShopFor(27);
        const items = [...root.querySelectorAll<HTMLElement>('.shop-fresh-item')];
        expect(items.map((i) => i.dataset.mechanic)).toEqual(['lock-stone']);
        expect(root.querySelector('.shop-fresh-label')?.textContent).toBe('Neu in diesem Level:');
        items[0]!.click();
        expect(root.querySelector('.info-dialog .mech-card')?.getAttribute('data-mechanic')).toBe('lock-stone');
        expect(localStorage.getItem(SEEN_KEY)).toBeNull();
        for (const cb of appListeners.get('backButton') ?? []) cb({ canGoBack: false });
        expect(root.querySelector('.info-dialog')).toBeNull();
        expect(root.dataset.screen).toBe('shop');
        expect(localStorage.getItem(SEEN_KEY)).toBeNull();
      });

      it('shop row in the volcano world does not list rocket-cube and is absent when only it is unseen', () => {
        openShopFor(76);
        expect(root.querySelector('.shop-fresh')).toBeNull();
        expect(root.querySelector('.shop-fresh-item[data-mechanic="rocket-cube"]')).toBeNull();
      });

      it('no row when everything is seen or the level has no mechanics', () => {
        openShopFor(1);
        expect(root.querySelector('.shop-fresh')).toBeNull();
        localStorage.setItem(SEEN_KEY, JSON.stringify([SEEN_ALL]));
        root.replaceChildren();
        openShopFor(27);
        expect(root.querySelector('.shop-fresh')).toBeNull();
      });

      it('no row in the tutorial shop and under autoplay', () => {
        localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: 500, items: {} }));
        const app = new App(root, { autoplay: { allowDiscard: false } }) as unknown as { showShop(id: number): void };
        app.showShop(27);
        expect(root.dataset.screen).toBe('shop');
        expect(root.querySelector('.shop-fresh')).toBeNull();
        const app2 = new App(root) as unknown as { showShop(id: number, t?: boolean): void };
        app2.showShop(1, true);
        expect(root.querySelector('.shop-fresh')).toBeNull();
      });
    });

    it('lexicon in settings lists only seen cards; the HUD "i" lists the level cards', () => {
      new App(root, { level: 48 });
      flushFrames(16);
      root.querySelector<HTMLButtonElement>('.mech-ok')!.click();
      root.querySelector<HTMLButtonElement>('.mech-ok')!.click();
      openSettings();
      root.querySelector<HTMLButtonElement>('.settings-lexicon')!.click();
      expect([...root.querySelectorAll<HTMLElement>('.mech-lexicon .mech-card')].map((c) => c.dataset.mechanic)).toEqual([
        'lock-stone',
        'locked-column',
      ]);
      expect(root.querySelector('.mech-count')?.textContent).toMatch(/^2 von \d+ entdeckt$/);
      expect(root.dataset.paused).toBe('true');
      root.querySelector<HTMLButtonElement>('.mech-close')!.click();
      expect(root.dataset.paused).toBe('false');
      const info = root.querySelector<HTMLButtonElement>('.info-btn')!;
      expect(info.hidden).toBe(false);
      info.click();
      expect(root.querySelector('.mech-info .mech-card')?.getAttribute('data-mechanic')).toBe('lock-stone');
      expect(root.dataset.paused).toBe('true');
      for (const cb of appListeners.get('backButton') ?? []) cb({ canGoBack: false });
      expect(root.querySelector('.info-dialog')).toBeNull();
      expect(root.dataset.paused).toBe('false');
    });

    it('PvP after a solo level with mechanics hides the "i" and any leftover toast', () => {
      const app = new App(root, { level: 48 }) as unknown as Inner & {
        startPvpMatch(snap: unknown): void;
        onEvent(s: unknown, e: unknown): void;
      };
      flushFrames(16);
      root.querySelector<HTMLButtonElement>('.mech-ok')!.click();
      root.querySelector<HTMLButtonElement>('.mech-ok')!.click();
      app.onEvent(app.state, { type: 'columnUnlock', column: 1, keyColor: 0 });
      expect(root.querySelector<HTMLButtonElement>('.info-btn')!.hidden).toBe(false);
      expect(root.querySelector<HTMLElement>('.mech-toast')!.hidden).toBe(false);
      app.startPvpMatch({
        selectedLevelId: 10,
        matchSeed: 7,
        phase: 'playing',
        opponentCleared: 0,
        opponentTotal: 0,
        countdownRemainingMs: 0,
      });
      expect(root.querySelector<HTMLButtonElement>('.info-btn')!.hidden).toBe(true);
      expect(root.querySelector<HTMLElement>('.mech-toast')!.hidden).toBe(true);
    });

    it('"i" is hidden in a level without mechanics', () => {
      new App(root, { level: 2 });
      flushFrames(16);
      expect(root.querySelector<HTMLButtonElement>('.info-btn')!.hidden).toBe(true);
    });

    it('shows a toast when a mechanic fires and throttles repeats', () => {
      const app = new App(root, { level: 1 }) as unknown as Inner & { onEvent(s: unknown, e: unknown): void };
      flushFrames(16);
      const toast = root.querySelector<HTMLElement>('.mech-toast')!;
      expect(toast.hidden).toBe(true);
      app.onEvent(app.state, { type: 'columnUnlock', column: 1, keyColor: 0 });
      expect(toast.hidden).toBe(false);
      expect(toast.textContent).toBe('Spalte frei!');
      app.onEvent(app.state, { type: 'columnUnlock', column: 1, keyColor: 0 });
      expect(root.dataset.mechToasts).toBe('1');
    });
  });

  it('drops the world theme when leaving the level for the list', () => {
    new App(root, { level: 76 });
    flushFrames(16);
    expect(root.dataset.world).toBe('4');
    root.querySelector<HTMLButtonElement>('.game .hud-back')!.click();
    expect(root.dataset.screen).toBe('map');
    expect(root.dataset.world).toBeUndefined();
  });

  it('every world map carries its world id, name, range and stars', () => {
    clearedUpTo(LEVEL_COUNT);
    new App(root);
    for (const world of WORLDS) {
      expect(mapPlace(root, world.start)).not.toBeNull();
      expect(root.querySelector('.map-world-name')?.textContent).toBe(`${world.id} · ${world.name}`);
      expect(root.querySelector('.map-world-meta')?.textContent).toBe(`Level ${world.start}–${world.end} · ★ 75/75`);
      expect(root.dataset.world).toBeUndefined();
    }
  });

  it('adapts the pixel ratio before rendering, so a resize never ends a frame with a cleared canvas', () => {
    new App(root, { level: 1 });
    flushFrames(16);
    viewCalls.length = 0;
    flushFrames(32);
    expect(viewCalls).toEqual(['adaptPixelRatio', 'render']);
  });

  it('__redraw resizes and draws the current state without advancing the game', () => {
    const app = new App(root, { level: 1 }) as unknown as { state: { tick: number } };
    flushFrames(16);
    flushFrames(32);
    const tick = app.state.tick;
    viewCalls.length = 0;
    (window as unknown as { __redraw: () => void }).__redraw();
    expect(viewCalls).toEqual(['resize', 'render dt=0']);
    expect(app.state.tick).toBe(tick);
  });

  describe('FLIP card animations', () => {
    it('cancels previous animation and starts from current visual rect on rapid consecutive taps', () => {
      new App(root, { level: 1 });
      stubBoardRects(root);

      // Initial render populates the board (boardReady becomes true).
      flushFrames(1000);
      anims.length = 0;

      const frontCol1 = root.querySelector<HTMLElement>('.row-front .cell[data-col="1"]')!;
      const backCol1 = root.querySelector<HTMLElement>('.row-back .cell[data-col="1"]')!;
      const cardFromBack = backCol1.querySelector<HTMLElement>('.cannon')!;
      expect(cardFromBack).not.toBeNull();
      // Before moving, the card is at backCol1 (y=200).
      cardFromBack.getBoundingClientRect = () => makeRect(60, 200);

      // 1st tap on col 1: frontCol1 -> slot 0, backCol1 (cardFromBack) -> frontCol1.
      tapElement(frontCol1);
      flushFrames(1016);

      const anim1 = anims.find((a) => a.el === cardFromBack);
      expect(anim1).toBeDefined();
      expect(anim1!.state).toBe('running');

      // While anim1 is mid-flight, cardFromBack's visible rect is halfway (y=160),
      // NOT frontCol1's resting rect (y=100).
      cardFromBack.getBoundingClientRect = () => makeRect(60, 160);

      // 2nd rapid tap on col 1: cardFromBack moves frontCol1 -> slot 1 (x=60, y=0).
      tapElement(frontCol1);
      flushFrames(1032);

      // Same card element reused, old animation cancelled, at most 1 active animation for it.
      const slot1Card = root.querySelector<HTMLElement>('.slot[data-slot="1"] .cannon');
      expect(slot1Card).toBe(cardFromBack);
      const cardAnims = anims.filter((a) => a.el === cardFromBack);
      const activeForCard = cardAnims.filter((a) => a.state === 'running');
      expect(activeForCard).toHaveLength(1);
      expect(anim1!.cancelCount).toBe(1);

      // Start transform must reflect mid-flight y=160 (dy=160 / scale 0.92 ≈ 173.91px),
      // NOT frontCol1's y=100 (dy=100 / scale 0.92 ≈ 108.70px).
      const anim2 = activeForCard[0]!;
      const startTransform = String(anim2.keyframes[0]?.transform ?? '');
      const ly = parseTranslateY(startTransform);
      expect(ly).toBeCloseTo(160 / 0.92, 1);
    });

    it('reuses card DOM element and keeps animation running on in-place key change (placed -> active)', () => {
      new App(root, { level: 1 });
      stubBoardRects(root);
      flushFrames(1000);
      anims.length = 0;

      const frontCol1 = root.querySelector<HTMLElement>('.row-front .cell[data-col="1"]')!;
      const frontCard = frontCol1.querySelector<HTMLElement>('.cannon')!;
      frontCard.getBoundingClientRect = () => makeRect(60, 100);

      tapElement(frontCol1);
      flushFrames(1016);

      const slot0 = root.querySelector<HTMLElement>('.slot[data-slot="0"]')!;
      expect(slot0.dataset.mode).toBe('placed');
      const cardInSlot = slot0.querySelector<HTMLElement>('.cannon')!;
      expect(cardInSlot).toBe(frontCard);
      const slotAnim = anims.find((a) => a.el === cardInSlot)!;
      expect(slotAnim.state).toBe('running');

      // Advance simulation past PLACE_TICKS (21 ticks = 350ms) while animation stub stays running.
      let t = 1016;
      for (let i = 0; i < 10; i++) {
        t += 50;
        flushFrames(t);
      }
      expect(slot0.dataset.mode).toBe('active');
      // Card element must still be the same DOM node and its animation untouched.
      expect(slot0.querySelector<HTMLElement>('.cannon')).toBe(cardInSlot);
      expect(slotAnim.cancelCount).toBe(0);
      expect(anims.filter((a) => a.el === cardInSlot)).toHaveLength(1);
    });

    it('pauses and resumes active WAAPI card animations with setPaused', () => {
      new App(root, { level: 1 });
      stubBoardRects(root);
      flushFrames(1000);
      anims.length = 0;

      const frontCol1 = root.querySelector<HTMLElement>('.row-front .cell[data-col="1"]')!;
      tapElement(frontCol1);
      flushFrames(1016);

      const running = anims.filter((a) => a.state === 'running');
      expect(running.length).toBeGreaterThan(1);
      // Finish one animation before pausing: finished animations must not be paused or replayed.
      const finishedAnim = running.pop()!;
      finishedAnim.finish();

      // Open settings dialog in game -> pauses game and active animations.
      root.querySelector<HTMLButtonElement>('.game .settings-btn')!.click();
      expect(root.dataset.paused).toBe('true');
      for (const a of running) {
        expect(a.state).toBe('paused');
        expect(a.pauseCount).toBe(1);
      }
      expect(finishedAnim.pauseCount).toBe(0);

      // Close settings dialog -> resumes game and active animations.
      root.querySelector<HTMLButtonElement>('.settings-close')!.click();
      expect(root.dataset.paused).toBe('false');
      for (const a of running) {
        expect(a.state).toBe('running');
        expect(a.playCount).toBe(1);
      }
      expect(finishedAnim.playCount).toBe(0);
    });

    it('does not call getBoundingClientRect on frames where no card changes cell', () => {
      const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => makeRect(0, 0, 40, 40));

      new App(root, { level: 1 });
      flushFrames(1000);
      rectSpy.mockClear();

      // Frames without any state/cell change must not force layout via getBoundingClientRect.
      flushFrames(1016);
      flushFrames(1032);
      expect(rectSpy).toHaveBeenCalledTimes(0);

      // A tap moves 2 cards (front -> slot, back -> front); only those moving cards and their
      // target cells should be measured (2 * 2 = 4 calls, not all 8 cards on the board).
      const frontCol1 = root.querySelector<HTMLElement>('.row-front .cell[data-col="1"]')!;
      tapElement(frontCol1);
      flushFrames(1048);
      expect(rectSpy).toHaveBeenCalledTimes(4);

      // Subsequent idle frame again triggers 0 layout reads.
      rectSpy.mockClear();
      flushFrames(1064);
      expect(rectSpy).toHaveBeenCalledTimes(0);
    });
  });

  describe('item bar and rocket aiming', () => {
    type Inner = { state: import('../src/core/game').GameState };
    function pointer(target: HTMLElement, type: string, x: number, y: number, pointerId = 1): void {
      const e = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true });
      Object.defineProperty(e, 'pointerId', { value: pointerId });
      target.dispatchEvent(e);
    }
    function rocketSlot(): HTMLElement {
      return root.querySelector<HTMLElement>('.item-bar .item-slot[data-item="rocket"]')!;
    }
    /** A visible front cube of level 1 (5x5x5 or smaller): top front row, x in the middle. */
    function someCube(state: Inner['state']): { x: number; y: number; z: number } {
      for (const v of state.grid.voxels()) if (state.grid.isSurface(v.x, v.y, v.z)) return { x: v.x, y: v.y, z: v.z };
      throw new Error('no cube');
    }

    beforeEach(() => {
      pickResult = null;
      aimShown = null;
    });

    it('shows the rocket count; an empty slot is greyed out', () => {
      const app = new App(root, { level: 1 }) as unknown as Inner;
      flushFrames(1000);
      expect(rocketSlot().classList.contains('empty')).toBe(true);
      expect(rocketSlot().textContent).toBe('0');
      app.state.inventory.rocket = 2;
      flushFrames(1016);
      expect(rocketSlot().classList.contains('empty')).toBe(false);
      expect(rocketSlot().textContent).toBe('2');
      expect(root.dataset.items).toBe(itemsText({ rocket: 2 }));
    });

    it('start inventory from options (proof helper ?items=)', () => {
      new App(root, { level: 1, items: { rocket: 3 } });
      flushFrames(1000);
      expect(root.dataset.items).toBe(itemsText({ rocket: 3 }));
    });

    it('decay: drag from the Verfall slot onto a cube throws it, writes consumption back, infects on impact', () => {
      // Verfall is no shop item any more: only the Blüten-Sporen level throws it (unlimited, wallet untouched).
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: 0, items: { rocket: 1 } }));
      const app = new App(root, { special: 'spores' }) as unknown as Inner;
      flushFrames(1000);
      const slot = root.querySelector<HTMLElement>('.item-slot[data-item="decay"]')!;
      expect(slot.getAttribute('aria-label')).toBe('Blüten-Sporen (unendlich)');
      expect(slot.hidden).toBe(false);
      expect(root.querySelector<HTMLElement>('.item-slot[data-item="rocket"]')!.hidden).toBe(true);
      const cell = someCube(app.state);
      pointer(slot, 'pointerdown', 20, 120);
      expect(app.state.aiming).toBe(true);
      pickResult = cell;
      pointer(slot, 'pointermove', 200, 300);
      pointer(slot, 'pointerup', 200, 300);
      flushFrames(1016);
      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!)).toEqual({ coins: 0, items: { rocket: 1 } });
      const thrown = app.state.projectiles.find((p) => p.kind === 'decay');
      expect(thrown?.target).toMatchObject(cell);
      for (let t = 1032; t <= 2000; t += 16) flushFrames(t);
      expect(Number(root.dataset.infected)).toBeGreaterThan(0);
    });

    it('PvP start and special level start reset the infected/decayed counters of a previous decay level', () => {
      type Starts = Inner & { startPvpMatch(snap: unknown): void; startSpecialLevel(spec: unknown): void };
      const playDecay = (): Starts => {
        root = document.createElement('div');
        document.body.replaceChildren(root);
        const app = new App(root, { special: 'spores' }) as unknown as Starts;
        flushFrames(1000);
        pointer(root.querySelector<HTMLElement>('.item-slot[data-item="decay"]')!, 'pointerdown', 20, 120);
        pickResult = someCube(app.state);
        pointer(root.querySelector<HTMLElement>('.item-slot[data-item="decay"]')!, 'pointermove', 200, 300);
        pointer(root.querySelector<HTMLElement>('.item-slot[data-item="decay"]')!, 'pointerup', 200, 300);
        for (let t = 1016; t <= 6000 && root.dataset.decayed === '0'; t += 16) flushFrames(t);
        expect(Number(root.dataset.infected)).toBeGreaterThan(0);
        expect(Number(root.dataset.decayed)).toBeGreaterThan(0);
        return app;
      };
      const pvp = playDecay();
      pvp.startPvpMatch({
        selectedLevelId: 1,
        matchSeed: 7,
        phase: 'playing',
        opponentCleared: 0,
        opponentTotal: 0,
        countdownRemainingMs: 0,
      });
      flushFrames(7000);
      expect([root.querySelector<HTMLElement>('.pvp-hud')!.hidden, root.dataset.infected, root.dataset.decayed]).toEqual([false, '0', '0']);

      const special = playDecay();
      special.startSpecialLevel(SPECIAL_LEVEL_SPECS[0]);
      flushFrames(7000);
      expect([root.dataset.level, root.dataset.infected, root.dataset.decayed]).toEqual(['201', '0', '0']);
    });

    it('drag over a cube: crosshair follows, cube highlighted, spin paused; release fires at that cube', () => {
      const app = new App(root, { level: 1, items: { rocket: 2 } }) as unknown as Inner;
      flushFrames(1000);
      const cell = someCube(app.state);
      const slot = rocketSlot();
      pointer(slot, 'pointerdown', 20, 120);
      expect(app.state.aiming).toBe(true);
      const crosshair = root.querySelector<HTMLElement>('.crosshair')!;
      expect(crosshair.hidden).toBe(false);
      pickResult = cell;
      pointer(slot, 'pointermove', 200, 300);
      expect(crosshair.style.transform).toBe('translate(200px, 252px)');
      expect(crosshair.classList.contains('on-target')).toBe(true);
      expect(aimShown).toEqual(cell);
      expect(root.dataset.aim).toBe(`${cell.x},${cell.y},${cell.z}`);
      pointer(slot, 'pointerup', 200, 300);
      expect(app.state.aiming).toBe(false);
      expect(crosshair.hidden).toBe(true);
      expect(aimShown).toBeNull();
      expect(app.state.inventory.rocket).toBe(1);
      const rocket = app.state.projectiles.find((p) => p.kind === 'rocket');
      expect(rocket?.target).toMatchObject(cell);
    });

    it('release beside the shape does nothing: no rocket, inventory unchanged', () => {
      const app = new App(root, { level: 1, items: { rocket: 2 } }) as unknown as Inner;
      flushFrames(1000);
      const slot = rocketSlot();
      pointer(slot, 'pointerdown', 20, 120);
      pickResult = someCube(app.state);
      pointer(slot, 'pointermove', 200, 300);
      pickResult = null;
      pointer(slot, 'pointermove', 5, 700);
      pointer(slot, 'pointerup', 5, 700);
      expect(app.state.inventory.rocket).toBe(2);
      expect(app.state.projectiles.some((p) => p.kind === 'rocket')).toBe(false);
      expect(app.state.aiming).toBe(false);
    });

    it('lostpointercapture ends aiming without firing, and a later drag works again', () => {
      const app = new App(root, { level: 1, items: { rocket: 1 } }) as unknown as Inner;
      flushFrames(1000);
      const slot = rocketSlot();
      const cell = someCube(app.state);
      pickResult = cell;
      pointer(slot, 'pointerdown', 20, 120, 7);
      pointer(slot, 'pointermove', 200, 300, 7);
      pointer(slot, 'lostpointercapture', 0, 0, 7);
      expect(app.state.aiming).toBe(false);
      expect(app.state.inventory.rocket).toBe(1);
      expect(root.querySelector<HTMLElement>('.crosshair')!.hidden).toBe(true);
      pointer(slot, 'pointerdown', 20, 120, 8);
      pointer(slot, 'pointermove', 200, 300, 8);
      pointer(slot, 'pointerup', 200, 300, 8);
      expect(app.state.inventory.rocket).toBe(0);
    });

    it('a win while aiming ends the aim: crosshair hidden, spin flag off, release plays no blocked', () => {
      const app = new App(root, { level: 1, items: { rocket: 1 } }) as unknown as Inner;
      flushFrames(1000);
      const slot = rocketSlot();
      pickResult = someCube(app.state);
      pointer(slot, 'pointerdown', 20, 120);
      pointer(slot, 'pointermove', 200, 300);
      expect(app.state.aiming).toBe(true);
      for (const v of [...app.state.grid.voxels()]) app.state.grid.remove(v.x, v.y, v.z);
      flushFrames(1100);
      expect(app.state.status).toBe('won');
      expect(app.state.aiming).toBe(false);
      expect(root.querySelector<HTMLElement>('.crosshair')!.hidden).toBe(true);
      expect(aimShown).toBeNull();
      const play = vi.spyOn(lastAudio!, 'play');
      pointer(slot, 'pointerup', 200, 300);
      expect(play).not.toHaveBeenCalledWith('blocked');
      expect(app.state.inventory.rocket).toBe(1);
    });

    it('no stock: drag does not start aiming', () => {
      const app = new App(root, { level: 1 }) as unknown as Inner;
      flushFrames(1000);
      pointer(rocketSlot(), 'pointerdown', 20, 120);
      expect(app.state.aiming).toBe(false);
      expect(root.querySelector<HTMLElement>('.crosshair')!.hidden).toBe(true);
    });
  });

  describe('pause lifecycle and settings dialog', () => {
    it('settings dialog ends with the package.json version', () => {
      const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
      document.head.insertAdjacentHTML('beforeend', `<meta name="app-version" content="${version}" />`);
      new App(root, { level: 1 });
      root.querySelector<HTMLButtonElement>('.game .settings-btn')!.click();
      const line = root.querySelector('.settings-card')!.lastElementChild!;
      expect(line.textContent).toBe(`Version ${version}`);
    });

    it('syncPaused keeps game paused on lifecycle resume while settings dialog is open, then unpauses on close', () => {
      new App(root, { level: 1 });
      const appStateCb = appListeners.get('appStateChange')?.[0];
      expect(appStateCb).toBeDefined();

      // Open settings dialog -> paused.
      root.querySelector<HTMLButtonElement>('.game .settings-btn')!.click();
      expect(root.dataset.paused).toBe('true');
      expect(audioSuspendSpy).toHaveBeenCalledTimes(1);

      // Lifecycle pause + resume while dialog is open -> remains paused.
      appStateCb!({ isActive: false });
      expect(root.dataset.paused).toBe('true');
      appStateCb!({ isActive: true });
      expect(root.dataset.paused).toBe('true');
      expect(audioResumeSpy).not.toHaveBeenCalled();

      // Close dialog -> unpaused.
      root.querySelector<HTMLButtonElement>('.settings-close')!.click();
      expect(root.dataset.paused).toBe('false');
      expect(audioResumeSpy).toHaveBeenCalledTimes(1);
    });

    it('back button closes settings dialog first, then returns to level list, then exits', () => {
      new App(root, { level: 1 });
      const backCb = appListeners.get('backButton')?.[0];
      expect(backCb).toBeDefined();

      // Open settings dialog in game.
      root.querySelector<HTMLButtonElement>('.game .settings-btn')!.click();
      expect(root.querySelector('.settings-dialog')).not.toBeNull();
      expect(root.dataset.screen).toBe('game');

      // 1st back: closes settings dialog, stays in game.
      backCb!({});
      expect(root.querySelector('.settings-dialog')).toBeNull();
      expect(root.dataset.screen).toBe('game');
      expect(root.dataset.paused).toBe('false');
      expect(exitApp).not.toHaveBeenCalled();

      // 2nd back: leaves game to level list.
      backCb!({});
      expect(root.dataset.screen).toBe('map');
      expect(exitApp).not.toHaveBeenCalled();

      // 3rd back on level list: delegates to exitApp.
      backCb!({});
      expect(exitApp).toHaveBeenCalledTimes(1);
    });
  });

  describe('settings: mute and vibration', () => {
    it('toggling Sound in settings mutes and unmutes audio output', () => {
      const fake = makeFakeAudioContext();
      (globalThis as Record<string, unknown>).AudioContext = function FakeAudioContext() {
        return fake.ctx;
      };

      new App(root, { level: 1 });
      expect(lastAudio).not.toBeNull();
      // Simulate user gesture to unlock Web Audio.
      window.dispatchEvent(new Event('pointerdown'));

      root.querySelector<HTMLButtonElement>('.game .settings-btn')!.click();
      const soundToggle = root.querySelector<HTMLButtonElement>('[data-setting="sound"]')!;
      expect(soundToggle.getAttribute('aria-checked')).toBe('true');
      expect(lastAudio!.muted).toBe(false);

      // Mute sound.
      soundToggle.click();
      expect(soundToggle.getAttribute('aria-checked')).toBe('false');
      expect(lastAudio!.muted).toBe(true);
      const countAfterMute = fake.oscCount;
      lastAudio!.play('tap');
      expect(fake.oscCount).toBe(countAfterMute);

      // Unmute sound.
      soundToggle.click();
      expect(soundToggle.getAttribute('aria-checked')).toBe('true');
      expect(lastAudio!.muted).toBe(false);
      lastAudio!.play('tap');
      expect(fake.oscCount).toBeGreaterThan(countAfterMute);
    });

    it('vibrate() does not call navigator.vibrate when setVibrationEnabled(false)', () => {
      nativePlatform = false;
      const navVibrate = vi.fn(() => true);
      Object.defineProperty(navigator, 'vibrate', { value: navVibrate, configurable: true });
      Object.defineProperty(navigator, 'userActivation', {
        value: { hasBeenActive: true },
        configurable: true,
      });

      setVibrationEnabled(false);
      vibrate(25);
      vibrate([40, 50, 40]);
      expect(navVibrate).not.toHaveBeenCalled();

      setVibrationEnabled(true);
      vibrate(25);
      expect(navVibrate).toHaveBeenCalledWith([25]);
    });

    it('toggling Leistungsanzeige mounts and removes the perf overlay immediately and persists', () => {
      new App(root, { level: 1 });
      expect(root.querySelector('.perf-overlay')).toBeNull();

      root.querySelector<HTMLButtonElement>('.game .settings-btn')!.click();
      const perfToggle = root.querySelector<HTMLButtonElement>('[data-setting="perf"]')!;
      expect(perfToggle.getAttribute('aria-label')).toBe('Leistungsanzeige');
      expect(perfToggle.getAttribute('aria-checked')).toBe('false');

      // Enable overlay immediately.
      perfToggle.click();
      expect(perfToggle.getAttribute('aria-checked')).toBe('true');
      expect(root.querySelector('.perf-overlay')).not.toBeNull();
      expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!).perf).toBe(true);

      // Disable overlay immediately.
      perfToggle.click();
      expect(perfToggle.getAttribute('aria-checked')).toBe('false');
      expect(root.querySelector('.perf-overlay')).toBeNull();
      expect(JSON.parse(localStorage.getItem(SETTINGS_KEY)!).perf).toBe(false);
    });

    it('restores perf overlay from saved setting on start', () => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ sound: true, vibration: true, perf: true }));
      new App(root, { level: 1 });
      expect(root.querySelector('.perf-overlay')).not.toBeNull();

      root.querySelector<HTMLButtonElement>('.game .settings-btn')!.click();
      const perfToggle = root.querySelector<HTMLButtonElement>('[data-setting="perf"]')!;
      expect(perfToggle.getAttribute('aria-checked')).toBe('true');
      perfToggle.click();
      expect(root.querySelector('.perf-overlay')).toBeNull();
    });

    it('keeps perf overlay forced on when ?perf=1 (opts.perf) is set even if toggle is off', () => {
      new App(root, { level: 1, perf: true });
      expect(root.querySelector('.perf-overlay')).not.toBeNull();

      root.querySelector<HTMLButtonElement>('.game .settings-btn')!.click();
      const perfToggle = root.querySelector<HTMLButtonElement>('[data-setting="perf"]')!;
      expect(perfToggle.getAttribute('aria-checked')).toBe('false');

      // Toggle on then back off: overlay stays mounted because opts.perf forces it.
      perfToggle.click();
      expect(root.querySelectorAll('.perf-overlay')).toHaveLength(1);
      perfToggle.click();
      expect(perfToggle.getAttribute('aria-checked')).toBe('false');
      expect(root.querySelector('.perf-overlay')).not.toBeNull();
    });
  });

  describe('coins and win rewards', () => {
    function playUntilWon(startMs = 1000): number {
      let t = startMs;
      for (let i = 0; i < 600 && root.dataset.status !== 'won'; i++) {
        t += 50;
        flushFrames(t);
      }
      expect(root.dataset.status).toBe('won');
      return t;
    }

    it('awards first-clear coins once, highlights overlay, persists across reload, and awards repeat amount on second win', () => {
      // 1. Fresh start: level 1 first clear -> +125 coins.
      new App(root, { level: 1, autoplay: { allowDiscard: false }, speed: 8 });
      const wonAt = playUntilWon();

      const firstOverlayCoins = root.querySelector<HTMLElement>('.win-coins')!;
      expect(firstOverlayCoins).not.toBeNull();
      expect(firstOverlayCoins.classList.contains('first-clear')).toBe(true);
      expect(firstOverlayCoins.dataset.firstClear).toBe('true');
      expect(firstOverlayCoins.dataset.reward).toBe('125');
      expect(firstOverlayCoins.textContent).toContain('+125 Münzen');
      expect(firstOverlayCoins.textContent).toContain('Erstlösung');

      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!)).toEqual({ coins: 125, items: {} });
      const savedProgress = JSON.parse(localStorage.getItem(PROGRESS_KEY)!);
      expect(savedProgress.stars).toEqual({ 1: 3 });
      expect(savedProgress.bestTimeMs).toEqual({});

      // Extra frames after winning must not double-credit.
      flushFrames(wonAt + 50);
      flushFrames(wonAt + 100);
      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!).coins).toBe(125);

      // Returning to the map shows 125 in its header.
      continueToMap(root);
      expect(root.querySelector('.coin-balance .coin-amount')?.textContent).toBe('125');

      // Simulated reload: fresh App on list screen still shows 125 without changing wallet.
      root.replaceChildren();
      rafQueue = [];
      new App(root);
      expect(root.querySelector('.coin-balance .coin-amount')?.textContent).toBe('125');
      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!).coins).toBe(125);

      // 2. Second win of level 1 (already in progress.v1) -> repeat amount (+25 for 3 stars).
      root.replaceChildren();
      rafQueue = [];
      new App(root, { level: 1, autoplay: { allowDiscard: false }, speed: 8 });
      playUntilWon(5000);

      const repeatOverlayCoins = root.querySelector<HTMLElement>('.win-coins')!;
      expect(repeatOverlayCoins).not.toBeNull();
      expect(repeatOverlayCoins.classList.contains('first-clear')).toBe(false);
      expect(repeatOverlayCoins.dataset.firstClear).toBe('false');
      expect(repeatOverlayCoins.dataset.reward).toBe('25');
      expect(repeatOverlayCoins.textContent).toContain('+25 Münzen');
      expect(repeatOverlayCoins.textContent).not.toContain('Erstlösung');

      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!)).toEqual({ coins: 150, items: {} });
      continueToMap(root);
      expect(root.querySelector('.coin-balance .coin-amount')?.textContent).toBe('150');
    });

    it('credits coins at most once even if win handler is invoked twice for the same run', () => {
      const app = new App(root, { level: 1, autoplay: { allowDiscard: false }, speed: 8 });
      playUntilWon();
      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!).coins).toBe(125);

      // Re-invoking onWin on the same finished run must be a no-op.
      const internal = app as unknown as { state: unknown; onWin: (s: unknown) => void };
      internal.onWin(internal.state);
      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!).coins).toBe(125);
    });
  });

  describe('shop and persistent inventory', () => {
    it('opens shop on level tap, buys items, rejects unaffordable buys, loads inventory on Start, and persists usage and found rockets', () => {
      const { decay, recolor } = BALANCE.items.prices;
      const left = 120; // coins after the spores: enough for no Umfärber
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: decay + left, items: { recolor: 1, rocket: 1 } }));
      const app = new App(root) as unknown as { state: import('../src/core/game').GameState | null };
      expect(root.dataset.screen).toBe('map');

      // Tapping level 1 opens the shop; world 1 sells only Blüten-Sporen and Umfärber.
      playFromMap(root, 1);
      expect(root.dataset.screen).toBe('shop');
      expect(root.querySelector('.shop .coin-balance .coin-amount')?.textContent).toBe(String(decay + left));
      expect([...root.querySelectorAll('.shop-item')].map((c) => (c as HTMLElement).dataset.item)).toEqual(['decay', 'recolor']);

      // Buy Blüten-Sporen -> `left` coins remain.
      root.querySelector<HTMLButtonElement>('.shop-buy[data-item="decay"]')!.click();
      flushFrames(performance.now() + 500);
      expect(root.querySelector('.shop .coin-balance .coin-amount')?.textContent).toBe(String(left));
      expect(root.querySelector('.shop-item[data-item="decay"] .shop-item-owned')?.textContent).toBe('1×');

      // Buy Umfärber with too few coins -> rejected, state unchanged.
      expect(left).toBeLessThan(recolor);
      const recolorBuy = root.querySelector<HTMLButtonElement>('.shop-buy[data-item="recolor"]')!;
      expect(recolorBuy.classList.contains('cant-afford')).toBe(true);
      recolorBuy.click();
      expect(root.querySelector('.shop .coin-balance .coin-amount')?.textContent).toBe(String(left));
      expect(root.querySelector('.shop-item[data-item="recolor"] .shop-item-owned')?.textContent).toBe('1×');
      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!)).toEqual({
        coins: left,
        items: { recolor: 1, rocket: 1, decay: 1 },
      });

      // Start loads only the items of world 1; the rocket stays in the wallet but not in the level.
      root.querySelector<HTMLButtonElement>('.shop-start')!.click();
      expect(root.dataset.screen).toBe('game');
      flushFrames(1000);
      expect(root.dataset.items).toBe(itemsText({ decay: 1, recolor: 1 }));

      // Using an item in the level writes back to wallet.v1.items, the rocket stays untouched.
      const state = app.state!;
      const cube = state.level.voxels.find((v) => state.grid.isSurface(v.x, v.y, v.z))!;
      expect(useItem(state, 'decay', cube)).toBe(true);
      (app as unknown as { consumeEvents(): void }).consumeEvents();
      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!)).toEqual({ coins: left, items: { recolor: 1, rocket: 1, decay: 0 } });

      // Finding a rocket cube in level adds +1 rocket to persistent wallet.v1.items.
      state.events.push({ type: 'itemFound', item: 'rocket', voxel: cube });
      (app as unknown as { consumeEvents(): void }).consumeEvents();
      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!)).toEqual({ coins: left, items: { recolor: 1, rocket: 2, decay: 0 } });

      // Simulated reload: with `left` coins (< cheapest item of world 1), tapping level 1 skips the shop
      // and starts directly with the persisted inventory in the item bar.
      root.replaceChildren();
      rafQueue = [];
      new App(root);
      expect(root.querySelector('.map .coin-balance .coin-amount')?.textContent).toBe(String(left));
      playFromMap(root, 1);
      expect(root.dataset.screen).toBe('game');
      expect(root.dataset.level).toBe('1');
      flushFrames(2000);
      expect(root.dataset.items).toBe(itemsText({ recolor: 1 }));
    });

    it('uses joker cannon from item bar, places it in a slot, and writes consumption back', () => {
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: 100, items: { joker: 1 } }));
      new App(root, { level: 27 });
      flushFrames(1000);
      expect(root.dataset.items).toBe(itemsText({ joker: 1 }));

      root.querySelector<HTMLElement>('.item-slot[data-item="joker"]')!.click();
      flushFrames(1016);
      expect(root.dataset.items).toBe(itemsText());
      expect(root.dataset.slots?.split(',')[0]).toBe('joker');
      expect(root.querySelector('.slot[data-slot="0"] .cannon.joker')).not.toBeNull();
      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!)).toEqual({
        coins: 100,
        items: { joker: 0 },
      });
    });

    it('returns from shop to level list via back button', () => {
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: BALANCE.items.prices.rocket, items: {} }));
      new App(root);
      playFromMap(root, 1);
      expect(root.dataset.screen).toBe('shop');
      root.querySelector<HTMLButtonElement>('.shop .hud-back')!.click();
      expect(root.dataset.screen).toBe('map');
    });

    it('skips shop from level list when balance < 50 (0 and 49 coins) and loads owned items into item bar', () => {
      for (const coins of [0, BALANCE.items.prices.decay - 1]) {
        localStorage.clear();
        localStorage.setItem(WALLET_KEY, JSON.stringify({ coins, items: { decay: 2, recolor: 1 } }));
        root.replaceChildren();
        rafQueue = [];
        new App(root);

        playFromMap(root, 1);
        expect(root.dataset.screen).toBe('game');
        expect(root.dataset.level).toBe('1');
        flushFrames(1000);
        expect(root.dataset.items).toBe(itemsText({ decay: 2, recolor: 1 }));
        expect(root.querySelector('.item-slot[data-item="decay"] .item-count')?.textContent).toBe('2');
        expect(root.querySelector('.item-slot[data-item="recolor"] .item-count')?.textContent).toBe('1');
      }
    });

    it('opens shop from level list at the exact boundary of 50 coins', () => {
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: BALANCE.items.prices.decay, items: { turbo: 1 } }));
      new App(root);

      playFromMap(root, 1);
      expect(root.dataset.screen).toBe('shop');
      expect(root.dataset.level).toBe('1');
      expect(root.querySelector('.shop .coin-balance .coin-amount')?.textContent).toBe(String(BALANCE.items.prices.decay));
    });

    it('skips shop on Weiter after a win when post-win balance < 50 and keeps owned items in item bar', () => {
      // Level 1 already cleared -> repeat win with 3 stars awards +25 coins (total 25 < 50).
      localStorage.setItem(PROGRESS_KEY, JSON.stringify({ stars: { 1: 3 } }));
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: 0, items: { decay: 1, recolor: 2 } }));
      new App(root, { level: 1, autoplay: { allowDiscard: false }, speed: 8 });
      let t = 1000;
      for (let i = 0; i < 600 && root.dataset.status !== 'won'; i++) {
        t += 50;
        flushFrames(t);
      }
      expect(root.dataset.status).toBe('won');
      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!).coins).toBe(25);

      continueToMap(root);
      playFromMap(root, 2);

      expect(root.dataset.screen).toBe('game');
      expect(root.dataset.level).toBe('2');
      flushFrames(t + 50);
      expect(root.dataset.items).toBe(itemsText({ decay: 1, recolor: 2 }));
    });

    it('opens shop on Weiter at the exact post-win boundary of 50 coins', () => {
      // Level 1 already cleared -> repeat win with 3 stars awards +25 coins (25 + 25 = 50 -> shop).
      localStorage.setItem(PROGRESS_KEY, JSON.stringify({ stars: { 1: 3 } }));
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: BALANCE.items.prices.decay - 25, items: {} }));
      new App(root, { level: 1, autoplay: { allowDiscard: false }, speed: 8 });
      let t = 1000;
      for (let i = 0; i < 600 && root.dataset.status !== 'won'; i++) {
        t += 50;
        flushFrames(t);
      }
      expect(root.dataset.status).toBe('won');
      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!).coins).toBe(BALANCE.items.prices.decay);

      continueToMap(root);
      playFromMap(root, 2);

      expect(root.dataset.screen).toBe('shop');
      expect(root.dataset.level).toBe('2');
      expect(root.querySelector('.shop .coin-balance .coin-amount')?.textContent).toBe(String(BALANCE.items.prices.decay));
    });

    it('opens the shop for the next level when clicking Weiter after a win, and Start launches that level', () => {
      // First clear pays 125; with 200 on the account the balance reaches the cheapest world-1 item (Blüten-Sporen 300).
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: 200, items: {} }));
      new App(root, { level: 1, autoplay: { allowDiscard: false }, speed: 8 });
      let t = 1000;
      for (let i = 0; i < 600 && root.dataset.status !== 'won'; i++) {
        t += 50;
        flushFrames(t);
      }
      expect(root.dataset.status).toBe('won');

      continueToMap(root);
      playFromMap(root, 2);

      expect(root.dataset.screen).toBe('shop');
      expect(root.dataset.level).toBe('2');
      expect(root.querySelector('.shop-level')?.textContent).toContain('Level 2');
      expect(root.querySelector('.shop .coin-balance .coin-amount')?.textContent).toBe('325');

      root.querySelector<HTMLButtonElement>('.shop-start')!.click();
      expect(root.dataset.screen).toBe('game');
      expect(root.dataset.level).toBe('2');
    });
  });

  describe('world items: shop, item cards, item bar, Umfärber and Frost-Bruch', () => {
    type StateLike = import('../src/core/game').GameState;
    const shopItems = () => [...root.querySelectorAll<HTMLElement>('.shop-item')].map((c) => c.dataset.item);
    /** First level of world `w` that is not a bonus level (bonus levels skip the shop). */
    const shopLevelOf = (w: number) => LEVEL_SPECS.find((l) => l.id >= WORLDS[w]!.start && l.kind !== 'bonus')!.id;
    const openShop = (levelId = 1) => {
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: 5000, items: {} }));
      new App(root);
      playFromMap(root, levelId);
      expect(root.dataset.screen).toBe('shop');
    };

    it('the shop of every world sells exactly its own two items, also when replaying an old level', () => {
      localStorage.setItem('color-cannons.unlock-all.v1', '1');
      const sold = WORLDS.map((_, w) => {
        root.replaceChildren();
        openShop(shopLevelOf(w));
        return shopItems();
      });
      expect(sold).toEqual([
        ['decay', 'recolor'],
        ['wind', 'joker'],
        ['icicle', 'quake'],
        ['turbo', 'rocket'],
        ['wave', 'net'],
        ['tractor', 'laser'],
      ]);
      root.replaceChildren();
      openShop(1);
      expect(shopItems()).toEqual(['decay', 'recolor']);
    });

    it('a rocket bought in the volcano is hidden and unusable in the reef and back in the volcano', () => {
      localStorage.setItem('color-cannons.unlock-all.v1', '1');
      const slotHidden = () => root.querySelector<HTMLElement>('.item-slot[data-item="rocket"]')!.hidden;
      const start = (level: number, buy?: string) => {
        root.replaceChildren();
        rafQueue = [];
        const app = new App(root) as unknown as { state: StateLike };
        playFromMap(root, level);
        if (buy) root.querySelector<HTMLButtonElement>(`.shop-buy[data-item="${buy}"]`)!.click();
        if (root.dataset.screen === 'shop') root.querySelector<HTMLButtonElement>('.shop-start')!.click();
        flushFrames(1000);
        return app.state;
      };
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: BALANCE.items.prices.rocket, items: {} }));

      expect(start(77, 'rocket').inventory.rocket).toBe(1);
      expect(slotHidden()).toBe(false);

      const reef = start(103);
      expect(slotHidden()).toBe(true);
      expect(useItem(reef, 'rocket', reef.level.voxels[0]!)).toBe(false);
      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!).items.rocket).toBe(1);

      expect(start(77).inventory.rocket).toBe(1);
      expect(slotHidden()).toBe(false);
    });

    it('PvP: each player starts with one of the cheaper item of the world, the own stock stays untouched', () => {
      const wallet = { coins: 50, items: { decay: 3, turbo: 2, rocket: 4 } };
      localStorage.setItem(WALLET_KEY, JSON.stringify(wallet));
      const app = new App(root) as unknown as {
        state: StateLike;
        pvpSession: unknown;
        startPvpMatch(snap: unknown): void;
        consumeEvents(): void;
      };
      app.pvpSession = { snapshot: () => ({ phase: 'playing' }), leave: () => {}, reportProgress: () => {} };
      for (const [level, item] of [
        [1, 'decay'],
        [27, 'wind'],
        [52, 'icicle'],
        [77, 'turbo'],
        [103, 'wave'],
        [128, 'tractor'],
      ] as const) {
        app.startPvpMatch({
          selectedLevelId: level,
          matchSeed: 7,
          phase: 'playing',
          opponentCleared: 0,
          opponentTotal: 0,
          countdownRemainingMs: 0,
        });
        expect(app.state.inventory, `L${level}`).toEqual({ ...emptyInventory(), [item]: 1 });
      }
      app.startPvpMatch({
        selectedLevelId: 77,
        matchSeed: 7,
        phase: 'playing',
        opponentCleared: 0,
        opponentTotal: 0,
        countdownRemainingMs: 0,
      });
      expect(useItem(app.state, 'turbo')).toBe(true);
      app.consumeEvents();
      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!)).toEqual(wallet);
    });

    it('shows one unlock card per new item on the first shop visit and never again', () => {
      localStorage.removeItem(SEEN_KEY);
      openShop();
      const card = () => root.querySelector<HTMLElement>('.mech-intro .mech-card')?.dataset.mechanic;
      expect(card()).toBe('item:decay');
      expect(root.querySelector('.mech-intro .mech-text')?.textContent).toContain(String(BALANCE.items.prices.decay));
      root.querySelector<HTMLButtonElement>('.mech-ok')!.click();
      expect(card()).toBe('item:recolor');
      root.querySelector<HTMLButtonElement>('.mech-ok')!.click();
      expect(card()).toBeUndefined();
      expect(JSON.parse(localStorage.getItem(SEEN_KEY)!)).toEqual(['item:decay', 'item:recolor']);

      root.replaceChildren();
      new App(root);
      playFromMap(root, 1);
      expect(card()).toBeUndefined();

      // First shop visit in world 2: its own items get cards.
      root.replaceChildren();
      clearedUpTo(shopLevelOf(1) - 1);
      new App(root);
      playFromMap(root, shopLevelOf(1));
      expect(card()).toBe('item:wind');
      root.querySelector<HTMLButtonElement>('.mech-ok')!.click();
      expect(card()).toBe('item:joker');
    });

    it('shows no unlock card under autoplay', () => {
      localStorage.removeItem(SEEN_KEY);
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: 5000, items: {} }));
      new App(root, { level: 1, autoplay: { allowDiscard: false } });
      expect(root.querySelector('.mech-intro')).toBeNull();
    });

    it('stock of the level world reaches the item bar, stock of other worlds stays in the wallet', () => {
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: 0, items: { rocket: 1, decay: 4 } }));
      new App(root, { level: 1 });
      flushFrames(1000);
      expect(root.dataset.items).toBe(itemsText({ decay: 4 }));
      expect(root.querySelector<HTMLElement>('.item-slot[data-item="rocket"]')!.hidden).toBe(true);
      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!).items).toEqual({ rocket: 1, decay: 4 });
    });

    it('bonus levels show no item, except the rocket where the level holds rocket cubes (volcano)', () => {
      const shown = (level: number) => {
        root.replaceChildren();
        new App(root, { level });
        flushFrames(1000);
        return [...root.querySelectorAll<HTMLElement>('.item-slot[data-item]')].filter((e) => !e.hidden).map((e) => e.dataset.item);
      };
      expect([shown(15), shown(81), shown(107)]).toEqual([[], ['rocket'], []]);
    });

    it('the item bar shows the two items of the world; a proof inventory adds others', () => {
      const shown = () =>
        [...root.querySelectorAll<HTMLElement>('.item-slot[data-item]')].filter((e) => !e.hidden).map((e) => e.dataset.item);
      new App(root, { level: 1 });
      flushFrames(1000);
      expect(shown()).toEqual(['decay', 'recolor']);
      root.replaceChildren();
      new App(root, { level: 1, items: { joker: 1, quake: 1 } });
      flushFrames(1000);
      expect(shown()).toEqual(['decay', 'recolor', 'joker', 'quake']);
    });

    function pointerOn(target: HTMLElement, type: string, x: number, y: number, pointerId = 1): void {
      target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y, pointerId }));
    }

    it('Umfärber: tap item, tap waiting cannon, pick color; game pauses meanwhile, cannon keeps its shots, item consumed', () => {
      const app = new App(root, { level: 1, items: { recolor: 2 } }) as unknown as { state: StateLike };
      flushFrames(1000);
      const state = app.state;
      const cell = root.querySelector<HTMLElement>('.row-front .cell[data-col="0"]')!;
      const before = { color: state.rows[0][0]!.color, shots: state.rows[0][0]!.shots };
      root.querySelector<HTMLElement>('.item-slot[data-item="recolor"]')!.click();
      expect(root.dataset.pick).toBe('recolor:cannon');
      expect(root.dataset.paused).toBe('true');
      pointerOn(cell, 'pointerdown', 10, 10);
      pointerOn(cell, 'pointerup', 10, 10);
      expect(root.dataset.pick).toBe('recolor:color');
      const choices = [...root.querySelectorAll<HTMLElement>('.pick-dialog .pick-color')].map((b) => Number(b.dataset.color));
      expect(choices).not.toContain(before.color);
      expect(choices.length).toBeGreaterThan(0);
      const tick = state.tick;
      flushFrames(1500);
      expect(state.tick).toBe(tick);
      root.querySelector<HTMLElement>(`.pick-dialog .pick-color[data-color="${choices[0]}"]`)!.click();
      expect(root.querySelector('.pick-dialog')).toBeNull();
      expect(root.dataset.pick).toBe('');
      expect(state.rows[0][0]).toMatchObject({ color: choices[0], shots: before.shots });
      expect(state.inventory.recolor).toBe(1);
      flushFrames(1600);
      expect(root.dataset.paused).toBe('false');
      expect(cell.querySelector<HTMLElement>('.cannon')!.dataset.color).toBe(String(choices[0]));
      expect(root.dataset.recolors).toBe('1');
    });

    it('Umfärber on touch: the click that follows the tap on the cannon does not act on the new dialog', () => {
      const app = new App(root, { level: 1, items: { recolor: 1 } }) as unknown as { state: StateLike };
      flushFrames(1000);
      const slot = root.querySelector<HTMLElement>('.item-slot[data-item="recolor"]')!;
      const cell = root.querySelector<HTMLElement>('.row-front .cell[data-col="0"]')!;
      const own = app.state.rows[0][0]!.color;
      const click = (target: HTMLElement) => target.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
      // Touch order: pointerdown and pointerup on the cell, then the click hits whatever now lies under the finger.
      for (const under of ['.pick-dialog', '.pick-color', '.pick-cancel']) {
        slot.click();
        pointerOn(cell, 'pointerdown', 10, 10);
        pointerOn(cell, 'pointerup', 10, 10);
        click(root.querySelector<HTMLElement>(under)!);
        expect(root.dataset.pick, under).toBe('recolor:color');
        expect(app.state.inventory.recolor, under).toBe(1);
        expect(app.state.rows[0][0]!.color, under).toBe(own);
        slot.click(); // cancel
      }
      // A tap of its own inside the dialog works: beside the card cancels, on a swatch recolors.
      const tap = (selector: string) => {
        const target = root.querySelector<HTMLElement>(selector)!;
        pointerOn(target, 'pointerdown', 10, 10);
        pointerOn(target, 'pointerup', 10, 10);
        click(target);
      };
      const open = () => {
        slot.click();
        pointerOn(cell, 'pointerdown', 10, 10);
        pointerOn(cell, 'pointerup', 10, 10);
      };
      open();
      tap('.pick-dialog');
      expect(root.querySelector('.pick-dialog')).toBeNull();
      expect(app.state.inventory.recolor).toBe(1);
      open();
      tap('.pick-color');
      expect(app.state.inventory.recolor).toBe(0);
      expect(app.state.rows[0][0]!.color).not.toBe(own);
    });

    it('Umfärber: cancel in either step uses nothing', () => {
      const app = new App(root, { level: 1, items: { recolor: 1 } }) as unknown as { state: StateLike };
      flushFrames(1000);
      const slot = root.querySelector<HTMLElement>('.item-slot[data-item="recolor"]')!;
      slot.click();
      expect(root.dataset.pick).toBe('recolor:cannon');
      slot.click(); // second tap cancels
      expect(root.dataset.pick).toBe('');
      expect(root.dataset.paused).toBe('false');
      slot.click();
      const cell = root.querySelector<HTMLElement>('.row-front .cell[data-col="0"]')!;
      pointerOn(cell, 'pointerdown', 10, 10);
      pointerOn(cell, 'pointerup', 10, 10);
      root.querySelector<HTMLButtonElement>('.pick-cancel')!.click();
      expect(root.querySelector('.pick-dialog')).toBeNull();
      expect(app.state.inventory.recolor).toBe(1);
      expect(root.dataset.recolors).toBe('0');
      expect(root.dataset.paused).toBe('false');
    });

    it('Farb-Beben: tap item, pick color, the color is gone and the shockwave attribute shows', () => {
      const app = new App(root, { level: 1, items: { quake: 1 } }) as unknown as { state: StateLike };
      flushFrames(1000);
      const state = app.state;
      root.querySelector<HTMLElement>('.item-slot[data-item="quake"]')!.click();
      expect(root.dataset.pick).toBe('quake:color');
      expect(root.dataset.paused).toBe('true');
      const color = Number(root.querySelector<HTMLElement>('.pick-dialog .pick-color')!.dataset.color);
      root.querySelector<HTMLElement>(`.pick-dialog .pick-color[data-color="${color}"]`)!.click();
      flushFrames(1050);
      expect(root.dataset.quakes).toBe('1');
      expect(state.inventory.quake).toBe(0);
      for (let t = 1100; t <= 3000; t += 16) flushFrames(t);
      expect(state.remaining[color]).toBe(0);
      expect(root.dataset.colorCounts!.split(',')[color]).toBe('0');
      expect(Number(root.dataset.quakeCubes)).toBeGreaterThan(0);
    });

    it('Farb-Beben without stock does nothing', () => {
      new App(root, { level: 1, items: { quake: 0, recolor: 1 } });
      flushFrames(1000);
      root.querySelector<HTMLElement>('.item-slot[data-item="quake"]')!.click();
      expect(root.dataset.pick).toBe('');
      expect(root.querySelector('.pick-dialog')).toBeNull();
    });

    it('Traktorstrahl: tap item, tap slot, cannon returns to deck with same stars; second tap cancels', () => {
      const app = new App(root, { level: 1, items: { tractor: 2 } }) as unknown as { state: StateLike };
      flushFrames(1000);
      // No cannon on any slot yet -> blocked
      root.querySelector<HTMLElement>('.item-slot[data-item="tractor"]')!.click();
      expect(root.dataset.pick).toBe('');

      // Place a cannon onto slot 0
      const frontCell = root.querySelector<HTMLElement>('.row-front .cell[data-col="0"]')!;
      pointerOn(frontCell, 'pointerdown', 10, 10);
      pointerOn(frontCell, 'pointerup', 10, 10);
      flushFrames(1020);
      expect(app.state.slots[0]).not.toBeNull();

      // Second tap on tractor slot cancels without consuming
      const tractorBtn = root.querySelector<HTMLElement>('.item-slot[data-item="tractor"]')!;
      tractorBtn.click();
      expect(root.dataset.pick).toBe('tractor:slot');
      expect(root.dataset.paused).toBe('true');
      expect(root.querySelector('.pick-hint')?.textContent).toBe('Kanone auf einem Platz wählen');
      tractorBtn.click();
      expect(root.dataset.pick).toBe('');
      expect(app.state.inventory.tractor).toBe(2);

      // Activate and tap slot 0 -> slot cleared, deck +1, stars unchanged, item consumed
      const deckBefore = Number(root.dataset.deck);
      const starsBefore = root.dataset.stars;
      tractorBtn.click();
      expect(root.dataset.pick).toBe('tractor:slot');
      const slot0 = root.querySelector<HTMLElement>('.slot[data-slot="0"]')!;
      pointerOn(slot0, 'pointerdown', 10, 10);
      pointerOn(slot0, 'pointerup', 10, 10);
      flushFrames(1040);
      expect(root.dataset.pick).toBe('');
      expect(root.dataset.paused).toBe('false');
      expect(app.state.slots[0]).toBeNull();
      expect(Number(root.dataset.deck)).toBe(deckBefore + 1);
      expect(root.dataset.stars).toBe(starsBefore);
      expect(root.dataset.tractors).toBe('1');
      expect(app.state.inventory.tractor).toBe(1);
    });
  });

  describe('cannon look and shot recoil', () => {
    function emitShot(app: unknown, slot: number): void {
      const a = app as { state: { events: unknown[] }; consumeEvents(): void };
      a.state.events.push({
        type: 'shot',
        projectile: {
          kind: 'shot',
          id: 1,
          slot,
          color: 0,
          target: { x: 0, y: 0, z: 0, color: 0 },
          firedTick: 1,
          hitTick: 19,
        },
      });
      a.consumeEvents();
    }

    it('renders barrel, carriage with wheels, body and shots for both normal and joker cannons', () => {
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: 0, items: { joker: 1 } }));
      new App(root, { level: 27 });
      flushFrames(1000);

      const normal = root.querySelector('.row-front .cell[data-col="0"] .cannon')!;
      expect(normal.querySelector('.cannon-rig')).not.toBeNull();
      expect(normal.querySelector('.barrel')).not.toBeNull();
      expect(normal.querySelector('.cannon-carriage')).not.toBeNull();
      expect(normal.querySelectorAll('.cannon-wheel')).toHaveLength(2);
      expect(normal.querySelector('.cannon-body .shots')?.textContent).toMatch(/^\d+$/);

      root.querySelector<HTMLElement>('.item-slot[data-item="joker"]')!.click();
      flushFrames(1016);
      const joker = root.querySelector('.slot[data-slot="0"] .cannon.joker')!;
      expect(joker.querySelector('.cannon-rig')).not.toBeNull();
      expect(joker.querySelector('.barrel')).not.toBeNull();
      expect(joker.querySelector('.cannon-carriage')).not.toBeNull();
      expect(joker.querySelectorAll('.cannon-wheel')).toHaveLength(2);
      expect(joker.querySelector('.cannon-body .shots')?.textContent).toBe('20');
    });

    it('starts recoil animation once per shot and clears recoiling class on finish', () => {
      const app = new App(root, { level: 1 });
      flushFrames(1000);
      tapElement(root.querySelector<HTMLElement>('.row-front .cell[data-col="0"]')!);
      flushFrames(1016);
      anims.length = 0;

      const card = root.querySelector<HTMLElement>('.slot[data-slot="0"] .cannon')!;
      const rig = card.querySelector<HTMLElement>('.cannon-rig')!;
      const barrel = card.querySelector<HTMLElement>('.barrel')!;

      emitShot(app, 0);
      expect(card.classList.contains('recoiling')).toBe(true);
      expect(anims).toHaveLength(2);
      expect(anims[0]!.el).toBe(rig);
      expect(anims[1]!.el).toBe(barrel);
      expect(anims[0]!.options.duration).toBe(RECOIL_ANIM_MS);
      expect(anims[1]!.options.duration).toBe(RECOIL_ANIM_MS);

      anims[0]!.finish();
      expect(card.classList.contains('recoiling')).toBe(false);
    });

    it('restarts recoil cleanly on rapid shots without stacking animations', () => {
      const app = new App(root, { level: 1 });
      flushFrames(1000);
      tapElement(root.querySelector<HTMLElement>('.row-front .cell[data-col="0"]')!);
      flushFrames(1016);
      anims.length = 0;

      const card = root.querySelector<HTMLElement>('.slot[data-slot="0"] .cannon')!;

      // Fire 5 rapid shots without waiting for previous recoil animations to finish.
      for (let i = 0; i < 5; i++) emitShot(app, 0);

      expect(card.classList.contains('recoiling')).toBe(true);
      const running = anims.filter((a) => a.state === 'running');
      const cancelled = anims.filter((a) => a.state === 'cancelled');
      expect(running).toHaveLength(2);
      expect(cancelled).toHaveLength(8);

      // Finishing the latest recoil clears the class.
      running[0]!.finish();
      expect(card.classList.contains('recoiling')).toBe(false);
    });

    it('skips recoil animation under prefers-reduced-motion: reduce', () => {
      const origMatchMedia = window.matchMedia;
      window.matchMedia = vi.fn((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })) as unknown as typeof window.matchMedia;
      try {
        const app = new App(root, { level: 1 });
        flushFrames(1000);
        tapElement(root.querySelector<HTMLElement>('.row-front .cell[data-col="0"]')!);
        flushFrames(1016);
        anims.length = 0;

        const card = root.querySelector<HTMLElement>('.slot[data-slot="0"] .cannon')!;
        emitShot(app, 0);
        expect(card.classList.contains('recoiling')).toBe(false);
        expect(anims).toHaveLength(0);
      } finally {
        window.matchMedia = origMatchMedia;
      }
    });
  });

  describe('free 2D shape drag', () => {
    type Inner = { state: import('../src/core/game').GameState };
    function pointer(target: HTMLElement, type: string, x: number, y: number, pointerId = 1): void {
      const e = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true });
      Object.defineProperty(e, 'pointerId', { value: pointerId });
      target.dispatchEvent(e);
    }

    it('rotates and tilts simultaneously without axis lock, pauses 2 s on release, then resumes spin with tilt kept', () => {
      const app = new App(root, { level: 1 }) as unknown as Inner;
      flushFrames(1000);
      const gameEl = root.querySelector<HTMLElement>('.screen.game')!;

      pointer(gameEl, 'pointerdown', 100, 200, 1);
      pointer(gameEl, 'pointermove', 200, 280, 1);
      expect(app.state.dragging).toBe(true);
      expect(app.state.dragAngle).toBeGreaterThan(0);
      expect(app.state.tilt).toBeGreaterThan(0);
      const heldDrag = app.state.dragAngle;
      const heldTilt = app.state.tilt;

      pointer(gameEl, 'pointerup', 200, 280, 1);
      expect(app.state.dragging).toBe(false);
      expect(app.state.dragPauseTicks).toBe(120);
      flushFrames(1050);
      expect(Number(root.dataset.drag)).toBeCloseTo(heldDrag, 2);
      expect(Number(root.dataset.tilt)).toBeCloseTo(heldTilt, 2);
      expect(Number(root.dataset.dragPause)).toBeGreaterThan(0);

      // Advance 2.5 s of frames: pause finishes, spin resumes, tilt persists.
      const spinAtRelease = app.state.spinTick;
      let t = 1050;
      for (let i = 0; i < 50; i++) {
        t += 50;
        flushFrames(t);
      }
      expect(app.state.dragPauseTicks).toBe(0);
      expect(app.state.spinTick).toBeGreaterThan(spinAtRelease);
      expect(app.state.tilt).toBeCloseTo(heldTilt, 6);
    });

    it('lostpointercapture releases shape drag and allows subsequent drags', () => {
      const app = new App(root, { level: 1 }) as unknown as Inner;
      flushFrames(1000);
      const gameEl = root.querySelector<HTMLElement>('.screen.game')!;

      pointer(gameEl, 'pointerdown', 100, 200, 5);
      pointer(gameEl, 'pointermove', 180, 240, 5);
      expect(app.state.dragging).toBe(true);
      const drag1 = app.state.dragAngle;
      pointer(gameEl, 'lostpointercapture', 180, 240, 5);
      expect(app.state.dragging).toBe(false);
      expect(app.state.dragPauseTicks).toBe(120);

      pointer(gameEl, 'pointerdown', 100, 200, 6);
      pointer(gameEl, 'pointermove', 160, 220, 6);
      expect(app.state.dragging).toBe(true);
      expect(app.state.dragAngle).toBeGreaterThan(drag1);
      pointer(gameEl, 'pointerup', 160, 220, 6);
    });

    it('jitter under 4 px total does not start dragging; past 4 px the drag applies the full distance', () => {
      const app = new App(root, { level: 1 }) as unknown as Inner;
      flushFrames(1000);
      const gameEl = root.querySelector<HTMLElement>('.screen.game')!;

      pointer(gameEl, 'pointerdown', 100, 200, 11);
      pointer(gameEl, 'pointermove', 102, 201, 11);
      pointer(gameEl, 'pointermove', 99, 202, 11);
      pointer(gameEl, 'pointermove', 102, 202, 11);
      expect(app.state.dragging).toBe(false);
      pointer(gameEl, 'pointerup', 102, 202, 11);
      expect(app.state.dragging).toBe(false);
      expect(app.state.dragPauseTicks).toBe(0);
      expect(app.state.dragAngle).toBe(0);
      expect(app.state.tilt).toBe(0);

      pointer(gameEl, 'pointerdown', 100, 200, 12);
      pointer(gameEl, 'pointermove', 103, 200, 12);
      expect(app.state.dragging).toBe(false);
      pointer(gameEl, 'pointermove', 105, 200, 12);
      expect(app.state.dragging).toBe(true);
      expect(app.state.dragAngle).toBeCloseTo(dragRadians(5, dragRefPx(window.innerWidth, window.innerHeight)), 10);
      pointer(gameEl, 'pointerup', 105, 200, 12);
      expect(app.state.dragPauseTicks).toBe(120);
    });

    it('stationary tap on free area does not start dragging or pause spin', () => {
      const app = new App(root, { level: 1 }) as unknown as Inner;
      flushFrames(1000);
      const gameEl = root.querySelector<HTMLElement>('.screen.game')!;

      pointer(gameEl, 'pointerdown', 100, 200, 9);
      pointer(gameEl, 'pointermove', 100, 200, 9);
      pointer(gameEl, 'pointerup', 100, 200, 9);
      expect(app.state.dragging).toBe(false);
      expect(app.state.dragPauseTicks).toBe(0);
    });
  });

  describe('tutorial UI', () => {
    it('auto-starts tutorial for fresh players and skips it for existing players with progress', () => {
      localStorage.clear();
      new App(root);
      flushFrames(1000);
      expect(root.dataset.screen).toBe('game');
      expect(root.dataset.level).toBe('t1');
      expect(root.dataset.tutorial).toBe('t1-tap-first');
      const layer = root.querySelector<HTMLElement>('.tutorial-layer')!;
      expect(layer.hidden).toBe(false);
      expect(root.querySelector('.tutorial-bubble')?.textContent).toContain('Hier tippen');
      expect(root.querySelector<HTMLElement>('.tutorial-skip-btn')?.textContent).toBe('Überspringen');

      // Existing player with cleared level goes straight to list.
      localStorage.clear();
      localStorage.setItem(PROGRESS_KEY, JSON.stringify({ stars: { 1: 3 } }));
      const root2 = document.createElement('div');
      document.body.replaceChildren(root2);
      new App(root2);
      expect(root2.dataset.screen).toBe('map');
      expect(root2.dataset.tutorial).toBe('');
    });

    it('blocks wrong column taps in T1 and advances on guided taps', () => {
      localStorage.clear();
      new App(root);
      flushFrames(1000);
      const front0 = root.querySelector<HTMLElement>('.row-front .cell[data-col="0"]')!;
      const front1 = root.querySelector<HTMLElement>('.row-front .cell[data-col="1"]')!;

      // Wrong tap on col 1 is blocked.
      tapElement(front1, 1);
      expect(root.dataset.tutorial).toBe('t1-tap-first');

      // Guided tap on col 0 advances to t1-explain-color and changes skip label to Abbrechen.
      tapElement(front0, 2);
      expect(root.dataset.tutorial).toBe('t1-explain-color');
      expect(root.querySelector<HTMLElement>('.tutorial-skip-btn')?.textContent).toBe('Abbrechen');

      // Guided tap on col 1 advances to t1-free and hides the tutorial overlay.
      tapElement(front1, 3);
      expect(root.dataset.tutorial).toBe('t1-free');
      expect(root.querySelector<HTMLElement>('.tutorial-layer')?.hidden).toBe(true);
    });

    it('skip button saves tutorial.v1=skipped and starts Level 1 directly without touching wallet/progress', () => {
      localStorage.clear();
      new App(root);
      flushFrames(1000);
      expect(root.dataset.level).toBe('t1');

      root.querySelector<HTMLButtonElement>('.tutorial-skip-btn')!.click();
      expect(root.dataset.screen).toBe('game');
      expect(root.dataset.level).toBe('1');
      expect(root.dataset.tutorial).toBe('');
      expect(localStorage.getItem(TUTORIAL_KEY)).toBe('{"status":"skipped"}');
      expect(localStorage.getItem(WALLET_KEY)).toBeNull();
      expect(localStorage.getItem(PROGRESS_KEY)).toBeNull();
    });

    it('can replay tutorial from Settings dialog', () => {
      new App(root);
      expect(root.dataset.screen).toBe('map');
      root.querySelector<HTMLButtonElement>('.map .settings-btn')!.click();
      expect(root.querySelector('.settings-dialog')).not.toBeNull();
      root.querySelector<HTMLButtonElement>('.settings-tutorial')!.click();
      flushFrames(1000);
      expect(root.querySelector('.settings-dialog')).toBeNull();
      expect(root.dataset.screen).toBe('game');
      expect(root.dataset.level).toBe('t1');
      expect(root.dataset.tutorial).toBe('t1-tap-first');
    });
  });

  describe('special level: rockets-only UI', () => {
    function pointer(target: HTMLElement, type: string, x: number, y: number, pointerId = 1): void {
      const e = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true });
      Object.defineProperty(e, 'pointerId', { value: pointerId });
      target.dispatchEvent(e);
    }

    it('lies on the map of world 4 only, is hidden before Level 80 and unlocks after Level 80 skipping the shop', () => {
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: 500, items: { rocket: 3, turbo: 1, joker: 2 } }));
      clearedUpTo(79);
      new App(root);
      expect(mapPlace(root, 80)).not.toBeNull();
      expect(mapPlace(root, 201, 4)).toBeNull();
      for (const w of [1, 2, 3]) expect(mapPlace(root, 201, w)).toBeNull();
      expect(mapPlace(root, 202, 3)).not.toBeNull();

      // Unlock by clearing Level 80: clicking skips shop even with 500 coins and applies World 4 theme.
      clearedUpTo(80);
      const root2 = document.createElement('div');
      document.body.replaceChildren(root2);
      new App(root2);
      expect(mapCard(root2, 201, 4).textContent).toContain('∞ Raketen');
      playFromMap(root2, 201, 4);
      flushFrames(1000);
      expect(root2.dataset.screen).toBe('game');
      expect(root2.dataset.level).toBe('201');
      expect(root2.dataset.mode).toBe('rockets-only');
      expect(root2.dataset.world).toBe('4');
    });

    it('__pickableCubeScreen projects real grid coordinates of surface cubes', () => {
      const app = new App(root, { special: 'rockets-only' }) as unknown as {
        state: { level: { size: { x: number; y: number; z: number }; voxels: Array<{ x: number; y: number; z: number }> } };
      };
      flushFrames(1000);
      const { size, voxels } = app.state.level;
      pickResult = { ...voxels[0]! };
      projectedCells.length = 0;
      const hit = (window as unknown as { __pickableCubeScreen: () => { x: number; y: number } | null }).__pickableCubeScreen();
      expect(hit).toEqual({ x: 100, y: 100 });
      expect(projectedCells.length).toBeGreaterThan(0);
      const occupied = new Set(voxels.map((v) => `${v.x},${v.y},${v.z}`));
      for (const c of projectedCells) {
        expect(c.x).toBeLessThan(size.x);
        expect(c.y).toBeLessThan(size.y);
        expect(c.z).toBeLessThan(size.z);
        expect(occupied.has(`${c.x},${c.y},${c.z}`)).toBe(true);
      }
    });

    it('hides board/turbo/joker, shows ∞ on rocket, launches without touching wallet.v1.items, and restores normal UI afterwards', () => {
      localStorage.setItem('color-cannons.unlock-all.v1', '1');
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: 120, items: { rocket: 4, turbo: 2, joker: 1 } }));
      const app = new App(root, { special: 'rockets-only' }) as unknown as { state: NonNullable<unknown> };
      flushFrames(1000);

      expect(root.dataset.mode).toBe('rockets-only');
      expect(root.querySelector<HTMLElement>('.board')!.hidden).toBe(true);
      expect(root.querySelector<HTMLElement>('.item-slot[data-item="turbo"]')!.hidden).toBe(true);
      expect(root.querySelector<HTMLElement>('.item-slot[data-item="joker"]')!.hidden).toBe(true);
      const rocketSlot = root.querySelector<HTMLElement>('.item-slot[data-item="rocket"]')!;
      expect(rocketSlot.hidden).toBe(false);
      expect(rocketSlot.classList.contains('empty')).toBe(false);
      expect(rocketSlot.querySelector('.item-count')?.textContent).toBe('∞');

      // Drag rocket onto a cube -> fires rocket, wallet.v1.items stays identical.
      const state = app.state as { level: { voxels: Array<{ x: number; y: number; z: number }> } };
      pickResult = { x: state.level.voxels[0]!.x, y: state.level.voxels[0]!.y, z: state.level.voxels[0]!.z };
      pointer(rocketSlot, 'pointerdown', 30, 140, 1);
      pointer(rocketSlot, 'pointermove', 200, 300, 1);
      pointer(rocketSlot, 'pointerup', 200, 300, 1);
      flushFrames(1050);

      expect(root.dataset.rocketsUsed).toBe('1');
      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!)).toEqual({
        coins: 120,
        items: { rocket: 4, turbo: 2, joker: 1 },
      });

      // Returning to list and starting a volcano level restores board, turbo, and wallet rocket count (4); the joker belongs to world 2.
      root.querySelector<HTMLButtonElement>('.game .hud-back')!.click();
      expect(root.dataset.screen).toBe('map');
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: 0, items: { rocket: 4, turbo: 2, joker: 1 } }));
      playFromMap(root, 77);
      flushFrames(1100);
      expect(root.dataset.screen).toBe('game');
      expect(root.dataset.mode).toBe('normal');
      expect(root.querySelector<HTMLElement>('.board')!.hidden).toBe(false);
      expect(root.querySelector<HTMLElement>('.item-slot[data-item="turbo"]')!.hidden).toBe(false);
      expect(root.querySelector<HTMLElement>('.item-slot[data-item="joker"]')!.hidden).toBe(true);
      expect(rocketSlot.querySelector('.item-count')?.textContent).toBe('4');
    });

    it('records stars in progress.v1 under id 201 and awards coins on win while keeping wallet items untouched', () => {
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: 100, items: { rocket: 3, turbo: 0, joker: 0 } }));
      localStorage.setItem(PROGRESS_KEY, JSON.stringify({ stars: { 80: 3 } }));
      const app = new App(root, { special: 'rockets-only' }) as unknown as {
        state: {
          grid: {
            count: number;
            size: { x: number; y: number; z: number };
            has(x: number, y: number, z: number): boolean;
            remove(x: number, y: number, z: number): void;
          };
          stars: number;
          rocketsUsed: number;
        };
      };
      flushFrames(1000);

      // Clear all cubes in state and step once to trigger win.
      const { x: sx, y: sy, z: sz } = app.state.grid.size;
      for (let y = 0; y < sy; y++)
        for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) if (app.state.grid.has(x, y, z)) app.state.grid.remove(x, y, z);
      app.state.rocketsUsed = 18;
      app.state.stars = 3;
      flushFrames(1050);

      expect(root.dataset.status).toBe('won');
      const specialProgress = JSON.parse(localStorage.getItem(PROGRESS_KEY)!);
      expect(specialProgress.stars).toEqual({ 80: 3, 201: 3 });
      expect(specialProgress.bestTimeMs[201]).toBeGreaterThan(0);
      // First clear of rewardTier 5: 5 * (20 + 5*5) = 225 coins -> 100 + 225 = 325, items untouched.
      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!)).toEqual({
        coins: 325,
        items: { rocket: 3, turbo: 0, joker: 0 },
      });
      const winCard = root.querySelector('.win-card')!;
      expect(winCard.querySelector('.win-rockets')?.textContent).toBe('18 Raketen');
      expect(winCard.querySelector('.win-buttons')?.textContent).toContain('Nochmal');
      expect(winCard.querySelector('.win-buttons')?.textContent).not.toContain('Weiter');
    });

    it('renders spores-only win count with .win-spores (not .win-rockets) and exposes pollen infection tint in World 1', () => {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify({ stars: { 5: 3 }, bestTimeMs: {} }));
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: 100, items: { rocket: 1, turbo: 0, joker: 0, decay: 2 } }));
      const app = new App(root) as unknown as {
        state: {
          grid: {
            size: { x: number; y: number; z: number };
            has: (x: number, y: number, z: number) => boolean;
            remove: (x: number, y: number, z: number) => void;
          };
          sporesUsed: number;
          stars: number;
        };
      };
      playFromMap(root, 204, 1);
      expect(root.dataset.mode).toBe('spores-only');
      expect(root.dataset.infectionTint).toBe('#ffd84a');
      flushFrames(1000);

      const { x: sx, y: sy, z: sz } = app.state.grid.size;
      for (let z = 0; z < sz; z++)
        for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++) if (app.state.grid.has(x, y, z)) app.state.grid.remove(x, y, z);
      app.state.sporesUsed = 19;
      app.state.stars = 3;
      flushFrames(1050);

      expect(root.dataset.status).toBe('won');
      const winCard = root.querySelector('.win-card')!;
      expect(winCard.querySelector('.win-spores')?.textContent).toBe('19 Sporen');
      expect(winCard.querySelector('.win-rockets')).toBeNull();
    });

    it('shows net-catch on the map of world 5 (hidden < L105, open >= L105), hides board, shows infinite net, skips shop, saves stars under 205, leaves wallet items untouched', () => {
      clearedUpTo(104);
      new App(root);
      expect(mapPlace(root, 205, 5)).toBeNull();

      const root2 = document.createElement('div');
      document.body.append(root2);
      clearedUpTo(105);
      localStorage.setItem(
        WALLET_KEY,
        JSON.stringify({ coins: 500, items: { rocket: 1, turbo: 1, joker: 1, recolor: 1, net: 2, quake: 1 } }),
      );
      const app = new App(root2) as unknown as {
        state: {
          grid: {
            size: { x: number; y: number; z: number };
            has: (x: number, y: number, z: number) => boolean;
            remove: (x: number, y: number, z: number) => void;
          };
          netsUsed: number;
          stars: number;
        };
      };
      playFromMap(root2, 205, 5);
      expect(root2.dataset.screen).toBe('game');
      expect(root2.dataset.level).toBe('205');
      expect(root2.dataset.world).toBe('5');
      expect(root2.dataset.mode).toBe('nets-only');
      expect(root2.querySelector<HTMLElement>('.board')!.hidden).toBe(true);
      flushFrames(1000);
      const netSlot = root2.querySelector<HTMLElement>('.item-slot[data-item="net"]')!;
      expect(netSlot.hidden).toBe(false);
      expect(netSlot.querySelector('.item-count')?.textContent).toBe('∞');
      expect(root2.querySelector<HTMLElement>('.item-slot[data-item="rocket"]')!.hidden).toBe(true);
      expect(root2.querySelector<HTMLElement>('.item-slot[data-item="turbo"]')!.hidden).toBe(true);

      const { x: sx, y: sy, z: sz } = app.state.grid.size;
      for (let z = 0; z < sz; z++)
        for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++) if (app.state.grid.has(x, y, z)) app.state.grid.remove(x, y, z);
      app.state.netsUsed = 28;
      app.state.stars = 3;
      flushFrames(1050);

      expect(root2.dataset.status).toBe('won');
      const winCard = root2.querySelector('.win-card')!;
      expect(winCard.querySelector('.win-nets')?.textContent).toBe('28 Netze');
      const savedProgress = JSON.parse(localStorage.getItem(PROGRESS_KEY) ?? '{}');
      expect(savedProgress.stars?.[205]).toBe(3);
      const savedWallet = JSON.parse(localStorage.getItem(WALLET_KEY) ?? '{}');
      expect(savedWallet.items?.net).toBe(2);
      root2.remove();
    });
  });

  describe('world map', () => {
    const ids = () => [...root.querySelectorAll<HTMLElement>('.map-place')].map((b) => Number(b.dataset.level));
    const map = () => root.querySelector<HTMLElement>('.map')!;
    /** Finishes the running level `levelId` and returns to the map. */
    const winLevel = (levelId: number) => {
      root.replaceChildren();
      rafQueue = [];
      new App(root, { level: levelId, autoplay: { allowDiscard: false }, speed: 16 });
      let t = 1000;
      for (let i = 0; i < 4000 && root.dataset.status !== 'won'; i++) {
        t += 50;
        flushFrames(t);
      }
      expect(root.dataset.status).toBe('won');
      continueToMap(root);
      return t;
    };

    it('a new player sees only level 1 and cannot enter world 2', () => {
      new App(root);
      expect(ids()).toEqual([1]);
      expect(map().dataset.form).toBe('1');
      const next = root.querySelector<HTMLButtonElement>('.map-arrow-next')!;
      expect(next.disabled).toBe(true);
      next.click();
      expect(map().dataset.world).toBe('1');
    });

    it('opens at the next level to play, in its world, with everything before it discovered', () => {
      clearedUpTo(30);
      new App(root);
      expect(map().dataset.world).toBe('2');
      expect(ids()).toEqual([26, 27, 28, 29, 30, 31, 203]);
      const current = root.querySelector<HTMLElement>('.map-place.current')!;
      expect(current.dataset.level).toBe('31');
      expect(current.getAttribute('aria-current')).toBe('true');
      expect(map().dataset.form).toBe('31');
      expect(root.querySelector<HTMLElement>('.map-card')!.dataset.level).toBe('31');
    });

    it('a tap on the map skips the reveal: the new place shows at once instead of popping up later', () => {
      winLevel(1);
      expect(mapPlace(root, 2)!.classList.contains('just-found')).toBe(true);
      root.querySelector('.map-scroll')!.dispatchEvent(new Event('pointerdown'));
      expect(map().dataset.reveal).toBeUndefined();
      expect(mapPlace(root, 2)!.classList.contains('just-found')).toBe(false);
    });

    it('leaving the map during a reveal ends it: the map opens at rest afterwards', () => {
      winLevel(1);
      expect(map().dataset.reveal).toBe('place');
      root.querySelector<HTMLButtonElement>('.map-play')!.click();
      expect(root.dataset.screen).toBe('game');
      root.querySelector<HTMLButtonElement>('.hud-back')!.click();
      expect(root.dataset.screen).toBe('map');
      expect(map().dataset.reveal).toBeUndefined();
      expect(map().dataset.form).toBe('2');
    });

    it('the current level starts on the first tap, an old one shows its card first and starts from there', () => {
      clearedUpTo(3);
      new App(root);
      mapPlace(root, 2)!.click();
      expect(root.dataset.screen).toBe('map');
      expect(root.querySelector('.map-card .level-stars')?.textContent).toBe('★★★');
      expect(root.querySelector('.map-play')?.textContent).toBe('Nochmal');
      root.querySelector<HTMLButtonElement>('.map-play')!.click();
      expect(root.dataset.level).toBe('2');

      root.replaceChildren();
      new App(root);
      mapPlace(root, 4)!.click();
      expect(root.dataset.screen).toBe('game');
      expect(root.dataset.level).toBe('4');
    });

    it('a first clear reveals the next place: old shape first, then the next one', () => {
      const t = winLevel(1);
      expect(ids()).toEqual([1, 2]);
      expect(map().dataset.reveal).toBe('place');
      expect(map().dataset.form).toBe('1');
      expect(root.querySelector('.map-place[data-level="1"]')!.classList.contains('just-cleared')).toBe(true);
      expect(root.querySelector('.map-place[data-level="2"]')!.classList.contains('just-found')).toBe(true);
      for (let i = 1; i <= 60; i++) flushFrames(t + i * 50);
      expect(map().dataset.reveal).toBeUndefined();
      expect(map().dataset.form).toBe('2');
    });

    it('touching the map ends the reveal at once', () => {
      winLevel(1);
      root.querySelector('.map-scroll')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      expect(map().dataset.reveal).toBeUndefined();
      expect(map().dataset.form).toBe('2');
    });

    it('clearing the last level of a world leads on to the next world', () => {
      clearedUpTo(24);
      const t = winLevel(25);
      expect(map().dataset.world).toBe('1');
      expect(map().dataset.reveal).toBe('leave-world');
      for (let i = 1; i <= 30; i++) flushFrames(t + i * 50);
      expect(map().dataset.world).toBe('2');
      expect(map().dataset.reveal).toBe('arrive-world');
      for (let i = 31; i <= 80; i++) flushFrames(t + i * 50);
      expect(map().dataset.reveal).toBeUndefined();
      expect(ids()).toEqual([26]);
    });

    it('replaying an old level returns to its place without a reveal', () => {
      clearedUpTo(30);
      winLevel(1);
      expect(map().dataset.reveal).toBeUndefined();
      expect(map().dataset.world).toBe('1');
      expect(root.querySelector<HTMLElement>('.map-card')!.dataset.level).toBe('1');
    });

    it('tapping the version line in the settings 11 times unlocks every level', () => {
      new App(root);
      root.querySelector<HTMLButtonElement>('.map .settings-btn')!.click();
      const version = root.querySelector<HTMLElement>('.settings-version')!;
      for (let i = 0; i < 10; i++) version.click();
      expect(ids()).toEqual([1]);
      version.click();
      expect(root.querySelector('.settings-dialog')).toBeNull();
      expect(ids()).toHaveLength(26);
      expect(mapPlace(root, LEVEL_COUNT)).not.toBeNull();
      expect(localStorage.getItem('color-cannons.unlock-all.v1')).toBe('1');
    });
  });

  describe('level time and best time (Issue #36 E1)', () => {
    function playAutoplayUntilWon(startAt = 1000): number {
      let t = startAt;
      for (let i = 0; i < 4000 && root.dataset.status !== 'won'; i++) {
        t += 16;
        flushFrames(t);
      }
      expect(root.dataset.status).toBe('won');
      return t;
    }

    function playManuallyUntilWon(startAt = 1000): number {
      let t = startAt;
      flushFrames(t);
      for (let i = 0; i < 4000 && root.dataset.status !== 'won'; i++) {
        if (i % 5 === 0) {
          const cells = root.querySelectorAll<HTMLElement>('.row-front .cell');
          const cell = cells[Math.floor(i / 5) % cells.length];
          if (cell?.querySelector('.cannon')) tapElement(cell);
        }
        t += 16;
        flushFrames(t);
      }
      expect(root.dataset.status).toBe('won');
      return t;
    }

    it('shows time in win overlay, records bestTimeMs, displays it in level list, and persists across reload', () => {
      new App(root, { level: 1, speed: 8 });
      playManuallyUntilWon();

      const winTime = root.querySelector<HTMLElement>('.win-time')!;
      expect(winTime).not.toBeNull();
      const recordedMs = Number(winTime.dataset.timeMs);
      expect(recordedMs).toBeGreaterThan(0);
      expect(winTime.dataset.newBest).toBe('false');
      expect(winTime.textContent).toMatch(/^Zeit: \d+:\d{2}$/);
      expect(winTime.querySelector('.win-time-badge')).toBeNull();

      const saved = JSON.parse(localStorage.getItem(PROGRESS_KEY)!);
      expect(saved.bestTimeMs[1]).toBe(recordedMs);

      // Back on the map -> best time shown on the card of level 1.
      continueToMap(root);
      const level1Time = mapCard(root, 1).querySelector<HTMLElement>('.level-time')!;
      expect(level1Time).not.toBeNull();
      expect(level1Time.dataset.bestTimeMs).toBe(String(recordedMs));
      expect(level1Time.textContent).toMatch(/^\d+:\d{2}$/);

      // Reload -> best time still rendered.
      root.replaceChildren();
      rafQueue = [];
      new App(root);
      expect(mapCard(root, 1).querySelector<HTMLElement>('.level-time')?.dataset.bestTimeMs).toBe(String(recordedMs));
    });

    it('loads legacy progress.v1 without bestTimeMs and renders list cleanly without a time label', () => {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify({ stars: { 1: 3, 2: 2 } }));
      new App(root);
      expect(root.querySelector('.map-place[data-level="1"] .map-place-stars')?.textContent).toBe('★★★');
      expect(mapCard(root, 1).querySelector('.level-time')).toBeNull();
      expect(mapPlace(root, 3)).not.toBeNull();
    });

    it('highlights a faster repeat clear as Neue Bestzeit! and keeps faster best time on a slower clear', () => {
      // Seed a slow previous best time (10:00) -> manual clear is faster -> Neue Bestzeit!
      localStorage.setItem(PROGRESS_KEY, JSON.stringify({ stars: { 1: 3 }, bestTimeMs: { 1: 600000 } }));
      new App(root, { level: 1, speed: 8 });
      playManuallyUntilWon();

      const fasterEl = root.querySelector<HTMLElement>('.win-time')!;
      expect(fasterEl.classList.contains('new-best')).toBe(true);
      expect(fasterEl.dataset.newBest).toBe('true');
      expect(fasterEl.querySelector('.win-time-badge')?.textContent).toBe('Neue Bestzeit!');
      const newBestMs = Number(fasterEl.dataset.bestMs);
      expect(newBestMs).toBeLessThan(600000);
      expect(JSON.parse(localStorage.getItem(PROGRESS_KEY)!).bestTimeMs[1]).toBe(newBestMs);

      // Seed an unbeatable fast best time (0:01) -> manual clear is slower -> keeps 0:01 and shows Bestzeit.
      localStorage.setItem(PROGRESS_KEY, JSON.stringify({ stars: { 1: 3 }, bestTimeMs: { 1: 1000 } }));
      root.replaceChildren();
      rafQueue = [];
      new App(root, { level: 1, speed: 8 });
      playManuallyUntilWon(5000);

      const slowerEl = root.querySelector<HTMLElement>('.win-time')!;
      expect(slowerEl.classList.contains('new-best')).toBe(false);
      expect(slowerEl.dataset.newBest).toBe('false');
      expect(slowerEl.querySelector('.win-time-badge')).toBeNull();
      expect(slowerEl.querySelector('.win-time-best')?.textContent).toBe('Bestzeit: 0:01');
      expect(JSON.parse(localStorage.getItem(PROGRESS_KEY)!).bestTimeMs[1]).toBe(1000);
    });

    it('does not show Neue Bestzeit! when improvement stays in the same displayed second (0:18 -> 0:18)', () => {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify({ stars: { 1: 3 }, bestTimeMs: { 1: 18500 } }));
      const app = new App(root, { level: 1 }) as unknown as {
        state: {
          grid: {
            size: { x: number; y: number; z: number };
            has(x: number, y: number, z: number): boolean;
            remove(x: number, y: number, z: number): void;
          };
          tick: number;
          stars: number;
        };
      };
      flushFrames(1000);
      const { x: sx, y: sy, z: sz } = app.state.grid.size;
      for (let y = 0; y < sy; y++)
        for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++) if (app.state.grid.has(x, y, z)) app.state.grid.remove(x, y, z);
      // 18.1 s at 60 Hz -> 1086 ticks (flushFrames(1050) advances 3 ticks to 1088 = 18133 ms, still 0:18).
      app.state.tick = 1085;
      app.state.stars = 3;
      flushFrames(1050);

      expect(root.dataset.status).toBe('won');
      const winTime = root.querySelector<HTMLElement>('.win-time')!;
      expect(winTime.dataset.newBest).toBe('false');
      expect(winTime.classList.contains('new-best')).toBe(false);
      expect(winTime.querySelector('.win-time-badge')).toBeNull();
      expect(winTime.querySelector('.win-time-text')?.textContent).toBe('Zeit: 0:18');
      expect(winTime.querySelector('.win-time-best')?.textContent).toBe('Bestzeit: 0:18');
      const savedMs = JSON.parse(localStorage.getItem(PROGRESS_KEY)!).bestTimeMs[1];
      expect(savedMs).toBeGreaterThanOrEqual(18000);
      expect(savedMs).toBeLessThan(18500);
    });

    it('does not persist bestTimeMs for autoplay/bot wins', () => {
      new App(root, { level: 1, autoplay: { allowDiscard: false }, speed: 8 });
      playAutoplayUntilWon();

      const winTime = root.querySelector<HTMLElement>('.win-time')!;
      expect(winTime.querySelector('.win-time-text')?.textContent).toMatch(/^Zeit: \d+:\d{2}$/);
      expect(winTime.dataset.newBest).toBe('false');
      expect(JSON.parse(localStorage.getItem(PROGRESS_KEY)!).bestTimeMs).toEqual({});
    });
  });

  describe('frame loop backlog scaling', () => {
    it('preserves remaining accumulator after a stall frame at high speed (speed=16)', () => {
      new App(root, { level: 1, speed: 16 });
      flushFrames(1000);
      expect(Number(root.dataset.tick)).toBe(0);

      // 200 ms frame at speed=16 adds 3.2 s = 192 ticks; loop caps at 8*16 = 128 ticks and keeps 64 ticks in acc.
      flushFrames(1200);
      expect(Number(root.dataset.tick)).toBe(128);

      // Next 16 ms frame adds 0.256 s (~15.36 ticks) on top of the 64-tick remainder -> ~207 ticks total (not 143).
      flushFrames(1216);
      expect(Number(root.dataset.tick)).toBeGreaterThanOrEqual(205);
    });

    it('keeps sub-tick accumulator intact at very slow speed (speed=0.05)', () => {
      new App(root, { level: 1, speed: 0.05 });
      flushFrames(1000);
      // 200 ms * 0.05 = 0.01 s (0.6 ticks) -> must not be dropped by backlog cap.
      flushFrames(1200);
      expect(Number(root.dataset.tick)).toBe(0);
      // Another 200 ms * 0.05 = 0.01 s -> total 1.2 ticks -> advances 1 tick.
      flushFrames(1400);
      expect(Number(root.dataset.tick)).toBe(1);
    });

    it('does not shrink maxSteps below MAX_STEPS_PER_FRAME in slow motion (speed=0.5)', () => {
      new App(root, { level: 1, speed: 0.5 });
      flushFrames(1000);
      // 200 ms * 0.5 = 0.1 s = 6 ticks. Without Math.max(1, speed), maxSteps was 8*0.5 = 4 ticks.
      flushFrames(1200);
      expect(Number(root.dataset.tick)).toBe(6);
    });
  });

  describe('proof render-skip hook (__setSkipRender)', () => {
    it('advances simulation while skipping WebGL draw and adaptPixelRatio, while __redraw still draws', () => {
      new App(root, { level: 1 });
      flushFrames(1000);
      viewCalls.length = 0;

      const w = window as unknown as { __setSkipRender?: (skip: boolean) => void; __redraw?: () => void };
      w.__setSkipRender?.(true);
      flushFrames(1100);
      expect(Number(root.dataset.tick)).toBe(6);
      expect(viewCalls).toEqual(['render skip']);

      viewCalls.length = 0;
      w.__redraw?.();
      expect(viewCalls).toEqual(['resize', 'render dt=0']);

      viewCalls.length = 0;
      w.__setSkipRender?.(false);
      flushFrames(1200);
      expect(Number(root.dataset.tick)).toBe(12);
      expect(viewCalls).toEqual(['adaptPixelRatio', 'render']);
    });
  });

  describe('proof start without draws (__skipRenderAtStart) and fixed view angle', () => {
    const w = window as unknown as {
      __skipRenderAtStart?: boolean;
      __redraw?: () => void;
      __setShapeAngle?: (angle: number) => void;
    };
    afterEach(() => {
      delete w.__skipRenderAtStart;
      vi.unstubAllGlobals();
    });

    it('neither the frame loop nor a layout change draws until __redraw', () => {
      const observers: Array<() => void> = [];
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(cb: () => void) {
            observers.push(cb);
          }
          observe() {}
          disconnect() {}
        },
      );
      w.__skipRenderAtStart = true;
      viewCalls.length = 0;
      new App(root, { level: 1 });
      flushFrames(1000);
      for (const cb of observers) cb();
      expect(viewCalls).toContain('render skip');
      expect(viewCalls.filter((c) => c.startsWith('render') && c !== 'render skip')).toEqual([]);

      viewCalls.length = 0;
      w.__redraw?.();
      expect(viewCalls).toEqual(['resize', 'render dt=0']);
    });

    it('__setShapeAngle turns the shape and holds it there', () => {
      const app = new App(root, { level: 1 }) as unknown as { state: { angle: number } };
      flushFrames(1000);
      w.__setShapeAngle?.(2);
      expect(app.state.angle).toBeCloseTo(2);
      flushFrames(1100);
      expect(Number(root.dataset.tick)).toBeGreaterThan(0);
      expect(app.state.angle).toBeCloseTo(2);
    });
  });

  describe('endspurt UI and turbo visuals', () => {
    it('shows Endspurt banner and board turbo-fire optics without consuming turbo item, then hides on win', () => {
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: 0, items: { decay: 1 } }));
      new App(root, { level: 1, autoplay: { allowDiscard: false }, speed: 8 });
      flushFrames(1000);

      const banner = root.querySelector<HTMLElement>('.endspurt-banner')!;
      const board = root.querySelector<HTMLElement>('.board')!;
      expect(banner.hidden).toBe(true);
      expect(board.classList.contains('turbo-fire')).toBe(false);
      expect(root.dataset.endspurt).toBe('0');

      let now = 1000;
      let sawEndspurt = false;
      for (let i = 0; i < 600 && root.dataset.status === 'playing'; i++) {
        now += 50;
        flushFrames(now);
        if (root.dataset.endspurt === '1' && root.dataset.status === 'playing') {
          sawEndspurt = true;
          expect(banner.hidden).toBe(false);
          expect(banner.textContent).toContain('Endspurt!');
          expect(board.classList.contains('turbo-fire')).toBe(true);
          expect(root.dataset.turbo).toBe('0');
          expect(root.dataset.items).toBe(itemsText({ decay: 1 }));
          break;
        }
      }
      expect(sawEndspurt).toBe(true);

      // Finish the level: banner and turbo-fire turn off on win; item wallet stays at 1.
      for (let i = 0; i < 600 && root.dataset.status === 'playing'; i++) {
        now += 50;
        flushFrames(now);
      }
      expect(root.dataset.status).toBe('won');
      expect(banner.hidden).toBe(true);
      expect(board.classList.contains('turbo-fire')).toBe(false);
      expect(JSON.parse(localStorage.getItem(WALLET_KEY)!)).toEqual({ coins: 125, items: { decay: 1 } });
    });

    it('applies the same board turbo-fire optics when the Turbo item is activated', () => {
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: 0, items: { turbo: 1 } }));
      new App(root, { level: 77 });
      flushFrames(1000);

      const board = root.querySelector<HTMLElement>('.board')!;
      const banner = root.querySelector<HTMLElement>('.endspurt-banner')!;
      expect(board.classList.contains('turbo-fire')).toBe(false);

      root.querySelector<HTMLElement>('.item-slot[data-item="turbo"]')!.click();
      flushFrames(1050);

      expect(Number(root.dataset.turbo)).toBeGreaterThan(0);
      expect(board.classList.contains('turbo-fire')).toBe(true);
      expect(banner.hidden).toBe(true);
    });

    it('never activates Endspurt during a PvP match', () => {
      const app = new App(root, { autoplay: { allowDiscard: false }, speed: 8 }) as unknown as {
        startPvpMatch(snap: unknown): void;
      };
      app.startPvpMatch({
        selectedLevelId: 1,
        matchSeed: 7,
        phase: 'playing',
        opponentCleared: 0,
        opponentTotal: 100,
        countdownRemainingMs: 0,
      });
      flushFrames(1000);

      const banner = root.querySelector<HTMLElement>('.endspurt-banner')!;
      const board = root.querySelector<HTMLElement>('.board')!;
      let now = 1000;
      for (let i = 0; i < 1200 && root.dataset.status === 'playing'; i++) {
        now += 50;
        flushFrames(now);
        expect(root.dataset.endspurt).toBe('0');
        expect(banner.hidden).toBe(true);
        expect(board.classList.contains('turbo-fire')).toBe(false);
      }
      expect(root.dataset.status).toBe('won');
    });
  });

  describe('shop purchase feedback (Issue #61)', () => {
    it('animates card, +1 badge, coin countdown, sound and vibration on buy, then cleans up', () => {
      vi.useFakeTimers();
      try {
        localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: BALANCE.items.prices.decay + 90, items: {} }));
        new App(root);
        const playSpy = vi.spyOn(lastAudio!, 'play');
        nativeVibrate.mockClear();

        playFromMap(root, 1);
        expect(root.dataset.screen).toBe('shop');

        const card = root.querySelector<HTMLElement>('.shop-item[data-item="decay"]')!;
        const owned = card.querySelector<HTMLElement>('.shop-item-owned')!;
        const buy = card.querySelector<HTMLButtonElement>('.shop-buy')!;
        const balance = root.querySelector<HTMLElement>('.shop .coin-balance')!;
        const amount = balance.querySelector<HTMLElement>('.coin-amount')!;

        const t0 = performance.now();
        buy.click();

        expect(playSpy).toHaveBeenCalledWith('purchase');
        expect(nativeVibrate).toHaveBeenCalledWith({ pattern: [25] });
        expect(card.classList.contains('is-purchased')).toBe(true);
        expect(owned.classList.contains('is-pop')).toBe(true);
        expect(balance.classList.contains('is-spending')).toBe(true);
        expect(card.querySelector('.shop-float-plus')?.textContent).toBe('+1');
        expect(balance.querySelector('.shop-coin-delta')?.textContent).toBe(`-${BALANCE.items.prices.decay}`);
        expect(balance.getAttribute('aria-label')).toBe('90 Münzen');

        // Mid-animation: coin amount is visibly counting down between the start balance and 90.
        flushFrames(t0 + 180);
        const midCoins = Number(amount.textContent);
        expect(midCoins).toBeGreaterThan(90);
        expect(midCoins).toBeLessThan(BALANCE.items.prices.decay + 90);

        // After animation completes: classes and floating badges removed, balance settled at 90.
        flushFrames(t0 + 400);
        vi.advanceTimersByTime(600);
        expect(amount.textContent).toBe('90');
        expect(card.classList.contains('is-purchased')).toBe(false);
        expect(owned.classList.contains('is-pop')).toBe(false);
        expect(balance.classList.contains('is-spending')).toBe(false);
        expect(card.querySelector('.shop-float-plus')).toBeNull();
        expect(balance.querySelector('.shop-coin-delta')).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('shakes card, plays blocked sound and vibrates on rejected buy, then cleans up', () => {
      vi.useFakeTimers();
      try {
        localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: BALANCE.items.prices.decay, items: {} }));
        new App(root);
        const playSpy = vi.spyOn(lastAudio!, 'play');
        nativeVibrate.mockClear();

        playFromMap(root, 1);
        const card = root.querySelector<HTMLElement>('.shop-item[data-item="recolor"]')!;
        const buy = card.querySelector<HTMLButtonElement>('.shop-buy')!;
        expect(buy.classList.contains('cant-afford')).toBe(true);

        buy.click();
        expect(playSpy).toHaveBeenCalledWith('blocked');
        expect(nativeVibrate).toHaveBeenCalledWith({ pattern: [15] });
        expect(card.classList.contains('is-rejected')).toBe(true);
        expect(buy.classList.contains('is-rejected')).toBe(true);
        expect(card.classList.contains('is-purchased')).toBe(false);
        expect(card.querySelector('.shop-float-plus')).toBeNull();

        vi.advanceTimersByTime(500);
        expect(card.classList.contains('is-rejected')).toBe(false);
        expect(buy.classList.contains('is-rejected')).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('respects sound and vibration settings on shop purchase', () => {
      localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: BALANCE.items.prices.decay + 90, items: {} }));
      localStorage.setItem('color-cannons.settings.v1', JSON.stringify({ sound: false, vibration: false }));
      new App(root);
      expect(lastAudio!.muted).toBe(true);
      nativeVibrate.mockClear();

      playFromMap(root, 1);
      root.querySelector<HTMLButtonElement>('.shop-buy[data-item="decay"]')!.click();
      expect(nativeVibrate).not.toHaveBeenCalled();
      expect(lastAudio!.muted).toBe(true);
    });

    it('skips floating badges and coin countdown under prefers-reduced-motion while keeping class flash', () => {
      vi.useFakeTimers();
      const origMatchMedia = window.matchMedia;
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)',
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      })) as unknown as typeof window.matchMedia;
      try {
        localStorage.setItem(WALLET_KEY, JSON.stringify({ coins: BALANCE.items.prices.decay + 90, items: {} }));
        new App(root);
        playFromMap(root, 1);
        const card = root.querySelector<HTMLElement>('.shop-item[data-item="decay"]')!;
        const amount = root.querySelector<HTMLElement>('.shop .coin-balance .coin-amount')!;

        card.querySelector<HTMLButtonElement>('.shop-buy')!.click();
        expect(card.classList.contains('is-purchased')).toBe(true);
        expect(card.querySelector('.shop-float-plus')).toBeNull();
        expect(root.querySelector('.shop-coin-delta')).toBeNull();
        expect(amount.textContent).toBe('90');

        vi.advanceTimersByTime(600);
        expect(card.classList.contains('is-purchased')).toBe(false);
      } finally {
        window.matchMedia = origMatchMedia;
        vi.useRealTimers();
      }
    });
  });

  describe('level labels UI', () => {
    it('renders exactly one level label with icon and text on the card of every level and special level', () => {
      clearedUpTo(LEVEL_COUNT);
      new App(root);
      const labelOf = (levelId: number, worldId?: number) => {
        const badges = mapCard(root, levelId, worldId).querySelectorAll<HTMLElement>('.level-label');
        expect(badges.length, `level ${levelId}`).toBe(1);
        expect(badges[0]!.querySelector('.level-label-icon svg')).not.toBeNull();
        return { id: badges[0]!.dataset.levelLabel, text: badges[0]!.querySelector('.level-label-text')?.textContent };
      };
      // From the last one back: it is the current level, and tapping that starts it once another place is selected.
      for (const spec of [...LEVEL_SPECS].reverse()) expect(['Fun', 'Bonus', 'Rätsel']).toContain(labelOf(spec.id).text);
      expect(labelOf(1).id).toBe('fun');
      expect(labelOf(4).id).toBe('puzzle');
      expect(labelOf(15).id).toBe('bonus');
      for (const spec of SPECIAL_LEVEL_SPECS) expect(labelOf(spec.id, spec.worldId)).toEqual({ id: 'special', text: 'Spezial' });
    });

    it('shows the matching label in the game HUD for Fun, Rätsel, Bonus, Spezial and hides it in Tutorial', () => {
      const cases: Array<{ opts: ConstructorParameters<typeof App>[1]; expectedId: string; expectedText: string }> = [
        { opts: { level: 1 }, expectedId: 'fun', expectedText: 'Fun' },
        { opts: { level: 4 }, expectedId: 'puzzle', expectedText: 'Rätsel' },
        { opts: { level: 15 }, expectedId: 'bonus', expectedText: 'Bonus' },
        { opts: { special: 'rockets-only' }, expectedId: 'special', expectedText: 'Spezial' },
      ];
      for (const c of cases) {
        root.innerHTML = '';
        new App(root, c.opts);
        const hud = root.querySelector<HTMLElement>('.hud')!;
        const hudBadge = root.querySelector<HTMLElement>('.hud .hud-label')!;
        expect(hud.classList.contains('hud-special')).toBe(c.expectedId === 'special');
        expect(hudBadge.hidden).toBe(false);
        expect(hudBadge.dataset.levelLabel).toBe(c.expectedId);
        expect(hudBadge.getAttribute('aria-label')).toBe(c.expectedText);
        expect(hudBadge.querySelector('.level-label-text')?.textContent).toBe(c.expectedText);
        expect(hudBadge.querySelector('.level-label-icon')?.getAttribute('aria-hidden')).toBe('true');
        expect(hudBadge.querySelector('.level-label-icon svg')).not.toBeNull();
      }

      root.innerHTML = '';
      localStorage.removeItem(TUTORIAL_KEY);
      new App(root);
      const tutBadge = root.querySelector<HTMLElement>('.hud .hud-label')!;
      expect(root.querySelector<HTMLElement>('.hud')!.classList.contains('hud-special')).toBe(false);
      expect(tutBadge.hidden).toBe(true);
      expect(tutBadge.getAttribute('aria-label')).toBeNull();
    });
  });

  describe('data-items attribute across item modes', () => {
    it('reports inf for the infinite item in rockets-only and nets-only, and numeric stock in normal mode', () => {
      new App(root, { special: 'rockets-only' });
      flushFrames(1000);
      expect(root.dataset.items).toContain('rocket:inf');
      expect(root.dataset.items).toContain('net:0');

      root.replaceChildren();
      rafQueue = [];
      new App(root, { special: 'net-catch' });
      flushFrames(2000);
      expect(root.dataset.items).toContain('net:inf');
      expect(root.dataset.items).toContain('rocket:0');

      root.replaceChildren();
      rafQueue = [];
      new App(root, { level: 1 });
      flushFrames(3000);
      expect(root.dataset.items).toContain('rocket:0');
      expect(root.dataset.items).toContain('net:0');
    });
  });

  describe('CSS compatibility (WebView minSdk 24)', () => {
    it('does not use :has() selector in src/style.css', () => {
      const css = readFileSync('src/style.css', 'utf8');
      expect(css.includes(':has(')).toBe(false);
    });

    it('toggles .hud-has-stars and .hud-has-keys classes on .hud and preserves key-chip aria-label', () => {
      new App(root, { level: 48 });
      flushFrames(1000);
      const hud = root.querySelector<HTMLElement>('.hud')!;
      expect(hud.classList.contains('hud-has-stars')).toBe(true);
      expect(hud.classList.contains('hud-has-keys')).toBe(true);
      const chips = [...root.querySelectorAll<HTMLElement>('.key-chip')];
      expect(chips.length).toBe(2);
      for (const chip of chips) {
        expect(chip.textContent?.trim()).toBe(`noch ${chip.dataset.keyLeft}`);
        expect(chip.getAttribute('aria-label')).toBe(`noch ${chip.dataset.keyLeft}`);
        expect(chip.querySelector('.key-prefix')?.textContent).toBe('noch ');
      }

      root.replaceChildren();
      rafQueue = [];
      new App(root, { level: 1 });
      flushFrames(2000);
      const hud1 = root.querySelector<HTMLElement>('.hud')!;
      expect(hud1.classList.contains('hud-has-stars')).toBe(true);
      expect(hud1.classList.contains('hud-has-keys')).toBe(false);

      root.replaceChildren();
      rafQueue = [];
      localStorage.removeItem(TUTORIAL_KEY);
      new App(root);
      flushFrames(3000);
      const hudTut = root.querySelector<HTMLElement>('.hud')!;
      expect(hudTut.classList.contains('hud-has-stars')).toBe(false);
      expect(hudTut.classList.contains('hud-has-keys')).toBe(false);
    });
  });
});
