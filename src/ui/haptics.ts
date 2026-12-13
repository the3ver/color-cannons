/** Vibration patterns in ms per game event (navigator.vibrate format). */
export const HAPTICS = {
  place: 25,
  activate: 30,
  blocked: 15,
  discard: [40, 50, 40],
  win: [30, 70, 30, 70, 90],
  rocketFound: 20,
  rocketLaunch: [30, 30, 30],
  explosion: [80, 40, 160],
  purchase: 25,
} as const satisfies Record<string, number | readonly number[]>;
