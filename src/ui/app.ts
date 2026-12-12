import { createAudio, type GameAudio } from '../audio';
import { botAct, newBotMemory, type BotMemory, type BotOptions } from '../core/bot';
import { levelReward } from '../core/coins';
import {
  createGame,
  EXPLOSION_RADIUS,
  discard,
  LANES,
  SLOT_COUNT,
  step,
  tapFront,
  tapSlot,
  TICK_HZ,
  type Cannon,
  type GameEvent,
  type GameState,
  type QueueItem,
  type SlotItem,
  dragShape,
  releaseShape,
  laneArc,
  laneTiltDeg,
} from '../core/game';
import { colorHex } from '../core/palette';
import type { Level, Vec3 } from '../core/types';
import { getLevel, LEVEL_SPECS } from '../levels';
import { onBackButton, onLifecycle, setVibrationEnabled, vibrate } from '../platform';
import { HAPTICS } from './haptics';
import { laneGrid } from './lane-grid';
import {
  ADVANCE_ANIM_MS,
  BACK_ROW_SCALE,
  flipStartTransform,
  motionDurationMs,
  PLACE_ANIM_MS,
  type Box,
  type CellPose,
} from './card-motion';
import { GameView } from '../render/view';
import { type Gesture, classifyGesture, classifyRowGesture, dragRadians, LONG_PRESS_MS, TAP_SLOP_PX } from './gesture';
import { rocketSvg } from '../render/rocket-icon';
import { rocketDemoCells } from './rocket-demo';
import { isUnlocked, loadProgress, recordWin, setUnlockAll } from './progress';
import { loadSettings, saveSettings, type Settings } from './settings';
import { addCoins, loadWallet } from './wallet';
import { createTapCounter, stepTapCounter } from './tap-counter';
import { PerfOverlay } from './perf';

const DT = 1 / TICK_HZ;
const MAX_STEPS_PER_FRAME = 8;

export interface AppOptions {
  /** Start this level directly (1-based). */
  level?: number;
  /** Let the bot play. */
  autoplay?: BotOptions;
  /** Simulation speed factor. */
  speed?: number;
  /** Proof mode: all surface cubes in the colour of lane 1's first cannon hold rockets. */
  rocketDemo?: boolean;
  /** Show the frame-time overlay (`?perf=1`). */
  perf?: boolean;
}

/** Flight time of the rising rocket icon after a rocket cube was destroyed (game seconds). */
const FOUND_ICON_MS = 800;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function hexCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

function starText(n: number): string {
  return '★'.repeat(n) + '☆'.repeat(3 - n);
}

/** Place a slot or waiting cell in its lane column and apply the lane's pose. */
function styleLane(e: HTMLElement, lane: number, column: number): void {
  e.style.gridColumn = String(column);
  e.style.setProperty('--tilt', `${laneTiltDeg(lane)}deg`);
  const arc = laneArc(lane);
  e.style.setProperty('--lift', `${-arc.liftPx}px`);
  e.style.setProperty('--depth', String(arc.scale));
}

export class App {
  private readonly root: HTMLElement;
  private readonly canvas = el('canvas', 'stage');
  private readonly view: GameView;
  private readonly audio: GameAudio = createAudio();
  private readonly listScreen = el('section', 'screen list');
  private readonly gameScreen = el('section', 'screen game');
  private readonly hudName = el('div', 'hud-name');
  private readonly hudStars = el('div', 'hud-stars');
  private readonly hudLeft = el('div', 'hud-left');
  private readonly slotEls: HTMLElement[] = [];
  private readonly rowEls: [HTMLElement[], HTMLElement[]] = [[], []];
  private readonly winOverlay = el('div', 'overlay');
  /** Flying DOM effects (rising rocket icons) above the board, never takes input. */
  private readonly fxLayer = el('div', 'fx-layer');
  /** Event counters for the proof (root dataset). */
  private found = 0;
  private explosions = 0;
  private state: GameState | null = null;
  private acc = 0;
  private last = 0;
  private paused = false;
  private lifecyclePaused = false;
  private settings: Settings;
  private settingsOverlay: HTMLElement | null = null;
  private bot: { opts: BotOptions; mem: BotMemory } | null = null;
  private readonly speed: number;
  private slotOrigins: Vec3[] = [];
  private renderCache = new WeakMap<HTMLElement, string>();
  private itemLoc = new Map<number, { cell: HTMLElement; card: HTMLElement; pose: CellPose }>();
  private readonly cardAnims = new Map<HTMLElement, Animation>();
  private readonly activeAnims = new Set<Animation>();
  private boardReady = false;
  private winTimer = 0;
  private winAwarded = false;
  private allOpen = false;
  private perf: PerfOverlay | null = null;

