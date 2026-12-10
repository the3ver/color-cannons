import type { Object3D } from 'three';

/**
 * Hit particle effect. The renderer adds `object` to the scene once and
 * calls update() every frame. Positions are world space.
 */
export interface HitParticles {
  readonly object: Object3D;
  /** Spawn one burst (cube shattering) at a world position in the cube's color (0xRRGGBB). */
  burst(x: number, y: number, z: number, colorHex: number): void;
  /** Advance the simulation; dt in seconds, clamp internally to <= 0.1. */
  update(dt: number): void;
  /** Remove all live particles (level restart). */
  clear(): void;
  /** Free GPU resources. */
  dispose(): void;
}
