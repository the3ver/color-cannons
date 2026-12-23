import { lockGlyph, lockGlyphSvg } from '../render/lock-glyphs';
import { createAudio, type GameAudio } from '../audio';
import { BALANCE } from '../core/balance';
import { botAct, newBotMemory, type BotMemory, type BotOptions } from '../core/bot';
import { cameraInGrid } from '../core/camera';
import { bonusReward, levelReward } from '../core/coins';
import {
  countOpenClams,
  activeColorCombo,
  activeColorCounts,
  coinChainMultiplier,
  colorComboCountFor,
  createGame,
  elapsedMs,
  EXPLOSION_RADIUS,
  discard,
  LANES,
  SLOT_COUNT,
  step,
  tapFront,
  TICK_HZ,
  type Cannon,
  type GameEvent,
  type GameMode,
  type GameState,
  type ItemOnlyMode,
  type Lane,
  type SlotCannon,
  dragShape,
  isBackRowHidden,
  isItemOnlyMode,
  isWaitingCannonHidden,
  itemOnlySpec,
  setAiming,
  useItem,
  recolorCannon,
  tractorBeam,
  colorQuake,
  colorsInPlay,
  type WaitingCannonRef,
  releaseShape,
  laneArc,
  laneTiltDeg,
} from '../core/game';
import {
  canAffordAnyItem,
  emptyInventory,
  isSpecialItem,
  ITEM_IDS,
  ITEMS,
  SPECIAL_ITEM_IDS,
  type Inventory,
  type ItemId,
  type SpecialItemId,
  type UsableItemId,
} from '../core/items';
import { itemCard, itemSeenId } from './item-cards';
import { itemUnlocked, unlockedItemIds } from './shop-unlock';
import { paletteHex, PALETTE } from '../core/palette';
import type { CellMarkId, ColorId, Level, LevelMechanics, Vec3 } from '../core/types';
import { isVisible } from '../core/visibility';
import { getLevel, LEVEL_SPECS } from '../levels';
import { levelLabel, levelLabelForKind, type LevelLabel, type LevelLabelId } from '../levels/labels';
import { groupSpecsByWorld, nextPlayableLevelId, themeWorldId, worldForLevel } from '../levels/worlds';
import {
  getSpecialLevel,
  getSpecialLevelBySlug,
  getSpecialLevelsForWorld,
  type SpecialIconId,
  type SpecialLevelSpec,
} from '../levels/special';
import { getBonusDemoLevel } from '../levels/bonus-demo';
import { getTutorialLevel, type TutorialStage } from '../levels/tutorial';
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
import { infectionTintHex, SANDSTORM_CUBE_HEX } from '../render/cube-instances';
import { GameView, type ItemOrigins } from '../render/view';
import {
  type Gesture,
  classifyGesture,
  classifyRowGesture,
  DRAG_SLOP_PX,
  dragRadians,
  dragRefPx,
  LONG_PRESS_MS,
  TAP_SLOP_PX,
} from './gesture';
import { screenLayout, stageRect } from './layout';
import type { StageRect } from '../render/framing';
import { rocketSvg } from '../render/rocket-icon';
import { itemSvg, turboSvg } from './item-icons';
import { specialIconSvg } from '../render/stage-fx';
import { rocketDemoCells } from './rocket-demo';
import {
  displayedSeconds,
  formatLevelTime,
  isSpecialUnlocked,
  isUnlocked,
  loadProgress,
  maxUnlockedLevel,
  recordWin,
  setUnlockAll,
} from './progress';
import {
  PVP_CONNECTION_FAILED_HINT,
  PVP_WAIT_HINT_MS,
  PvpSession,
  createPvpTransport,
  generateRoomCode,
  type PvpRole,
  type PvpSnapshot,
} from '../pvp';
import {
  buildPvpEntryView,
  buildPvpLobbyView,
  buildPvpMatchResultCard,
  buildPvpOutcomeView,
  buildPvpWaitingView,
  createPvpHud,
  pvpEntryIconSvg,
} from './pvp-ui';
import { MECHANICS, isHighlighted, mechanicsOf, newMechanics, type MechanicDef } from './mechanics';
import { tileMechanics, type TileMechanics } from './tile-mechanics';
import {
  PULSE_RING_PX,
  PULSE_TICKS,
  planPulse,
  pulseAt,
  pulseIntensity,
  thinRings,
  visiblePulseCells,
  type PulseStep,
} from './mechanic-pulse';
import { TOAST_SHOW_TICKS, ToastThrottle, toastForEvent } from './mechanic-toast';
import { loadSeen, markSeen, SEEN_ALL } from './seen';
import { loadSettings, saveSettings, type Settings } from './settings';
import {
  advanceTutorial,
  createTutorial,
  getTutorialStepSpec,
  isTutorialActionAllowed,
  isTutorialActive,
  saveTutorialRecord,
  shouldAutoStartTutorial,
  type TutorialAction,
  type TutorialState,
} from './tutorial';
import { addCoins, buyItem, changeItemCount, loadWallet, walletInventory, type Wallet } from './wallet';
import { createTapCounter, stepTapCounter } from './tap-counter';
import { PerfOverlay } from './perf';

const DT = 1 / TICK_HZ;
const MAX_STEPS_PER_FRAME = 8;
/** Shop animation durations: single source, handed to `style.css` as `--shop-purchase-ms` / `--shop-reject-ms`. */
export const SHOP_PURCHASE_ANIM_MS = 520;
export const SHOP_REJECT_ANIM_MS = 420;
const SHOP_COIN_COUNTDOWN_MS = 360;

export interface AppOptions {
  /** Start this level directly (1-based). */
  level?: number;
  /** Let the bot play. */
  autoplay?: BotOptions;
  /** Simulation speed factor. */
  speed?: number;
  /** Proof mode: all surface cubes in the colour of lane 1's first cannon hold rockets. */
  rocketDemo?: boolean;
  /** Proof only: mechanics merged into every normal level (`?slots=3`, `?clams=1`, `?shields=1`). */
  mechanics?: LevelMechanics;
  /** Proof mode: start the hidden bonus-mode test level directly (`?bonusdemo=1`). */
  bonusDemo?: boolean;
  /** Show the frame-time overlay (`?perf=1`). */
  perf?: boolean;
  /** Proof only: measure the fire rate into `data-fire-rate-*` (`?telemetry=1`); off in production. */
  telemetry?: boolean;
  /** Start inventory for every level (proof helper `?items=rocket:3`). */
  items?: Partial<Inventory>;
  /** Start the interactive tutorial immediately (`?tutorial=1`). */
  tutorial?: boolean;
  /** Start a special level directly by slug (`?special=rockets-only`). */
  special?: string;
}

/** Flight time of the rising rocket icon after a rocket cube was destroyed (game seconds). */
const FOUND_ICON_MS = 800;
/** The crosshair sits this far above the finger, so the finger does not cover the aimed cube. */
export const AIM_OFFSET_PX = 48;
/** The Blüten-Sporen special level throws spores from its own bar slot; never a shop item. */
const SPECIAL_ITEM_DEFS: Readonly<Record<SpecialItemId, { name: string; icon: SpecialIconId; targeting: 'cube' }>> = {
  decay: { name: 'Blüten-Sporen', icon: 'spores', targeting: 'cube' },
  laser: { name: 'Laser-Schnitt', icon: 'laser', targeting: 'cube' },
};

const ITEM_ONLY_UI: Readonly<Record<ItemOnlyMode, { unit: string; winClass: string; ariaInfinite: string }>> = {
  'rockets-only': { unit: 'Raketen', winClass: 'win-rockets', ariaInfinite: 'Rakete (unendlich)' },
  'spores-only': { unit: 'Sporen', winClass: 'win-spores', ariaInfinite: 'Blüten-Sporen (unendlich)' },
  'nets-only': { unit: 'Netze', winClass: 'win-nets', ariaInfinite: 'Fischernetz (unendlich)' },
  'lasers-only': { unit: 'Laser', winClass: 'win-lasers', ariaInfinite: 'Laser (unendlich)' },
};
/** Duration of a cannon's shot recoil animation in ms (real-time at 1x speed). */
export const RECOIL_ANIM_MS = 120;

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
function styleLane(e: HTMLElement, lane: number, column: number, lanes: readonly Lane[]): void {
  e.style.gridColumn = String(column);
  e.style.setProperty('--tilt', `${laneTiltDeg(lane, lanes)}deg`);
  const arc = laneArc(lane, lanes);
  e.style.setProperty('--lift', `${-arc.liftPx}px`);
  e.style.setProperty('--depth', String(arc.scale));
}

export class App {
  private readonly root: HTMLElement;
  private readonly canvas = el('canvas', 'stage');
  private readonly view: GameView;
  private readonly audio: GameAudio = createAudio();
  private readonly listScreen = el('section', 'screen list');
  private readonly shopScreen = el('section', 'screen shop');
  private readonly pvpScreen = el('section', 'screen pvp');
  private readonly gameScreen = el('section', 'screen game');
  private readonly hudEl = el('header', 'hud');
  private readonly hudName = el('div', 'hud-name');
  private readonly hudLabel = el('span', 'level-label hud-label');
  private readonly hudStars = el('div', 'hud-stars');
  private readonly hudLeft = el('div', 'hud-left');
  private readonly keyHud = el('span', 'key-hud');
  private readonly bonusHud = el('div', 'bonus-hud');
  private readonly bonusTimerEl = el('span', 'bonus-timer', '1:00');
  private readonly bonusTimeToast = el('span', 'bonus-time-toast', '+5 s');
  private readonly bonusChainEl = el('span', 'bonus-chain', 'x2');
  private readonly bonusCoinsEl = el('span', 'bonus-coins');
  private readonly sandstormHud = el('div', 'sandstorm-hud');
  private readonly sandstormBanner = el('div', 'sandstorm-banner');
  private readonly sandstormTextEl = el('span', 'sandstorm-text');
  private readonly sandstormVeil = el('div', 'sandstorm-veil');
  private bonusFirstClear = true;
  private timeBonuses = 0;
  private stageHits = 0;
  private iceBreaks = 0;
  private lockStonesUnlocked = 0;
  private columnUnlocks = 0;
  private sandstormStarts = 0;
  private sandstormEnds = 0;
  private timeToastUntilTick = 0;
  private readonly pvpHudView = createPvpHud();
  private readonly pvpHud = this.pvpHudView.root;
  private readonly pvpCountdownOverlay = el('div', 'overlay pvp-countdown');
  private readonly pvpCountdownNum = el('div', 'pvp-countdown-num');
  private readonly pvpCountdownSub = el('div', 'pvp-countdown-sub');
  private pvpSession: PvpSession | null = null;
  private pvpUnsub: (() => void) | null = null;
  private pvpWaitingSince = 0;
  private pvpWaitTipsShown = false;
  private pvpMatchLevelTotal = 0;
  private pvpResultShown = false;
  private pvpJoinSeq = 0;
  private readonly tutorialSkipBtn = el('button', 'tutorial-skip-btn', 'Überspringen');
  private readonly tutorialLayer = el('div', 'tutorial-layer');
  private readonly tutorialRing = el('div', 'tutorial-ring');
  private readonly tutorialBubble = el('div', 'tutorial-bubble');
  private tutorial: TutorialState | null = null;
  private tutorialNudgeTimer = 0;
  private readonly slotEls: HTMLElement[] = [];
  private readonly rowEls: [HTMLElement[], HTMLElement[]] = [[], []];
  /** Containers of the slot cells and the front/back waiting rows; filled by `buildLanes`. */
  private readonly slotsEl = el('div', 'slots');
  private readonly rowContainers: [HTMLElement, HTMLElement] = [el('div', 'row row-front'), el('div', 'row row-back')];
  /** Lane layout the board cells were built for. */
  private boardLanes: readonly Lane[] | null = null;
  private readonly boardEl = el('div', 'board');
  private readonly endspurtBanner = el('div', 'endspurt-banner');
  private readonly comboBanner = el('div', 'combo-banner');
  private readonly comboDot = el('span', 'combo-dot');
  private readonly comboText = el('span', 'combo-text');
  private activeSpecial: SpecialLevelSpec | null = null;
  private readonly winOverlay = el('div', 'overlay');
  /** Flying DOM effects (rising rocket icons) above the board, never takes input. */
  private readonly fxLayer = el('div', 'fx-layer');
  /** Item bar at the left edge: one slot per item with its count. */
  private readonly itemBar = el('div', 'item-bar');
  private readonly itemEls = new Map<UsableItemId, { slot: HTMLElement; count: HTMLElement; timer?: HTMLElement }>();
  private readonly crosshair = el('div', 'crosshair');
  /** Item being aimed: the cell under the crosshair, or null beside the shape. */
  /** Umfärber / Farb-Beben in the making: the item, and for the Umfärber the chosen waiting cannon. Pauses the game. */
  private pick: { item: ItemId; cannon: WaitingCannonRef | null } | null = null;
  private pickOverlay: HTMLElement | null = null;
  private readonly pickHint = el('div', 'pick-hint');
  private aim: { item: UsableItemId; pointerId: number; cell: Vec3 | null } | null = null;
  /** Item projectiles start from their item slot (world point on the screen plane). */
  private itemOrigins: ItemOrigins = {};
  /** Event counters for the proof (root dataset). */
  private found = 0;
  private explosions = 0;
  private resonances = 0;
  private resonanceCubes = 0;
  private drills = 0;
  private drillCubes = 0;
  private colorCombos = 0;
  /** Proof hooks: cubes infected and crumbled by the decay item in this level. */
  private infected = 0;
  private decayed = 0;
  /** Proof hooks: Umfärber uses, Traktorstrahl uses, Farb-Beben starts and cubes shattered by quakes in this level. */
  private recolors = 0;
  private tractors = 0;
  private quakes = 0;
  private quakeCubes = 0;
  /** Proof hooks: Fischernetz casts and cubes caught in this level. */
  private nets = 0;
  private netCubes = 0;
  private laserCubes = 0;
  private lastShotTickBySlot: (number | null)[] = Array<number | null>(SLOT_COUNT).fill(null);
  private normalShotGaps = 0;
  private normalShotGapSum = 0;
  private endspurtShotGaps = 0;
  private endspurtShotGapSum = 0;
  private state: GameState | null = null;
  private acc = 0;
  private last = 0;
  /** JS time of the previous frame (ms), fed to the pixel-ratio controller before the next render. */
  private lastCpuMs = 0;
  /** Proof hooks: no WebGL draw in the frame loop (`__setSkipRender`, preset per page with `__skipRenderAtStart`). */
  private skipRender = (window as unknown as { __skipRenderAtStart?: boolean }).__skipRenderAtStart === true;
  private paused = false;
  private lifecyclePaused = false;
  private settings: Settings;
  private settingsOverlay: HTMLElement | null = null;
  /** Mechanic card dialog (intro, level info or lexicon); pauses the game like settings. */
  private infoOverlay: HTMLElement | null = null;
  /** Intro cards still to show for the running level, current one first. */
  private introQueue: MechanicDef[] = [];
  /** Cards of this intro already confirmed; they pulse together once the last one is closed. */
  private introShown: MechanicDef[] = [];
  private pulsesStarted = 0;
  /** Proof hook `__pulseForce(0..1 | null)`: fixes the pulse strength so the proof can measure peak vs off independent of timing. */
  private pulseForce: number | null = null;
  private pulseHold: number | null = null;
  private readonly infoBtn = el('button', 'info-btn', 'i');
  private readonly mechToast = el('div', 'mech-toast');
  private readonly toastThrottle = new ToastThrottle();
  private mechToastUntilTick = 0;
  private mechToasts = 0;
  /** Pulse + bubble after the intro cards: steps, start tick, rings and bubble DOM (see syncPulse). */
  private pulse: { plan: PulseStep[]; startTick: number } | null = null;
  private readonly pulseLayer = el('div', 'pulse-layer');
  private readonly pulseBubble = el('div', 'pulse-bubble');
  private readonly pulseRings: HTMLElement[] = [];
  private bot: { opts: BotOptions; mem: BotMemory } | null = null;
  private readonly speed: number;
  private slotOrigins: Vec3[] = [];
  /** Free area for the shape in tablet layouts (measureStage). */
  private stage: StageRect | undefined;
  private renderCache = new WeakMap<HTMLElement, string>();
  private itemLoc = new Map<number, { cell: HTMLElement; card: HTMLElement; pose: CellPose }>();
  private readonly cardAnims = new Map<HTMLElement, Animation>();
  private readonly recoilAnims = new Map<HTMLElement, Animation[]>();
  private readonly activeAnims = new Set<Animation>();
  private shopCleanup: (() => void) | null = null;
  private worldNavObserver: ResizeObserver | null = null;
  private boardReady = false;
  private winTimer = 0;
  private winAwarded = false;
  private allOpen = false;
  private perf: PerfOverlay | null = null;

