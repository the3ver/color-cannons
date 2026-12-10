import type { ColorId } from '../core/types';

/**
 * Sound events the game triggers. Implementation: procedural Web Audio,
 * no audio files.
 * - tap: any UI button
 * - place: cannon moves from the waiting row onto a slot
 * - activate: cannon on a slot starts firing
 * - shot: one projectile leaves a cannon (4/s per active cannon, keep it short and quiet)
 * - hit: projectile destroys a cube
 * - empty: cannon reached 0 shots and disappears
 * - discard: player throws a cannon away (costs a star)
 * - blocked: tap without effect (slot occupied, back row)
 * - win: level cleared
 */
export type SoundId = 'tap' | 'place' | 'activate' | 'shot' | 'hit' | 'empty' | 'discard' | 'blocked' | 'win';

export interface GameAudio {
  /** Create/resume the AudioContext. Call from the first user gesture. Idempotent. */
  unlock(): void;
  /** App goes to background: suspend the context. */
  suspend(): void;
  /** App back in foreground. No-op before unlock(). */
  resume(): void;
  /** Fire-and-forget. Silently ignored before unlock() or when muted. Never throws. */
  play(sound: SoundId, color?: ColorId): void;
  muted: boolean;
}
