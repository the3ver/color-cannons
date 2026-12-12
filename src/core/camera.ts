import { BALANCE } from './balance';
import type { Size3, Vec3 } from './types';

/**
 * Camera geometry shared by game logic (visibility) and rendering.
 * The shape rotates by `angle` (radians) around its vertical Y axis (carousel),
 * then tilts by `tilt` (radians) around the horizontal world X axis (Euler XYZ:
 * world = R_x(tilt) * R_y(angle) * grid). The camera stays fixed in world space,
 * looking at the centre from +z, raised by CAMERA_ELEVATION.
 * Effective camera elevation in the un-tilted shape frame is CAMERA_ELEVATION + tilt,
 * clamped to [MIN_CAMERA_ELEVATION, MAX_CAMERA_ELEVATION] (0°..70°).
 */
export const CAMERA_ELEVATION = (BALANCE.camera.elevationDeg * Math.PI) / 180;
/** Minimum effective camera elevation (0°: horizontal view, never looking under the y=0 floor). */
export const MIN_CAMERA_ELEVATION = (BALANCE.camera.minElevationDeg * Math.PI) / 180;
/** Maximum effective camera elevation (70°: high top-down view without gimbal lock). */
export const MAX_CAMERA_ELEVATION = (BALANCE.camera.maxElevationDeg * Math.PI) / 180;
export const MIN_TILT = MIN_CAMERA_ELEVATION - CAMERA_ELEVATION;
export const MAX_TILT = MAX_CAMERA_ELEVATION - CAMERA_ELEVATION;
/** Camera distance from the shape centre, in multiples of the largest axis. */
export const CAMERA_DISTANCE_FACTOR = BALANCE.camera.distanceFactor;
/** Full turn of the shape in seconds. */
export const ROTATION_PERIOD_S = BALANCE.camera.rotationPeriodSeconds;

export function clampTilt(tilt: number): number {
  return Math.min(MAX_TILT, Math.max(MIN_TILT, tilt));
}

export function shapeCenter(size: Size3): Vec3 {
  return { x: size.x / 2, y: size.y / 2, z: size.z / 2 };
}

export function cameraDistance(size: Size3): number {
  return CAMERA_DISTANCE_FACTOR * Math.max(size.x, size.y, size.z);
}

/** Rotates a world-space offset into grid space for shape rotation `angle` and vertical `tilt`. */
export function worldToGridOffset(offset: Vec3, angle: number, tilt = 0): Vec3 {
  // grid = R_y(-angle) * R_x(-tilt) * world
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  if (tilt === 0) {
    return { x: c * offset.x - s * offset.z, y: offset.y, z: s * offset.x + c * offset.z };
  }
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  const y1 = ct * offset.y + st * offset.z;
  const z1 = -st * offset.y + ct * offset.z;
  return { x: c * offset.x - s * z1, y: y1, z: s * offset.x + c * z1 };
}

/** Camera position in grid space for shape rotation `angle` and vertical `tilt`. */
export function cameraInGrid(size: Size3, angle: number, tilt = 0): Vec3 {
  const d = cameraDistance(size);
  const world = { x: 0, y: d * Math.sin(CAMERA_ELEVATION), z: d * Math.cos(CAMERA_ELEVATION) };
  const off = worldToGridOffset(world, angle, tilt);
  const c = shapeCenter(size);
  return { x: c.x + off.x, y: c.y + off.y, z: c.z + off.z };
}
