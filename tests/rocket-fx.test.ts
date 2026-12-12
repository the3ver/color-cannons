import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Flashes, RocketMarkers, RocketMeshes } from '../src/render/rocket-fx';

// Node has no DOM: a canvas stand-in without a 2d context is enough for CanvasTexture.
vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => null }) });

afterEach(() => vi.restoreAllMocks());

describe('rocket fx dispose', () => {
  it('RocketMarkers releases geometry, material and texture', () => {
    const m = new RocketMarkers();
    const geo = vi.spyOn(m.geometry, 'dispose');
    const mat = vi.spyOn(m.material, 'dispose');
    const tex = vi.spyOn(m.material.map as THREE.Texture, 'dispose');
    m.dispose();
    expect(geo).toHaveBeenCalledTimes(1);
    expect(mat).toHaveBeenCalledTimes(1);
    expect(tex).toHaveBeenCalledTimes(1);
  });

  it('RocketMeshes releases every geometry and material', () => {
    const geos = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
    const mats = vi.spyOn(THREE.Material.prototype, 'dispose');
    const r = new RocketMeshes();
    // rocketGeometries() disposes its nose/fin parts right after merging.
    const afterBuild = geos.mock.calls.length;
    expect(afterBuild).toBe(3);
    r.dispose();
    expect(geos.mock.calls.length - afterBuild).toBe(4); // body, red, flame, trail
    expect(mats).toHaveBeenCalledTimes(4);
  });

  it('Flashes releases the shared sphere and all materials', () => {
    const f = new Flashes();
    const geos = vi.spyOn(THREE.BufferGeometry.prototype, 'dispose');
    const mats = vi.spyOn(THREE.Material.prototype, 'dispose');
    f.dispose();
    expect(geos).toHaveBeenCalledTimes(1);
    expect(mats).toHaveBeenCalledTimes(8); // 4 flashes x outer + core
  });
});
