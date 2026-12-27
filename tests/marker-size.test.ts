import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { MARKER_MAX_WORLD, MARKER_MIN_PX, MARKER_WORLD_SIZE, MarkerBase, markerWorldSize } from '../src/render/marker-base';
import { ANTENNA_SCALE, SHIELD_LOOK } from '../src/render/stage-fx';

describe('markerWorldSize', () => {
  const projY = 2.4;
  const halfH = 450;
  const px = (depth: number) => (markerWorldSize(depth, projY, halfH) * projY * halfH) / depth;

  it('keeps 1.4 cubes when the shape is close', () => {
    expect(markerWorldSize(2, projY, halfH)).toBe(MARKER_WORLD_SIZE);
  });

  it('grows so the symbol never falls below the minimum on screen', () => {
    for (const depth of [10, 20, 30, 40])
      expect(px(depth)).toBeGreaterThanOrEqual(Math.min(MARKER_MIN_PX, (MARKER_MAX_WORLD * projY * halfH) / depth) - 1e-6);
  });

  it('is capped', () => {
    expect(markerWorldSize(1000, projY, halfH)).toBe(MARKER_MAX_WORLD);
  });
});

describe('per-kind marker scale', () => {
  const sizeOf = (scale?: number): THREE.Vector3 => {
    const marker = new MarkerBase(new THREE.Texture(), { glow: 0xffffff, speed: 1, mix: 0 }, { halo: false, scale });
    const shader = { uniforms: {} as Record<string, { value: unknown }>, vertexShader: 'void main() {}' };
    marker.material.onBeforeCompile(shader as never, undefined as never);
    return shader.uniforms.uMarkerSize!.value as THREE.Vector3;
  };

  it('grows the antenna in min px, world edge and cap, and leaves other markers alone', () => {
    expect(ANTENNA_SCALE).toBeGreaterThan(1.4);
    expect(sizeOf(ANTENNA_SCALE).toArray()).toEqual([MARKER_WORLD_SIZE, MARKER_MAX_WORLD, MARKER_MIN_PX].map((v) => v * ANTENNA_SCALE));
    expect(sizeOf().toArray()).toEqual([MARKER_WORLD_SIZE, MARKER_MAX_WORLD, MARKER_MIN_PX]);
  });
});

describe('Kraftfeld look', () => {
  it('keeps the fill light enough for cube colors and the outline bright enough for a dark world', () => {
    expect(SHIELD_LOOK.faceAlpha).toBeLessThanOrEqual(0.12);
    expect(SHIELD_LOOK.lineAlpha).toBeLessThanOrEqual(0.3);
    expect(SHIELD_LOOK.rimAlpha).toBeGreaterThanOrEqual(0.8);
  });
});
