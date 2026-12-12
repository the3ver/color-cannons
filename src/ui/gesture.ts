import { BALANCE } from '../core/balance';

/** Pointer gesture on a slot: tap or swipe up activates/launches, swipe down or long press discards. */
export const SWIPE_DOWN_PX = 40;
export const SWIPE_UP_PX = 40;
export const LONG_PRESS_MS = 550;
export const TAP_SLOP_PX = 12;
/** Shape drag starts only after this much total travel, so a jittery tap does not pause the spin. */
export const DRAG_SLOP_PX = 4;

export type Gesture = 'tap' | 'up' | 'discard' | 'none';

export function classifyGesture(dx: number, dy: number, durationMs: number): Gesture {
  if (dy >= SWIPE_DOWN_PX && dy > Math.abs(dx)) return 'discard';
  if (-dy >= SWIPE_UP_PX && -dy > Math.abs(dx)) return 'up';
  if (Math.hypot(dx, dy) <= TAP_SLOP_PX) return durationMs >= LONG_PRESS_MS ? 'discard' : 'tap';
  return 'none';
}

/** Pointer gesture on a waiting cell: a swipe up moves the column's front item onto its slot. */

export type RowGesture = 'tap' | 'up' | 'none';

export function classifyRowGesture(dx: number, dy: number): RowGesture {
  if (-dy >= SWIPE_UP_PX && -dy > Math.abs(dx)) return 'up';
  if (Math.hypot(dx, dy) <= TAP_SLOP_PX) return 'tap';
  return 'none';
}

/** Rotating or tilting the shape: a swipe across the full screen width turns/tilts by half a revolution. */
export function dragRadians(deltaPx: number, widthPx: number): number {
  return widthPx > 0 ? (deltaPx / widthPx) * BALANCE.camera.dragRadiansPerScreenWidth : 0;
}
