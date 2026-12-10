import type { GameAudio } from './types';

export type { GameAudio, SoundId } from './types';

/**
 * Placeholder: silent implementation. Replaced by the procedural
 * Web Audio implementation (topic color-cannons-audio-fx).
 */
export function createAudio(): GameAudio {
  return {
    muted: false,
    unlock() {},
    suspend() {},
    resume() {},
    play() {},
  };
}