  constructor(root: HTMLElement, private readonly opts: AppOptions = {}) {
    this.root = root;
    this.speed = opts.speed ?? 1;
    this.settings = loadSettings(localStorage);
    root.append(this.canvas, this.listScreen, this.gameScreen);
    this.view = new GameView(this.canvas);
    this.applySettings();
    this.buildGameScreen();
    this.showList();

    window.addEventListener('resize', () => this.resize());
    this.resize();
    // Audio may only start after a user gesture; unlock() is idempotent and retries failed creation.
    window.addEventListener('pointerdown', () => this.audio.unlock(), { capture: true });
    onLifecycle(
      () => {
        this.lifecyclePaused = true;
        this.syncPaused();
      },
      () => {
        this.lifecyclePaused = false;
        this.syncPaused();
      },
    );
    onBackButton(() => {
      if (this.closeSettings()) return true;
      if (this.root.dataset.screen === 'game') {
        this.showList();
        return true;
      }
      return false;
    });
    requestAnimationFrame((t) => this.frame(t));

    if (opts.level !== undefined) {
      const level = getLevel(opts.level);
      if (level) this.startLevel(level);
    }
  }

  private applySettings(): void {
    this.audio.muted = !this.settings.sound;
    setVibrationEnabled(this.settings.vibration);
    const showPerf = Boolean(this.opts.perf || this.settings.perf);
    if (showPerf && !this.perf) {
      this.perf = new PerfOverlay(this.root);
    } else if (!showPerf && this.perf) {
      this.perf.dispose();
      this.perf = null;
    }
  }

  private syncPaused(): void {
    const shouldPause =
      this.lifecyclePaused || (this.settingsOverlay !== null && this.root.dataset.screen === 'game');
    if (shouldPause !== this.paused) this.setPaused(shouldPause);
  }

  private setPaused(paused: boolean): void {
    this.paused = paused;
    this.root.dataset.paused = String(paused);
    // A finger lift during the pause is dropped by input(): let go of the shape now.
    if (paused && this.state) releaseShape(this.state);
    for (const anim of this.activeAnims) {
      if (paused) anim.pause?.();
      else anim.play?.();
    }
    if (paused) this.audio.suspend();
    else {
      this.audio.resume();
      this.last = performance.now();
      this.acc = 0;
    }
  }

  private cancelCardAnim(card: HTMLElement): void {
    const prev = this.cardAnims.get(card);
    if (!prev) return;
    this.cardAnims.delete(card);
    this.activeAnims.delete(prev);
    prev.cancel();
  }

  private cancelAllAnims(): void {
    for (const anim of [...this.activeAnims]) anim.cancel();
    this.activeAnims.clear();
    this.cardAnims.clear();
  }

  private startCardAnim(card: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions): void {
    this.cancelCardAnim(card);
    if (typeof card.animate !== 'function') return;
    const anim = card.animate(keyframes, options);
    if (!anim) return;
    this.cardAnims.set(card, anim);
    this.activeAnims.add(anim);
    const cleanup = () => {
      if (this.cardAnims.get(card) === anim) this.cardAnims.delete(card);
      this.activeAnims.delete(anim);
    };
    anim.onfinish = cleanup;
    anim.oncancel = cleanup;
    if (this.paused) anim.pause?.();
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.view.resize(w, h);
    this.updateSlotOrigins();
  }

  private updateSlotOrigins(): void {
    this.slotOrigins = this.slotEls.map((s) => {
      const r = s.getBoundingClientRect();
      return this.view.screenToWorld(r.left + r.width / 2, r.top + r.height * 0.3);
    });
    // Screen position of each projectile start, checked by the proof against the cannon's slot.
    this.root.dataset.origins = JSON.stringify(
      this.slotOrigins.map((o) => {
        const p = this.view.worldToScreen(o);
        return [Math.round(p.x), Math.round(p.y)];
      }),
    );
  }

  // ---------- level list ----------

