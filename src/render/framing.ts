/** Share of the screen height the shape centre is moved up from the middle (phone layout). */
export const SHAPE_SHIFT_UP = 0.13;

/** Vertical field of view (degrees) and view offset (CSS px, `camera.setViewOffset`) for the shape. */
export interface CameraFrame {
  fov: number;
  offsetX: number;
  offsetY: number;
}

/**
 * Camera framing for a canvas of `width` x `height` CSS px and a shape with bounding-sphere `radius`
 * seen from `distance`. Phone layout: the sphere fits the width (portrait is width-limited), the
 * shape centre sits `SHAPE_SHIFT_UP` of the height above the middle.
 */
export function cameraFrame(radius: number, distance: number, width: number, height: number): CameraFrame {
  const aspect = width / height;
  const tanH = (radius * 1.0) / distance;
  const tanV = Math.max(tanH / aspect, (radius * 1.6) / distance);
  return { fov: (2 * Math.atan(tanV) * 180) / Math.PI, offsetX: 0, offsetY: height * SHAPE_SHIFT_UP };
}
