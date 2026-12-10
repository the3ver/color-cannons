/** Vibration patterns in ms per game event (navigator.vibrate format). */
export const HAPTICS = {
  place: 8,
  activate: 15,
  blocked: 5,
  discard: [30, 40, 30],
  win: [20, 60, 20, 60, 60],
} as const satisfies Record<string, number | readonly number[]>;