  private showList(): void {
    this.closeSettings();
    window.clearTimeout(this.winTimer);
    this.winAwarded = false;
    this.state = null;
    this.cancelAllAnims();
    this.itemLoc.clear();
    this.renderCache = new WeakMap();
    this.boardReady = false;
    this.root.dataset.screen = 'list';
    this.root.dataset.status = '';
    const progress = loadProgress(localStorage);
    const wallet = loadWallet(localStorage);
    const lastLevelId = LEVEL_SPECS[LEVEL_SPECS.length - 1]?.id;
    let tapCounter = createTapCounter();
    this.listScreen.replaceChildren();
    const listBar = el('div', 'list-bar');
    listBar.append(makeCoinBalanceEl(wallet.coins), this.makeSettingsButton());
    this.listScreen.append(listBar, el('h1', 'title', 'Color Cannons'));
    const grid = el('div', 'level-grid');
    for (const spec of LEVEL_SPECS) {
      const open = this.allOpen || isUnlocked(progress, spec.id, localStorage);
      const b = el('button', `level-btn${open ? '' : ' locked'}`);
      b.dataset.level = String(spec.id);
      b.append(el('span', 'level-num', String(spec.id)), el('span', 'level-name', spec.name));
      const stars = progress.stars[spec.id];
      b.append(el('span', 'level-stars', stars === undefined ? (open ? '' : 'gesperrt') : starText(stars)));
      if (!open) b.setAttribute('aria-disabled', 'true');
      b.addEventListener('click', () => {
        if (open) {
          tapCounter = createTapCounter();
          this.audio.play('tap');
          const level = getLevel(spec.id);
          if (level) this.startLevel(level);
          return;
        }
        const res = stepTapCounter(tapCounter, spec.id === lastLevelId, performance.now());
        tapCounter = res.state;
        if (res.reached) {
          this.allOpen = true;
          setUnlockAll(localStorage);
          this.audio.play('win');
          this.showList();
        }
      });
      grid.append(b);
    }
    this.listScreen.append(grid);
  }

  // ---------- game screen ----------

  private buildGameScreen(): void {
    const hud = el('header', 'hud');
    const back = el('button', 'hud-back', '‹');
    back.setAttribute('aria-label', 'Zurück zur Level-Liste');
    back.addEventListener('click', () => {
      this.audio.play('tap');
      this.showList();
    });
    const mid = el('div', 'hud-mid');
    mid.append(this.hudName, this.hudLeft);
    hud.append(back, mid, this.hudStars, this.makeSettingsButton());

    const board = el('div', 'board');
    const grid = laneGrid(LANES.map((l) => l.yaw));
    const slots = el('div', 'slots');
    slots.style.gridTemplateColumns = grid.template;
    for (let i = 0; i < SLOT_COUNT; i++) {
      const s = el('div', 'slot');
      s.dataset.slot = String(i);
      this.bindSlotGesture(s, i);
      slots.append(s);
      styleLane(s, i, grid.columns[i]!);
      this.slotEls.push(s);
    }
    board.append(slots);
    for (const r of [0, 1] as const) {
      const row = el('div', `row row-${r === 0 ? 'front' : 'back'}`);
      row.style.gridTemplateColumns = grid.template;
      for (let c = 0; c < SLOT_COUNT; c++) {
        const cell = el('div', 'cell');
        cell.dataset.col = String(c);
        styleLane(cell, c, grid.columns[c]!);
        this.bindRowGesture(cell, c, r === 0);
        row.append(cell);
        this.rowEls[r].push(cell);
      }
      board.append(row);
    }
    this.winOverlay.hidden = true;
    this.gameScreen.append(hud, board, this.fxLayer, this.winOverlay);
    this.bindShapeDrag();
  }

