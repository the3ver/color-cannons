import { Group } from 'three';
import type { HitParticles } from './types';

export type { HitParticles } from './types';

/**
 * Placeholder: no visible particles. Replaced by the real effect
 * (topic color-cannons-audio-fx).
 */
export function createHitParticles(): HitParticles {
  const object = new Group();
  return {
    object,
    burst() {},
    update() {},
    clear() {},
    dispose() {},
  };
}
