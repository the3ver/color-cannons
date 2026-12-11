/** Pointer gesture on a slot: tap activates, swipe down or long press discards. */
export const SWIPE_DOWN_PX = 40;
export const LONG_PRESS_MS = 550;
export const TAP_SLOP_PX = 12;

export type Gesture = 'tap' | 'discard' | 'none';

export function classifyGesture(dx: number, dy: number, durationMs: number): Gesture {
  if (dy >= SWIPE_DOWN_PX && dy > Math.abs(dx)) return 'discard';
  if (Math.hypot(dx, dy) <= TAP_SLOP_PX) return durationMs >= LONG_PRESS_MS ? 'discard' : 'tap';
  return 'none';
}

/** Turning the shape: a swipe across the full screen width turns it by half a revolution. */
export function dragRadians(dxPx: number, widthPx: number): number {
  return widthPx > 0 ? (dxPx / widthPx) * Math.PI : 0;
}