  /** Finger on the free area around the shape turns it; on release it eases back (game.ts releaseShape). */
  private bindShapeDrag(): void {
    let drag: { id: number; x: number } | null = null;
    const end = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      this.input((s) => (releaseShape(s), true));
    };
    this.gameScreen.addEventListener('pointerdown', (e) => {
      if (drag || (e.target as Element).closest('.board, .hud, .overlay, button')) return;
      drag = { id: e.pointerId, x: e.clientX };
      this.gameScreen.setPointerCapture(e.pointerId);
    });
    this.gameScreen.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x;
      drag.x = e.clientX;
      this.input((s) => (dragShape(s, dragRadians(dx, window.innerWidth)), true));
    });
    this.gameScreen.addEventListener('pointerup', end);
    this.gameScreen.addEventListener('pointercancel', end);
    // Capture lost without pointerup (screen hidden, system gesture): let go, or later drags stay blocked.
    this.gameScreen.addEventListener('lostpointercapture', end);
  }

  private bindSlotGesture(slotEl: HTMLElement, slot: number): void {
    let start: { x: number; y: number; t: number; id: number } | null = null;
    let timer = 0;
    const finish = (gesture: Gesture) => {
      start = null;
      window.clearTimeout(timer);
      slotEl.classList.remove('pressing');
      if (gesture === 'tap' || gesture === 'up') this.input((s) => tapSlot(s, slot));
      if (gesture === 'discard') this.input((s) => discard(s, slot));
    };
    slotEl.addEventListener('pointerdown', (e) => {
      if (start) return; // ignore a second finger
      start = { x: e.clientX, y: e.clientY, t: e.timeStamp, id: e.pointerId };
      slotEl.setPointerCapture(e.pointerId);
      if (this.state?.slots[slot]) slotEl.classList.add('pressing');
      // No capture left (lost event still pending): the gesture is over, not a long press.
      timer = window.setTimeout(() => start && finish(slotEl.hasPointerCapture(start.id) ? 'discard' : 'none'), LONG_PRESS_MS);
    });
    slotEl.addEventListener('pointermove', (e) => {
      // Moving away turns a long press into a swipe: the long-press timer must not fire.
      if (start && e.pointerId === start.id && Math.hypot(e.clientX - start.x, e.clientY - start.y) > TAP_SLOP_PX) {
        window.clearTimeout(timer);
      }
    });
    slotEl.addEventListener('pointerup', (e) => {
      if (!start || e.pointerId !== start.id) return;
      finish(classifyGesture(e.clientX - start.x, e.clientY - start.y, e.timeStamp - start.t));
    });
    slotEl.addEventListener('pointercancel', () => finish('none'));
    // Capture lost without pointerup: end the gesture, or this slot ignores every later one.
    slotEl.addEventListener('lostpointercapture', () => start && finish('none'));
  }

  /**
   * Waiting cells: a swipe up on either row moves the column's front item onto its slot (same as
   * tapping the front cell); a tap does so only on the front row.
   */
  private bindRowGesture(cell: HTMLElement, column: number, front: boolean): void {
    let start: { x: number; y: number; id: number } | null = null;
    cell.addEventListener('pointerdown', (e) => {
      if (start) return; // ignore a second finger
      start = { x: e.clientX, y: e.clientY, id: e.pointerId };
      cell.setPointerCapture(e.pointerId);
    });
    cell.addEventListener('pointerup', (e) => {
      if (!start || e.pointerId !== start.id) return;
      const g = classifyRowGesture(e.clientX - start.x, e.clientY - start.y);
      start = null;
      if (g === 'up' || (g === 'tap' && front)) this.input((s) => tapFront(s, column));
    });
    cell.addEventListener('pointercancel', () => (start = null));
    // Capture lost without pointerup: let go, or this cell ignores every later gesture.
    cell.addEventListener('lostpointercapture', () => (start = null));
  }

  /** Apply a player input between ticks, then react to its events. */
  private input(action: (s: GameState) => boolean): void {
    if (!this.state || this.bot || this.paused) return;
    action(this.state);
    this.consumeEvents();
  }

  private startLevel(level: Level): void {
    window.clearTimeout(this.winTimer);
    this.winAwarded = false;
    this.state = createGame(level);
    if (this.opts.rocketDemo) this.state.rocketCells = rocketDemoCells(this.state);
    this.found = 0;
    this.explosions = 0;
    this.cancelAllAnims();
    this.itemLoc.clear();
    this.renderCache = new WeakMap();
    this.boardReady = false;
    this.fxLayer.replaceChildren();
    this.bot = this.opts.autoplay ? { opts: this.opts.autoplay, mem: newBotMemory() } : null;
    this.view.setState(this.state);
    this.root.dataset.screen = 'game';
    this.root.dataset.level = String(level.id);
    this.root.dataset.status = 'playing';
    this.hudName.textContent = `${level.id}. ${level.name}`;
    this.winOverlay.hidden = true;
    this.acc = 0;
    this.last = performance.now();
    requestAnimationFrame(() => this.updateSlotOrigins());
  }

  private consumeEvents(): void {
    const state = this.state;
    if (!state) return;
    for (const e of state.events) this.onEvent(state, e);
    state.events.length = 0;
  }

  private onEvent(state: GameState, e: GameEvent): void {
    switch (e.type) {
      case 'shot':
        this.audio.play('shot', e.projectile.color);
        break;
      case 'hit':
        this.audio.play('hit', e.voxel.color);
        this.view.burst(e.voxel, state.angle);
        this.view.cubesRemoved([e.voxel]);
        break;
      case 'place':
        this.audio.play('place', e.cannon.color);
        vibrate(HAPTICS.place);
        break;
      case 'activate':
        this.audio.play('activate', cannonColor(state.slots[e.slot]));
        vibrate(HAPTICS.activate);
        break;
      case 'empty':
        this.audio.play('empty');
        break;
      case 'discard':
        this.audio.play('discard');
        vibrate(HAPTICS.discard);
        break;
      case 'blocked':
        this.audio.play('blocked');
        vibrate(HAPTICS.blocked);
        break;
      case 'refill':
        break;
      case 'rocketFound':
        this.found++;
        this.audio.play('rocketFound');
        vibrate(HAPTICS.rocketFound);
        this.flyFoundIcon(state, e.voxel, e.column);
        break;
      case 'rocketPlace':
        this.audio.play('place');
        vibrate(HAPTICS.place);
        break;
      case 'rocketLaunch':
        this.audio.play('rocket');
        vibrate(HAPTICS.rocketLaunch);
        break;
      case 'explosion':
        this.explosions++;
        this.audio.play('explosion');
        vibrate(HAPTICS.explosion);
        this.view.explosion(e.center, e.removed, state.angle, EXPLOSION_RADIUS);
        this.view.cubesRemoved(e.removed);
        break;
      case 'fizzle':
        this.view.fizzle(e.projectile.target, state.angle);
        break;
      case 'win':
        this.onWin(state);
        break;
      default: {
        // Every GameEvent needs a handler: a new variant without a case fails the typecheck here.
        const unhandled: never = e;
        void unhandled;
      }
    }
  }

  /** A rocket cube was destroyed: a rocket icon pops up from the cube and flies to its lane. */
  private flyFoundIcon(state: GameState, voxel: Vec3, column: number): void {
    const from = this.view.cubeScreen(voxel, state.angle);
    const target = this.rowEls[1][column] ?? this.rowEls[0][column];
    if (!target) return;
    const r = target.getBoundingClientRect();
    const to = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const icon = el('div', 'found-icon');
    icon.innerHTML = rocketSvg();
    this.fxLayer.append(icon);
    const at = (x: number, y: number, scale: number, rot: number) =>
      `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${scale}) rotate(${rot}deg)`;
    const rise = { x: from.x, y: from.y - 70 };
    if (typeof icon.animate !== 'function') {
      icon.remove();
      return;
    }
    const anim = icon.animate(
      [
        { transform: at(from.x, from.y, 0.4, 0), opacity: 0.6, offset: 0 },
        { transform: at(rise.x, rise.y, 1.25, 0), opacity: 1, offset: 0.35 },
        { transform: at(rise.x, rise.y, 1.25, 180), opacity: 1, offset: 0.5 },
        { transform: at(to.x, to.y, 0.8, 180), opacity: 0.9, offset: 1 },
      ],
      { duration: FOUND_ICON_MS / this.speed, easing: 'ease-in-out', fill: 'forwards' },
    );
    if (anim) {
      this.activeAnims.add(anim);
      const cleanup = () => {
        this.activeAnims.delete(anim);
        icon.remove();
      };
      anim.onfinish = cleanup;
      anim.oncancel = cleanup;
      if (this.paused) anim.pause?.();
    } else {
      icon.remove();
    }
  }

  private onWin(state: GameState): void {
    if (this.winAwarded) return;
    this.winAwarded = true;
    this.audio.play('win');
    vibrate(HAPTICS.win);
    const firstClear = loadProgress(localStorage).stars[state.level.id] === undefined;
    recordWin(localStorage, state.level.id, state.stars);
    const reward = levelReward(state.level.id, state.stars, firstClear);
    addCoins(localStorage, reward);
    this.root.dataset.status = 'won';
    const nextSpec = LEVEL_SPECS[state.level.id];
    this.winOverlay.replaceChildren();
    const card = el('div', 'win-card');
    const coinsEl = el('div', `win-coins${firstClear ? ' first-clear' : ''}`);
    coinsEl.dataset.firstClear = String(firstClear);
    coinsEl.dataset.reward = String(reward);
    const coinRow = el('span', 'win-coins-row');
    const coinIcon = el('span', 'coin-icon');
    coinIcon.innerHTML = coinSvg();
    coinRow.append(coinIcon, el('span', 'win-coins-text', `+${reward} Münzen`));
    coinsEl.append(coinRow);
    if (firstClear) {
      coinsEl.append(el('span', 'win-coins-badge', 'Erstlösung'));
    }
    card.append(el('h2', '', 'Geschafft!'), el('div', 'win-stars', starText(state.stars)), coinsEl);
    const buttons = el('div', 'win-buttons');
    const list = el('button', 'btn secondary', 'Level-Liste');
    list.addEventListener('click', () => this.showList());
    buttons.append(list);
    if (nextSpec) {
      const go = el('button', 'btn', 'Weiter');
      go.addEventListener('click', () => {
        const next = getLevel(nextSpec.id);
        if (next) this.startLevel(next);
      });
      buttons.append(go);
    }
    card.append(buttons);
    this.winOverlay.append(card);
    this.winTimer = window.setTimeout(() => (this.winOverlay.hidden = false), 700);
  }

  // ---------- loop ----------

  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    const t0 = performance.now();
    const frameMs = now - this.last;
    const dt = Math.min(0.25, Math.max(0, frameMs / 1000));
    this.last = now;
    const state = this.state;
    if (!state || this.paused) return;

    if (state.status === 'playing') {
      this.acc += dt * this.speed;
      let steps = 0;
      while (this.acc >= DT && steps < MAX_STEPS_PER_FRAME * this.speed) {
        if (this.bot) botAct(state, this.bot.opts, this.bot.mem);
        step(state);
        this.consumeEvents();
        this.acc -= DT;
        steps++;
        if (state.status !== 'playing') break;
      }
      if (this.acc > DT * MAX_STEPS_PER_FRAME) this.acc = 0; // drop backlog after stalls
    }
    this.renderDom(state);
    // Effects run on game time, so slow motion (?speed=0.25) slows explosions and particles too.
    this.view.render(Math.min(1, this.acc / DT), dt * this.speed, this.slotOrigins);
    const cpuMs = performance.now() - t0;
    this.view.adaptPixelRatio(frameMs, cpuMs);
    if (this.perf && this.view.lastShapeMs > 0) this.perf.logShape(this.view.lastShapeMs);
    this.perf?.frame(now, frameMs, cpuMs, this.view.renderer.info.render, this.view.renderer.getPixelRatio());
  }

  private renderDom(state: GameState): void {
    type CellSpec = {
      cell: HTMLElement;
      item: QueueItem | SlotItem | null;
      mode: string;
      pending: number;
      lane: number;
      kind: 'slot' | 'front' | 'back';
    };
    const specs: CellSpec[] = [];
    for (let i = 0; i < state.slots.length; i++) {
      const item = state.slots[i] ?? null;
      const mode = item?.kind === 'cannon' ? (item.active ? 'active' : 'placed') : item ? 'rocket' : '';
      specs.push({ cell: this.slotEls[i]!, item, mode, pending: 0, lane: i, kind: 'slot' });
    }
    for (const r of [0, 1] as const) {
      for (let i = 0; i < state.rows[r].length; i++) {
        specs.push({
          cell: this.rowEls[r][i]!,
          item: state.rows[r][i] ?? null,
          mode: '',
          pending: r === 1 ? state.pendingRockets[i]!.length : 0,
          lane: i,
          kind: r === 0 ? 'front' : 'back',
        });
      }
    }

    // Phase 1 (FLIP First): measure only items that actually change cells, before any DOM write.
    const prevBoxes = new Map<number, Box>();
    if (this.boardReady) {
      for (const { cell, item } of specs) {
        if (!item) continue;
        const prev = this.itemLoc.get(item.id);
        if (prev && prev.cell !== cell) {
          const box = prev.card.getBoundingClientRect();
          prevBoxes.set(item.id, box.width > 0 ? box : prev.cell.getBoundingClientRect());
        }
      }
    }

    // Phase 2 (DOM writes): HUD, proof hooks, and cell updates.
    this.hudStars.textContent = starText(state.stars);
    this.hudLeft.textContent = `${state.grid.count} Würfel`;
    this.root.dataset.projectiles = String(state.projectiles.length);
    this.root.dataset.tick = String(state.tick);
    this.root.dataset.drag = state.dragAngle.toFixed(3);
    this.root.dataset.gl = this.view.contextLost ? 'lost' : 'ok';
    // Proof hooks: cubes left, what each slot holds, rockets found, explosions.
    this.root.dataset.cubes = String(state.grid.count);
    this.root.dataset.slots = state.slots.map((s) => s?.kind ?? '-').join(',');
    this.root.dataset.found = String(this.found);
    this.root.dataset.explosions = String(this.explosions);

    const nextLoc = new Map<number, { cell: HTMLElement; card: HTMLElement; pose: CellPose }>();
    const moves: Array<{
      card: HTMLElement;
      cell: HTMLElement;
      fromBox: Box;
      prevPose: CellPose;
      pose: CellPose;
      kind: CellSpec['kind'];
    }> = [];
    const enters: HTMLElement[] = [];

    for (const { cell, item, mode, pending, lane, kind } of specs) {
      const pose: CellPose = {
        scale: laneArc(lane).scale * (kind === 'back' ? BACK_ROW_SCALE : 1),
        rotDeg: laneTiltDeg(lane),
      };
      const prev = item ? this.itemLoc.get(item.id) : undefined;
      const card = this.renderItem(cell, item, mode, pending, prev?.card ?? null);
      if (item && card) nextLoc.set(item.id, { cell, card, pose });
      if (!card || !item || !this.boardReady) continue;
      if (prev && prev.cell !== cell) {
        const fromBox = prevBoxes.get(item.id);
        if (fromBox) moves.push({ card, cell, fromBox, prevPose: prev.pose, pose, kind });
      } else if (!prev && kind === 'back') {
        enters.push(card);
      }
    }

    // Phase 3 (FLIP Last + Play): read target cell boxes after all writes and start WAAPI animations.
    if (moves.length > 0 || enters.length > 0) {
      const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      for (const m of moves) {
        const start = flipStartTransform(m.fromBox, m.prevPose, m.cell.getBoundingClientRect(), m.pose);
        if (start) {
          const baseMs = m.kind === 'slot' ? PLACE_ANIM_MS : ADVANCE_ANIM_MS;
          this.startCardAnim(m.card, [{ transform: start }, { transform: 'none' }], {
            duration: motionDurationMs(baseMs, this.speed, reduced),
            easing: 'ease-out',
          });
        } else {
          this.cancelCardAnim(m.card);
        }
      }
      for (const card of enters) {
        this.startCardAnim(card, [{ transform: 'translateY(32px) scale(0.75)', opacity: 0 }, { transform: 'none' }], {
          duration: motionDurationMs(ADVANCE_ANIM_MS, this.speed, reduced),
          easing: 'ease-out',
        });
      }
    }

    for (const [id, loc] of this.itemLoc) {
      if (!nextLoc.has(id)) this.cancelCardAnim(loc.card);
    }
    this.itemLoc = nextLoc;
    this.boardReady = true;
  }

  /** Redraw a slot or waiting cell when its item changed (cached by key), reusing `existingCard` to keep FLIP smooth. */
  private renderItem(
    cell: HTMLElement,
    item: QueueItem | SlotItem | null,
    mode: string,
    pending: number,
    existingCard: HTMLElement | null,
  ): HTMLElement | null {
    const key = (item ? `${item.kind}${item.id}:${item.kind === 'cannon' ? item.shots : ''}:${mode}` : '') + `+${pending}`;
    if (this.renderCache.get(cell) === key) return existingCard;
    this.renderCache.set(cell, key);
    cell.dataset.mode = mode;

    let card: HTMLElement | null = null;
    if (item) {
      card = existingCard ?? (item.kind === 'cannon' ? cannonEl(item) : rocketCardEl());
      if (item.kind === 'cannon') {
        const shotsEl = card.querySelector('.shots');
        if (shotsEl) shotsEl.textContent = String(item.shots);
      }
    }

    for (const child of [...cell.children]) {
      if (child !== card && !child.classList.contains('pending-badge')) child.remove();
    }
    if (card && card.parentElement !== cell) cell.prepend(card);

    const badge = cell.querySelector<HTMLElement>('.pending-badge');
    if (pending > 0) {
      if (badge) badge.textContent = `+${pending}`;
      else cell.append(el('span', 'pending-badge', `+${pending}`));
    } else {
      badge?.remove();
    }
    return card;
  }

  // ---------- settings ----------

  private makeSettingsButton(): HTMLButtonElement {
    const b = el('button', 'settings-btn');
    b.type = 'button';
    b.setAttribute('aria-label', 'Einstellungen');
    b.innerHTML = gearSvg();
    b.addEventListener('click', () => {
      this.audio.play('tap');
      this.openSettings();
    });
    return b;
  }

  private openSettings(): void {
    if (this.settingsOverlay) return;
    const overlay = el('div', 'overlay settings-dialog');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Einstellungen');
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) this.closeSettings();
    });

    const card = el('div', 'settings-card');
    card.append(el('h2', '', 'Einstellungen'));

    const rows = el('div', 'settings-rows');
    const addToggle = (key: keyof Settings, label: string) => {
      const row = el('div', 'settings-row');
      const name = el('span', 'settings-label', label);
      const toggle = el('button', 'settings-toggle');
      toggle.type = 'button';
      toggle.setAttribute('role', 'switch');
      toggle.setAttribute('aria-label', label);
      toggle.dataset.setting = key;
      const thumb = el('span', 'settings-thumb');
      toggle.append(thumb);
      const sync = () => {
        toggle.setAttribute('aria-checked', String(this.settings[key]));
      };
      sync();
      toggle.addEventListener('click', () => {
        this.settings = { ...this.settings, [key]: !this.settings[key] };
        saveSettings(localStorage, this.settings);
        this.applySettings();
        sync();
        this.audio.play('tap');
      });
      row.append(name, toggle);
      rows.append(row);
    };

    addToggle('sound', 'Sound');
    addToggle('vibration', 'Vibration');
    addToggle('perf', 'Leistungsanzeige');

    const close = el('button', 'btn settings-close', 'Schließen');
    close.type = 'button';
    close.addEventListener('click', () => {
      this.audio.play('tap');
      this.closeSettings();
    });

    card.append(rows, close);
    overlay.append(card);
    this.settingsOverlay = overlay;
    this.root.append(overlay);
    this.syncPaused();
  }

  private closeSettings(): boolean {
    if (!this.settingsOverlay) return false;
    this.settingsOverlay.remove();
    this.settingsOverlay = null;
    this.syncPaused();
    return true;
  }
}

