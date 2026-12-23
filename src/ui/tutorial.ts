import { emptyInventory, ITEMS, type Inventory, type ItemId } from '../core/items';
import type { TutorialStage } from '../levels/tutorial';

export type TutorialStepId =
  | 't1-tap-first'
  | 't1-explain-color'
  | 't1-free'
  | 't2-drag-shape'
  | 't2-free'
  | 'shop-buy-item'
  | 'shop-start'
  | 't3-use-item'
  | 't3-free'
  | 'done';

export type TutorialTarget =
  | { kind: 'front-cell'; column: number }
  | { kind: 'shape' }
  | { kind: 'shop-buy'; item: ItemId }
  | { kind: 'shop-start' }
  | { kind: 'item-slot'; item: ItemId };

export type TutorialMotion = 'tap' | 'drag-shape' | 'drag-item';

export interface TutorialStepSpec {
  readonly id: TutorialStepId;
  readonly screen: 'game' | 'shop' | 'done';
  readonly stage: TutorialStage | null;
  readonly target: TutorialTarget | null;
  readonly motion: TutorialMotion | null;
  readonly text: string | null;
}

export interface TutorialWallet {
  readonly coins: number;
  readonly items: Inventory;
}

export type TutorialOutcome = 'completed' | 'skipped' | null;

export interface TutorialState {
  readonly step: TutorialStepId;
  readonly stage: TutorialStage;
  /** Cumulative radians dragged/tilted during `t2-drag-shape`. */
  readonly dragAccumRad: number;
  /** Isolated in-memory wallet used only inside the tutorial; never touches localStorage. */
  readonly wallet: TutorialWallet;
  readonly outcome: TutorialOutcome;
}

export type TutorialAction =
  | { type: 'tapFront'; column: number }
  | { type: 'discard'; slot: number }
  | { type: 'dragShape'; deltaRad: number }
  | { type: 'aimItem'; item: ItemId }
  | { type: 'useItem'; item: ItemId }
  | { type: 'winNext' }
  | { type: 'shopBuy'; item: ItemId }
  | { type: 'shopStart' }
  | { type: 'skip' };

/** Saved tutorial completion state. Format v1 in localStorage under TUTORIAL_KEY. */
export const TUTORIAL_KEY = 'color-cannons.tutorial.v1';

export type TutorialSavedStatus = 'completed' | 'skipped';

export interface TutorialRecord {
  status: TutorialSavedStatus;
}

