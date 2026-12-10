import { Color, InstancedMesh, Matrix4, Quaternion, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createHitParticles, DEFAULT_PARTICLE_CAPACITY } from '../src/fx/particles';

describe('createHitParticles', () => {
  it('uses a single InstancedMesh draw call and starts empty', () => {
    const fx = createHitParticles();
    expect(fx.object).toBeInstanceOf(InstancedMesh);
    const mesh = fx.object as InstancedMesh;
    expect(mesh.count).toBe(0);
    expect(mesh.frustumCulled).toBe(false);
    fx.dispose();
  });

  it('burst spawns 10-14 colored particles near the hit position', () => {
    const fx = createHitParticles();
    const mesh = fx.object as InstancedMesh;

    fx.burst(2, 3, 4, 0xff4422);
    expect(mesh.count).toBeGreaterThanOrEqual(10);
    expect(mesh.count).toBeLessThanOrEqual(14);

    const expectedColor = new Color(0xff4422);
    const actualColor = new Color();
    const matrix = new Matrix4();
    const pos = new Vector3();
    const quat = new Quaternion();
    const scale = new Vector3();

    for (let i = 0; i < mesh.count; i++) {
      mesh.getColorAt(i, actualColor);
      expect(actualColor.r).toBeCloseTo(expectedColor.r, 4);
      expect(actualColor.g).toBeCloseTo(expectedColor.g, 4);
      expect(actualColor.b).toBeCloseTo(expectedColor.b, 4);

      mesh.getMatrixAt(i, matrix);
      matrix.decompose(pos, quat, scale);
      expect(Math.abs(pos.x - 2)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(pos.y - 3)).toBeLessThanOrEqual(0.5);
      expect(Math.abs(pos.z - 4)).toBeLessThanOrEqual(0.5);
      expect(scale.x).toBeGreaterThan(0);
    }

    fx.dispose();
  });

  it('update ages, shrinks, applies gravity, and removes expired particles', () => {
    const fx = createHitParticles();
    const mesh = fx.object as InstancedMesh;

    fx.burst(0, 5, 0, 0x33aaee);
    const initialCount = mesh.count;
    expect(initialCount).toBeGreaterThanOrEqual(10);

    const matrix = new Matrix4();
    const pos = new Vector3();
    const quat = new Quaternion();
    const scale = new Vector3();

    mesh.getMatrixAt(0, matrix);
    matrix.decompose(pos, quat, scale);
    const initialScale = scale.x;

    // Advance by 0.25s in small steps: particles still alive, shrinking
    for (let i = 0; i < 5; i++) fx.update(0.05);
    expect(mesh.count).toBe(initialCount);

    mesh.getMatrixAt(0, matrix);
    matrix.decompose(pos, quat, scale);
    expect(scale.x).toBeLessThan(initialScale);

    // Advance to 0.40s then 0.45s: gravity has reversed upward velocity so particle falls
    for (let i = 0; i < 3; i++) fx.update(0.05);
    mesh.getMatrixAt(0, matrix);
    matrix.decompose(pos, quat, scale);
    const yBeforeFall = pos.y;
    fx.update(0.05);
    mesh.getMatrixAt(0, matrix);
    matrix.decompose(pos, quat, scale);
    expect(pos.y).toBeLessThan(yBeforeFall);

    // Advance past 0.8s max lifetime: all particles should disappear
    for (let i = 0; i < 12; i++) fx.update(0.05);
    expect(mesh.count).toBe(0);

    fx.dispose();
  });

  it('clamps dt to <= 0.1 and ignores non-positive or non-finite dt', () => {
    const fx = createHitParticles();
    const mesh = fx.object as InstancedMesh;

    fx.burst(0, 0, 0, 0x00ff00);
    const count = mesh.count;

    fx.update(0);
    fx.update(-1);
    fx.update(Number.NaN);
    fx.update(Number.POSITIVE_INFINITY);
    expect(mesh.count).toBe(count);

    // Huge single dt is clamped to 0.1s, well below 0.5s minimum lifetime
    fx.update(10);
    expect(mesh.count).toBe(count);

    fx.dispose();
  });

  it('enforces the fixed capacity limit under heavy bursting', () => {
    const fx = createHitParticles();
    const mesh = fx.object as InstancedMesh;

    for (let i = 0; i < 60; i++) {
      fx.burst(i, 0, 0, 0xabcdef);
    }

    expect(mesh.count).toBe(DEFAULT_PARTICLE_CAPACITY);

    // Aging all particles out still works cleanly
    for (let i = 0; i < 20; i++) fx.update(0.05);
    expect(mesh.count).toBe(0);

    fx.dispose();
  });

  it('clear() removes all live particles immediately', () => {
    const fx = createHitParticles();
    const mesh = fx.object as InstancedMesh;

    fx.burst(1, 2, 3, 0xff00ff);
    expect(mesh.count).toBeGreaterThan(0);

    fx.clear();
    expect(mesh.count).toBe(0);

    fx.dispose();
  });

  it('dispose() frees GPU resources and makes subsequent calls no-ops', () => {
    const fx = createHitParticles();
    const mesh = fx.object as InstancedMesh;
    const geoDispose = vi.spyOn(mesh.geometry, 'dispose');
    const matDispose = vi.spyOn(mesh.material as { dispose: () => void }, 'dispose');

    fx.burst(0, 0, 0, 0xffffff);
    fx.dispose();
    fx.dispose(); // idempotent

    expect(geoDispose).toHaveBeenCalledTimes(1);
    expect(matDispose).toHaveBeenCalledTimes(1);
    expect(mesh.count).toBe(0);

    fx.burst(0, 0, 0, 0xffffff);
    fx.update(0.05);
    expect(mesh.count).toBe(0);
  });
});
