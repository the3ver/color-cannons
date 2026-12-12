import { describe, expect, it } from 'vitest';
import {
  CAMERA_ELEVATION,
  cameraDistance,
  cameraInGrid,
  clampTilt,
  MAX_CAMERA_ELEVATION,
  MAX_TILT,
  MIN_CAMERA_ELEVATION,
  MIN_TILT,
  shapeCenter,
  worldToGridOffset,
} from '../src/core/camera';
import { VoxelGrid } from '../src/core/grid';
import { isVisible, visibleCells, visibleColorMask } from '../src/core/visibility';

const size = { x: 5, y: 5, z: 5 };

function solidCube(): VoxelGrid {
  const g = new VoxelGrid(size);
  for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) for (let z = 0; z < 5; z++) g.set(x, y, z, 0);
  return g;
}

describe('isVisible', () => {
  it('single cube is visible from anywhere outside', () => {
    const g = new VoxelGrid(size);
    g.set(2, 2, 2, 1);
    expect(isVisible(g, 2, 2, 2, { x: 2.5, y: 2.5, z: 20 })).toBe(true);
    expect(isVisible(g, 2, 2, 2, { x: -10, y: 30, z: -4 })).toBe(true);
  });

  it('cube directly behind another along the ray is hidden', () => {
    const g = new VoxelGrid(size);
    g.set(2, 2, 2, 1);
    g.set(2, 2, 3, 1);
    const eye = { x: 2.5, y: 2.5, z: 20 };
    expect(isVisible(g, 2, 2, 3, eye)).toBe(true);
    expect(isVisible(g, 2, 2, 2, eye)).toBe(false);
  });

  it('interior cubes are never visible', () => {
    const g = solidCube();
    expect(isVisible(g, 2, 2, 2, { x: 2.5, y: 30, z: 2.5 })).toBe(false);
  });

  it('solid cube from above-front: sees front face and top front edge, not the back', () => {
    const g = solidCube();
    const eye = cameraInGrid(size, 0); // camera at +z, raised
    const vis = new Set(visibleCells(g, eye));
    expect(vis.has(g.index(2, 4, 4))).toBe(true); // top front edge
    // Ray from the centre of a top cube at < 45 deg elevation passes through its front neighbour.
    expect(vis.has(g.index(2, 4, 2))).toBe(false);
    expect(vis.has(g.index(2, 2, 4))).toBe(true); // front centre
    expect(vis.has(g.index(2, 2, 0))).toBe(false); // back centre
    expect(vis.has(g.index(2, 0, 2))).toBe(false); // bottom centre
  });

  it('rotation by half a turn swaps front and back', () => {
    const g = solidCube();
    const vis = new Set(visibleCells(g, cameraInGrid(size, Math.PI)));
    expect(vis.has(g.index(2, 2, 0))).toBe(true);
    expect(vis.has(g.index(2, 2, 4))).toBe(false);
  });

  it('a cube under a roof is hidden from above but visible from the side opening', () => {
    const g = new VoxelGrid(size);
    g.set(2, 0, 2, 2);
    for (let x = 1; x <= 3; x++) for (let z = 1; z <= 3; z++) g.set(x, 1, z, 0);
    expect(isVisible(g, 2, 0, 2, { x: 2.5, y: 40, z: 2.5 })).toBe(false);
    expect(isVisible(g, 2, 0, 2, { x: 2.5, y: 0.5, z: 40 })).toBe(true);
  });
});

describe('isVisible input', () => {
  it('throws on a non-finite eye', () => {
    const g = new VoxelGrid(size);
    g.set(0, 0, 0, 0);
    expect(() => isVisible(g, 0, 0, 0, { x: NaN, y: 1, z: 1 })).toThrow(/not finite/);
  });
});

describe('VoxelGrid', () => {
  it('counts and removes', () => {
    const g = solidCube();
    expect(g.count).toBe(125);
    g.remove(0, 0, 0);
    expect(g.count).toBe(124);
    expect(g.has(0, 0, 0)).toBe(false);
    expect(g.isSurface(1, 1, 1)).toBe(false);
    g.remove(1, 0, 1);
    expect(g.isSurface(1, 1, 1)).toBe(true);
  });
});

describe('camera tilt and tilted visibility', () => {
  it('clamps tilt so effective camera elevation stays within 0°..70°', () => {
    expect(CAMERA_ELEVATION + MIN_TILT).toBeCloseTo(MIN_CAMERA_ELEVATION, 10);
    expect(CAMERA_ELEVATION + MAX_TILT).toBeCloseTo(MAX_CAMERA_ELEVATION, 10);
    expect(clampTilt(-10)).toBe(MIN_TILT);
    expect(clampTilt(10)).toBe(MAX_TILT);
    expect(clampTilt(0.25)).toBe(0.25);
  });

  it('cameraInGrid matches effective elevation CAMERA_ELEVATION + tilt at all angles', () => {
    const c = shapeCenter(size);
    const d = cameraDistance(size);
    for (const tilt of [MIN_TILT, 0, 0.3, MAX_TILT]) {
      const eff = CAMERA_ELEVATION + tilt;
      for (const angle of [0, 0.7, Math.PI, 4.9]) {
        const eye = cameraInGrid(size, angle, tilt);
        expect(eye.y - c.y).toBeCloseTo(d * Math.sin(eff), 10);
        expect(Math.hypot(eye.x - c.x, eye.z - c.z)).toBeCloseTo(d * Math.cos(eff), 10);
        // Eye is always strictly outside the grid.
        expect(Math.hypot(eye.x - c.x, eye.y - c.y, eye.z - c.z)).toBeCloseTo(d, 10);
      }
    }
  });

  it('steep tilt (>45°) makes the center of a flat top face visible, and visibleColorMask respects tilt', () => {
    const g = solidCube();
    // Color 2 only at the center of the flat top face (2, 4, 2).
    g.set(2, 4, 2, 2);
    // At default 28° (tilt=0), center of flat top is hidden behind its neighbours.
    expect(isVisible(g, 2, 4, 2, cameraInGrid(size, 0, 0))).toBe(false);
    expect(visibleColorMask(g, 1 << 2, 0)).toBe(0);
    // At max tilt (70°), center of flat top is clearly visible.
    expect(isVisible(g, 2, 4, 2, cameraInGrid(size, 0, MAX_TILT))).toBe(true);
    expect(visibleColorMask(g, 1 << 2, MAX_TILT)).toBe(1 << 2);
  });

  it('worldToGridOffset handles arbitrary angle and tilt without altering norm', () => {
    const v = { x: 1.5, y: -2.3, z: 4.1 };
    const norm = Math.hypot(v.x, v.y, v.z);
    for (const tilt of [MIN_TILT, 0, MAX_TILT]) {
      for (const angle of [0, 1.2, -2.5]) {
        const g = worldToGridOffset(v, angle, tilt);
        expect(Math.hypot(g.x, g.y, g.z)).toBeCloseTo(norm, 10);
      }
    }
  });
});
