import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { cameraFrame, SHAPE_SHIFT_UP, STAGE_FILL } from '../src/render/framing';

/** The framing GameView.resize used before the extraction (phone layout). */
function legacyFrame(r: number, d: number, w: number, h: number) {
  const tanV = Math.max(r / d / (w / h), (r * 1.6) / d);
  return { fov: (2 * Math.atan(tanV) * 180) / Math.PI, offsetX: 0, offsetY: h * SHAPE_SHIFT_UP };
}

describe('cameraFrame without stage (phone)', () => {
  it.each([
    [412, 915],
    [360, 780],
    [1, 1],
  ])('matches the legacy framing at %ix%i', (w, h) => {
    for (const [r, d] of [
      [5, 20],
      [11.3, 42.7],
    ] as const) {
      expect(cameraFrame(r, d, w, h)).toEqual(legacyFrame(r, d, w, h));
    }
  });
});

describe('cameraFrame with stage (tablet)', () => {
  /** Screen position (CSS px) of a world point for a camera framed like GameView.resize. */
  function project(w: number, h: number, frame: ReturnType<typeof cameraFrame>, d: number, p: THREE.Vector3) {
    const cam = new THREE.PerspectiveCamera(frame.fov, w / h, 0.1, 500);
    cam.position.set(0, 0, d);
    cam.lookAt(0, 0, 0);
    cam.setViewOffset(w, h, frame.offsetX, frame.offsetY, w, h);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    const v = p.clone().project(cam);
    return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
  }

  it.each([
    ['portrait 768x1024', 768, 1024, { x: 0, y: 64, width: 768, height: 600 }],
    ['landscape 1024x768', 1024, 768, { x: 70, y: 64, width: 574, height: 704 }],
    ['landscape 1280x800', 1280, 800, { x: 70, y: 64, width: 830, height: 736 }],
  ])('%s: shape centre in the stage middle, sphere spans STAGE_FILL of the shorter side', (_name, w, h, stage) => {
    const r = 6;
    const d = 30;
    const frame = cameraFrame(r, d, w, h, stage);
    const c = project(w, h, frame, d, new THREE.Vector3(0, 0, 0));
    expect(c.x).toBeCloseTo(stage.x + stage.width / 2, 6);
    expect(c.y).toBeCloseTo(stage.y + stage.height / 2, 6);
    const top = project(w, h, frame, d, new THREE.Vector3(0, r, 0));
    expect(c.y - top.y).toBeCloseTo(0.5 * STAGE_FILL * Math.min(stage.width, stage.height), 6);
  });
});
