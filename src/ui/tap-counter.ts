export const TAP_COUNT_TARGET = 11;
export const TAP_WINDOW_MS = 1500;

export interface TapCounterState {
  count: number;
  lastAt: number | null;
}

export function createTapCounter(): TapCounterState {
  return { count: 0, lastAt: null };
}

export function stepTapCounter(
  state: TapCounterState,
  matched: boolean,
  nowMs: number,
  target = TAP_COUNT_TARGET,
  windowMs = TAP_WINDOW_MS,
): { state: TapCounterState; reached: boolean } {
  if (!matched) return { state: createTapCounter(), reached: false };
  const withinWindow = state.lastAt !== null && nowMs - state.lastAt >= 0 && nowMs - state.lastAt <= windowMs;
  const nextCount = withinWindow ? state.count + 1 : 1;
  if (nextCount >= target) return { state: createTapCounter(), reached: true };
  return { state: { count: nextCount, lastAt: nowMs }, reached: false };
}
