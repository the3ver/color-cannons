import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { screenToWorld, worldToScreen } from '../src/render/screen-space';

const W = 412;
const H = 915;

/** Camera as GameView.setState leaves it: moved and turned, but no render yet, so matrixWorld is stale. */
function movedCamera(renderedBefore = true): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 500);
  // Pose of the previous level, applied by the last render; without a render the matrix stays at the identity.
  if (renderedBefore) {
    camera.position.set(0, 6, 11);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
  }
  // New level: farther camera, set without updateMatrixWorld (as in setState and camera shake).
  camera.position.set(0, 14, 26);
  camera.lookAt(0, 0, 0);
  return camera;
}

/** Projection with a fully updated copy of the camera, as the renderer sees it. */
function rendered(camera: THREE.PerspectiveCamera, v: { x: number; y: number; z: number }): { x: number; y: number } {
  const c = camera.clone();
  c.updateMatrixWorld();
  const p = new THREE.Vector3(v.x, v.y, v.z).project(c);
  return { x: ((p.x + 1) / 2) * W, y: ((1 - p.y) / 2) * H };
}

describe('screen-space', () => {
  // Projectile starts (slot centres) of a phone layout: they must land on the cannon on screen.
  const slots = [
    [54, 639],
    [166, 669],
    [247, 669],
    [357, 639],
  ] as const;

  it.each([true, false])(
    'screenToWorld gives a point the renderer draws at the same screen position right after a camera move (rendered before: %s)',
    (before) => {
      const camera = movedCamera(before);
      for (const [px, py] of slots) {
        const s = rendered(camera, screenToWorld(camera, W, H, px, py));
        expect(Math.abs(s.x - px)).toBeLessThan(1);
        expect(Math.abs(s.y - py)).toBeLessThan(1);
      }
    },
  );

  it.each([true, false])('worldToScreen matches the renderer after a camera move (rendered before: %s)', (before) => {
    const camera = movedCamera(before);
    for (const v of [
      { x: 0, y: 0, z: 0 },
      { x: 3, y: -2, z: 4 },
    ]) {
      const s = worldToScreen(camera, W, H, v);
      const r = rendered(camera, v);
      expect(Math.abs(s.x - r.x)).toBeLessThan(1);
      expect(Math.abs(s.y - r.y)).toBeLessThan(1);
    }
  });
});