export function loadTutorialRecord(storage: Pick<Storage, 'getItem'>): TutorialRecord | null {
  try {
    const raw = storage.getItem(TUTORIAL_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const status = (parsed as Record<string, unknown>).status;
    if (status === 'completed' || status === 'skipped') return { status };
    return null;
  } catch (err) {
    console.warn('tutorial record unreadable, treating as unseen', err);
    return null;
  }
}

export function saveTutorialRecord(storage: Pick<Storage, 'setItem'>, status: TutorialSavedStatus): void {
  try {
    storage.setItem(TUTORIAL_KEY, JSON.stringify({ status }));
  } catch (err) {
    console.warn('tutorial record not saved', err);
  }
}

/**
 * Auto-starts the tutorial only for fresh players: no saved tutorial record and no cleared levels yet.
 */
export function shouldAutoStartTutorial(storage: Pick<Storage, 'getItem'>, clearedLevelCount: number): boolean {
  return clearedLevelCount === 0 && loadTutorialRecord(storage) === null;
}

/** Item the tutorial sells and lets the player try: dragged onto a cube. */
export const TUTORIAL_ITEM: ItemId = 'decay';

/** Exact coin grant for the guided tutorial shop step (always equals the price of `TUTORIAL_ITEM`). */
export const TUTORIAL_SHOP_COINS = ITEMS[TUTORIAL_ITEM].price;

/** Cumulative shape rotation/tilt (rad) required to complete `t2-drag-shape`. */
export const TUTORIAL_DRAG_THRESHOLD_RAD = 0.35;

export const TUTORIAL_STEPS: Readonly<Record<TutorialStepId, TutorialStepSpec>> = {
  't1-tap-first': {
    id: 't1-tap-first',
    screen: 'game',
    stage: 1,
    target: { kind: 'front-cell', column: 0 },
    motion: 'tap',
    text: 'Hier tippen, um die Kanone zu aktivieren.',
  },
  't1-explain-color': {
    id: 't1-explain-color',
    screen: 'game',
    stage: 1,
    target: { kind: 'front-cell', column: 1 },
    motion: 'tap',
    text: 'Kanonen schießen nur auf Würfel derselben Farbe. Tippe die nächste Kanone an!',
  },
  't1-free': {
    id: 't1-free',
    screen: 'game',
    stage: 1,
    target: null,
    motion: null,
    text: null,
  },
  't2-drag-shape': {
    id: 't2-drag-shape',
    screen: 'game',
    stage: 2,
    target: { kind: 'shape' },
    motion: 'drag-shape',
    text: 'Ziehe über die Form, um sie frei zu drehen und zu kippen.',
  },
  't2-free': {
    id: 't2-free',
    screen: 'game',
    stage: 2,
    target: null,
    motion: null,
    text: null,
  },
  'shop-buy-item': {
    id: 'shop-buy-item',
    screen: 'shop',
    stage: 2,
    target: { kind: 'shop-buy', item: TUTORIAL_ITEM },
    motion: 'tap',
    text: 'Hier kannst du für Münzen Blüten-Sporen kaufen. Tippe zum Kaufen!',
  },
  'shop-start': {
    id: 'shop-start',
    screen: 'shop',
    stage: 2,
    target: { kind: 'shop-start' },
    motion: 'tap',
    text: 'Tippe auf Start, um die Blüten-Sporen auszuprobieren.',
  },
  't3-use-item': {
    id: 't3-use-item',
    screen: 'game',
    stage: 3,
    target: { kind: 'item-slot', item: TUTORIAL_ITEM },
    motion: 'drag-item',
    text: 'Ziehe die Blüten-Sporen auf die Form und lass über einem Würfel los!',
  },
  't3-free': {
    id: 't3-free',
    screen: 'game',
    stage: 3,
    target: null,
    motion: null,
    text: null,
  },
  done: {
    id: 'done',
    screen: 'done',
    stage: null,
    target: null,
    motion: null,
    text: null,
  },
};

export function createTutorial(): TutorialState {
  return {
    step: 't1-tap-first',
    stage: 1,
    dragAccumRad: 0,
    wallet: { coins: 0, items: emptyInventory() },
    outcome: null,
  };
}

export function getTutorialStepSpec(step: TutorialStepId): TutorialStepSpec {
  return TUTORIAL_STEPS[step];
}

export function isTutorialActive(state: TutorialState): boolean {
  return state.step !== 'done';
}

/** Whether `action` is permitted in the current tutorial step. */
export function isTutorialActionAllowed(state: TutorialState, action: TutorialAction): boolean {
  if (action.type === 'skip') return true;
  switch (state.step) {
    case 't1-tap-first':
      return action.type === 'tapFront' && action.column === 0;
    case 't1-explain-color':
      return action.type === 'tapFront' && action.column === 1;
    case 't2-drag-shape':
      return action.type === 'dragShape';
    case 'shop-buy-item':
      return action.type === 'shopBuy' && action.item === TUTORIAL_ITEM;
    case 'shop-start':
      return action.type === 'shopStart';
    case 't3-use-item':
      return (action.type === 'aimItem' || action.type === 'useItem') && action.item === TUTORIAL_ITEM;
    case 't1-free':
    case 't2-free':
    case 't3-free':
      return action.type !== 'shopBuy' && action.type !== 'shopStart';
    case 'done':
      return true;
    default: {
      const unhandled: never = state.step;
      return unhandled;
    }
  }
}

/**
 * Advances the tutorial state machine for `action`.
 * Blocked actions return the exact same `state` reference unchanged.
 */
export function advanceTutorial(state: TutorialState, action: TutorialAction): TutorialState {
  if (state.step === 'done') return state;
  if (action.type === 'skip') {
    return { ...state, step: 'done', outcome: 'skipped' };
  }
  if (!isTutorialActionAllowed(state, action)) return state;

  switch (state.step) {
    case 't1-tap-first':
      return { ...state, step: 't1-explain-color' };

    case 't1-explain-color':
      return { ...state, step: 't1-free' };

    case 't1-free':
      if (action.type === 'winNext') {
        return { ...state, step: 't2-drag-shape', stage: 2, dragAccumRad: 0 };
      }
      return state;

    case 't2-drag-shape': {
      if (action.type !== 'dragShape') return state;
      const delta = Number.isFinite(action.deltaRad) ? Math.abs(action.deltaRad) : 0;
      const dragAccumRad = state.dragAccumRad + delta;
      if (dragAccumRad >= TUTORIAL_DRAG_THRESHOLD_RAD) {
        return { ...state, step: 't2-free', dragAccumRad };
      }
      return { ...state, dragAccumRad };
    }

    case 't2-free':
      if (action.type === 'winNext') {
        return {
          ...state,
          step: 'shop-buy-item',
          wallet: { coins: TUTORIAL_SHOP_COINS, items: emptyInventory() },
        };
      }
      return state;

    case 'shop-buy-item': {
      if (action.type !== 'shopBuy' || action.item !== TUTORIAL_ITEM) return state;
      const price = ITEMS[TUTORIAL_ITEM].price;
      if (state.wallet.coins < price) return state;
      return {
        ...state,
        step: 'shop-start',
        wallet: {
          coins: state.wallet.coins - price,
          items: { ...state.wallet.items, [TUTORIAL_ITEM]: state.wallet.items[TUTORIAL_ITEM] + 1 },
        },
      };
    }

    case 'shop-start':
      if (action.type === 'shopStart') {
        return { ...state, step: 't3-use-item', stage: 3 };
      }
      return state;

    case 't3-use-item':
      if (action.type === 'useItem' && action.item === TUTORIAL_ITEM) {
        return {
          ...state,
          step: 't3-free',
          wallet: {
            coins: state.wallet.coins,
            items: { ...state.wallet.items, [TUTORIAL_ITEM]: Math.max(0, state.wallet.items[TUTORIAL_ITEM] - 1) },
          },
        };
      }
      return state;

    case 't3-free':
      if (action.type === 'winNext') {
        return { ...state, step: 'done', outcome: 'completed' };
      }
      return state;

    default: {
      const unhandled: never = state.step;
      return unhandled;
    }
  }
}