  constructor(
    root: HTMLElement,
    private readonly opts: AppOptions = {},
  ) {
    this.root = root;
    this.speed = opts.speed ?? 1;
    root.style.setProperty('--shop-purchase-ms', `${SHOP_PURCHASE_ANIM_MS}ms`);
    root.style.setProperty('--shop-reject-ms', `${SHOP_REJECT_ANIM_MS}ms`);
    this.settings = loadSettings(localStorage);
    this.tutorialLayer.hidden = true;
    this.tutorialLayer.append(this.tutorialRing, this.tutorialBubble);
    this.pulseLayer.hidden = true;
    this.pulseBubble.addEventListener('pointerdown', (ev) => {
      ev.stopPropagation();
      this.skipPulseStep();
    });
    this.pulseLayer.append(this.pulseBubble);
    root.append(this.canvas, this.listScreen, this.shopScreen, this.pvpScreen, this.gameScreen, this.tutorialLayer, this.pulseLayer);
    this.view = new GameView(this.canvas);
    this.applySettings();
    this.buildGameScreen();
    this.showList();

    window.addEventListener('resize', () => this.resize());
    // Rotation, split screen and screen changes (game shown, board hidden) move the stage: redraw right away,
    // since resizing clears the canvas.
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => this.redraw(!this.skipRender));
      for (const e of [this.root, this.gameScreen, this.boardEl, this.itemBar]) ro.observe(e);
    }
    window.addEventListener('pagehide', () => this.pvpSession?.leave());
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
      if (this.closeTopModal()) return true;
      if (this.root.dataset.screen === 'pvp') {
        if (this.pvpSession) {
          this.cleanupPvpSession();
          this.showPvpEntry();
        } else {
          this.showList();
        }
        return true;
      }
      if (this.root.dataset.screen === 'game' || this.root.dataset.screen === 'shop') {
        if (this.tutorial) saveTutorialRecord(localStorage, 'skipped');
        this.cleanupPvpSession();
        this.showList();
        return true;
      }
      return false;
    });
    requestAnimationFrame((t) => this.frame(t));
    // Proof helper: returns the screen position of a raycast-hittable surface cube (zero cost in normal play).
    (window as unknown as { __pickableCubeScreen?: (mark?: CellMarkId) => { x: number; y: number } | null }).__pickableCubeScreen = (
      mark?: CellMarkId,
    ) => this.pickableCubeScreen(mark);
    // Proof helper: on-screen size (CSS px) of each marker symbol.
    (window as unknown as { __markerSizes?: () => { mark: CellMarkId; px: number }[] }).__markerSizes = () => this.view.markerScreenSizes();
    // Proof helper: screen position of each cannon shot as last drawn (start must sit on its cannon).
    // Proof helper: cube instances shown and drill tunnel cubes still held back.
    (window as unknown as { __cubeStats?: () => { shown: number; held: number } }).__cubeStats = () => this.view.cubeStats();
    // Proof helper: cube color-symbol state, projected cube edge (CSS px), and active symbol count.
    (window as unknown as { __cubeSymbols?: () => ReturnType<GameView['cubeSymbolStatus']> }).__cubeSymbols = () =>
      this.view.cubeSymbolStatus();
    // Proof helper: on-screen position and size (CSS px) of each lock stone body, padlock symbol and cube edge.
    (window as unknown as { __lockStoneScreens?: () => unknown }).__lockStoneScreens = () => this.view.lockStoneScreens();
    (window as unknown as { __shotScreens?: () => { slot: number; k: number; x: number; y: number }[] }).__shotScreens = () =>
      this.view.shotScreens();
    (window as unknown as { __pulseForce?: (p: number | null) => void }).__pulseForce = (p: number | null) => {
      this.pulseForce = p;
      // A forced strength also freezes the running step, so a proof can measure and capture without racing the 2 s timer.
      this.pulseHold = p === null || !this.pulse || !this.state ? null : this.state.tick - this.pulse.startTick;
    };
    // Proof helper: draw the current state again at the current size and pixel ratio, without advancing time.
    (window as unknown as { __redraw?: () => void }).__redraw = () => this.redraw();
    // Proof helper: turn the shape to a fixed angle (radians) and hold it there, so a capture does not depend on its duration.
    (window as unknown as { __setShapeAngle?: (angle: number) => void }).__setShapeAngle = (angle: number) => {
      if (!this.state) return;
      this.state.dragAngle += angle - this.state.angle;
      this.state.angle = angle;
      this.state.dragPauseTicks = Number.MAX_SAFE_INTEGER;
    };
    // Proof helper: projected 2D screen bounding box (CSS px) of the shape at the given or current rotation.
    (
      window as unknown as {
        __shapeScreenBox?: (angle?: number, tilt?: number) => { left: number; top: number; right: number; bottom: number } | null;
      }
    ).__shapeScreenBox = (angle?: number, tilt?: number) => this.view.shapeScreenBox(angle, tilt);
    // Proof helper: skip WebGL draw calls while fast-forwarding on the fake clock; simulation, DOM and effects still advance.
    (window as unknown as { __setSkipRender?: (skip: boolean) => void }).__setSkipRender = (skip: boolean) => {
      this.skipRender = skip;
    };
    // Proof helper: inspect seam sealing from fixed angles with uniform cubes and high-contrast background.
    (
      window as unknown as {
        __seamInspect?: (opts: { cubeHex: number; bgHex: number; angle: number; tilt: number; hidePlugs?: boolean } | null) => void;
      }
    ).__seamInspect = (opts) => this.view.setSeamInspect(opts);

    if (opts.tutorial) {
      this.startTutorial();
    } else if (opts.bonusDemo) {
      this.startLevel(getBonusDemoLevel());
    } else if (opts.special) {
      const special = getSpecialLevelBySlug(opts.special);
      if (special) this.startSpecialLevel(special);
    } else if (opts.level !== undefined) {
      const level = getLevel(opts.level);
      if (level) this.startLevel(level);
    } else if (shouldAutoStartTutorial(localStorage, Object.keys(loadProgress(localStorage).stars).length)) {
      this.startTutorial();
    }
  }

  private get pvpActive(): boolean {
    return this.pvpSession !== null;
  }

  /**
   * Whether item use and finds write back to `wallet.v1.items`. Not with a proof start inventory
   * (`?items=`), in the tutorial (isolated wallet), in PvP (match-local items) or in rockets-only (infinite rockets).
   */
  private persistsItems(state: GameState): boolean {
    return !this.opts.items && !this.tutorial && !this.pvpActive && state.mode === 'normal';
  }

  private isPvpInputBlocked(): boolean {
    return this.pvpSession !== null && this.pvpSession.snapshot().phase !== 'playing';
  }

  private applySettings(): void {
    this.audio.muted = !this.settings.sound;
    setVibrationEnabled(this.settings.vibration);
    this.root.dataset.colorSymbols = String(this.settings.colorSymbols);
    this.view.setColorSymbols(this.settings.colorSymbols);
    const showPerf = Boolean(this.opts.perf || this.settings.perf);
    if (showPerf && !this.perf) {
      this.perf = new PerfOverlay(this.root);
    } else if (!showPerf && this.perf) {
      this.perf.dispose();
      this.perf = null;
    }
    if (this.state) {
      this.renderDom(this.state);
      this.redraw();
    }
  }

  private syncPaused(): void {
    const shouldPause = this.lifecyclePaused || (this.isModalOpen() && this.root.dataset.screen === 'game');
    if (shouldPause !== this.paused) this.setPaused(shouldPause);
  }

  private setPaused(paused: boolean): void {
    this.paused = paused;
    this.root.dataset.paused = String(paused);
    // A finger lift during the pause is dropped by input(): let go of the shape now.
    if (paused && this.state) releaseShape(this.state);
    if (paused) this.endAim(null);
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

  private isReducedMotion(): boolean {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  private cancelCardAnim(card: HTMLElement): void {
    const prev = this.cardAnims.get(card);
    if (!prev) return;
    this.cardAnims.delete(card);
    this.activeAnims.delete(prev);
    prev.cancel();
  }

  private cancelRecoil(card: HTMLElement): void {
    const prev = this.recoilAnims.get(card);
    if (prev) {
      this.recoilAnims.delete(card);
      for (const anim of prev) {
        this.activeAnims.delete(anim);
        anim.cancel();
      }
    }
    card.classList.remove('recoiling');
  }

  private cancelAllAnims(): void {
    this.shopCleanup?.();
    this.shopCleanup = null;
    for (const anim of [...this.activeAnims]) anim.cancel();
    for (const card of this.recoilAnims.keys()) card.classList.remove('recoiling');
    this.activeAnims.clear();
    this.cardAnims.clear();
    this.recoilAnims.clear();
  }

  /** Restart a short barrel kick + carriage wobble on the firing cannon; disabled under reduced motion. */
  private recoilCannon(slot: number): void {
    if (this.isReducedMotion()) return;
    const card = this.slotEls[slot]?.querySelector<HTMLElement>('.cannon');
    if (!card) return;
    this.cancelRecoil(card);
    const rig = card.querySelector<HTMLElement>('.cannon-rig') ?? card;
    const barrel = card.querySelector<HTMLElement>('.barrel');
    const duration = RECOIL_ANIM_MS / this.speed;
    const anims: Animation[] = [];
    const start = (target: HTMLElement, keyframes: Keyframe[]) => {
      if (typeof target.animate !== 'function') return;
      const anim = target.animate(keyframes, { duration, easing: 'cubic-bezier(0.22, 0.9, 0.32, 1)' });
      if (!anim) return;
      anims.push(anim);
      this.activeAnims.add(anim);
      if (this.paused) anim.pause?.();
    };
    start(rig, [
      { transform: 'translateY(0) scale(1, 1) rotate(0deg)', offset: 0 },
      { transform: 'translateY(6px) scale(1.05, 0.93) rotate(-4deg)', offset: 0.22 },
      { transform: 'translateY(2px) scale(0.98, 1.02) rotate(2.8deg)', offset: 0.56 },
      { transform: 'translateY(-0.5px) scale(1.01, 0.99) rotate(-1deg)', offset: 0.82 },
      { transform: 'translateY(0) scale(1, 1) rotate(0deg)', offset: 1 },
    ]);
    if (barrel) {
      start(barrel, [
        { transform: 'translateY(0) scaleY(1)', offset: 0 },
        { transform: 'translateY(10px) scaleY(0.8)', offset: 0.2 },
        { transform: 'translateY(2px) scaleY(0.96)', offset: 0.65 },
        { transform: 'translateY(0) scaleY(1)', offset: 1 },
      ]);
    }
    if (anims.length === 0) return;
    card.classList.add('recoiling');
    this.recoilAnims.set(card, anims);
    const primary = anims[0]!;
    const cleanup = () => {
      for (const anim of anims) this.activeAnims.delete(anim);
      if (this.recoilAnims.get(card) === anims) {
        this.recoilAnims.delete(card);
        card.classList.remove('recoiling');
      }
    };
    primary.onfinish = cleanup;
    primary.oncancel = cleanup;
  }

  /** Project a visible surface cube to CSS screen coordinates and verify pickCube hits it. */
  private pickableCubeScreen(targetMark?: CellMarkId): { x: number; y: number } | null {
    const state = this.state;
    if (!state) return null;
    const cx = this.stage ? this.stage.x + this.stage.width / 2 : window.innerWidth / 2;
    const cy = this.stage ? this.stage.y + this.stage.height / 2 : window.innerHeight * 0.37;
    const sx = state.grid.size.x;
    const sxz = sx * state.grid.size.z;
    const targets: { x: number; y: number; z: number; sx: number; sy: number }[] = [];
    if (targetMark) {
      for (const idx of state.marks[targetMark]) {
        const ty = (idx / sxz) | 0;
        const rem = idx - ty * sxz;
        const tz = (rem / sx) | 0;
        const tx = rem - tz * sx;
        const tp = this.view.cubeScreen({ x: tx, y: ty, z: tz }, state.angle, state.tilt);
        targets.push({ x: tx, y: ty, z: tz, sx: tp.x, sy: tp.y });
      }
    }
    let best: { x: number; y: number; dist: number } | null = null;
    for (const entry of PALETTE) {
      state.grid.forEachSurfaceCell(entry.id, (_i, x, y, z) => {
        const p = this.view.cubeScreen({ x, y, z }, state.angle, state.tilt);
        if (p.x < 16 || p.x > window.innerWidth - 16 || p.y < 60 || p.y > window.innerHeight - 160) return;
        let dist = Math.hypot(p.x - cx, p.y - cy);
        if (targets.length > 0) {
          if (targetMark === 'treasure') {
            // Aim along the camera ray to the core centre, staying outside blast radius (d^2 > 4) of the core centre
            // so covering layers are stripped while the treasure core stays intact and camera-visible.
            const core = targets[0]!;
            const d2 = (x - core.x) ** 2 + (y - core.y) ** 2 + (z - core.z) ** 2;
            if (d2 <= 4) return;
            dist = Math.hypot(p.x - core.sx, p.y - core.sy);
          } else {
            let minSq = Infinity;
            for (const t of targets) {
              const d2 = (x - t.x) ** 2 + (y - t.y) ** 2 + (z - t.z) ** 2;
              if (d2 < minSq) minSq = d2;
            }
            dist = minSq;
          }
        }
        if (best && dist >= best.dist) return;
        const picked = this.view.pickCube(p.x, p.y);
        if (picked && (!targetMark || (picked.x === x && picked.y === y && picked.z === z))) {
          best = { x: Math.round(p.x), y: Math.round(p.y), dist };
        }
      });
    }
    return best ? { x: (best as { x: number; y: number }).x, y: (best as { x: number; y: number }).y } : null;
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

  private redraw(draw = true): void {
    this.resize();
    if (this.state) this.view.render(Math.min(1, this.acc / DT), 0, this.slotOrigins, this.itemOrigins, draw);
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.stage = this.measureStage(w, h);
    this.view.resize(w, h, this.stage);
    this.updateSlotOrigins();
    this.syncTutorialUi();
  }

  /** Free area for the shape in tablet layouts or phones with a two-column item bar; undefined otherwise. */
  private measureStage(w: number, h: number): StageRect | undefined {
    if (this.root.dataset.screen !== 'game') return undefined;
    const layout = screenLayout(w, h);
    const twoColBar = layout === 'phone' && this.itemBar.classList.contains('two-col') && getComputedStyle(this.itemBar).display === 'grid';
    if (layout === 'phone' && !twoColBar) return undefined;
    let hudBottom = 0;
    for (const e of this.gameScreen.querySelectorAll<HTMLElement>('.hud, .pvp-hud, .bonus-hud')) {
      const r = e.getBoundingClientRect();
      if (r.height > 0) hudBottom = Math.max(hudBottom, r.bottom);
    }
    if (hudBottom === 0) return undefined;
    const bar = this.itemBar.getBoundingClientRect();
    let boardLeft = w;
    let boardTop = h;
    for (const e of this.gameScreen.querySelectorAll<HTMLElement>('.board, .slot, .cell')) {
      const r = e.getBoundingClientRect();
      if (r.width === 0) continue;
      boardLeft = Math.min(boardLeft, r.left);
      boardTop = Math.min(boardTop, r.top);
    }
    return stageRect(layout, w, h, { hudBottom, barRight: bar.width > 0 ? bar.right : 0, boardLeft, boardTop, twoColBar });
  }

  private updateSlotOrigins(): void {
    this.slotOrigins = this.slotEls.map((s) => {
      const r = s.getBoundingClientRect();
      return this.view.screenToWorld(r.left + r.width / 2, r.top + r.height * 0.3);
    });
    this.itemOrigins = {};
    for (const [id, { slot }] of this.itemEls) {
      const r = slot.getBoundingClientRect();
      this.itemOrigins[id] = this.view.screenToWorld(r.left + r.width / 2, r.top + r.height / 2);
    }
    const c = this.view.worldToScreen({ x: 0, y: 0, z: 0 });
    this.root.dataset.shapeCenter = JSON.stringify([Math.round(c.x), Math.round(c.y)]);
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
    this.closeModals();
    this.cleanupPvpSession();
    this.endAim(null);
    window.clearTimeout(this.winTimer);
    this.winAwarded = false;
    this.tutorial = null;
    this.activeSpecial = null;
    this.state = null;
    this.bonusHud.hidden = true;
    this.pvpHud.hidden = true;
    this.pvpCountdownOverlay.hidden = true;
    this.endspurtBanner.hidden = true;
    this.comboBanner.hidden = true;
    this.sandstormHud.hidden = true;
    this.sandstormVeil.hidden = true;
    this.boardEl.classList.remove('turbo-fire');
    for (const s of this.slotEls) s.classList.remove('combo-fire');
    this.cancelAllAnims();
    this.itemLoc.clear();
    this.renderCache = new WeakMap();
    this.boardReady = false;
    this.root.dataset.screen = 'list';
    delete this.root.dataset.world;
    this.root.dataset.mode = '';
    this.root.dataset.status = '';
    this.root.dataset.endspurt = '';
    this.root.dataset.colorCombo = '';
    this.root.dataset.colorCombos = '';
    this.root.dataset.fireRateNormal = '';
    this.root.dataset.fireRateEndspurt = '';
    this.root.dataset.tick = '';
    this.root.dataset.bonusTime = '';
    this.root.dataset.bonusCoins = '';
    this.root.dataset.coinCubes = '';
    this.root.dataset.coinChain = '';
    this.root.dataset.timeCubes = '';
    this.root.dataset.treasureCubes = '';
    this.root.dataset.treasureExposed = '';
    this.root.dataset.treasureVisible = '';
    this.root.dataset.timeBonuses = '';
    this.root.dataset.twoStageLeft = '';
    this.root.dataset.iceLeft = '';
    this.root.dataset.stageHits = '';
    this.root.dataset.iceBreaks = '';
    this.root.dataset.lockStonesLeft = '';
    this.root.dataset.lockStonesUnlocked = '';
    this.root.dataset.clams = '';
    this.root.dataset.clamsOpen = '';
    this.root.dataset.shields = '';
    this.root.dataset.shieldCells = '';
    this.root.dataset.lockedColumn = '';
    this.root.dataset.lockedColumnColor = '';
    this.root.dataset.columnUnlocks = '';
    this.root.dataset.sandstorm = '';
    this.root.dataset.sandstormTicks = '';
    this.root.dataset.sandstormStarts = '';
    this.root.dataset.sandstormEnds = '';
    this.root.dataset.cubeColors = '';
    this.root.dataset.elapsedMs = '';
    this.root.dataset.pvpPhase = '';
    this.root.dataset.pvpOpponent = '';
    this.root.dataset.pvpView = '';
    this.syncTutorialUi();
    const progress = loadProgress(localStorage);
    const wallet = loadWallet(localStorage);
    const lastLevelId = LEVEL_SPECS[LEVEL_SPECS.length - 1]?.id;
    let tapCounter = createTapCounter();
    this.worldNavObserver?.disconnect();
    this.worldNavObserver = null;
    this.listScreen.replaceChildren();
    const listBar = el('div', 'list-bar');
    listBar.append(makeCoinBalanceEl(wallet.coins), this.makeSettingsButton());
    this.listScreen.append(listBar, el('h1', 'title', 'Color Cannons'));
    const pvpSection = el('div', 'pvp-entry-section');
    const pvpBtn = el('button', 'pvp-entry-btn');
    pvpBtn.type = 'button';
    pvpBtn.dataset.pvpEntry = '1';
    const pvpIcon = el('span', 'pvp-entry-icon');
    pvpIcon.innerHTML = pvpEntryIconSvg();
    pvpBtn.append(pvpIcon, el('span', 'pvp-entry-name', 'Online PvP'), el('span', 'pvp-entry-sub', 'Gegen Freund spielen'));
    pvpBtn.addEventListener('click', () => {
      tapCounter = createTapCounter();
      this.audio.play('tap');
      this.showPvpEntry();
    });
    pvpSection.append(pvpBtn);
    this.listScreen.append(pvpSection);
    const seenIds = loadSeen(localStorage);
    const makeSpecialButton = (spec: SpecialLevelSpec): HTMLButtonElement => {
      const open = this.allOpen || isSpecialUnlocked(progress, spec.unlockAfterLevel, localStorage);
      const b = el('button', `special-btn${open ? '' : ' locked'}`);
      b.type = 'button';
      b.dataset.special = spec.slug;
      b.dataset.level = String(spec.id);
      const icon = el('span', 'special-icon');
      icon.innerHTML = specialIconSvg(spec.icon);
      const stars = progress.stars[spec.id];
      const sub = stars !== undefined ? starText(stars) : open ? spec.subtitle : `Ab Level ${spec.unlockAfterLevel}`;
      const specialMeta = el('span', 'special-meta');
      specialMeta.append(el('span', 'special-stars', sub));
      const specialBestMs = progress.bestTimeMs[spec.id];
      if (specialBestMs !== undefined) {
        const timeEl = el('span', 'level-time', formatLevelTime(specialBestMs));
        timeEl.dataset.bestTimeMs = String(specialBestMs);
        specialMeta.append(timeEl);
      }
      const specialLabel = levelLabel(spec.id);
      b.append(icon, el('span', 'special-name', spec.name), ...(specialLabel ? [makeLevelLabelEl(specialLabel)] : []), specialMeta);
      const specialMechs = this.mechStripEl(tileMechanics(spec.levelSpec, spec.mode, seenIds));
      if (specialMechs) b.append(specialMechs);
      if (!open) b.setAttribute('aria-disabled', 'true');
      b.addEventListener('click', () => {
        if (!open) return;
        tapCounter = createTapCounter();
        this.audio.play('tap');
        this.startSpecialLevel(spec);
      });
      return b;
    };
    const groups = groupSpecsByWorld(LEVEL_SPECS);
    const isSpecOpen = (id: number) => this.allOpen || isUnlocked(progress, id, localStorage);
    const targetLevelId = nextPlayableLevelId(LEVEL_SPECS, progress.stars, isSpecOpen);
    const activeWorldId = worldForLevel(targetLevelId).id;
    const sectionEls = new Map<number, HTMLElement>();
    const pillEls = new Map<number, HTMLButtonElement>();
    const setActiveWorld = (worldId: number): void => {
      for (const [id, pill] of pillEls) {
        const active = id === worldId;
        pill.classList.toggle('active', active);
        if (active) pill.setAttribute('aria-current', 'true');
        else pill.removeAttribute('aria-current');
      }
    };

    if (groups.length > 1) {
      const worldNav = el('nav', 'world-nav');
      worldNav.setAttribute('aria-label', 'Welten');
      const syncWorldNavHeight = (): void => {
        const h = Math.ceil(worldNav.getBoundingClientRect().height);
        if (h > 0) this.listScreen.style.setProperty('--world-nav-h', `${h}px`);
      };
      for (const group of groups) {
        const pill = el('button', 'world-pill');
        pill.type = 'button';
        pill.dataset.world = String(group.world.id);
        pill.append(
          el('span', 'world-pill-label', `Welt ${group.world.id}`),
          el('span', 'world-pill-range', `${group.start}–${group.end}`),
        );
        pill.addEventListener('click', () => {
          tapCounter = createTapCounter();
          this.audio.play('tap');
          setActiveWorld(group.world.id);
          syncWorldNavHeight();
          const section = sectionEls.get(group.world.id);
          section?.scrollIntoView?.({
            behavior: this.isReducedMotion() ? 'auto' : 'smooth',
            block: 'start',
          });
        });
        pillEls.set(group.world.id, pill);
        worldNav.append(pill);
      }
      setActiveWorld(activeWorldId);
      this.listScreen.append(worldNav);
      syncWorldNavHeight();
      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(syncWorldNavHeight);
        ro.observe(worldNav);
        this.worldNavObserver = ro;
      }
    }

    let targetBtn: HTMLButtonElement | null = null;
    for (const group of groups) {
      const section = el('section', 'world-section');
      section.dataset.world = String(group.world.id);
      // World palette as CSS variables (--wc0..--wc5, index = ColorId) for themed list styling.
      paletteHex(group.world.id).forEach((hex, i) => {
        section.style.setProperty(`--wc${i}`, hexCss(hex));
      });
      const earnedStars = group.specs.reduce((sum, s) => sum + (progress.stars[s.id] ?? 0), 0);
      const maxStars = group.specs.length * 3;
      const header = el('div', 'world-header');
      const title = el('h2', 'world-title');
      title.append(el('span', 'world-kicker', `Welt ${group.world.id}`), ' ', el('span', 'world-theme', group.world.name));
      header.append(title, el('span', 'world-meta', `${group.start}–${group.end} · ★ ${earnedStars}/${maxStars}`));
      section.append(header);

      const worldSpecials = getSpecialLevelsForWorld(group.world.id);
      if (worldSpecials.length > 0) {
        const specialGrid = el('div', 'special-grid');
        for (const spec of worldSpecials) {
          specialGrid.append(makeSpecialButton(spec));
        }
        section.append(specialGrid);
      }

      const grid = el('div', 'level-grid');
      for (const spec of group.specs) {
        const open = isSpecOpen(spec.id);
        const isCurrent = spec.id === targetLevelId && (targetLevelId > 1 || Object.keys(progress.stars).length > 0);
        const b = el('button', `level-btn${open ? '' : ' locked'}${isCurrent ? ' current' : ''}`);
        b.dataset.level = String(spec.id);
        if (isCurrent) b.dataset.current = '1';
        const label = levelLabel(spec.id);
        b.append(
          el('span', 'level-num', String(spec.id)),
          el('span', 'level-name', spec.name),
          ...(label ? [makeLevelLabelEl(label)] : []),
        );
        const stars = progress.stars[spec.id];
        const meta = el('span', 'level-meta');
        meta.append(el('span', 'level-stars', stars === undefined ? (open ? '' : 'gesperrt') : starText(stars)));
        const bestMs = progress.bestTimeMs[spec.id];
        if (bestMs !== undefined) {
          const timeEl = el('span', 'level-time', formatLevelTime(bestMs));
          timeEl.dataset.bestTimeMs = String(bestMs);
          meta.append(timeEl);
        }
        b.append(meta);
        // Locked tiles show their symbols too (preview of what is coming), dimmed with the whole tile.
        const mechs = this.mechStripEl(tileMechanics(spec, spec.kind === 'bonus' ? 'bonus' : 'normal', seenIds));
        if (mechs) b.append(mechs);
        if (!open) b.setAttribute('aria-disabled', 'true');
        b.addEventListener('click', () => {
          if (open) {
            tapCounter = createTapCounter();
            this.audio.play('tap');
            this.openLevel(spec.id);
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
        if (spec.id === targetLevelId) targetBtn = b;
        grid.append(b);
      }
      section.append(grid);
      sectionEls.set(group.world.id, section);
      this.listScreen.append(section);
    }

    if (targetLevelId > 4 && targetBtn) {
      this.listScreen.dataset.autoScrollTarget = String(targetLevelId);
      const btn = targetBtn;
      requestAnimationFrame(() => {
        btn.scrollIntoView?.({ behavior: 'auto', block: 'center' });
      });
    } else {
      delete this.listScreen.dataset.autoScrollTarget;
      this.listScreen.scrollTop = 0;
    }
  }

  // ---------- shop screen ----------

  /** Opens the shop if the player can afford at least one item; bonus levels always skip the shop. */
  private openLevel(levelId: number): void {
    const spec = LEVEL_SPECS.find((s) => s.id === levelId);
    const wallet = loadWallet(localStorage);
    if (spec?.kind !== 'bonus' && canAffordAnyItem(wallet.coins, this.unlockedShopItems())) {
      this.showShop(levelId);
      return;
    }
    const level = getLevel(levelId);
    if (level) this.startLevel(level);
  }

  /** Level is open for the player (progress, unlock-all or the proof's all-open mode). */
  private isLevelOpen = (levelId: number): boolean => this.allOpen || isUnlocked(loadProgress(localStorage), levelId, localStorage);

  /** Items the shop sells: those whose world has its first level open (`unlockWorld`). */
  private unlockedShopItems(): ItemId[] {
    return unlockedItemIds(this.isLevelOpen);
  }

  private showShop(levelId: number, tutorialMode = false): void {
    const spec = tutorialMode ? null : LEVEL_SPECS.find((s) => s.id === levelId);
    if (!tutorialMode && !spec) return;
    this.closeModals();
    this.cleanupPvpSession();
    this.endAim(null);
    window.clearTimeout(this.winTimer);
    this.winOverlay.hidden = true;
    this.winAwarded = false;
    this.activeSpecial = null;
    this.state = null;
    this.cancelAllAnims();
    this.itemLoc.clear();
    this.renderCache = new WeakMap();
    this.boardReady = false;
    this.root.dataset.screen = 'shop';
    delete this.root.dataset.world;
    this.root.dataset.level = tutorialMode ? 'tutorial' : String(spec!.id);
    this.root.dataset.status = '';

    this.shopScreen.replaceChildren();
    const wallet: Wallet =
      tutorialMode && this.tutorial
        ? { coins: this.tutorial.wallet.coins, items: { ...this.tutorial.wallet.items } }
        : loadWallet(localStorage);

    const bar = el('div', 'shop-bar');
    const back = el('button', 'hud-back', '‹');
    back.type = 'button';
    back.setAttribute('aria-label', 'Zurück zur Level-Liste');
    back.addEventListener('click', () => {
      this.audio.play('tap');
      if (this.tutorial) saveTutorialRecord(localStorage, 'skipped');
      this.cleanupPvpSession();
      this.showList();
    });
    const balanceEl = makeCoinBalanceEl(wallet.coins);
    const balanceAmount = balanceEl.querySelector<HTMLElement>('.coin-amount')!;
    if (tutorialMode) {
      const skip = el('button', 'tutorial-skip-btn', 'Abbrechen');
      skip.type = 'button';
      skip.dataset.tutorialSkip = '1';
      skip.addEventListener('click', () => {
        this.audio.play('tap');
        this.skipTutorial();
      });
      bar.append(back, balanceEl, skip, this.makeSettingsButton());
    } else {
      bar.append(back, balanceEl, this.makeSettingsButton());
    }

    const header = el('div', 'shop-header');
    header.append(
      el('div', 'shop-level', tutorialMode ? 'Tutorial · Rakete kaufen' : `Level ${spec!.id} · ${spec!.name}`),
      el('h2', 'shop-title', 'Shop'),
    );

    const list = el('div', 'shop-items');
    const shopItems: readonly ItemId[] = this.unlockedShopItems();
    const rows = new Map<ItemId, { owned: HTMLElement; buy: HTMLButtonElement }>();
    let currentCoins = wallet.coins;
    let displayedCoins = wallet.coins;
    let coinRaf = 0;
    let spendTimer = 0;
    const cardTimers = new Map<HTMLElement, number>();
    const looseTimers = new Set<number>();

    const scheduleTimer = (fn: () => void, ms: number): number => {
      const id = window.setTimeout(() => {
        looseTimers.delete(id);
        fn();
      }, ms);
      looseTimers.add(id);
      return id;
    };

    const clearCardTimer = (card: HTMLElement) => {
      const prev = cardTimers.get(card);
      if (prev !== undefined) {
        window.clearTimeout(prev);
        cardTimers.delete(card);
      }
    };

    this.shopCleanup = () => {
      if (coinRaf) {
        cancelAnimationFrame(coinRaf);
        coinRaf = 0;
      }
      if (spendTimer) {
        window.clearTimeout(spendTimer);
        spendTimer = 0;
      }
      for (const id of cardTimers.values()) window.clearTimeout(id);
      cardTimers.clear();
      for (const id of looseTimers) window.clearTimeout(id);
      looseTimers.clear();
    };

    const animateCoins = (fromCoins: number, toCoins: number) => {
      balanceEl.setAttribute('aria-label', `${toCoins} Münzen`);
      if (spendTimer) window.clearTimeout(spendTimer);
      balanceEl.classList.remove('is-spending');
      void balanceEl.offsetWidth;
      balanceEl.classList.add('is-spending');
      spendTimer = window.setTimeout(() => {
        spendTimer = 0;
        balanceEl.classList.remove('is-spending');
      }, SHOP_REJECT_ANIM_MS);

      const spent = fromCoins - toCoins;
      if (this.isReducedMotion() || spent <= 0) {
        if (coinRaf) {
          cancelAnimationFrame(coinRaf);
          coinRaf = 0;
        }
        displayedCoins = toCoins;
        balanceAmount.textContent = String(toCoins);
        return;
      }

      const delta = el('span', 'shop-coin-delta', `-${spent}`);
      delta.setAttribute('aria-hidden', 'true');
      balanceEl.append(delta);
      scheduleTimer(() => delta.remove(), SHOP_PURCHASE_ANIM_MS);

      if (coinRaf) cancelAnimationFrame(coinRaf);
      const startVal = displayedCoins;
      const startTime = performance.now();
      const tickCoins = (now: number) => {
        const t = Math.min(1, Math.max(0, (now - startTime) / SHOP_COIN_COUNTDOWN_MS));
        const eased = 1 - (1 - t) * (1 - t);
        displayedCoins = Math.round(startVal + (toCoins - startVal) * eased);
        balanceAmount.textContent = String(displayedCoins);
        if (t < 1) {
          coinRaf = requestAnimationFrame(tickCoins);
        } else {
          coinRaf = 0;
          displayedCoins = toCoins;
          balanceAmount.textContent = String(toCoins);
        }
      };
      coinRaf = requestAnimationFrame(tickCoins);
    };

    const triggerPurchaseFeedback = (
      card: HTMLElement,
      owned: HTMLElement,
      buy: HTMLButtonElement,
      prevCoins: number,
      nextCoins: number,
    ) => {
      clearCardTimer(card);
      card.classList.remove('is-purchased', 'is-rejected');
      buy.classList.remove('is-rejected');
      owned.classList.remove('is-pop');
      void card.offsetWidth;
      card.classList.add('is-purchased');
      owned.classList.add('is-pop');
      const timer = window.setTimeout(() => {
        cardTimers.delete(card);
        card.classList.remove('is-purchased');
        owned.classList.remove('is-pop');
      }, SHOP_PURCHASE_ANIM_MS);
      cardTimers.set(card, timer);

      if (!this.isReducedMotion()) {
        const badge = el('span', 'shop-float-plus', '+1');
        badge.setAttribute('aria-hidden', 'true');
        const cardRect = card.getBoundingClientRect();
        const buyRect = buy.getBoundingClientRect();
        const ownedRect = owned.getBoundingClientRect();
        if (cardRect.width > 0 && buyRect.width > 0 && ownedRect.width > 0) {
          const startX = buyRect.left - cardRect.left + buyRect.width / 2;
          const startY = buyRect.top - cardRect.top + buyRect.height / 2;
          const endX = ownedRect.left - cardRect.left + ownedRect.width / 2;
          const endY = ownedRect.top - cardRect.top + ownedRect.height / 2;
          badge.style.left = `${startX}px`;
          badge.style.top = `${startY}px`;
          badge.style.setProperty('--dx', `${endX - startX}px`);
          badge.style.setProperty('--dy', `${endY - startY}px`);
        }
        card.append(badge);
        scheduleTimer(() => badge.remove(), SHOP_PURCHASE_ANIM_MS);
      }

      animateCoins(prevCoins, nextCoins);
    };

    const triggerRejectFeedback = (card: HTMLElement, owned: HTMLElement, buy: HTMLButtonElement) => {
      clearCardTimer(card);
      card.classList.remove('is-purchased', 'is-rejected');
      buy.classList.remove('is-rejected');
      owned.classList.remove('is-pop');
      void card.offsetWidth;
      card.classList.add('is-rejected');
      buy.classList.add('is-rejected');
      const timer = window.setTimeout(() => {
        cardTimers.delete(card);
        card.classList.remove('is-rejected');
        buy.classList.remove('is-rejected');
      }, SHOP_REJECT_ANIM_MS);
      cardTimers.set(card, timer);
    };

    const sync = (w: Wallet, animateCoinDrop = false) => {
      currentCoins = w.coins;
      if (!animateCoinDrop) {
        displayedCoins = w.coins;
        balanceAmount.textContent = String(w.coins);
        balanceEl.setAttribute('aria-label', `${w.coins} Münzen`);
      }
      for (const id of shopItems) {
        const entry = rows.get(id);
        if (!entry) continue;
        const count = w.items[id] ?? 0;
        entry.owned.textContent = `${count}×`;
        const cantAfford = w.coins < ITEMS[id].price;
        entry.buy.classList.toggle('cant-afford', cantAfford);
        if (cantAfford) entry.buy.setAttribute('aria-disabled', 'true');
        else entry.buy.removeAttribute('aria-disabled');
      }
    };

    for (const id of shopItems) {
      const def = ITEMS[id];
      const card = el('div', 'shop-item');
      card.dataset.item = id;

      const icon = el('div', 'shop-item-icon');
      icon.innerHTML = itemSvg(id);

      const info = el('div', 'shop-item-info');
      const head = el('div', 'shop-item-head');
      const owned = el('span', 'shop-item-owned', '0×');
      head.append(el('span', 'shop-item-name', def.name), owned);
      info.append(head, el('div', 'shop-item-effect', def.effect));

      const buy = el('button', 'shop-buy');
      buy.type = 'button';
      buy.dataset.item = id;
      buy.setAttribute('aria-label', `${def.name} kaufen für ${def.price} Münzen`);
      const coinIcon = el('span', 'coin-icon');
      coinIcon.innerHTML = coinSvg();
      buy.append(coinIcon, el('span', 'shop-buy-price', String(def.price)));
      buy.addEventListener('click', () => {
        if (tutorialMode && this.tutorial) {
          if (!isTutorialActionAllowed(this.tutorial, { type: 'shopBuy', item: id })) {
            this.onTutorialBlocked();
            return;
          }
          const prevCoins = currentCoins;
          this.audio.play('purchase');
          vibrate(HAPTICS.purchase);
          this.advanceTutorialAction({ type: 'shopBuy', item: id });
          if (this.tutorial) {
            const nextWallet = { coins: this.tutorial.wallet.coins, items: { ...this.tutorial.wallet.items } };
            sync(nextWallet, true);
            triggerPurchaseFeedback(card, owned, buy, prevCoins, nextWallet.coins);
          }
          return;
        }
        const prevCoins = currentCoins;
        const res = buyItem(localStorage, id);
        if (!res.ok) {
          this.audio.play('blocked');
          vibrate(HAPTICS.blocked);
          triggerRejectFeedback(card, owned, buy);
          return;
        }
        this.audio.play('purchase');
        vibrate(HAPTICS.purchase);
        sync(res.wallet, true);
        triggerPurchaseFeedback(card, owned, buy, prevCoins, res.wallet.coins);
      });

      card.append(icon, info, buy);
      list.append(card);
      rows.set(id, { owned, buy });
    }

    sync(wallet);

    const footer = el('div', 'shop-footer');
    const startBtn = el('button', 'btn shop-start', 'Start');
    startBtn.type = 'button';
    startBtn.addEventListener('click', () => {
      if (tutorialMode && this.tutorial) {
        if (!isTutorialActionAllowed(this.tutorial, { type: 'shopStart' })) {
          this.onTutorialBlocked();
          return;
        }
        this.audio.play('tap');
        this.advanceTutorialAction({ type: 'shopStart' });
        return;
      }
      this.audio.play('tap');
      const level = getLevel(spec!.id);
      if (level) this.startLevel(level);
    });
    footer.append(startBtn);

    const fresh = !tutorialMode && !this.pvpActive && !this.opts.autoplay ? this.freshMechanicsRow(levelId) : null;
    this.shopScreen.append(bar, header, ...(fresh ? [fresh] : []), list, footer);
    if (tutorialMode) {
      requestAnimationFrame(() => this.syncTutorialUi());
    } else if (!this.pvpActive && !this.opts.autoplay) {
      this.introduceShopItems(shopItems);
    }
  }

  /** First shop visit after an unlock: one card per item not seen yet (`item:<id>` in seen.v1, `*` = all seen). */
  private introduceShopItems(unlocked: readonly ItemId[]): void {
    const seen = loadSeen(localStorage);
    if (seen.has(SEEN_ALL)) return;
    const fresh = unlocked.filter((id) => !seen.has(itemSeenId(id)));
    if (fresh.length > 0) this.openMechanicCards(fresh.map(itemCard), 'intro');
  }

  // ---------- game screen ----------

  /** (Re)builds slot and waiting-row cells for `lanes`; no-op when the layout is unchanged. */
  private buildLanes(lanes: readonly Lane[]): void {
    if (lanes === this.boardLanes) return;
    this.boardLanes = lanes;
    const grid = laneGrid(
      lanes.map((l) => l.yaw),
      LANES.map((l) => l.yaw),
    );
    const slots = this.slotsEl;
    slots.replaceChildren();
    this.slotEls.length = 0;
    slots.style.gridTemplateColumns = grid.template;
    for (let i = 0; i < lanes.length; i++) {
      const s = el('div', 'slot');
      s.dataset.slot = String(i);
      this.bindSlotGesture(s, i);
      slots.append(s);
      styleLane(s, i, grid.columns[i]!, lanes);
      this.slotEls.push(s);
    }
    for (const r of [0, 1] as const) {
      const row = this.rowContainers[r];
      row.replaceChildren();
      this.rowEls[r].length = 0;
      row.style.gridTemplateColumns = grid.template;
      for (let c = 0; c < lanes.length; c++) {
        const cell = el('div', 'cell');
        cell.dataset.col = String(c);
        styleLane(cell, c, grid.columns[c]!, lanes);
        this.bindRowGesture(cell, c, r === 0);
        row.append(cell);
        this.rowEls[r].push(cell);
      }
    }
    this.lastShotTickBySlot = Array<number | null>(lanes.length).fill(null);
  }

  private buildGameScreen(): void {
    const hud = this.hudEl;
    const back = el('button', 'hud-back', '‹');
    back.setAttribute('aria-label', 'Zurück zur Level-Liste');
    back.addEventListener('click', () => {
      this.audio.play('tap');
      if (this.tutorial) saveTutorialRecord(localStorage, 'skipped');
      this.cleanupPvpSession();
      this.showList();
    });
    const mid = el('div', 'hud-mid');
    const hudSub = el('div', 'hud-sub');
    this.hudLabel.hidden = true;
    this.keyHud.hidden = true;
    hudSub.append(this.hudLeft, this.keyHud, this.hudLabel);
    mid.append(this.hudName, hudSub);
    this.tutorialSkipBtn.type = 'button';
    this.tutorialSkipBtn.dataset.tutorialSkip = '1';
    this.tutorialSkipBtn.hidden = true;
    this.tutorialSkipBtn.addEventListener('click', () => {
      this.audio.play('tap');
      this.skipTutorial();
    });
    this.infoBtn.type = 'button';
    this.infoBtn.hidden = true;
    this.infoBtn.setAttribute('aria-label', 'Blöcke und Regeln dieses Levels');
    this.infoBtn.addEventListener('click', () => {
      this.audio.play('tap');
      const state = this.state;
      if (state) this.openMechanicCards(mechanicsOf(state.level, state.mode), 'info');
    });
    hud.append(back, mid, this.hudStars, this.tutorialSkipBtn, this.infoBtn, this.makeSettingsButton());

    const board = this.boardEl;
    this.endspurtBanner.setAttribute('role', 'status');
    this.endspurtBanner.setAttribute('aria-live', 'polite');
    this.endspurtBanner.innerHTML = `${turboSvg()}<span>Endspurt!</span>`;
    this.endspurtBanner.hidden = true;
    this.comboBanner.setAttribute('role', 'status');
    this.comboBanner.setAttribute('aria-live', 'polite');
    this.comboBanner.append(this.comboDot, this.comboText);
    this.comboBanner.hidden = true;
    this.mechToast.hidden = true;
    this.mechToast.setAttribute('role', 'status');
    this.mechToast.setAttribute('aria-live', 'polite');
    this.pickHint.hidden = true;
    this.pickHint.setAttribute('role', 'status');
    board.append(this.mechToast, this.endspurtBanner, this.comboBanner, this.pickHint);
    board.append(this.slotsEl, this.rowContainers[0], this.rowContainers[1]);
    this.buildLanes(LANES);
    for (const id of [...ITEM_IDS, ...SPECIAL_ITEM_IDS] as const) {
      const def = isSpecialItem(id) ? SPECIAL_ITEM_DEFS[id] : ITEMS[id];
      const slot = el('div', 'item-slot empty');
      slot.dataset.item = id;
      slot.setAttribute('aria-label', def.name);
      slot.innerHTML = isSpecialItem(id) ? specialIconSvg(SPECIAL_ITEM_DEFS[id].icon) : itemSvg(id);
      const count = el('span', 'item-count', '0');
      slot.append(count);
      let timer: HTMLElement | undefined;
      if (id === 'turbo') {
        timer = el('span', 'item-timer');
        timer.hidden = true;
        slot.append(timer);
      }
      if (def.targeting === 'cube') {
        this.bindItemGesture(slot, id);
      } else if (def.targeting === 'cannon' || def.targeting === 'color' || def.targeting === 'slot') {
        slot.addEventListener('click', () => this.beginPick(id as ItemId));
      } else {
        slot.addEventListener('click', () => {
          if (this.tutorial && !isTutorialActionAllowed(this.tutorial, { type: 'useItem', item: id as ItemId })) {
            this.onTutorialBlocked();
            return;
          }
          this.input((s) => useItem(s, id as ItemId));
        });
      }
      this.itemBar.append(slot);
      this.itemEls.set(id, { slot, count, timer });
    }
    this.crosshair.innerHTML = crosshairSvg();
    this.crosshair.hidden = true;
    this.bonusHud.hidden = true;
    this.bonusTimeToast.hidden = true;
    this.bonusTimeToast.setAttribute('role', 'status');
    this.bonusTimeToast.setAttribute('aria-live', 'polite');
    this.bonusChainEl.hidden = true;
    this.bonusChainEl.setAttribute('aria-live', 'polite');
    const bonusCoinIcon = el('span', 'coin-icon');
    bonusCoinIcon.innerHTML = coinSvg();
    this.bonusCoinsEl.append(bonusCoinIcon, el('span', 'bonus-coins-amount', '0'));
    const timerGroup = el('div', 'bonus-hud-group');
    timerGroup.append(this.bonusTimerEl, this.bonusTimeToast);
    const coinsGroup = el('div', 'bonus-hud-group');
    coinsGroup.append(this.bonusChainEl, this.bonusCoinsEl);
    this.bonusHud.append(timerGroup, coinsGroup);
    this.sandstormHud.hidden = true;
    this.sandstormBanner.setAttribute('role', 'status');
    this.sandstormBanner.setAttribute('aria-live', 'polite');
    const sandIcon = el('span', 'sandstorm-icon');
    sandIcon.innerHTML = specialIconSvg('sandstorm');
    this.sandstormBanner.append(sandIcon, this.sandstormTextEl);
    this.sandstormHud.append(this.sandstormBanner);
    this.sandstormVeil.hidden = true;
    this.sandstormVeil.setAttribute('aria-hidden', 'true');
    this.root.style.setProperty('--sandstorm-color', hexCss(SANDSTORM_CUBE_HEX));
    this.pvpHud.hidden = true;
    this.pvpCountdownOverlay.hidden = true;
    const cdCard = el('div', 'pvp-countdown-card');
    cdCard.append(this.pvpCountdownNum, this.pvpCountdownSub);
    this.pvpCountdownOverlay.append(cdCard);
    this.winOverlay.hidden = true;
    this.gameScreen.append(
      hud,
      this.bonusHud,
      this.sandstormHud,
      this.pvpHud,
      this.itemBar,
      board,
      this.sandstormVeil,
      this.fxLayer,
      this.crosshair,
      this.pvpCountdownOverlay,
      this.winOverlay,
    );
    this.bindShapeDrag();
  }

  /**
   * Finger on the free area around the shape rotates (horizontal) and tilts (vertical) it freely
   * without axis lock. On release the shape pauses briefly before auto-spin resumes; tilt persists.
   */
  private bindShapeDrag(): void {
    // x0/y0: pointerdown position; x/y: last applied position. Moves under DRAG_SLOP_PX total do nothing.
    let drag: { id: number; x0: number; y0: number; x: number; y: number; moving: boolean } | null = null;
    const end = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      drag = null;
      this.input((s) => {
        releaseShape(s);
        return true;
      });
    };
    this.gameScreen.addEventListener('pointerdown', (e) => {
      if (drag || (e.target as Element).closest('.board, .hud, .item-bar, .overlay, button')) return;
      drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, moving: false };
      this.gameScreen.setPointerCapture(e.pointerId);
    });
    this.gameScreen.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.moving && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < DRAG_SLOP_PX) return;
      drag.moving = true;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (dx === 0 && dy === 0) return;
      drag.x = e.clientX;
      drag.y = e.clientY;
      const ref = dragRefPx(window.innerWidth, window.innerHeight);
      const dAngle = dragRadians(dx, ref);
      const dTilt = dragRadians(dy, ref);
      if (this.tutorial && !isTutorialActionAllowed(this.tutorial, { type: 'dragShape', deltaRad: Math.hypot(dAngle, dTilt) })) {
        this.onTutorialBlocked();
        return;
      }
      this.input((s) => {
        dragShape(s, dAngle, dTilt);
        return true;
      });
      if (this.tutorial) this.advanceTutorialAction({ type: 'dragShape', deltaRad: Math.hypot(dAngle, dTilt) });
    });
    this.gameScreen.addEventListener('pointerup', end);
    this.gameScreen.addEventListener('pointercancel', end);
    // Capture lost without pointerup (screen hidden, system gesture): let go, or later drags stay blocked.
    this.gameScreen.addEventListener('lostpointercapture', end);
  }

  /**
   * Drag from an item slot: the crosshair follows the finger (AIM_OFFSET_PX above it), the cube under
   * it lights up and the shape stops spinning. Release over a cube uses the item on it; release beside
   * the shape, cancel or lost capture use nothing.
   */
  private bindItemGesture(slotEl: HTMLElement, item: UsableItemId): void {
    slotEl.addEventListener('pointerdown', (e) => {
      const state = this.state;
      if (this.aim || !state || this.bot || this.paused || this.isPvpInputBlocked() || state.status !== 'playing') return;
      if (this.tutorial && !isTutorialActionAllowed(this.tutorial, { type: 'aimItem', item: item as ItemId })) {
        this.onTutorialBlocked();
        return;
      }
      const modeSpec = itemOnlySpec(state.mode);
      const hasStock = modeSpec?.item === item ? true : !isSpecialItem(item) && state.inventory[item] > 0;
      if (!hasStock) {
        this.audio.play('blocked');
        return;
      }
      this.aim = { item, pointerId: e.pointerId, cell: null };
      slotEl.setPointerCapture(e.pointerId);
      slotEl.classList.add('aiming');
      setAiming(state, true);
      this.moveAim(e.clientX, e.clientY);
    });
    slotEl.addEventListener('pointermove', (e) => {
      if (this.aim?.pointerId === e.pointerId) this.moveAim(e.clientX, e.clientY);
    });
    slotEl.addEventListener('pointerup', (e) => {
      if (this.aim?.pointerId !== e.pointerId) return;
      this.moveAim(e.clientX, e.clientY);
      this.endAim(e.pointerId, true);
    });
    slotEl.addEventListener('pointercancel', (e) => this.endAim(e.pointerId));
    // Capture lost without pointerup (screen hidden, system gesture): stop aiming, or the bar stays blocked.
    slotEl.addEventListener('lostpointercapture', (e) => this.endAim(e.pointerId));
  }

  private moveAim(x: number, y: number): void {
    if (!this.aim) return;
    const ax = x;
    const ay = y - AIM_OFFSET_PX;
    this.crosshair.hidden = false;
    this.crosshair.style.transform = `translate(${ax}px, ${ay}px)`;
    this.aim.cell = this.view.pickCube(ax, ay);
    this.crosshair.classList.toggle('on-target', this.aim.cell !== null);
    this.view.setAim(this.aim.cell);
    this.root.dataset.aim = this.aim.cell ? `${this.aim.cell.x},${this.aim.cell.y},${this.aim.cell.z}` : '-';
  }

  /** Stop aiming (`pointerId` null = any pointer). `fire`: use the item on the aimed cube, if any. */
  private endAim(pointerId: number | null, fire = false): void {
    const aim = this.aim;
    if (!aim || (pointerId !== null && aim.pointerId !== pointerId)) return;
    this.aim = null;
    this.crosshair.hidden = true;
    this.itemEls.get(aim.item)?.slot.classList.remove('aiming');
    this.view.setAim(null);
    this.root.dataset.aim = '';
    if (this.state) setAiming(this.state, false);
    const cell = aim.cell;
    if (fire && cell) {
      if (this.tutorial && !isTutorialActionAllowed(this.tutorial, { type: 'useItem', item: aim.item as ItemId })) {
        this.onTutorialBlocked();
        return;
      }
      let ok = false;
      this.input((s) => {
        ok = useItem(s, aim.item, cell);
        return ok;
      });
      if (ok && this.tutorial) this.advanceTutorialAction({ type: 'useItem', item: aim.item as ItemId });
    }
  }

  private bindSlotGesture(slotEl: HTMLElement, slot: number): void {
    let start: { x: number; y: number; t: number; id: number } | null = null;
    let timer = 0;
    const finish = (gesture: Gesture) => {
      start = null;
      window.clearTimeout(timer);
      slotEl.classList.remove('pressing');
      if (gesture === 'discard') {
        if (this.tutorial && !isTutorialActionAllowed(this.tutorial, { type: 'discard', slot })) {
          this.onTutorialBlocked();
          return;
        }
        this.input((s) => discard(s, slot));
      }
    };
    slotEl.addEventListener('pointerdown', (e) => {
      if (start) return; // ignore a second finger
      start = { x: e.clientX, y: e.clientY, t: e.timeStamp, id: e.pointerId };
      slotEl.setPointerCapture(e.pointerId);
      if (this.pick?.item === 'tractor') return;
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
      if (this.pick && this.pickSlot(slot)) {
        finish('none');
        return;
      }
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
      if (this.pick && this.pickCannon(front ? 0 : 1, column)) return;
      if (g === 'up' || (g === 'tap' && front)) {
        if (this.tutorial && !isTutorialActionAllowed(this.tutorial, { type: 'tapFront', column })) {
          this.onTutorialBlocked();
          return;
        }
        let ok = false;
        this.input((s) => {
          ok = tapFront(s, column);
          return ok;
        });
        if (ok && this.tutorial) this.advanceTutorialAction({ type: 'tapFront', column });
      }
    });
    cell.addEventListener('pointercancel', () => (start = null));
    // Capture lost without pointerup: let go, or this cell ignores every later gesture.
    cell.addEventListener('lostpointercapture', () => (start = null));
  }

  /** Apply a player input between ticks, then react to its events. */
  private input(action: (s: GameState) => boolean): void {
    if (!this.state || this.bot || this.paused || this.isPvpInputBlocked()) return;
    action(this.state);
    this.consumeEvents();
  }

  private syncItemBarMode(mode: GameMode): void {
    const modeSpec = itemOnlySpec(mode);
    const bonus = mode === 'bonus';
    this.boardEl.hidden = modeSpec !== null;
    let visibleSlots = 0;
    for (const [id, { slot, count }] of this.itemEls) {
      const stock = isSpecialItem(id) ? 0 : (this.state?.inventory[id] ?? 0);
      const isModeItem = modeSpec?.item === id;
      if (modeSpec) {
        slot.hidden = !isModeItem;
      } else if (isSpecialItem(id)) {
        slot.hidden = true;
      } else if (bonus && !this.opts.items) {
        slot.hidden = id !== 'rocket';
      } else {
        // Locked items stay out of the bar unless the player holds some (proof inventory, old stock).
        slot.hidden = stock <= 0 && !itemUnlocked(id, this.isLevelOpen);
      }
      if (!slot.hidden) visibleSlots++;
      const baseName = isSpecialItem(id) ? SPECIAL_ITEM_DEFS[id].name : ITEMS[id].name;
      slot.setAttribute('aria-label', isModeItem ? ITEM_ONLY_UI[mode as ItemOnlyMode].ariaInfinite : baseName);
      count.classList.toggle('infinite', isModeItem);
    }
    this.itemBar.classList.toggle('two-col', visibleSlots >= 7);
  }

  // ---------- Umfärber, Traktorstrahl and Farb-Beben (choice items) ----------

  /** Tap on a choice item slot: starts the choice (game paused), a second tap cancels. */
  private beginPick(item: ItemId): void {
    const state = this.state;
    if (this.pick) {
      this.cancelPick();
      return;
    }
    if (!state || this.bot || this.paused || this.isPvpInputBlocked() || state.status !== 'playing') return;
    if (this.tutorial && !isTutorialActionAllowed(this.tutorial, { type: 'useItem', item })) {
      this.onTutorialBlocked();
      return;
    }
    if (
      state.inventory[item] <= 0 ||
      state.mode !== 'normal' ||
      (item === 'tractor' ? !state.slots.some((s) => s && s.color !== null) : colorsInPlay(state).length === 0)
    ) {
      this.audio.play('blocked');
      return;
    }
    this.audio.play('tap');
    this.pick = { item, cannon: null };
    this.itemEls.get(item)?.slot.classList.add('picking');
    if (item === 'recolor') {
      this.pickHint.textContent = 'Kanone wählen';
      this.pickHint.hidden = false;
      this.boardEl.classList.add('pick-cannon');
      this.syncPick();
    } else if (item === 'tractor') {
      this.pickHint.textContent = 'Kanone auf einem Platz wählen';
      this.pickHint.hidden = false;
      this.boardEl.classList.add('pick-slot');
      this.syncPick();
    } else {
      this.openColorChoice();
    }
  }

  /** Slot tapped while the Traktorstrahl waits for its target. True when the tap was used. */
  private pickSlot(slot: number): boolean {
    const state = this.state;
    if (this.pick?.item !== 'tractor' || !state) return false;
    const cannon = state.slots[slot];
    if (!cannon || cannon.color === null) {
      this.audio.play('blocked');
      return true;
    }
    this.endPick();
    this.audio.play('tap');
    if (this.tutorial && !isTutorialActionAllowed(this.tutorial, { type: 'useItem', item: 'tractor' })) {
      this.onTutorialBlocked();
      return true;
    }
    let ok = false;
    this.input((s) => {
      ok = tractorBeam(s, slot);
      return ok;
    });
    if (ok && this.tutorial) this.advanceTutorialAction({ type: 'useItem', item: 'tractor' });
    return true;
  }

  /** Waiting cell tapped while the Umfärber waits for its cannon. True when the tap was used. */
  private pickCannon(row: 0 | 1, column: number): boolean {
    const state = this.state;
    if (this.pick?.item !== 'recolor' || this.pick.cannon || !state) return false;
    const cannon = state.rows[row][column];
    if (!cannon || cannon.color === null || isWaitingCannonHidden(state, row, column)) {
      this.audio.play('blocked');
      return true;
    }
    this.pick.cannon = { row, column };
    this.boardEl.classList.remove('pick-cannon');
    this.openColorChoice();
    return true;
  }

  /** Color dialog: swatches for the colors that still have cubes (Umfärber: not the cannon's own). */
  private openColorChoice(): void {
    const state = this.state;
    const pick = this.pick;
    if (!state || !pick) return;
    const own = pick.cannon ? state.rows[pick.cannon.row][pick.cannon.column]?.color : null;
    const colors = colorsInPlay(state).filter((c) => c !== own);
    if (colors.length === 0) {
      this.audio.play('blocked');
      this.cancelPick();
      return;
    }
    const palette = paletteHex(themeWorldId(state.level.id));
    const overlay = el('div', 'overlay pick-dialog');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.dataset.item = pick.item;
    overlay.addEventListener('click', (ev) => {
      if (ev.target === overlay) this.cancelPick();
    });
    const card = el('div', 'pick-card');
    card.append(
      el('h2', 'pick-title', pick.item === 'recolor' ? 'Neue Farbe für die Kanone' : 'Farb-Beben: Farbe wählen'),
      el('p', 'pick-text', pick.item === 'recolor' ? 'Die Schüsse der Kanone bleiben.' : ITEMS[pick.item].effect),
    );
    const grid = el('div', 'pick-colors');
    for (const c of colors) {
      const b = el('button', 'pick-color');
      b.type = 'button';
      b.dataset.color = String(c);
      b.style.setProperty('--c', hexCss(palette[c]!));
      b.setAttribute('aria-label', `Farbe ${c + 1}, ${state.remaining[c]} Würfel`);
      b.append(el('span', 'pick-swatch'), el('span', 'pick-left', String(state.remaining[c])));
      b.addEventListener('click', () => this.confirmPick(c));
      grid.append(b);
    }
    const cancel = el('button', 'btn pick-cancel', 'Abbrechen');
    cancel.type = 'button';
    cancel.addEventListener('click', () => {
      this.audio.play('tap');
      this.cancelPick();
    });
    card.append(grid, cancel);
    overlay.append(card);
    this.pickOverlay = overlay;
    this.root.append(overlay);
    this.syncPick();
  }

  /** Applies the chosen color: the dialog closes first so the input runs unpaused, then the core call consumes the item. */
  private confirmPick(color: ColorId): void {
    const pick = this.pick;
    const state = this.state;
    if (!pick || !state) return;
    this.endPick();
    this.audio.play('tap');
    if (this.tutorial && !isTutorialActionAllowed(this.tutorial, { type: 'useItem', item: pick.item })) {
      this.onTutorialBlocked();
      return;
    }
    let ok = false;
    this.input((s) => {
      ok = pick.item === 'recolor' && pick.cannon ? recolorCannon(s, pick.cannon, color) : colorQuake(s, color);
      return ok;
    });
    if (ok && this.tutorial) this.advanceTutorialAction({ type: 'useItem', item: pick.item });
  }

  /** Cancels without using the item. */
  private cancelPick(): void {
    if (!this.pick) return;
    this.endPick();
  }

  private endPick(): void {
    const pick = this.pick;
    this.pick = null;
    this.pickOverlay?.remove();
    this.pickOverlay = null;
    this.pickHint.hidden = true;
    this.boardEl.classList.remove('pick-cannon', 'pick-slot');
    if (pick) this.itemEls.get(pick.item)?.slot.classList.remove('picking');
    this.syncPick();
  }

  /** Proof attributes and the pause under the choice. */
  private syncPick(): void {
    this.root.dataset.pick = this.pick
      ? `${this.pick.item}:${this.pick.item === 'tractor' ? 'slot' : this.pick.cannon ? 'color' : this.pickOverlay ? 'color' : 'cannon'}`
      : '';
    this.syncPaused();
  }

  private startLevel(level: Level, tutorialStage?: TutorialStage): void {
    this.closeModals();
    this.cleanupPvpSession();
    window.clearTimeout(this.winTimer);
    this.endAim(null);
    this.winAwarded = false;
    this.activeSpecial = null;
    this.pvpHud.hidden = true;
    this.pvpCountdownOverlay.hidden = true;
    if (tutorialStage === undefined) {
      this.tutorial = null;
      const extra = this.opts.mechanics;
      this.state = createGame(extra ? { ...level, mechanics: { ...level.mechanics, ...extra } } : level);
      this.bonusFirstClear = loadProgress(localStorage).stars[level.id] === undefined;
      if (this.opts.rocketDemo) this.state.rocketCells = rocketDemoCells(this.state);
      this.state.inventory = this.opts.items
        ? { ...emptyInventory(), ...this.opts.items }
        : this.state.mode === 'bonus'
          ? emptyInventory()
          : walletInventory(loadWallet(localStorage));
    } else {
      const spec = getTutorialLevel(tutorialStage);
      this.state = createGame(spec.level, { presetDeck: spec.presetDeck });
      this.state.inventory = this.tutorial ? { ...this.tutorial.wallet.items } : emptyInventory();
    }
    this.syncItemBarMode(this.state.mode);
    this.bonusHud.hidden = this.state.mode !== 'bonus';
    this.resetLevelCounters();
    this.cancelAllAnims();
    this.itemLoc.clear();
    this.renderCache = new WeakMap();
    this.boardReady = false;
    this.fxLayer.replaceChildren();
    this.bot = tutorialStage === undefined && this.opts.autoplay ? { opts: this.opts.autoplay, mem: newBotMemory() } : null;
    this.buildLanes(this.state.lanes);
    this.view.setState(this.state);
    if (this.state.sandstormTicks !== null) this.syncSandstormView();
    this.syncWorldTheme();
    this.root.dataset.screen = 'game';
    this.root.dataset.level = tutorialStage === undefined ? String(level.id) : `t${tutorialStage}`;
    this.root.dataset.mode = this.state.mode;
    this.root.dataset.status = 'playing';
    this.hudName.textContent =
      tutorialStage !== undefined
        ? `Tutorial ${tutorialStage}/3 · ${level.name}`
        : this.opts.bonusDemo && this.state.mode === 'bonus'
          ? level.name
          : `${level.id}. ${level.name}`;
    this.setHudLabel(
      tutorialStage !== undefined ? undefined : (levelLabel(level.id) ?? (level.kind ? levelLabelForKind(level.kind) : undefined)),
    );
    this.setHudStarsVisible(tutorialStage === undefined);
    this.tutorialSkipBtn.hidden = tutorialStage === undefined;
    this.winOverlay.hidden = true;
    this.acc = 0;
    this.last = performance.now();
    requestAnimationFrame(() => {
      this.resize();
    });
    this.introduceMechanics(tutorialStage !== undefined);
  }

  private setHudStarsVisible(visible: boolean): void {
    this.hudStars.hidden = !visible;
    this.hudEl.classList.toggle('hud-has-stars', visible);
  }

  private setHudLabel(label: LevelLabel | undefined): void {
    this.hudEl.classList.toggle('hud-special', label?.id === 'special');
    if (!label) {
      this.hudLabel.hidden = true;
      delete this.hudLabel.dataset.levelLabel;
      this.hudLabel.removeAttribute('aria-label');
      this.hudLabel.replaceChildren();
      return;
    }
    this.hudLabel.hidden = false;
    fillLevelLabelEl(this.hudLabel, label);
  }

  /** Background theme (`data-world`, CSS in style.css) of the running level (regular 1..LEVEL_COUNT and special levels); none for tutorial. */
  private syncWorldTheme(): void {
    const world = this.state ? themeWorldId(this.state.level.id) : undefined;
    if (world === undefined) {
      delete this.root.dataset.world;
      delete this.root.dataset.infectionTint;
    } else {
      this.root.dataset.world = String(world);
      this.root.dataset.infectionTint = `#${infectionTintHex(world).toString(16).padStart(6, '0')}`;
    }
  }

  /** Refresh cube colors on sandstorm transitions and expose distinct cube color count for proofs. */
  private syncSandstormView(): void {
    this.view.syncSandstorm();
    this.root.dataset.cubeColors = String(this.view.distinctCubeColors());
  }

  /** Proof counters (`data-found`, `data-explosions`, `data-infected`, `data-decayed`, fire rates) start at 0 with every level. */
  private resetLevelCounters(): void {
    this.found = 0;
    this.explosions = 0;
    this.resonances = 0;
    this.resonanceCubes = 0;
    this.drills = 0;
    this.drillCubes = 0;
    this.colorCombos = 0;
    this.infected = 0;
    this.decayed = 0;
    this.recolors = 0;
    this.tractors = 0;
    this.quakes = 0;
    this.quakeCubes = 0;
    this.nets = 0;
    this.netCubes = 0;
    this.laserCubes = 0;
    this.endPick();
    this.lastShotTickBySlot.fill(null);
    this.normalShotGaps = 0;
    this.normalShotGapSum = 0;
    this.endspurtShotGaps = 0;
    this.endspurtShotGapSum = 0;
    this.timeBonuses = 0;
    this.stageHits = 0;
    this.iceBreaks = 0;
    this.lockStonesUnlocked = 0;
    this.columnUnlocks = 0;
    this.sandstormStarts = 0;
    this.sandstormEnds = 0;
    this.timeToastUntilTick = 0;
    this.bonusTimeToast.hidden = true;
    this.bonusChainEl.hidden = true;
    this.sandstormHud.hidden = true;
    this.sandstormVeil.hidden = true;
    this.comboBanner.hidden = true;
    for (const s of this.slotEls) s.classList.remove('combo-fire');
  }

  private startSpecialLevel(spec: SpecialLevelSpec): void {
    this.closeModals();
    this.cleanupPvpSession();
    window.clearTimeout(this.winTimer);
    this.endAim(null);
    this.winAwarded = false;
    this.tutorial = null;
    this.activeSpecial = spec;
    this.bonusHud.hidden = true;
    this.pvpHud.hidden = true;
    this.pvpCountdownOverlay.hidden = true;
    const { level } = getSpecialLevel(spec.slug);
    this.state = createGame(level, {
      mode: spec.mode,
      rocketPar: spec.rocketPar,
      sporePar: spec.sporePar,
      netPar: spec.netPar,
      laserPar: spec.laserPar,
    });
    this.state.inventory = this.opts.items
      ? { ...emptyInventory(), ...this.opts.items }
      : isItemOnlyMode(spec.mode)
        ? emptyInventory()
        : walletInventory(loadWallet(localStorage));
    this.syncItemBarMode(spec.mode);
    this.resetLevelCounters();
    this.cancelAllAnims();
    this.itemLoc.clear();
    this.renderCache = new WeakMap();
    this.boardReady = false;
    this.fxLayer.replaceChildren();
    this.bot = this.opts.autoplay && spec.mode !== 'rockets-only' ? { opts: this.opts.autoplay, mem: newBotMemory() } : null;
    this.buildLanes(this.state.lanes);
    this.view.setState(this.state);
    if (this.state.sandstormTicks !== null) this.syncSandstormView();
    this.syncWorldTheme();
    this.root.dataset.screen = 'game';
    this.root.dataset.level = String(spec.id);
    this.root.dataset.mode = spec.mode;
    this.root.dataset.status = 'playing';
    this.hudName.textContent = spec.name;
    this.setHudLabel(levelLabel(spec.id));
    this.setHudStarsVisible(true);
    this.tutorialSkipBtn.hidden = true;
    this.winOverlay.hidden = true;
    this.acc = 0;
    this.last = performance.now();
    requestAnimationFrame(() => {
      this.resize();
    });
    this.introduceMechanics(false);
  }

  private consumeEvents(): void {
    const state = this.state;
    if (!state) return;
    for (const e of state.events) this.onEvent(state, e);
    state.events.length = 0;
  }

  private onEvent(state: GameState, e: GameEvent): void {
    this.showMechanicToast(state, e);
    switch (e.type) {
      case 'shot': {
        const prevTick = this.lastShotTickBySlot[e.projectile.slot] ?? null;
        this.lastShotTickBySlot[e.projectile.slot] = state.tick;
        if (this.opts.telemetry && prevTick !== null) {
          const gap = state.tick - prevTick;
          // Exclude hold-fire pauses; normal interval is ~12.4 ticks, turbo/endspurt ~6.2 ticks.
          const maxGap = state.endspurt ? 10 : 18;
          if (gap > 0 && gap <= maxGap) {
            if (state.endspurt) {
              this.endspurtShotGaps++;
              this.endspurtShotGapSum += gap;
            } else if (state.turboTicks === 0) {
              this.normalShotGaps++;
              this.normalShotGapSum += gap;
            }
          }
        }
        this.audio.play('shot', e.projectile.color);
        this.recoilCannon(e.projectile.slot);
        break;
      }
      case 'hit':
        this.audio.play('hit', e.voxel.color);
        this.view.burst(e.voxel, state.angle, state.tilt);
        this.view.cubesRemoved([e.voxel]);
        break;
      case 'stageHit':
        this.stageHits++;
        this.audio.play('hit', e.voxel.color);
        this.view.burst(e.voxel, state.angle, state.tilt);
        this.view.cubesChanged([e.voxel]);
        break;
      case 'iceBreak':
        this.iceBreaks++;
        this.audio.play('hit', e.voxel.color);
        this.view.iceBurst(e.voxel, state.angle, state.tilt);
        this.view.cubesChanged([e.voxel]);
        break;
      case 'unlock':
        this.lockStonesUnlocked += e.removed.length;
        this.audio.play('rocketFound');
        vibrate(HAPTICS.rocketFound);
        this.view.unlockStones(e.removed, e.keyColor, state.angle, state.tilt);
        break;
      case 'columnUnlock': {
        this.columnUnlocks++;
        this.audio.play('rocketFound');
        vibrate(HAPTICS.rocketFound);
        const palette = paletteHex(themeWorldId(state.level.id));
        const unlockColor = hexCss(palette[e.keyColor]!);
        const reduced = this.isReducedMotion();
        for (const r of [0, 1] as const) {
          const cell = this.rowEls[r][e.column];
          if (!cell || reduced) continue;
          const fall = el('div', 'col-lock-grid col-grid-fall');
          fall.setAttribute('aria-hidden', 'true');
          fall.style.setProperty('--lock-color', unlockColor);
          cell.append(fall);
          fall.addEventListener('animationend', () => fall.remove(), { once: true });
          cell.style.setProperty('--unlock-color', unlockColor);
          cell.classList.remove('col-unlocking');
          void cell.offsetWidth;
          cell.classList.add('col-unlocking');
          const clear = () => {
            cell.classList.remove('col-unlocking');
            cell.style.removeProperty('--unlock-color');
          };
          cell.addEventListener('animationend', clear, { once: true });
        }
        break;
      }
      case 'place':
        this.lastShotTickBySlot[e.slot] = null;
        this.audio.play('place', e.cannon.color);
        vibrate(HAPTICS.place);
        break;
      case 'activate':
        this.lastShotTickBySlot[e.slot] = null;
        this.audio.play('activate', cannonColor(state.slots[e.slot]));
        vibrate(HAPTICS.activate);
        break;
      case 'empty':
        this.lastShotTickBySlot[e.slot] = null;
        this.audio.play('empty');
        break;
      case 'discard':
        this.lastShotTickBySlot[e.slot] = null;
        this.audio.play('discard');
        vibrate(HAPTICS.discard);
        break;
      case 'blocked':
        this.audio.play('blocked');
        vibrate(HAPTICS.blocked);
        break;
      case 'refill':
        break;
      case 'itemFound':
        this.found++;
        if (this.persistsItems(state)) changeItemCount(localStorage, e.item, 1);
        this.audio.play('rocketFound');
        vibrate(HAPTICS.rocketFound);
        this.flyFoundIcon(state, e.voxel, e.item);
        break;
      case 'coinFound':
        this.flyCoinIcon(state, e.voxel);
        break;
      case 'timeBonus':
        this.timeBonuses++;
        this.audio.play('activate');
        vibrate(HAPTICS.activate);
        if (e.addedTicks > 0) {
          const sec = Math.max(1, Math.round(e.addedTicks / TICK_HZ));
          this.bonusTimeToast.textContent = `+${sec} s`;
          this.timeToastUntilTick = state.tick + Math.round(2 * TICK_HZ);
        }
        break;
      case 'resonance':
        this.resonances++;
        this.resonanceCubes += e.removed.length;
        this.audio.play('activate');
        vibrate(HAPTICS.activate);
        this.view.resonance(e.center, e.removed, state.angle, state.tilt);
        break;
      case 'drill':
        this.drills++;
        this.drillCubes += e.removed.length;
        this.audio.play('explosion');
        vibrate(HAPTICS.explosion);
        this.view.drill(e.start, e.end, e.removed, state.angle, state.tilt);
        break;
      case 'rocketLaunch':
        if (this.persistsItems(state)) changeItemCount(localStorage, 'rocket', -1);
        this.audio.play('rocket');
        vibrate(HAPTICS.rocketLaunch);
        break;
      case 'decayLaunch':
        this.audio.play('rocket');
        vibrate(HAPTICS.rocketLaunch);
        break;
      case 'infect':
        this.infected += e.voxels.length;
        this.view.cubesInfected(e.voxels);
        break;
      case 'decay':
        this.decayed += e.removed.length;
        this.audio.play('hit', e.removed[0]!.color);
        this.view.decay(e.removed, state.angle, state.tilt);
        break;
      case 'recolor':
        this.recolors++;
        if (this.persistsItems(state)) changeItemCount(localStorage, 'recolor', -1);
        this.audio.play('place');
        vibrate(HAPTICS.place);
        break;
      case 'tractor':
        this.tractors++;
        this.lastShotTickBySlot[e.slot] = null;
        if (this.persistsItems(state)) changeItemCount(localStorage, 'tractor', -1);
        this.audio.play('activate');
        vibrate(HAPTICS.activate);
        break;
      case 'quakeStart':
        this.quakes++;
        if (this.persistsItems(state)) changeItemCount(localStorage, 'quake', -1);
        this.audio.play('explosion');
        vibrate(HAPTICS.explosion);
        this.view.quakeStart(e.color, e.ticks / TICK_HZ);
        break;
      case 'quake':
        this.quakeCubes += e.removed.length;
        this.audio.play('hit', e.color);
        this.view.quake(e.removed, state.angle, state.tilt);
        break;
      case 'net':
        this.nets++;
        this.netCubes += e.removed.length;
        if (this.persistsItems(state)) changeItemCount(localStorage, 'net', -1);
        this.audio.play('activate');
        vibrate(HAPTICS.activate);
        this.view.resonance(e.center, e.removed, state.angle, state.tilt);
        break;
      case 'laser':
        this.laserCubes += e.removed.length;
        this.audio.play('explosion');
        vibrate(HAPTICS.explosion);
        this.view.laser(e.start, e.end, e.removed, state.angle, state.tilt);
        break;
      case 'turboStart':
        if (this.persistsItems(state)) changeItemCount(localStorage, 'turbo', -1);
        this.audio.play('activate');
        vibrate(HAPTICS.activate);
        break;
      case 'jokerPlace':
        this.lastShotTickBySlot[e.slot] = null;
        if (this.persistsItems(state)) changeItemCount(localStorage, 'joker', -1);
        this.audio.play('place');
        vibrate(HAPTICS.place);
        break;
      case 'explosion':
        this.explosions++;
        this.root.dataset.boom = `${e.center.x},${e.center.y},${e.center.z}`;
        this.audio.play('explosion');
        vibrate(HAPTICS.explosion);
        this.view.explosion(e.center, e.removed, state.angle, EXPLOSION_RADIUS, state.tilt);
        this.view.cubesRemoved(e.removed);
        break;
      case 'fizzle':
        this.view.fizzle(e.projectile.target, state.angle, state.tilt);
        break;
      case 'endspurt':
        this.lastShotTickBySlot.fill(null);
        this.audio.play('activate');
        vibrate(HAPTICS.activate);
        break;
      case 'colorCombo':
        this.colorCombos++;
        this.audio.play('rocketFound', e.color);
        vibrate(HAPTICS.activate);
        break;
      case 'sandstormStart':
        this.sandstormStarts++;
        this.syncSandstormView();
        this.audio.play('sandstorm');
        vibrate(HAPTICS.activate);
        break;
      case 'clamOpen':
        // The clam overlay follows `isClamOpen` every frame; the toast comes from `toastForEvent`.
        break;
      case 'shieldDown':
        // The field and antenna vanish with the generator cube; the toast comes from `toastForEvent`.
        this.audio.play('activate');
        vibrate(HAPTICS.activate);
        break;
      case 'sandstormEnd':
        this.sandstormEnds++;
        this.syncSandstormView();
        this.audio.play('activate');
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

  /** A rocket cube was destroyed: a rocket icon pops up from the cube and flies to its item slot. */
  private flyFoundIcon(state: GameState, voxel: Vec3, item: ItemId): void {
    const from = this.view.cubeScreen(voxel, state.angle, state.tilt);
    const target = this.itemEls.get(item)?.slot;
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

  /** A coin cube was destroyed in bonus mode: a coin icon pops up and flies to the bonus coin counter. */
  private flyCoinIcon(state: GameState, voxel: Vec3): void {
    if (this.fxLayer.children.length >= 16) return;
    const from = this.view.cubeScreen(voxel, state.angle, state.tilt);
    const r = this.bonusCoinsEl.getBoundingClientRect();
    if (r.width === 0) return;
    const to = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const icon = el('div', 'found-icon found-coin');
    icon.innerHTML = coinSvg();
    this.fxLayer.append(icon);
    const at = (x: number, y: number, scale: number) => `translate(${x}px, ${y}px) translate(-50%, -50%) scale(${scale})`;
    const rise = { x: from.x, y: from.y - 44 };
    if (typeof icon.animate !== 'function') {
      icon.remove();
      return;
    }
    const anim = icon.animate(
      [
        { transform: at(from.x, from.y, 0.5), opacity: 0.85, offset: 0 },
        { transform: at(rise.x, rise.y, 1.15), opacity: 1, offset: 0.35 },
        { transform: at(to.x, to.y, 0.75), opacity: 0.9, offset: 1 },
      ],
      { duration: (FOUND_ICON_MS * 0.75) / this.speed, easing: 'ease-in-out', fill: 'forwards' },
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
    // A finger still aiming would fire into the finished level (blocked sound on the win screen).
    this.endAim(null);
    if (this.winAwarded) return;
    this.winAwarded = true;
    this.audio.play('win');
    vibrate(HAPTICS.win);
    if (this.tutorial && isTutorialActive(this.tutorial)) {
      this.onTutorialWin(this.tutorial.stage);
      return;
    }
    if (this.pvpSession) {
      this.root.dataset.status = 'won';
      const total = state.level.voxels.length;
      this.pvpSession.reportProgress(total, total);
      this.pvpSession.reportWin(elapsedMs(state));
      return;
    }
    const special = this.activeSpecial;
    const isBonus = state.mode === 'bonus';
    const fullClear = state.grid.count === 0;
    const runTimeMs = elapsedMs(state);
    const prevProgress = loadProgress(localStorage);
    const firstClear = prevProgress.stars[state.level.id] === undefined;
    const prevBestMs = prevProgress.bestTimeMs[state.level.id];
    const isAutoplay = this.bot !== null;
    const displayTimeMs = fullClear && runTimeMs > 0 ? runTimeMs : undefined;
    const recordableTimeMs = !isAutoplay ? displayTimeMs : undefined;
    const updatedProgress = recordWin(localStorage, state.level.id, state.stars, recordableTimeMs);
    const bestTimeMs = updatedProgress.bestTimeMs[state.level.id];
    const isNewBest =
      recordableTimeMs !== undefined && prevBestMs !== undefined && displayedSeconds(recordableTimeMs) < displayedSeconds(prevBestMs);
    const reward = isBonus
      ? bonusReward(state.bonusCoinsCollected, firstClear, fullClear)
      : levelReward(special ? special.rewardTier : state.level.id, state.stars, firstClear);
    addCoins(localStorage, reward);
    this.root.dataset.status = 'won';
    this.root.dataset.elapsedMs = String(runTimeMs);
    const nextSpec = special ? undefined : LEVEL_SPECS[state.level.id];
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
    const heading = isBonus ? (state.grid.count === 0 ? 'Bonus geschafft!' : 'Zeit um!') : 'Geschafft!';
    card.append(el('h2', '', heading), el('div', 'win-stars', starText(state.stars)));
    const winModeSpec = itemOnlySpec(state.mode);
    if (winModeSpec) {
      const ui = ITEM_ONLY_UI[state.mode as ItemOnlyMode];
      card.append(el('div', ui.winClass, `${winModeSpec.getUsed(state)} ${ui.unit}`));
    } else if (isBonus) {
      const total = state.level.voxels.length;
      const pct = total > 0 ? Math.round(((total - state.grid.count) / total) * 100) : 0;
      const clearBonus = fullClear ? (firstClear ? BALANCE.bonus.fullClearBonusFirst : BALANCE.bonus.fullClearBonusRepeat) : 0;
      const clearSuffix = clearBonus > 0 ? ` · +${clearBonus} Räum-Bonus` : '';
      card.append(el('div', 'win-bonus-summary', `${state.bonusCoinsCollected} Münzwürfel · ${pct} % abgeräumt${clearSuffix}`));
    }
    if (displayTimeMs !== undefined) {
      const timeEl = el('div', `win-time${isNewBest ? ' new-best' : ''}`);
      timeEl.dataset.timeMs = String(displayTimeMs);
      if (bestTimeMs !== undefined) timeEl.dataset.bestMs = String(bestTimeMs);
      timeEl.dataset.newBest = String(isNewBest);
      timeEl.append(el('span', 'win-time-text', `Zeit: ${formatLevelTime(displayTimeMs)}`));
      if (isNewBest) {
        timeEl.append(el('span', 'win-time-badge', 'Neue Bestzeit!'));
      } else if (prevBestMs !== undefined && bestTimeMs !== undefined) {
        timeEl.append(el('span', 'win-time-best', `Bestzeit: ${formatLevelTime(bestTimeMs)}`));
      }
      card.append(timeEl);
    }
    card.append(coinsEl);
    const buttons = el('div', 'win-buttons');
    const list = el('button', 'btn secondary', 'Level-Liste');
    list.addEventListener('click', () => this.showList());
    buttons.append(list);
    if (special) {
      const replay = el('button', 'btn', 'Nochmal');
      replay.addEventListener('click', () => {
        this.audio.play('tap');
        this.startSpecialLevel(special);
      });
      buttons.append(replay);
    } else if (nextSpec) {
      const go = el('button', 'btn', 'Weiter');
      go.addEventListener('click', () => {
        this.audio.play('tap');
        this.openLevel(nextSpec.id);
      });
      buttons.append(go);
    } else if (isBonus) {
      const replay = el('button', 'btn', 'Nochmal');
      replay.addEventListener('click', () => {
        this.audio.play('tap');
        this.startLevel(state.level);
      });
      buttons.append(replay);
    }
    card.append(buttons);
    this.winOverlay.append(card);
    this.winTimer = window.setTimeout(() => (this.winOverlay.hidden = false), 700);
  }

  // ---------- loop ----------

  private frame(now: number): void {
    requestAnimationFrame((t) => this.frame(t));
    this.tickPvp();
    const t0 = performance.now();
    const frameMs = now - this.last;
    const dt = Math.min(0.25, Math.max(0, frameMs / 1000));
    this.last = now;
    const state = this.state;
    if (!state || this.paused) return;

    if (state.status === 'playing' && !this.isPvpInputBlocked()) {
      this.acc += dt * this.speed;
      const maxSteps = MAX_STEPS_PER_FRAME * Math.max(1, this.speed);
      let steps = 0;
      while (this.acc >= DT && steps < maxSteps) {
        if (this.bot) botAct(state, this.bot.opts, this.bot.mem);
        step(state);
        this.consumeEvents();
        this.acc -= DT;
        steps++;
        if (state.status !== 'playing' || this.isPvpInputBlocked()) break;
      }
      if (this.acc > DT * maxSteps) this.acc = 0; // drop backlog after stalls
      if (!this.mechToast.hidden && state.tick >= this.mechToastUntilTick) this.mechToast.hidden = true;
      if (this.pvpSession && this.pvpSession.snapshot().phase === 'playing') {
        const total = state.level.voxels.length;
        this.pvpSession.reportProgress(total - state.grid.count, total);
        this.updatePvpHud(this.pvpSession.snapshot());
      }
    }
    this.renderDom(state);
    if (this.pulse) this.syncPulse(state);
    if (!this.skipRender) {
      // Resize before render: setSize clears the WebGL buffer, so a resize after render would show an empty frame.
      this.view.adaptPixelRatio(frameMs, this.lastCpuMs);
    }
    // Effects run on game time, so slow motion (?speed=0.25) slows explosions and particles too.
    this.view.render(Math.min(1, this.acc / DT), dt * this.speed, this.slotOrigins, this.itemOrigins, !this.skipRender);
    const cpuMs = performance.now() - t0;
    this.lastCpuMs = cpuMs;
    if (this.perf && this.view.lastShapeMs > 0) this.perf.logShape(this.view.lastShapeMs);
    this.perf?.frame(now, frameMs, cpuMs, this.view.renderer.info.render, this.view.renderer.getPixelRatio());
  }

  private renderDom(state: GameState): void {
    type CellSpec = {
      cell: HTMLElement;
      item: Cannon | SlotCannon | null;
      mode: string;
      lane: number;
      kind: 'slot' | 'front' | 'back';
    };
    const specs: CellSpec[] = [];
    for (let i = 0; i < state.slots.length; i++) {
      const item = state.slots[i] ?? null;
      const mode = item ? (item.active ? 'active' : 'placed') : '';
      specs.push({ cell: this.slotEls[i]!, item, mode, lane: i, kind: 'slot' });
    }
    for (const r of [0, 1] as const) {
      for (let i = 0; i < state.rows[r].length; i++) {
        specs.push({
          cell: this.rowEls[r][i]!,
          item: state.rows[r][i] ?? null,
          mode: '',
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
    const modeSpec = itemOnlySpec(state.mode);
    this.hudLeft.textContent = modeSpec
      ? `${state.grid.count} Würfel · ${modeSpec.getUsed(state)} ${ITEM_ONLY_UI[state.mode as ItemOnlyMode].unit}`
      : `${state.grid.count} Würfel`;
    this.root.dataset.mode = state.mode;
    this.root.dataset.rocketsUsed = String(state.rocketsUsed);
    this.root.dataset.sporesUsed = String(state.sporesUsed);
    this.root.dataset.netsUsed = String(state.netsUsed);
    this.root.dataset.lasersUsed = String(state.lasersUsed);
    this.root.dataset.projectiles = String(state.projectiles.length);
    this.root.dataset.tick = String(state.tick);
    this.root.dataset.drag = state.dragAngle.toFixed(3);
    this.root.dataset.tilt = state.tilt.toFixed(3);
    this.root.dataset.dragPause = String(state.dragPauseTicks);
    this.root.dataset.spin = String(state.spinTick);
    this.root.dataset.gl = this.view.contextLost ? 'lost' : 'ok';
    // Proof hooks: cubes left, what each slot holds, rockets found, explosions.
    this.root.dataset.cubes = String(state.grid.count);
    this.root.dataset.slots = state.slots.map((s) => (s ? (s.color === null ? 'joker' : s.kind) : '-')).join(',');
    this.root.dataset.found = String(this.found);
    this.root.dataset.explosions = String(this.explosions);
    this.root.dataset.resonances = String(this.resonances);
    this.root.dataset.resonanceCubes = String(this.resonanceCubes);
    this.root.dataset.drills = String(this.drills);
    this.root.dataset.drillCubes = String(this.drillCubes);
    this.root.dataset.infected = String(this.infected);
    this.root.dataset.decayed = String(this.decayed);
    this.root.dataset.recolors = String(this.recolors);
    this.root.dataset.tractors = String(this.tractors);
    this.root.dataset.deck = String(state.deck.length);
    this.root.dataset.stars = String(state.stars);
    this.root.dataset.quakes = String(this.quakes);
    this.root.dataset.quakeCubes = String(this.quakeCubes);
    this.root.dataset.nets = String(this.nets);
    this.root.dataset.netCubes = String(this.netCubes);
    this.root.dataset.laserCubes = String(this.laserCubes);
    this.root.dataset.shockwave = this.view.shockwaveActive() ? '1' : '0';
    this.root.dataset.infectedNow = String(state.infected.size);
    this.root.dataset.items = ITEM_IDS.map((id) => {
      const inf = modeSpec?.item === id;
      return `${id}:${inf ? 'inf' : state.inventory[id]}`;
    }).join(',');
    this.root.dataset.turbo = String(state.turboTicks);
    this.root.dataset.endspurt = state.endspurt ? '1' : '0';
    if (this.opts.telemetry) {
      this.root.dataset.fireRateNormal =
        this.normalShotGaps > 0 ? (TICK_HZ / (this.normalShotGapSum / this.normalShotGaps)).toFixed(2) : '';
      this.root.dataset.fireRateEndspurt =
        this.endspurtShotGaps > 0 ? (TICK_HZ / (this.endspurtShotGapSum / this.endspurtShotGaps)).toFixed(2) : '';
    }
    const turboFire = (state.turboTicks > 0 || state.endspurt) && state.status === 'playing';
    this.boardEl.classList.toggle('turbo-fire', turboFire);
    this.endspurtBanner.hidden = !(state.endspurt && state.status === 'playing');
    const combo = state.status === 'playing' ? activeColorCombo(state) : null;
    this.root.dataset.colorCombo = combo ? String(combo.count) : '';
    this.root.dataset.colorCombos = String(this.colorCombos);
    const showCombo = combo !== null && !state.endspurt;
    this.comboBanner.hidden = !showCombo;
    if (showCombo) {
      const palette = paletteHex(themeWorldId(state.level.id));
      const hex = `#${(palette[combo.color] ?? PALETTE[combo.color]!).toString(16).padStart(6, '0')}`;
      this.comboBanner.style.setProperty('--combo-color', hex);
      const label = `Farb-Combo ×${combo.count}!`;
      if (this.comboText.textContent !== label) this.comboText.textContent = label;
    }
    for (let i = 0; i < this.slotEls.length; i++) {
      const cannon = state.slots[i];
      const inCombo =
        state.status === 'playing' &&
        cannon !== null &&
        cannon !== undefined &&
        cannon.active &&
        cannon.color !== null &&
        colorComboCountFor(state, cannon.color) >= 2;
      this.slotEls[i]!.classList.toggle('combo-fire', inCombo);
    }
    if (state.timeLeftTicks !== null) {
      const sec = Math.ceil(state.timeLeftTicks / TICK_HZ);
      const mins = Math.floor(sec / 60);
      const rem = sec % 60;
      const text = `${mins}:${String(rem).padStart(2, '0')}`;
      if (this.bonusTimerEl.textContent !== text) this.bonusTimerEl.textContent = text;
      this.bonusTimerEl.classList.toggle('urgent', sec <= 10);
      const liveCoins = String(bonusReward(state.bonusCoinsCollected, this.bonusFirstClear, state.grid.count === 0));
      const amt = this.bonusCoinsEl.querySelector('.bonus-coins-amount');
      if (amt && amt.textContent !== liveCoins) amt.textContent = liveCoins;
      this.root.dataset.bonusTime = String(sec);
      this.root.dataset.bonusCoins = String(state.bonusCoinsCollected);
      this.root.dataset.coinCubes = String(state.coinCells.size);
      const chain = state.status === 'playing' ? coinChainMultiplier(state) : 1;
      this.bonusChainEl.hidden = chain <= 1;
      if (chain > 1) {
        const label = `x${chain}`;
        if (this.bonusChainEl.textContent !== label) this.bonusChainEl.textContent = label;
        this.bonusChainEl.dataset.chain = String(chain);
      }
      this.bonusTimeToast.hidden = !(state.status === 'playing' && state.tick < this.timeToastUntilTick);
      this.root.dataset.coinChain = String(chain);
      this.root.dataset.timeCubes = String(state.marks.time.size);
      this.root.dataset.treasureCubes = String(state.marks.treasure.size);
      let treasureExposed = 0;
      let treasureVisible = 0;
      if (state.marks.treasure.size > 0) {
        const eye = cameraInGrid(state.level.size, state.angle, state.tilt);
        const sx = state.grid.size.x;
        const sxz = sx * state.grid.size.z;
        for (const i of state.marks.treasure) {
          const ty = (i / sxz) | 0;
          const rem = i - ty * sxz;
          const tz = (rem / sx) | 0;
          const tx = rem - tz * sx;
          if (state.grid.isExposed(tx, ty, tz)) {
            treasureExposed++;
            if (isVisible(state.grid, tx, ty, tz, eye)) treasureVisible++;
          }
        }
      }
      this.root.dataset.treasureExposed = String(treasureExposed);
      this.root.dataset.treasureVisible = String(treasureVisible);
      this.root.dataset.timeBonuses = String(this.timeBonuses);
    } else {
      this.bonusChainEl.hidden = true;
      this.bonusTimeToast.hidden = true;
      this.root.dataset.bonusTime = '';
      this.root.dataset.bonusCoins = '';
      this.root.dataset.coinCubes = '';
      this.root.dataset.coinChain = '';
      this.root.dataset.timeCubes = '';
      this.root.dataset.treasureCubes = '';
      this.root.dataset.treasureExposed = '';
      this.root.dataset.treasureVisible = '';
      this.root.dataset.timeBonuses = '';
    }
    this.root.dataset.twoStageLeft = String(state.innerColors.size);
    this.root.dataset.iceLeft = String(state.iceCells.size);
    this.root.dataset.lockStonesLeft = String(state.lockStones.size);
    this.root.dataset.clams = String(state.clamCells.size);
    this.root.dataset.clamsOpen = String(countOpenClams(state));
    this.root.dataset.shields = String(state.shieldGenerators.size);
    this.root.dataset.shieldCells = String(state.shieldOf.size);
    this.root.dataset.stageHits = String(this.stageHits);
    this.root.dataset.iceBreaks = String(this.iceBreaks);
    this.root.dataset.lockStonesUnlocked = String(this.lockStonesUnlocked);
    this.syncLockedColumn(state);
    this.syncKeyHud(state);
    if (state.sandstormTicks !== null) {
      const playing = state.status === 'playing';
      const active = playing && state.sandstormActive;
      const sec = Math.max(1, Math.ceil(state.sandstormTicks / TICK_HZ));
      this.sandstormHud.hidden = !playing;
      this.sandstormVeil.hidden = !active;
      this.sandstormBanner.classList.toggle('active', active);
      this.sandstormBanner.classList.toggle('soon', !active && sec <= 3);
      const label = active ? `Sandsturm! ${sec} s` : `Sandsturm in ${sec} s`;
      if (this.sandstormTextEl.textContent !== label) this.sandstormTextEl.textContent = label;
      this.root.dataset.sandstorm = active ? 'on' : 'calm';
      this.root.dataset.sandstormTicks = String(state.sandstormTicks);
      this.root.dataset.sandstormStarts = String(this.sandstormStarts);
      this.root.dataset.sandstormEnds = String(this.sandstormEnds);
    } else {
      this.sandstormHud.hidden = true;
      this.sandstormVeil.hidden = true;
      this.root.dataset.sandstorm = '';
      this.root.dataset.sandstormTicks = '';
      this.root.dataset.sandstormStarts = '';
      this.root.dataset.sandstormEnds = '';
      this.root.dataset.cubeColors = '';
    }
    for (const [id, { slot, count, timer }] of this.itemEls) {
      const infinite = modeSpec?.item === id;
      const n = isSpecialItem(id) ? 0 : state.inventory[id];
      const label = infinite ? '∞' : String(n);
      if (count.textContent !== label) count.textContent = label;
      count.classList.toggle('infinite', infinite);
      slot.classList.toggle('empty', !infinite && n <= 0);
      if (id === 'turbo' && timer) {
        const active = state.turboTicks > 0;
        slot.classList.toggle('turbo-active', active);
        timer.hidden = !active;
        const sec = active ? `${Math.ceil(state.turboTicks / TICK_HZ)}s` : '';
        if (timer.textContent !== sec) timer.textContent = sec;
      }
    }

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

    const hiddenBack = isBackRowHidden(state);
    for (const { cell, item, mode, lane, kind } of specs) {
      const pose: CellPose = {
        scale: laneArc(lane, state.lanes).scale * (kind === 'back' ? BACK_ROW_SCALE : 1),
        rotDeg: laneTiltDeg(lane, state.lanes),
      };
      const prev = item ? this.itemLoc.get(item.id) : undefined;
      const hidden = kind === 'back' && hiddenBack;
      const card = this.renderItem(cell, item, mode, prev?.card ?? null, hidden);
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
      const reduced = this.isReducedMotion();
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
      if (!nextLoc.has(id)) {
        this.cancelCardAnim(loc.card);
        this.cancelRecoil(loc.card);
      }
    }
    this.itemLoc = nextLoc;
    this.boardReady = true;
  }

  /** Redraw a slot or waiting cell when its item changed (cached by key), reusing `existingCard` to keep FLIP smooth. */
  private renderItem(
    cell: HTMLElement,
    item: Cannon | SlotCannon | null,
    mode: string,
    existingCard: HTMLElement | null,
    hidden = false,
  ): HTMLElement | null {
    const storm = Boolean(this.state?.sandstormActive && this.state.status === 'playing');
    const showSymbols = this.settings.colorSymbols && !storm && !hidden;
    const key = item ? `${item.id}:${item.shots}:${item.color}:${mode}:${storm ? 1 : 0}:${showSymbols ? 1 : 0}:${hidden ? 1 : 0}` : '';
    if (this.renderCache.get(cell) === key) return existingCard;
    this.renderCache.set(cell, key);
    cell.dataset.mode = mode;

    let card: HTMLElement | null = null;
    if (item) {
      const palette = paletteHex(this.state && themeWorldId(this.state.level.id));
      card = existingCard ?? cannonEl(item, palette);
      syncCannonCard(card, item, palette, storm, this.settings.colorSymbols, hidden);
    }

    for (const child of [...cell.children]) {
      if (child !== card && !child.classList.contains('col-lock-badge')) child.remove();
    }
    if (card && card.parentElement !== cell) cell.prepend(card);
    return card;
  }

  /** Syncs R3 locked-column visual state (dimmed column + key-colored padlock badge) and proof attributes. */
  private syncLockedColumn(state: GameState): void {
    const locked = state.lockedColumn;
    this.root.dataset.lockedColumn = locked ? String(locked.column) : '';
    this.root.dataset.lockedColumnColor = locked ? String(locked.keyColor) : '';
    this.root.dataset.columnUnlocks = String(this.columnUnlocks);
    const storm = Boolean(state.sandstormActive && state.status === 'playing');
    const palette = paletteHex(themeWorldId(state.level.id));
    const lockCss = locked ? (storm ? hexCss(SANDSTORM_CUBE_HEX) : hexCss(palette[locked.keyColor]!)) : '';
    for (let c = 0; c < state.lanes.length; c++) {
      const isColLocked = locked !== null && locked.column === c;
      for (const r of [0, 1] as const) {
        const cell = this.rowEls[r][c];
        if (!cell) continue;
        cell.classList.toggle('col-locked', isColLocked);
        if (isColLocked) {
          cell.style.setProperty('--lock-color', lockCss);
          cell.setAttribute('aria-disabled', 'true');
        } else {
          cell.style.removeProperty('--lock-color');
          cell.removeAttribute('aria-disabled');
        }
      }
      for (const r of [0, 1] as const) {
        const cell = this.rowEls[r][c];
        if (!cell) continue;
        const grid = cell.querySelector<HTMLElement>(':scope > .col-lock-grid:not(.col-grid-fall)');
        if (isColLocked && !grid) {
          const g = el('div', 'col-lock-grid');
          g.setAttribute('aria-hidden', 'true');
          g.innerHTML = lockGlyphSvg(locked!.keyColor, 'col-grid-glyph');
          cell.append(g);
        } else if (!isColLocked && grid) {
          grid.remove();
        }
      }
      const frontCell = this.rowEls[0][c];
      if (!frontCell) continue;
      let badge = frontCell.querySelector<HTMLElement>(':scope > .col-lock-badge');
      if (isColLocked) {
        if (!badge) {
          badge = el('div', 'col-lock-badge');
          badge.setAttribute('aria-hidden', 'true');
          badge.innerHTML = `${lockBadgeSvg()}${lockGlyphSvg(locked.keyColor)}<span class="key-left"></span>`;
          frontCell.append(badge);
        }
        const left = badge.querySelector<HTMLElement>('.key-left');
        const text = `noch ${activeColorCounts(state)[locked.keyColor] ?? 0}`;
        if (left && left.textContent !== text) left.textContent = text;
      } else if (badge) {
        badge.remove();
      }
    }
  }

  /** HUD chips "noch N" per key colour of the level's locks (column and stones); hidden without locks. */
  private syncKeyHud(state: GameState): void {
    const keys: ColorId[] = [];
    if (state.lockedColumn) keys.push(state.lockedColumn.keyColor);
    for (const k of state.lockStones.values()) if (!keys.includes(k)) keys.push(k);
    const storm = Boolean(state.sandstormActive && state.status === 'playing');
    const palette = paletteHex(themeWorldId(state.level.id));
    const counts = activeColorCounts(state);
    this.root.dataset.colorCounts = state.remaining.join(',');
    const sig = keys.map((k) => `${k}:${counts[k] ?? 0}:${storm ? 1 : 0}`).join('|');
    this.hudEl.classList.toggle('hud-has-keys', keys.length > 0);
    if (this.keyHud.dataset.sig === sig) return;
    this.keyHud.dataset.sig = sig;
    this.keyHud.hidden = keys.length === 0;
    this.keyHud.replaceChildren(
      ...keys.map((k) => {
        const count = counts[k] ?? 0;
        const chip = el('span', 'key-chip');
        chip.style.setProperty('--key-color', storm ? hexCss(SANDSTORM_CUBE_HEX) : hexCss(palette[k]!));
        chip.dataset.keyColor = String(k);
        chip.dataset.keyLeft = String(count);
        chip.setAttribute('aria-label', `noch ${count}`);
        const glyph = el('span', 'key-glyph-wrap');
        glyph.innerHTML = lockGlyphSvg(k);
        const prefix = el('span', 'key-prefix');
        prefix.textContent = 'noch ';
        chip.append(el('span', 'key-dot'), glyph, prefix, document.createTextNode(String(count)));
        return chip;
      }),
    );
  }

  // ---------- online pvp ----------

  private appVersion(): string {
    return document.querySelector('meta[name="app-version"]')?.getAttribute('content')?.trim() || __APP_VERSION__;
  }

  private cleanupPvpSession(): void {
    this.pvpJoinSeq++;
    this.pvpUnsub?.();
    this.pvpUnsub = null;
    const prev = this.pvpSession;
    this.pvpSession = null;
    this.pvpWaitingSince = 0;
    this.pvpWaitTipsShown = false;
    this.pvpMatchLevelTotal = 0;
    this.pvpResultShown = false;
    prev?.leave();
  }

  private showPvpEntry(): void {
    this.closeModals();
    this.cleanupPvpSession();
    this.endAim(null);
    window.clearTimeout(this.winTimer);
    this.winOverlay.hidden = true;
    this.pvpHud.hidden = true;
    this.pvpCountdownOverlay.hidden = true;
    this.endspurtBanner.hidden = true;
    this.comboBanner.hidden = true;
    this.sandstormHud.hidden = true;
    this.sandstormVeil.hidden = true;
    this.boardEl.classList.remove('turbo-fire');
    for (const s of this.slotEls) s.classList.remove('combo-fire');
    this.winAwarded = false;
    this.tutorial = null;
    this.activeSpecial = null;
    this.state = null;
    this.cancelAllAnims();
    this.itemLoc.clear();
    this.renderCache = new WeakMap();
    this.boardReady = false;
    this.root.dataset.screen = 'pvp';
    delete this.root.dataset.world;
    this.root.dataset.mode = 'pvp';
    this.root.dataset.status = '';
    this.root.dataset.pvpPhase = '';
    this.root.dataset.pvpOpponent = '';
    this.syncTutorialUi();

    const body = buildPvpEntryView({
      onCreateRoom: () => {
        this.audio.play('tap');
        void this.startPvpSession('host', generateRoomCode());
      },
      onJoinRoom: (roomCode) => {
        this.audio.play('tap');
        void this.startPvpSession('guest', roomCode);
      },
    });
    this.renderPvpScreen(body, 'entry');
  }

  private renderPvpScreen(body: HTMLElement, viewName: string): void {
    this.root.dataset.screen = 'pvp';
    delete this.root.dataset.world;
    this.root.dataset.pvpView = viewName;
    this.pvpScreen.replaceChildren();
    const bar = el('div', 'pvp-bar');
    const back = el('button', 'hud-back', '‹');
    back.type = 'button';
    back.setAttribute('aria-label', 'Zurück zur Level-Liste');
    back.addEventListener('click', () => {
      this.audio.play('tap');
      if (this.pvpSession) {
        this.cleanupPvpSession();
        this.showPvpEntry();
      } else {
        this.showList();
      }
    });
    const title = el('h1', 'pvp-bar-title', 'Online PvP');
    bar.append(back, title, this.makeSettingsButton());
    this.pvpScreen.append(bar, body);
  }

  private async startPvpSession(role: PvpRole, roomCode: string): Promise<void> {
    this.cleanupPvpSession();
    const seq = this.pvpJoinSeq;
    const progress = loadProgress(localStorage);
    const unlockedMax = maxUnlockedLevel(progress, this.allOpen, localStorage);
    this.pvpWaitingSince = performance.now();
    this.pvpWaitTipsShown = false;

    // Show waiting view immediately while transport initializes (lazy Trystero import).
    const initialSnap: PvpSnapshot = {
      role,
      roomCode,
      phase: 'waiting',
      peerConnected: false,
      remoteAppVersion: null,
      sharedUnlockedMax: unlockedMax,
      selectedLevelId: null,
      localReady: false,
      remoteReady: false,
      matchSeed: null,
      countdownMs: 0,
      countdownRemainingMs: 0,
      localCleared: 0,
      localTotal: 0,
      opponentCleared: 0,
      opponentTotal: 0,
      rematchRequestedByOpponent: false,
      outcome: null,
    };
    this.root.dataset.pvpPhase = 'waiting';
    this.renderPvpWaiting(initialSnap);

    try {
      const transport = await createPvpTransport(roomCode, { search: location.search });
      if (seq !== this.pvpJoinSeq) {
        transport.close();
        return;
      }
      const session = new PvpSession({
        role,
        roomCode,
        appVersion: this.appVersion(),
        unlockedMax,
        transport,
      });
      this.pvpSession = session;
      this.pvpUnsub = session.onChange((snap) => this.onPvpSnapshot(snap));
      this.onPvpSnapshot(session.snapshot());
    } catch (err) {
      if (seq !== this.pvpJoinSeq) return;
      console.warn('PvP transport setup failed', err);
      this.root.dataset.pvpPhase = 'finished';
      this.renderPvpScreen(
        buildPvpOutcomeView(
          { kind: 'connect_failed', hint: PVP_CONNECTION_FAILED_HINT },
          { onBackToOnline: () => this.showPvpEntry(), onBackToList: () => this.showList() },
        ),
        'outcome',
      );
    }
  }

  private renderPvpWaiting(snap: PvpSnapshot): void {
    const body = buildPvpWaitingView(snap, this.pvpWaitTipsShown, {
      onLeave: () => {
        this.audio.play('tap');
        this.cleanupPvpSession();
        this.showPvpEntry();
      },
      onCopyCode: (code) => {
        this.audio.play('tap');
        void navigator.clipboard?.writeText?.(code).catch(() => {});
      },
    });
    this.renderPvpScreen(body, 'waiting');
  }

  private onPvpSnapshot(snap: PvpSnapshot): void {
    this.root.dataset.pvpPhase = snap.phase;
    if (snap.phase === 'waiting') {
      this.renderPvpWaiting(snap);
      return;
    }
    if (snap.phase === 'lobby') {
      if (this.root.dataset.screen === 'game' || this.state) {
        this.endAim(null);
        window.clearTimeout(this.winTimer);
        this.winOverlay.hidden = true;
        this.pvpHud.hidden = true;
        this.pvpCountdownOverlay.hidden = true;
        this.winAwarded = false;
        this.pvpResultShown = false;
        this.pvpMatchLevelTotal = 0;
        this.state = null;
        this.cancelAllAnims();
        this.itemLoc.clear();
        this.renderCache = new WeakMap();
        this.boardReady = false;
        this.root.dataset.status = '';
        this.root.dataset.pvpOpponent = '';
      }
      const body = buildPvpLobbyView(snap, {
        onPickLevel: (levelId) => {
          this.audio.play('tap');
          this.pvpSession?.pickLevel(levelId);
        },
        onToggleReady: (nextReady) => {
          this.audio.play('tap');
          this.pvpSession?.setReady(nextReady);
        },
        onLeave: () => {
          this.audio.play('tap');
          this.cleanupPvpSession();
          this.showPvpEntry();
        },
      });
      this.renderPvpScreen(body, 'lobby');
      return;
    }
    if (snap.phase === 'countdown') {
      if (this.root.dataset.screen !== 'game' || !this.state) {
        this.startPvpMatch(snap);
      }
      this.updatePvpCountdown(snap);
      this.updatePvpHud(snap);
      return;
    }
    if (snap.phase === 'playing') {
      if (this.root.dataset.screen !== 'game' || !this.state) {
        this.startPvpMatch(snap);
      }
      if (!this.pvpCountdownOverlay.hidden) {
        this.pvpCountdownOverlay.hidden = true;
        this.audio.play('activate');
        if (this.state) {
          this.pvpSession?.reportProgress(0, this.state.level.voxels.length);
        }
      }
      this.updatePvpHud(snap);
      return;
    }
    if (snap.phase === 'finished' && snap.outcome) {
      this.pvpCountdownOverlay.hidden = true;
      this.updatePvpHud(snap);
      if (this.root.dataset.screen === 'game' && this.state) {
        this.updatePvpHud(snap);
        const firstShow = !this.pvpResultShown;
        this.pvpResultShown = true;
        if (firstShow) {
          this.endAim(null);
          if (snap.outcome.kind !== 'win') {
            this.audio.play('blocked');
            vibrate(HAPTICS.blocked);
          }
        }
        this.root.dataset.status = snap.outcome.kind === 'win' ? 'won' : 'lost';
        const canRematch = snap.peerConnected && (snap.outcome.kind === 'win' || snap.outcome.kind === 'loss');
        this.winOverlay.replaceChildren(
          buildPvpMatchResultCard(snap.outcome, this.pvpMatchLevelTotal, {
            onBackToOnline: () => {
              this.audio.play('tap');
              this.showPvpEntry();
            },
            onBackToList: () => {
              this.audio.play('tap');
              this.showList();
            },
            onRematch: canRematch
              ? () => {
                  this.audio.play('tap');
                  this.pvpSession?.requestRematch();
                }
              : undefined,
          }),
        );
        this.winOverlay.hidden = false;
      } else {
        this.renderPvpScreen(
          buildPvpOutcomeView(snap.outcome, {
            onBackToOnline: () => {
              this.audio.play('tap');
              this.showPvpEntry();
            },
            onBackToList: () => {
              this.audio.play('tap');
              this.showList();
            },
          }),
          'outcome',
        );
      }
    }
  }

  private startPvpMatch(snap: PvpSnapshot): void {
    const levelId = snap.selectedLevelId ?? 1;
    const level = getLevel(levelId);
    if (!level) return;
    this.closeModals();
    window.clearTimeout(this.winTimer);
    this.endAim(null);
    this.winAwarded = false;
    this.pvpResultShown = false;
    this.tutorial = null;
    this.activeSpecial = null;
    this.pvpMatchLevelTotal = level.voxels.length;
    this.bonusHud.hidden = true;
    this.state = createGame(level, { seed: snap.matchSeed ?? level.seed, allowEndspurt: false });
    this.state.inventory = emptyInventory();
    this.syncItemBarMode('normal');
    this.resetLevelCounters();
    this.cancelAllAnims();
    this.itemLoc.clear();
    this.renderCache = new WeakMap();
    this.boardReady = false;
    this.fxLayer.replaceChildren();
    this.bot = this.opts.autoplay ? { opts: this.opts.autoplay, mem: newBotMemory() } : null;
    this.buildLanes(this.state.lanes);
    this.view.setState(this.state);
    if (this.state.sandstormTicks !== null) this.syncSandstormView();
    this.syncWorldTheme();
    this.root.dataset.screen = 'game';
    this.root.dataset.level = String(level.id);
    this.root.dataset.mode = 'pvp';
    this.root.dataset.status = 'playing';
    this.root.dataset.pvpView = '';
    this.hudName.textContent = `PvP · ${level.id}. ${level.name}`;
    this.setHudLabel(levelLabel(level.id));
    this.setHudStarsVisible(false);
    this.tutorialSkipBtn.hidden = true;
    this.resetMechanicUi(); // no "i", toast or cards in a match: they would pause the local simulation

    this.pvpHud.hidden = false;
    this.winOverlay.hidden = true;
    this.pvpCountdownSub.textContent = `Level ${level.id} · ${level.name}`;
    this.updatePvpHud(snap);
    this.updatePvpCountdown(snap);
    this.acc = 0;
    this.last = performance.now();
    requestAnimationFrame(() => {
      this.resize();
    });
  }

  private updatePvpCountdown(snap: PvpSnapshot): void {
    if (snap.phase !== 'countdown') {
      this.pvpCountdownOverlay.hidden = true;
      return;
    }
    this.pvpCountdownOverlay.hidden = false;
    const sec = Math.max(1, Math.ceil(snap.countdownRemainingMs / 1000));
    const text = String(sec);
    if (this.pvpCountdownNum.textContent !== text) {
      this.pvpCountdownNum.textContent = text;
    }
  }

  private updatePvpHud(snap: PvpSnapshot): void {
    const total = snap.localTotal > 0 ? snap.localTotal : snap.opponentTotal > 0 ? snap.opponentTotal : this.pvpMatchLevelTotal;
    const metrics = this.pvpHudView.update(snap.localCleared, snap.opponentCleared, total);
    this.root.dataset.pvpLocal = metrics.localText;
    this.root.dataset.pvpOpponent = metrics.opponentText;
    this.root.dataset.pvpDelta = metrics.deltaSigned;
  }

  private tickPvp(): void {
    const session = this.pvpSession;
    if (!session) return;
    session.tick();
    const snap = session.snapshot();
    if (snap.phase === 'countdown') {
      this.updatePvpCountdown(snap);
    } else if (snap.phase === 'waiting' && !this.pvpWaitTipsShown && this.pvpWaitingSince > 0) {
      if (performance.now() - this.pvpWaitingSince >= PVP_WAIT_HINT_MS) {
        this.pvpWaitTipsShown = true;
        this.renderPvpWaiting(snap);
      }
    }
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
    addToggle('colorSymbols', 'Farbsymbole');
    addToggle('perf', 'Leistungsanzeige');

    const tutorialBtn = el('button', 'btn secondary settings-tutorial', 'Tutorial wiederholen');
    tutorialBtn.type = 'button';
    tutorialBtn.addEventListener('click', () => {
      this.audio.play('tap');
      this.closeSettings();
      this.startTutorial();
    });

    const close = el('button', 'btn settings-close', 'Schließen');
    close.type = 'button';
    close.addEventListener('click', () => {
      this.audio.play('tap');
      this.closeSettings();
    });

    const lexiconBtn = el('button', 'btn secondary settings-lexicon', 'Blöcke & Regeln');
    lexiconBtn.type = 'button';
    lexiconBtn.addEventListener('click', () => {
      this.audio.play('tap');
      this.closeSettings();
      const seen = loadSeen(localStorage);
      this.openMechanicCards(
        MECHANICS.filter((m) => seen.has(SEEN_ALL) || seen.has(m.id)),
        'lexicon',
      );
    });

    const version = el('p', 'settings-version', `Version ${this.appVersion()}`);
    card.append(rows, lexiconBtn, tutorialBtn, close, version);
    overlay.append(card);
    this.settingsOverlay = overlay;
    this.root.append(overlay);
    this.syncPaused();
  }

  /** True while a dialog (settings, later also mechanic cards) covers the screen; the game pauses under it. */
  private isModalOpen(): boolean {
    return this.settingsOverlay !== null || this.infoOverlay !== null || this.pick !== null;
  }

  /** Android back: closes the topmost dialog; false when none is open. */
  private closeTopModal(): boolean {
    if (this.pick) {
      this.cancelPick();
      return true;
    }
    if (this.infoOverlay) {
      if (this.introQueue.length > 0) this.dismissIntroCard();
      else this.closeInfo();
      return true;
    }
    return this.closeSettings();
  }

  /** Closes every dialog without side effects (screen switches, level starts). */
  private closeModals(): void {
    this.closeSettings();
    this.closeInfo();
    this.stopPulse();
    this.endPick();
  }

  private closeSettings(): boolean {
    if (!this.settingsOverlay) return false;
    this.settingsOverlay.remove();
    this.settingsOverlay = null;
    this.syncPaused();
    return true;
  }

  // ---------- mechanic cards ----------

  /**
   * Start of a level: queues an intro card per mechanic the player has not seen. Not in the tutorial,
   * not under autoplay (proof, bot tests) and not in PvP; then the level runs straight away.
   */
  private introduceMechanics(isTutorial: boolean): void {
    const state = this.state;
    this.resetMechanicUi();
    if (!state || isTutorial || this.pvpActive) return;
    this.infoBtn.hidden = mechanicsOf(state.level, state.mode).length === 0;
    if (this.opts.autoplay) return;
    const fresh = newMechanics(state.level, state.mode, loadSeen(localStorage));
    if (fresh.length > 0) this.openMechanicCards(fresh, 'intro');
  }

  /** Hides the HUD "i" and the mechanic toast and resets the toast throttle. */
  private resetMechanicUi(): void {
    this.mechToast.hidden = true;
    this.toastThrottle.reset();
    this.mechToastUntilTick = 0;
    this.infoBtn.hidden = true;
    this.stopPulse();
    this.introShown = [];
  }

  // ---------- pulse after intro cards ----------

  private stopPulse(): void {
    this.pulse = null;
    this.pulseLayer.hidden = true;
    this.root.dataset.pulse = '';
    this.root.dataset.pulseBubble = '';
    for (const r of this.pulseRings) r.hidden = true;
    this.view.setPulseGlow([], 0);
  }

  /** Starts the pulse for the cards just confirmed ("Verstanden"): one 2 s step per mechanic with cells. */
  private startPulse(shown: readonly MechanicDef[]): void {
    const state = this.state;
    if (!state || this.tutorial || this.pvpActive || this.opts.autoplay) return;
    const plan = planPulse(shown, state);
    if (plan.length === 0) return;
    this.pulse = { plan, startTick: state.tick };
    this.pulsesStarted++;
    this.root.dataset.pulses = String(this.pulsesStarted);
    this.syncPulse(state);
  }

  /** Tap on the bubble: jump to the next step (or end). */
  private skipPulseStep(): void {
    const state = this.state;
    const run = this.pulse;
    if (!state || !run) return;
    const at = pulseAt(run.plan, run.startTick, state.tick);
    if (!at) return;
    run.startTick -= (1 - at.progress) * PULSE_TICKS;
    this.syncPulse(state);
  }

  /** Free rectangle for the bubble: between HUD, item bar and lanes (phone) or the tablet stage. */
  private pulseFreeRect(vw: number, vh: number): { x: number; y: number; w: number; h: number } {
    if (this.stage) return { x: this.stage.x, y: this.stage.y, w: this.stage.width, h: this.stage.height };
    const hud = this.gameScreen.querySelector('.hud')?.getBoundingClientRect();
    const top = (hud && hud.height > 0 ? hud.bottom : 64) + 6;
    const bar = this.itemBar.getBoundingClientRect();
    const left = bar.width > 0 ? bar.right + 6 : 8;
    const bottom = this.lanesTop(vh - 260) - 6;
    return { x: left, y: top, w: vw - 8 - left, h: Math.max(40, bottom - top) };
  }

  /** Rings on the visible cells of the running step and, for the first steps, the bubble pointing at one of them. */
  private syncPulse(state: GameState): void {
    const run = this.pulse;
    if (run && this.pulseHold !== null) run.startTick = state.tick - this.pulseHold;
    const at = run ? pulseAt(run.plan, run.startTick, state.tick) : null;
    if (!run || !at || this.root.dataset.screen !== 'game') {
      if (this.pulse) this.stopPulse();
      return;
    }
    const step = run.plan[at.index]!;
    const vw = window.innerWidth || 412;
    const vh = window.innerHeight || 915;
    const free = this.pulseFreeRect(vw, vh);
    const power = this.pulseForce ?? pulseIntensity(at.progress);
    const cells = visiblePulseCells(state, step.cells, 24);
    const { x: sx, z: sz } = state.grid.size;
    const pts = cells.map((i) => ({
      i,
      ...this.view.cubeScreen({ x: i % sx, y: Math.floor(i / (sx * sz)), z: Math.floor(i / sx) % sz }, state.angle, state.tilt),
    }));
    if (cells.length === 0 && at.progress < 0.1 && this.pulseForce === null) {
      // Nothing of this step is on screen as it starts: skip it instead of 2 s of nothing.
      run.startTick -= (1 - at.progress) * PULSE_TICKS;
      this.syncPulse(state);
      return;
    }
    this.view.setPulseGlow(cells, power);
    this.pulseLayer.hidden = false;
    const ringPts = thinRings(pts);
    while (this.pulseRings.length < ringPts.length) {
      const ring = el('div', 'pulse-ring');
      this.pulseLayer.insertBefore(ring, this.pulseBubble);
      this.pulseRings.push(ring);
    }
    this.pulseRings.forEach((ring, k) => {
      const pt = ringPts[k];
      ring.hidden = !pt;
      if (!pt) return;
      ring.style.left = `${pt.x.toFixed(1)}px`;
      ring.style.top = `${pt.y.toFixed(1)}px`;
      ring.style.opacity = String(power.toFixed(2));
      ring.style.transform = `scale(${(0.8 + 0.5 * power).toFixed(2)})`;
    });
    this.root.dataset.pulse = step.mechanic.id;
    this.root.dataset.pulseCells = String(pts.length);
    this.root.dataset.pulseRings = String(ringPts.length);
    this.root.dataset.pulseProgress = at.progress.toFixed(2);

    if (!step.bubble || pts.length === 0) {
      this.pulseBubble.hidden = true;
      this.root.dataset.pulseBubble = '';
      return;
    }
    const b = this.pulseBubble;
    if (b.dataset.id !== step.mechanic.id) {
      b.dataset.id = step.mechanic.id;
      b.textContent = step.mechanic.name;
    }
    b.hidden = false;
    this.root.dataset.pulseBubble = step.mechanic.name;
    const bw = b.offsetWidth;
    const bh = b.offsetHeight;
    // Bubble sits above or below the whole pulsing group (ring radius + gap), never over the cells.
    const reach = PULSE_RING_PX / 2 + 14;
    const minY = Math.min(...pts.map((p) => p.y));
    const maxY = Math.max(...pts.map((p) => p.y));
    const cxs = pts.reduce((a, p) => a + p.x, 0) / pts.length;
    const aboveTop = minY - reach - bh;
    const belowTop = maxY + reach;
    const fitsAbove = aboveTop >= free.y;
    const fitsBelow = belowTop + bh <= free.y + free.h;
    const above = fitsAbove || !fitsBelow;
    const rawTop = above ? aboveTop : belowTop;
    const top = Math.min(free.y + free.h - bh, Math.max(free.y, rawTop));
    const left = Math.min(free.x + free.w - bw, Math.max(free.x, cxs - bw / 2));
    const target = pts.find((p) => p.y === (above ? minY : maxY))!;
    b.dataset.dir = above ? 'up' : 'down';
    b.style.left = `${Math.round(left)}px`;
    b.style.top = `${Math.round(top)}px`;
    b.style.setProperty('--arrow-x', `${Math.round(Math.min(bw - 14, Math.max(14, target.x - left)))}px`);
  }

  /** Marks the shown intro card as seen and moves on to the next one, or starts the level. */
  private dismissIntroCard(): void {
    const card = this.introQueue.shift();
    if (card) {
      markSeen(localStorage, [card.id]);
      this.introShown.push(card);
    }
    if (this.introQueue.length > 0) {
      this.renderIntroCard();
      return;
    }
    const shown = this.introShown;
    this.introShown = [];
    this.closeInfo();
    this.startPulse(shown);
  }

  /** 'intro' shows one card after another with "Verstanden"; 'info' and 'lexicon' list all cards. */
  private openMechanicCards(cards: readonly MechanicDef[], kind: 'intro' | 'info' | 'lexicon' | 'peek'): void {
    this.closeInfo();
    const overlay = el('div', `overlay info-dialog mech-${kind}`);
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', kind === 'lexicon' ? 'Blöcke und Regeln' : 'Neue Regel');
    this.infoOverlay = overlay;
    this.root.dataset.infoDialog = kind;
    if (kind === 'intro') {
      this.introQueue = [...cards];
      this.renderIntroCard();
    } else {
      overlay.addEventListener('click', (ev) => {
        if (ev.target === overlay) this.closeInfo();
      });
      const card = el('div', 'mech-dialog');
      card.append(el('h2', '', kind === 'lexicon' ? 'Blöcke & Regeln' : kind === 'peek' ? 'Neue Regel' : 'Regeln in diesem Level'));
      const list = el('div', 'mech-list');
      for (const m of cards) list.append(this.mechanicCardEl(m));
      if (cards.length === 0)
        list.append(el('p', 'mech-empty', 'Noch keine Blöcke entdeckt. Sie erscheinen hier, sobald du sie im Spiel siehst.'));
      const close = el('button', 'btn mech-close', 'Schließen');
      close.type = 'button';
      close.addEventListener('click', () => {
        this.audio.play('tap');
        this.closeInfo();
      });
      card.append(list, close);
      if (kind === 'lexicon') {
        card.append(el('div', 'mech-count', `${cards.length} von ${MECHANICS.length} entdeckt`));
      }
      overlay.append(card);
    }
    this.root.append(overlay);
    this.syncPaused();
  }

  /** Symbol strip of a level tile (max 3 + "+N"); null without mechanics. New ones carry a dot and `data-new`. */
  private mechStripEl(tm: TileMechanics): HTMLElement | null {
    if (tm.shown.length === 0) return null;
    const strip = el('span', 'level-mechs');
    for (const { def, isNew } of tm.shown) {
      const icon = el('span', `level-mech${isNew ? ' is-new' : ''}`);
      icon.dataset.mechanic = def.id;
      if (isNew) icon.dataset.new = '1';
      icon.setAttribute('role', 'img');
      icon.setAttribute('aria-label', isNew ? `${def.name} (neu)` : def.name);
      icon.title = def.name;
      icon.innerHTML = def.icon;
      strip.append(icon);
    }
    if (tm.more > 0) {
      const more = el('span', 'level-mech-more', `+${tm.more}`);
      more.setAttribute('aria-label', `${tm.more} weitere Regeln`);
      strip.append(more);
    }
    return strip;
  }

  /** Shop row "Neu in diesem Level:" with the not yet seen mechanics; a tap opens the rule card (read only, nothing is marked seen). Null when nothing is new. */
  private freshMechanicsRow(levelId: number): HTMLElement | null {
    const level = getLevel(levelId);
    if (!level) return null;
    const seen = loadSeen(localStorage);
    const fresh = newMechanics(level, 'normal', seen).filter((m) => isHighlighted(m, seen));
    if (fresh.length === 0) return null;
    const row = el('div', 'shop-fresh');
    row.append(el('span', 'shop-fresh-label', 'Neu in diesem Level:'));
    for (const m of fresh) {
      const b = el('button', 'shop-fresh-item');
      b.type = 'button';
      b.dataset.mechanic = m.id;
      const icon = el('span', 'shop-fresh-icon');
      icon.innerHTML = m.icon;
      b.append(icon, el('span', 'shop-fresh-name', m.name));
      b.addEventListener('click', () => {
        this.audio.play('tap');
        this.openMechanicCards([m], 'peek');
      });
      row.append(b);
    }
    return row;
  }

  private mechanicCardEl(m: MechanicDef, large = false): HTMLElement {
    const card = el('div', large ? 'mech-card mech-card-large' : 'mech-card');
    card.dataset.mechanic = m.id;
    const icon = el('div', 'mech-icon');
    icon.innerHTML = m.icon;
    const body = el('div', 'mech-body');
    body.append(el('h3', 'mech-name', m.name), el('p', 'mech-text', m.text));
    card.append(icon, body);
    return card;
  }

  private renderIntroCard(): void {
    const overlay = this.infoOverlay;
    const m = this.introQueue[0];
    if (!overlay || !m) return;
    const dialog = el('div', 'mech-dialog');
    dialog.append(el('h2', 'mech-new', 'Neu!'), this.mechanicCardEl(m, true));
    const ok = el('button', 'btn mech-ok', 'Verstanden');
    ok.type = 'button';
    ok.addEventListener('click', () => {
      this.audio.play('tap');
      this.dismissIntroCard();
    });
    dialog.append(ok);
    overlay.replaceChildren(dialog);
    this.root.dataset.introCard = m.id;
  }

  private closeInfo(): boolean {
    if (!this.infoOverlay) return false;
    this.infoOverlay.remove();
    this.infoOverlay = null;
    this.introQueue = [];
    this.root.dataset.infoDialog = '';
    this.root.dataset.introCard = '';
    this.syncPaused();
    return true;
  }

  /** Short text near the board when a mechanic fires; throttled so hits do not stack. */
  private showMechanicToast(state: GameState, e: GameEvent): void {
    if (this.tutorial) return;
    const toast = toastForEvent(e);
    if (!toast || !this.toastThrottle.allow(toast.key, state.tick, toast.keyGapTicks)) return;
    this.mechToast.textContent = toast.text;
    this.mechToast.hidden = false;
    this.mechToast.classList.remove('show');
    void this.mechToast.offsetWidth;
    this.mechToast.classList.add('show');
    this.mechToastUntilTick = state.tick + TOAST_SHOW_TICKS;
    this.mechToasts++;
    this.root.dataset.mechToast = toast.text;
    this.root.dataset.mechToasts = String(this.mechToasts);
  }

  // ---------- tutorial ----------

  private startTutorial(): void {
    this.tutorial = createTutorial();
    const spec = getTutorialLevel(1);
    this.startLevel(spec.level, 1);
    this.syncTutorialUi();
  }

  private skipTutorial(): void {
    if (this.tutorial) {
      this.tutorial = advanceTutorial(this.tutorial, { type: 'skip' });
    }
    saveTutorialRecord(localStorage, 'skipped');
    this.tutorial = null;
    this.syncTutorialUi();
    const level1 = getLevel(1);
    if (level1) this.startLevel(level1);
  }

  private onTutorialWin(stage: TutorialStage): void {
    this.root.dataset.status = 'won';
    this.tutorialLayer.hidden = true;
    this.winOverlay.replaceChildren();
    const card = el('div', 'win-card tutorial-win-card');
    const title = stage === 3 ? 'Tutorial geschafft!' : 'Super gemacht!';
    const desc =
      stage === 1
        ? 'Kanonen schießen immer nur auf Würfel derselben Farbe.'
        : stage === 2
          ? 'Als Nächstes kaufst du im Shop eine Rakete für Münzen.'
          : 'Du kennst alle Grundlagen. Jetzt geht es los mit Level 1!';
    card.append(el('h2', '', title), el('p', 'tutorial-win-desc', desc));
    const buttons = el('div', 'win-buttons');
    if (stage < 3) {
      const abort = el('button', 'btn secondary', 'Abbrechen');
      abort.type = 'button';
      abort.addEventListener('click', () => {
        this.audio.play('tap');
        this.skipTutorial();
      });
      buttons.append(abort);
    }
    const next = el('button', 'btn', stage === 3 ? 'Level 1 starten' : 'Weiter');
    next.type = 'button';
    next.addEventListener('click', () => {
      this.audio.play('tap');
      this.advanceTutorialAction({ type: 'winNext' });
    });
    buttons.append(next);
    card.append(buttons);
    this.winOverlay.append(card);
    this.winTimer = window.setTimeout(() => (this.winOverlay.hidden = false), 700);
  }

  private advanceTutorialAction(action: TutorialAction): void {
    if (!this.tutorial) return;
    const prev = this.tutorial;
    const next = advanceTutorial(prev, action);
    this.tutorial = next;

    if (next.step === prev.step) {
      return;
    }

    if (next.step === 'done') {
      saveTutorialRecord(localStorage, next.outcome ?? 'completed');
      this.tutorial = null;
      this.syncTutorialUi();
      const level1 = getLevel(1);
      if (level1) this.startLevel(level1);
      return;
    }

    const spec = getTutorialStepSpec(next.step);
    if (spec.screen === 'shop') {
      this.showShop(1, true);
    } else if (next.stage !== prev.stage) {
      const levelSpec = getTutorialLevel(next.stage);
      this.startLevel(levelSpec.level, next.stage);
    }
    this.syncTutorialUi();
  }

  private onTutorialBlocked(): void {
    this.audio.play('blocked');
    vibrate(HAPTICS.blocked);
    this.tutorialRing.classList.remove('nudge');
    // Force reflow so rapid blocked taps retrigger the nudge pulse.
    void this.tutorialRing.offsetWidth;
    this.tutorialRing.classList.add('nudge');
    window.clearTimeout(this.tutorialNudgeTimer);
    this.tutorialNudgeTimer = window.setTimeout(() => this.tutorialRing.classList.remove('nudge'), 420);
  }

  /** Topmost edge of slots and placed cannons; outer slots sit raised and tilted above `.slots`. */
  private lanesTop(fallback: number): number {
    let top = Infinity;
    for (const e of this.gameScreen.querySelectorAll<HTMLElement>('.slots, .slot, .slot .cannon')) {
      const r = e.getBoundingClientRect();
      if (r.height > 0) top = Math.min(top, r.top);
    }
    return Number.isFinite(top) ? top : fallback;
  }

  private syncTutorialUi(): void {
    const tut = this.tutorial;
    this.root.dataset.tutorial = tut ? tut.step : '';
    if (!tut || !isTutorialActive(tut)) {
      this.tutorialLayer.hidden = true;
      return;
    }
    this.tutorialSkipBtn.textContent = tut.step === 't1-tap-first' ? 'Überspringen' : 'Abbrechen';
    const spec = getTutorialStepSpec(tut.step);
    if (!spec.target || !spec.text) {
      this.tutorialLayer.hidden = true;
      return;
    }

    const vw = window.innerWidth || 412;
    const vh = window.innerHeight || 915;
    const hudRect = this.gameScreen.querySelector('.hud')?.getBoundingClientRect();
    const hudBottom = hudRect && hudRect.height > 0 ? hudRect.bottom : 64;

    let cx = vw / 2;
    let cy = vh * 0.4;
    let targetTop = cy - 36;
    let targetBottom = cy + 36;
    let targetRight = cx + 36;

    switch (spec.target.kind) {
      case 'front-cell': {
        const cell = this.rowEls[0][spec.target.column];
        const r = cell?.getBoundingClientRect();
        if (r && r.width > 0) {
          cx = r.left + r.width / 2;
          cy = r.top + r.height / 2;
          targetTop = r.top;
          targetBottom = r.bottom;
          targetRight = r.right;
        }
        break;
      }
      case 'shape': {
        cx = this.stage ? this.stage.x + this.stage.width / 2 : vw / 2;
        cy = this.stage ? this.stage.y + this.stage.height / 2 : Math.max(hudBottom + 110, vh * 0.37);
        targetTop = cy - 60;
        targetBottom = cy + 60;
        targetRight = cx + 60;
        break;
      }
      case 'shop-buy': {
        const btn = this.shopScreen.querySelector<HTMLElement>(`.shop-buy[data-item="${spec.target.item}"]`);
        const r = btn?.getBoundingClientRect();
        if (r && r.width > 0) {
          cx = r.left + r.width / 2;
          cy = r.top + r.height / 2;
          targetTop = r.top;
          targetBottom = r.bottom;
          targetRight = r.right;
        }
        break;
      }
      case 'shop-start': {
        const btn = this.shopScreen.querySelector<HTMLElement>('.shop-start');
        const r = btn?.getBoundingClientRect();
        if (r && r.width > 0) {
          cx = r.left + r.width / 2;
          cy = r.top + r.height / 2;
          targetTop = r.top;
          targetBottom = r.bottom;
          targetRight = r.right;
        }
        break;
      }
      case 'item-slot': {
        const slot = this.itemEls.get(spec.target.item)?.slot;
        const r = slot?.getBoundingClientRect();
        if (r && r.width > 0) {
          cx = r.left + r.width / 2;
          cy = r.top + r.height / 2;
          targetTop = r.top;
          targetBottom = r.bottom;
          targetRight = r.right;
        }
        break;
      }
    }

    this.tutorialLayer.hidden = false;
    this.tutorialRing.dataset.motion = spec.motion ?? 'tap';
    this.tutorialRing.style.left = `${Math.round(cx)}px`;
    this.tutorialRing.style.top = `${Math.round(cy)}px`;

    this.tutorialBubble.textContent = spec.text;
    this.tutorialBubble.style.top = '';
    this.tutorialBubble.style.bottom = '';
    this.tutorialBubble.style.left = '';
    this.tutorialBubble.style.right = '';
    this.tutorialBubble.style.transform = '';
    this.tutorialBubble.style.maxWidth = '';

    // Landscape tablet: board column on the right, shape in the stage on the left.
    const landscape = screenLayout(vw, vh) === 'tablet-landscape';
    if (spec.target.kind === 'front-cell') {
      const bottomPx = Math.max(16, vh - this.lanesTop(targetTop) + 14);
      const board = this.boardEl.getBoundingClientRect();
      this.tutorialBubble.style.left = landscape ? `${Math.round(board.left + board.width / 2)}px` : '50%';
      this.tutorialBubble.style.transform = 'translateX(-50%)';
      this.tutorialBubble.style.bottom = `${Math.round(bottomPx)}px`;
    } else if (spec.target.kind === 'shape' && landscape && this.stage) {
      this.tutorialBubble.style.left = `${Math.round(this.stage.x + this.stage.width / 2)}px`;
      this.tutorialBubble.style.transform = 'translateX(-50%)';
      this.tutorialBubble.style.bottom = '16px';
    } else if (spec.target.kind === 'shape') {
      const bottomPx = Math.max(16, vh - this.lanesTop(vh - 260) + 14);
      this.tutorialBubble.style.left = '50%';
      this.tutorialBubble.style.transform = 'translateX(-50%)';
      this.tutorialBubble.style.bottom = `${Math.round(bottomPx)}px`;
    } else if (spec.target.kind === 'item-slot') {
      const leftPx = Math.min(vw - 240, Math.max(82, targetRight + 14));
      const topPx = Math.max(hudBottom + 12, Math.min(vh - 220, targetTop - 4));
      this.tutorialBubble.style.left = `${Math.round(leftPx)}px`;
      this.tutorialBubble.style.maxWidth = `${Math.round(vw - leftPx - 12)}px`;
      this.tutorialBubble.style.top = `${Math.round(topPx)}px`;
    } else if (spec.target.kind === 'shop-buy') {
      const topPx = Math.max(hudBottom + 12, Math.min(vh - 160, targetBottom + 18));
      this.tutorialBubble.style.left = '50%';
      this.tutorialBubble.style.transform = 'translateX(-50%)';
      this.tutorialBubble.style.top = `${Math.round(topPx)}px`;
    } else if (spec.target.kind === 'shop-start') {
      const bottomPx = Math.max(96, vh - targetTop + 18);
      this.tutorialBubble.style.left = '50%';
      this.tutorialBubble.style.transform = 'translateX(-50%)';
      this.tutorialBubble.style.bottom = `${Math.round(bottomPx)}px`;
    }
  }
}

function levelLabelSvg(id: LevelLabelId): string {
  switch (id) {
    case 'fun':
      return (
        '<svg viewBox="0 0 16 16" aria-hidden="true">' +
        '<circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
        '<circle cx="5.8" cy="6.6" r="1" fill="currentColor"/>' +
        '<circle cx="10.2" cy="6.6" r="1" fill="currentColor"/>' +
        '<path d="M5.2 9.5a3.2 3.2 0 0 0 5.6 0" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>' +
        '</svg>'
      );
    case 'bonus':
      return (
        '<svg viewBox="0 0 16 16" aria-hidden="true">' +
        '<circle cx="8" cy="8" r="6.3" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
        '<path d="M8 4.2l1.1 2.3 2.5.4-1.8 1.7.4 2.5L8 9.9l-2.2 1.2.4-2.5-1.8-1.7 2.5-.4z" fill="currentColor"/>' +
        '</svg>'
      );
    case 'special':
      return (
        '<svg viewBox="0 0 16 16" aria-hidden="true">' +
        '<path d="M9.4 1.5L3.2 9h4.1l-1 5.5L12.8 7H8.7l.7-5.5z" fill="currentColor"/>' +
        '</svg>'
      );
    case 'puzzle':
      return (
        '<svg viewBox="0 0 16 16" aria-hidden="true">' +
        '<path d="M5.2 3.5a1.5 1.5 0 1 1 3 0h2.8a1 1 0 0 1 1 1v2.6a1.5 1.5 0 1 1 0 3V12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-2a1.5 1.5 0 1 0 0-2.6V4.5a1 1 0 0 1 1-1h1.2z" fill="currentColor"/>' +
        '</svg>'
      );
  }
}

function fillLevelLabelEl(target: HTMLElement, label: LevelLabel): void {
  target.dataset.levelLabel = label.id;
  target.setAttribute('aria-label', label.text);
  const icon = el('span', 'level-label-icon');
  icon.setAttribute('aria-hidden', 'true');
  icon.innerHTML = levelLabelSvg(label.id);
  target.replaceChildren(icon, el('span', 'level-label-text', label.text));
}

function makeLevelLabelEl(label: LevelLabel): HTMLElement {
  const badge = el('span', 'level-label');
  fillLevelLabelEl(badge, label);
  return badge;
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

function crosshairSvg(): string {
  return (
    '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" aria-hidden="true">' +
    '<circle cx="24" cy="24" r="14"/><circle cx="24" cy="24" r="2.5" fill="currentColor"/>' +
    '<path d="M24 2v10M24 36v10M2 24h10M36 24h10"/></svg>'
  );
}

function cannonEl(c: Cannon | SlotCannon, palette: readonly number[]): HTMLElement {
  const cannon = el('div', c.color === null ? 'cannon joker' : 'cannon');
  if (c.color !== null) cannon.style.setProperty('--c', hexCss(palette[c.color]!));
  const rig = el('div', 'cannon-rig');
  const carriage = el('div', 'cannon-carriage');
  const body = el('div', 'cannon-body');
  body.append(el('span', 'shots', String(c.shots)));
  carriage.append(el('span', 'cannon-wheel left'), body, el('span', 'cannon-wheel right'));
  rig.append(el('div', 'barrel'), carriage);
  cannon.append(rig);
  return cannon;
}

const HIDDEN_CANNON_CSS = '#646c80';

function syncCannonCard(
  card: HTMLElement,
  item: Cannon | SlotCannon,
  palette: readonly number[],
  storm: boolean,
  colorSymbols: boolean,
  hidden = false,
): void {
  card.classList.toggle('cannon-hidden', hidden);
  if (hidden) {
    card.dataset.hidden = 'true';
    card.dataset.color = '';
    card.style.setProperty('--c', HIDDEN_CANNON_CSS);
  } else {
    delete card.dataset.hidden;
    card.dataset.color = item.color === null ? '' : String(item.color);
    if (item.color !== null) {
      card.style.setProperty('--c', storm ? hexCss(SANDSTORM_CUBE_HEX) : hexCss(palette[item.color]!));
    }
  }
  const shotsEl = card.querySelector('.shots');
  if (shotsEl) shotsEl.textContent = hidden ? '?' : String(item.shots);
  const rig = card.querySelector('.cannon-rig');
  if (!rig) return;
  const existing = rig.querySelector<HTMLElement>(':scope > .cannon-symbol');
  if (colorSymbols && item.color !== null && !storm && !hidden) {
    const glyph = lockGlyph(item.color);
    const badge = existing ?? el('span', 'cannon-symbol');
    if (badge.dataset.glyph !== glyph.name) {
      badge.dataset.glyph = glyph.name;
      badge.innerHTML = lockGlyphSvg(item.color, 'cannon-glyph');
    }
    if (!existing) rig.append(badge);
  } else if (existing) {
    existing.remove();
  }
}

/** Padlock SVG overlay for R3 locked waiting columns (inherits key color via currentColor). */
function lockBadgeSvg(): string {
  return (
    '<svg viewBox="0 0 28 28" aria-hidden="true">' +
    '<path d="M9 12V9a5 5 0 0 1 10 0v3" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>' +
    '<rect x="6" y="12" width="16" height="12" rx="3.5" fill="currentColor" stroke="#fff" stroke-width="1.5"/>' +
    '<circle cx="14" cy="17.5" r="1.8" fill="#fff"/>' +
    '<path d="M14 18.8v2.6" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>' +
    '</svg>'
  );
}

function cannonColor(item: SlotCannon | null | undefined): Cannon['color'] | undefined {
  return item?.color ?? undefined;
}
