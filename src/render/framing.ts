/** Share of the screen height the shape centre is moved up from the middle (phone layout). */
export const SHAPE_SHIFT_UP = 0.13;

/** Share of the stage's smaller side the shape's bounding sphere spans (tablet layouts). */
export const STAGE_FILL = 0.96;

/** Free screen area for the shape (CSS px): left of or above the cannon board, below the HUD. */
export interface StageRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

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
 * With a `stage` (tablet layouts): the sphere spans `STAGE_FILL` of the stage's smaller side and
 * its centre sits in the middle of the stage.
 */
export function cameraFrame(radius: number, distance: number, width: number, height: number, stage?: StageRect): CameraFrame {
  if (stage) {
    const sphereRadiusPx = 0.5 * STAGE_FILL * Math.min(stage.width, stage.height);
    const tanV = (radius / distance) * (height / 2 / sphereRadiusPx);
    return {
      fov: (2 * Math.atan(tanV) * 180) / Math.PI,
      offsetX: width / 2 - (stage.x + stage.width / 2),
      offsetY: height / 2 - (stage.y + stage.height / 2),
    };
  }
  const aspect = width / height;
  const tanH = (radius * 1.0) / distance;
  const tanV = Math.max(tanH / aspect, (radius * 1.6) / distance);
  return { fov: (2 * Math.atan(tanV) * 180) / Math.PI, offsetX: 0, offsetY: height * SHAPE_SHIFT_UP };
}