function coinSvg(): string {
  return (
    '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="10" fill="#ffd60a" stroke="#d98a00" stroke-width="2"/>' +
    '<circle cx="12" cy="12" r="6.5" fill="none" stroke="#f5a600" stroke-width="1.5"/>' +
    '<circle cx="12" cy="12" r="2.2" fill="#d98a00"/>' +
    '</svg>'
  );
}

function makeCoinBalanceEl(coins: number): HTMLElement {
  const box = el('div', 'coin-balance');
  box.setAttribute('aria-label', `${coins} Münzen`);
  const icon = el('span', 'coin-icon');
  icon.innerHTML = coinSvg();
  box.append(icon, el('span', 'coin-amount', String(coins)));
  return box;
}

function gearSvg(): string {
  return (
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" ' +
    'stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="3"/>' +
    '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 ' +
    '1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 ' +
    '1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 ' +
    '1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 ' +
    '0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 ' +
    '2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>' +
    '</svg>'
  );
}

function rocketCardEl(): HTMLElement {
  const card = el('div', 'rocket-card');
  card.innerHTML = rocketSvg();
  return card;
}

function cannonEl(c: Cannon): HTMLElement {
  const cannon = el('div', 'cannon');
  cannon.style.setProperty('--c', hexCss(colorHex(c.color)));
  cannon.append(el('div', 'barrel'), el('span', 'shots', String(c.shots)));
  return cannon;
}

function cannonColor(item: SlotItem | null | undefined): Cannon['color'] | undefined {
  return item?.kind === 'cannon' ? item.color : undefined;
}
