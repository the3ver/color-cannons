import type { Vec3 } from '../core/types';

/**
 * Timeline after a first clear, as pure functions of the time since the map opened (seconds):
 * the stars land, the old shape vanishes, fog recedes and the next level's shape flies to its place.
 * Across worlds the first part plays on the old map (`leave`), the second on the new one (`arrive`).
 */
export interface RevealPose {
  readonly fogEdge: number;
  readonly pos: Vec3;
  readonly lift: number;
  readonly scale: number;
  /** Whether the shape shown is the cleared level's or the next one's. */
  readonly shape: 'cleared' | 'next';
}

export const REVEAL_SECONDS = 2.2;
export const LEAVE_SECONDS = 1.3;
export const ARRIVE_SECONDS = 1.6;
const VANISH_FROM = 0.35;
const VANISH_TO = 0.7;
/** Extra height at the top of the flight and of a drop (tiles). */
const FLIGHT_LIFT = 2.2;
const DROP_LIFT = 5;

const clamp01 = (k: number): number => Math.min(1, Math.max(0, k));
const share = (t: number, from: number, to: number): number => clamp01((t - from) / (to - from));
const ease = (k: number): number => k * k * (3 - 2 * k);
const mix = (a: number, b: number, k: number): number => a + (b - a) * k;

export interface RevealPath {
  readonly from: Vec3;
  readonly to: Vec3;
  readonly fogFrom: number;
  readonly fogTo: number;
}

/** Next place on the same map. */
export function revealPose(p: RevealPath, t: number): RevealPose {
  const fogEdge = mix(p.fogFrom, p.fogTo, ease(share(t, VANISH_TO, REVEAL_SECONDS)));
  if (t < VANISH_TO) return { fogEdge, pos: p.from, lift: 0, scale: 1 - ease(share(t, VANISH_FROM, VANISH_TO)), shape: 'cleared' };
  const k = ease(share(t, VANISH_TO + 0.2, REVEAL_SECONDS));
  return {
    fogEdge,
    pos: { x: mix(p.from.x, p.to.x, k), y: mix(p.from.y, p.to.y, k), z: mix(p.from.z, p.to.z, k) },
    lift: Math.sin(Math.PI * k) * FLIGHT_LIFT,
    scale: ease(share(t, VANISH_TO, VANISH_TO + 0.35)),
    shape: 'next',
  };
}

/** Last place of a world: its shape rises out of the old map. */
export function leavePose(at: Vec3, fogEdge: number, t: number): RevealPose {
  const k = ease(share(t, 0.5, LEAVE_SECONDS));
  return { fogEdge, pos: at, lift: k * DROP_LIFT, scale: 1 - k, shape: 'cleared' };
}

/** First place of the next world: fog recedes from below the map and the shape comes down. */
export function arrivePose(at: Vec3, fogFrom: number, fogTo: number, t: number): RevealPose {
  const k = ease(share(t, 0.4, ARRIVE_SECONDS));
  return { fogEdge: mix(fogFrom, fogTo, ease(share(t, 0, ARRIVE_SECONDS))), pos: at, lift: (1 - k) * DROP_LIFT, scale: k, shape: 'next' };
}
