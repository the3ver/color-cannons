import { createAudio, type GameAudio } from '../audio';
import { botAct, newBotMemory, type BotMemory, type BotOptions } from '../core/bot';
import {
  createGame,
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
import { LEVELS } from '../levels';
import { onBackButton, onLifecycle, vibrate } from '../platform';
import { HAPTICS } from './haptics';
import { laneGrid } from './lane-grid';
import { GameView } from '../render/view';
import { classifyGesture, dragRadians, LONG_PRESS_MS, TAP_SLOP_PX } from './gesture';
import { isUnlocked, loadProgress, recordWin } from './progress';

const DT = 1 / TICK_HZ;
const MAX_STEPS_PER_FRAME = 8;

export interface AppOptions {
  /** Start this level directly (1-based). */
  level?: number;
  /** Let the bot play. */
  autoplay?: BotOptions;
  /** Simulation speed factor. */
  speed?: number;
}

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
  private state: GameState | null = null;
  private acc = 0;
  private last = 0;
  private paused = false;
  private bot: { opts: BotOptions; mem: BotMemory } | null = null;
  private readonly speed: number;
  private slotOrigins: Vec3[] = [];
  private readonly renderCache = new WeakMap<HTMLElement, string>();
  private winTimer = 0;

  constructor(root: HTMLElement, private readonly opts: AppOptions = {}) {
    this.root = root;
    this.speed = opts.speed ?? 1;
    root.append(this.canvas, this.listScreen, this.gameScreen);
    this.view = new GameView(this.canvas);
    this.buildGameScreen();
    this.showList();

    window.addEventListener('resize', () => this.resize());
    this.resize();
    // Audio may only start after a user gesture; unlock() is idempotent and retries failed creation.
    window.addEventListener('pointerdown', () => this.audio.unlock(), { capture: true });
    onLifecycle(
      () => this.setPaused(true),
      () => this.setPaused(false),
    );
    onBackButton(() => {
      if (this.root.dataset.screen === 'game') {
        this.showList();
        return true;
      }
      return false;
    });
    requestAnimationFrame((t) => this.frame(t));

    if (opts.level !== undefined) {
      const level = LEVELS[opts.level - 1];
      if (level) this.startLevel(level);
    }
  }

  private setPaused(paused: boolean): void {
    this.paused = paused;
    this.root.dataset.paused = String(paused);
    // A finger lift during the pause is dropped by input(): let go of the shape now.
    if (paused && this.state) releaseShape(this.state);
    if (paused) this.audio.suspend();
    else {
      this.audio.resume();
      this.last = performance.now();
      this.acc = 0;
    }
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
    window.clearTimeout(this.winTimer);
    this.state = null;
    this.root.dataset.screen = 'list';
    this.root.dataset.status = '';
    const progress = loadProgress(localStorage);
    this.listScreen.replaceChildren();
    this.listScreen.append(el('h1', 'title', 'Color Cannons'));
    const grid = el('div', 'level-grid');
    for (const level of LEVELS) {
      const open = isUnlocked(progress, level.id);
      const b = el('button', `level-btn${open ? '' : ' locked'}`);
      b.dataset.level = String(level.id);
      b.append(el('span', 'level-num', String(level.id)), el('span', 'level-name', level.name));
      const stars = progress.stars[level.id];
      b.append(el('span', 'level-stars', stars === undefined ? (open ? '' : 'gesperrt') : starText(stars)));
      b.disabled = !open;
      b.addEventListener('click', () => {
        this.audio.play('tap');
        this.startLevel(level);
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
    hud.append(back, mid, this.hudStars);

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
        if (r === 0) cell.addEventListener('click', () => this.input((s) => tapFront(s, c)));
        row.append(cell);
        this.rowEls[r].push(cell);
      }
      board.append(row);
    }
    this.winOverlay.hidden = true;
    this.gameScreen.append(hud, board, this.winOverlay);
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
    const finish = (gesture: 'tap' | 'discard' | 'none') => {
      start = null;
      window.clearTimeout(timer);
      slotEl.classList.remove('pressing');
      if (gesture === 'tap') this.input((s) => tapSlot(s, slot));
      if (gesture === 'discard') this.input((s) => discard(s, slot));
    };
    slotEl.addEventListener('pointerdown', (e) => {
      if (start) return; // ignore a second finger
      start = { x: e.clientX, y: e.clientY, t: e.timeStamp, id: e.pointerId };
      slotEl.setPointerCapture(e.pointerId);
      if (this.state?.slots[slot]) slotEl.classList.add('pressing');
      timer = window.setTimeout(() => start && finish('discard'), LONG_PRESS_MS);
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
  }

  /** Apply a player input between ticks, then react to its events. */
  private input(action: (s: GameState) => boolean): void {
    if (!this.state || this.bot || this.paused) return;
    action(this.state);
    this.consumeEvents();
  }

  private startLevel(level: Level): void {
    window.clearTimeout(this.winTimer);
    this.state = createGame(level);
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
        this.view.invalidateShape();
        break;
      case 'place':
        this.audio.play('place', e.cannon.color);
        vibrate(HAPTICS.place);
        break;
      case 'activate':
        this.audio.play('activate', cannonOnly(state.slots[e.slot])?.color);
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
      case 'win':
        this.onWin(state);
        break;
    }
  }

  private onWin(state: GameState): void {
    this.audio.play('win');
    vibrate(HAPTICS.win);
    recordWin(localStorage, state.level.id, state.stars);
    this.root.dataset.status = 'won';
    const next = LEVELS[state.level.id];
    this.winOverlay.replaceChildren();
    const card = el('div', 'win-card');
    card.append(el('h2', '', 'Geschafft!'), el('div', 'win-stars', starText(state.stars)));
    const buttons = el('div', 'win-buttons');
    const list = el('button', 'btn secondary', 'Level-Liste');
    list.addEventListener('click', () => this.showList());
    buttons.append(list);
    if (next) {
      const go = el('button', 'btn', 'Weiter');
      go.addEventListener('click', () => this.startLevel(next));
      buttons.append(go);
    }
    card.append(buttons);
    this.winOverlay.append(card);
    this.winTimer = window.setTimeout(() => (this.winOverlay.hidden = false), 700);
  }

  // ---------- loop ----------

  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    const dt = Math.min(0.25, Math.max(0, (now - this.last) / 1000));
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
    this.view.render(Math.min(1, this.acc / DT), dt, this.slotOrigins);
  }

  private renderDom(state: GameState): void {
    this.hudStars.textContent = starText(state.stars);
    this.hudLeft.textContent = `${state.grid.count} Würfel`;
    this.root.dataset.projectiles = String(state.projectiles.length);
    this.root.dataset.tick = String(state.tick);
    this.root.dataset.drag = state.dragAngle.toFixed(3);
    this.root.dataset.gl = this.view.contextLost ? 'lost' : 'ok';
    state.slots.forEach((item, i) => {
      const mode = item?.kind === 'cannon' ? (item.active ? 'active' : 'placed') : '';
      this.renderItem(this.slotEls[i]!, item, mode);
    });
    for (const r of [0, 1] as const) {
      state.rows[r].forEach((item, i) => this.renderItem(this.rowEls[r][i]!, item, ''));
    }
  }

  /** Redraw a slot or waiting cell when its item changed (cached by key). */
  private renderItem(cell: HTMLElement, item: QueueItem | SlotItem | null, mode: string): void {
    const c = cannonOnly(item);
    const key = c ? `${c.id}:${c.shots}:${mode}` : '';
    if (this.renderCache.get(cell) === key) return;
    this.renderCache.set(cell, key);
    cell.replaceChildren();
    cell.dataset.mode = mode;
    if (c) cell.append(cannonEl(c));
  }
}

function cannonEl(c: Cannon): HTMLElement {
  const cannon = el('div', 'cannon');
  cannon.style.setProperty('--c', hexCss(colorHex(c.color)));
  cannon.append(el('div', 'barrel'), el('span', 'shots', String(c.shots)));
  return cannon;
}

/** Rockets are not drawn yet: render their cells as empty. */
function cannonOnly<T extends { kind: string }>(item: T | null | undefined): Extract<T, { kind: 'cannon' }> | null {
  return item?.kind === 'cannon' ? (item as Extract<T, { kind: 'cannon' }>) : null;
}
