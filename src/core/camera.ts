import type { Size3, Vec3 } from './types';

/**
 * Camera geometry shared by game logic (visibility) and rendering.
 * The shape rotates by `angle` (radians) around the vertical axis through
 * its centre; the camera stays fixed in world space, looking at the centre
 * from +z, raised by CAMERA_ELEVATION.
 */
export const CAMERA_ELEVATION = (28 * Math.PI) / 180;
/** Camera distance from the shape centre, in multiples of the largest axis. */
export const CAMERA_DISTANCE_FACTOR = 2.6;
/** Full turn of the shape in seconds. */
export const ROTATION_PERIOD_S = 24;

export function shapeCenter(size: Size3): Vec3 {
  return { x: size.x / 2, y: size.y / 2, z: size.z / 2 };
}

export function cameraDistance(size: Size3): number {
  return CAMERA_DISTANCE_FACTOR * Math.max(size.x, size.y, size.z);
}

/** Rotates a world-space offset into grid space for shape rotation `angle`. */
export function worldToGridOffset(offset: Vec3, angle: number): Vec3 {
  // grid = R_y(-angle) * world
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return { x: c * offset.x - s * offset.z, y: offset.y, z: s * offset.x + c * offset.z };
}

/** Camera position in grid space for shape rotation `angle`. */
export function cameraInGrid(size: Size3, angle: number): Vec3 {
  const d = cameraDistance(size);
  const world = { x: 0, y: d * Math.sin(CAMERA_ELEVATION), z: d * Math.cos(CAMERA_ELEVATION) };
  const off = worldToGridOffset(world, angle);
  const c = shapeCenter(size);
  return { x: c.x + off.x, y: c.y + off.y, z: c.z + off.z };
}
