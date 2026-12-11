import { PLACE_TICKS, TICK_HZ } from '../core/game';

/** Flight duration of a card moving from the front row to a slot (matches PLACE_TICKS). */
export const PLACE_ANIM_MS = Math.round((PLACE_TICKS / TICK_HZ) * 1000);
/** Duration of a card advancing within a waiting column (back -> front, deck -> back). */
export const ADVANCE_ANIM_MS = 250;
/** Duration multiplier when the user prefers reduced motion. */
export const REDUCED_MOTION_SCALE = 0.25;
/** Visual scale of `.row-back` in CSS (`src/style.css`). */
export const BACK_ROW_SCALE = 0.9;

export interface CellPose {
  /** Visual scale of the cell (laneArc.scale, multiplied by BACK_ROW_SCALE for the back row). */
  scale: number;
  /** Visual rotation in degrees (laneTiltDeg). */
  rotDeg: number;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Local CSS transform on a child card inside `to` so that at animation t=0 it visually
 * coincides with its previous pose in `from`, composing cleanly with `--tilt`, `--lift`,
 * `--depth`, and `.row-back` scale.
 */
export function flipStartTransform(fromBox: Box, fromPose: CellPose, toBox: Box, toPose: CellPose): string | null {
  if (fromBox.width <= 0 || toBox.width <= 0 || toPose.scale <= 0) return null;
  const dx = fromBox.left + fromBox.width / 2 - (toBox.left + toBox.width / 2);
  const dy = fromBox.top + fromBox.height / 2 - (toBox.top + toBox.height / 2);
  const rad = (toPose.rotDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const lx = (dx * cos + dy * sin) / toPose.scale;
  const ly = (-dx * sin + dy * cos) / toPose.scale;
  const relScale = fromPose.scale / toPose.scale;
  const relRot = fromPose.rotDeg - toPose.rotDeg;
  return `translate(${lx.toFixed(2)}px, ${ly.toFixed(2)}px) rotate(${relRot.toFixed(2)}deg) scale(${relScale.toFixed(4)})`;
}

/** Animation duration in ms, scaled by simulation speed and reduced-motion preference. */
export function motionDurationMs(baseMs: number, speed: number, reducedMotion: boolean): number {
  const factor = reducedMotion ? REDUCED_MOTION_SCALE : 1;
  return Math.max(1, Math.round((baseMs * factor) / Math.max(0.05, speed)));
}
