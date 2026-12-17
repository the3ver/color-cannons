// @vitest-environment jsdom
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ICE_SHELL, IceOverlay } from '../src/render/stage-fx';
import { ICE_TINT_MIX, icedHex } from '../src/render/cube-instances';
import { paletteHex } from '../src/core/palette';

describe('ice shell look', () => {
  it('is a translucent shader shell with one instanced draw, not a tint', () => {
    const o = new IceOverlay();
    expect(o.material).toBeInstanceOf(THREE.ShaderMaterial);
    expect(o.material.transparent).toBe(true);
    expect(o.material.depthWrite).toBe(false);
    expect(o.create(5)).toBeInstanceOf(THREE.InstancedMesh);
    expect(o.geometry.attributes.position!.count).toBe(24);
  });

  it('keeps the cube color readable: low base opacity, shell barely larger than the cube', () => {
    expect(ICE_SHELL.baseAlpha).toBeLessThanOrEqual(0.35);
    expect(ICE_SHELL.baseAlpha + ICE_SHELL.rimAlpha).toBeLessThanOrEqual(0.85);
    expect(ICE_SHELL.size).toBeGreaterThan(1);
    expect(ICE_SHELL.size).toBeLessThan(1.05);
  });

  it('frost tint on the cube itself stays weak so the color pick is unchanged', () => {
    expect(ICE_TINT_MIX).toBeLessThanOrEqual(0.25);
    for (const hex of paletteHex()) {
      const a = new THREE.Color(hex);
      const b = new THREE.Color(icedHex(hex));
      expect(Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b)).toBeLessThan(0.3);
    }
  });
});
