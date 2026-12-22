import type { StageRect } from '../render/framing';

/**
 * Screen layout, same breakpoints as the tablet media queries in style.css:
 * portrait from 600 px width, landscape (width > height) from 720 px width; below: phone.
 */
export type ScreenLayout = 'phone' | 'tablet-portrait' | 'tablet-landscape';

export const TABLET_PORTRAIT_MIN_WIDTH = 600;
export const TABLET_LANDSCAPE_MIN_WIDTH = 720;

export function screenLayout(width: number, height: number): ScreenLayout {
  if (width > height) return width >= TABLET_LANDSCAPE_MIN_WIDTH ? 'tablet-landscape' : 'phone';
  return width >= TABLET_PORTRAIT_MIN_WIDTH ? 'tablet-portrait' : 'phone';
}

/** Edges (CSS px) of the game UI around the shape; hidden parts pass the screen edge (0, width, height). */
export interface GameEdges {
  hudBottom: number;
  /** Right edge of the item bar. */
  barRight: number;
  /** Left and top edge of the cannon board including its lifted and tilted lanes. */
  boardLeft: number;
  boardTop: number;
  /** True when the phone item bar wraps into two columns and would overlap the centred shape. */
  twoColBar?: boolean;
}

/** Smallest stage side; below this the phone framing stays. */
const MIN_STAGE_PX = 120;

/**
 * Free area for the shape. Portrait tablet: full width between HUD and board. Landscape tablet:
 * between item bar and board, below the HUD. Phone with a two-column item bar: to the right of
 * the bar, between HUD and board. Standard phone (or a degenerate area): undefined.
 */
export function stageRect(layout: ScreenLayout, width: number, height: number, e: GameEdges): StageRect | undefined {
  const r =
    layout === 'tablet-portrait'
      ? { x: 0, y: e.hudBottom, width, height: e.boardTop - e.hudBottom }
      : layout === 'tablet-landscape'
        ? { x: e.barRight, y: e.hudBottom, width: e.boardLeft - e.barRight, height: height - e.hudBottom }
        : e.twoColBar && e.barRight > 0
          ? { x: e.barRight, y: e.hudBottom, width: width - e.barRight, height: e.boardTop - e.hudBottom }
          : undefined;
  return r && r.width >= MIN_STAGE_PX && r.height >= MIN_STAGE_PX ? r : undefined;
}
