import type { ColorId } from '../core/types';
import type { GameAudio, SoundId } from './types';

export type { GameAudio, SoundId } from './types';

export interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, startTime: number): unknown;
  linearRampToValueAtTime(value: number, endTime: number): unknown;
  exponentialRampToValueAtTime(value: number, endTime: number): unknown;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): unknown;
  disconnect?(): void;
}

export interface GainNodeLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

export interface AudioBufferLike {
  getChannelData(channel: number): Float32Array;
}

export interface AudioBufferSourceNodeLike extends AudioNodeLike {
  buffer: AudioBufferLike | null;
  onended?: ((ev: never) => unknown) | null;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface BiquadFilterNodeLike extends AudioNodeLike {
  type: BiquadFilterType;
  readonly frequency: AudioParamLike;
  readonly Q: AudioParamLike;
}

export interface OscillatorNodeLike extends AudioNodeLike {
  type: OscillatorType;
  readonly frequency: AudioParamLike;
  onended?: ((ev: never) => unknown) | null;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface DynamicsCompressorNodeLike extends AudioNodeLike {
  readonly threshold: AudioParamLike;
  readonly knee: AudioParamLike;
  readonly ratio: AudioParamLike;
  readonly attack: AudioParamLike;
  readonly release: AudioParamLike;
}

export interface AudioContextLike {
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly state: AudioContextState;
  readonly destination: AudioNodeLike;
  resume(): Promise<void> | void;
  suspend(): Promise<void> | void;
  createGain(): GainNodeLike;
  createOscillator(): OscillatorNodeLike;
  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike;
  createBufferSource(): AudioBufferSourceNodeLike;
  createBiquadFilter(): BiquadFilterNodeLike;
  createDynamicsCompressor(): DynamicsCompressorNodeLike;
}

export type AudioContextFactory = () => AudioContextLike | null | undefined;

/** C5 major pentatonic + octave: soft, friendly pitches per ColorId. */
const COLOR_FREQS: readonly number[] = [
  523.25, // 0: C5
  587.33, // 1: D5
  659.25, // 2: E5
  783.99, // 3: G5
  880.0,  // 4: A5
  1046.5, // 5: C6
];

const MASTER_GAIN = 0.7;
const MIN_EXP_GAIN = 0.0001;
const MAX_SHOT_VOICES = 3;
const MAX_TOTAL_VOICES = 12;

interface ActiveVoice {
  sound: SoundId;
  endTime: number;
}

function defaultContextFactory(): AudioContextLike | null {
  const g = globalThis as {
    AudioContext?: new () => AudioContextLike;
    webkitAudioContext?: new () => AudioContextLike;
  };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  if (!Ctor) return null;
  return new Ctor();
}

function safeCall(fn: () => Promise<void> | void): void {
  try {
    const result = fn();
    if (result && typeof (result as Promise<void>).catch === 'function') {
      (result as Promise<void>).catch(() => {});
    }
  } catch {
    // Web Audio calls must never throw into game code.
  }
}

function safeDisconnect(...nodes: AudioNodeLike[]): void {
  for (const node of nodes) {
    try {
      node.disconnect?.();
    } catch {
      // Ignore disconnect errors during node cleanup.
    }
  }
}

function createNoiseBuffer(ctx: AudioContextLike, durationSec = 1): AudioBufferLike {
  const sampleRate = Math.max(8000, Math.floor(ctx.sampleRate || 44100));
  const length = Math.max(1, Math.floor(sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  // Deterministic xorshift32 white noise in [-1, 1].
  let state = 0x12345678;
  for (let i = 0; i < length; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    data[i] = ((state >>> 0) / 0xffffffff) * 2 - 1;
  }
  return buffer;
}

function colorFreq(color?: ColorId): number {
  if (color === undefined) return COLOR_FREQS[0]!;
  return COLOR_FREQS[color] ?? COLOR_FREQS[0]!;
}

function playTone(
  ctx: AudioContextLike,
  dest: AudioNodeLike,
  type: OscillatorType,
  startFreq: number,
  endFreq: number,
  startTime: number,
  duration: number,
  peakGain: number,
  attack = 0.004,
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const endTime = startTime + duration;
  const attackEnd = startTime + Math.min(attack, duration * 0.4);

  osc.type = type;
  osc.frequency.setValueAtTime(startFreq, startTime);
  if (endFreq !== startFreq) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), endTime);
  }

  gain.gain.setValueAtTime(MIN_EXP_GAIN, startTime);
  gain.gain.linearRampToValueAtTime(peakGain, attackEnd);
  gain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, endTime);

  osc.connect(gain);
  gain.connect(dest);

  osc.onended = () => {
    safeDisconnect(osc, gain);
  };

  osc.start(startTime);
  osc.stop(endTime);
}

function playNoise(
  ctx: AudioContextLike,
  dest: AudioNodeLike,
  buffer: AudioBufferLike,
  filterType: BiquadFilterType,
  startFreq: number,
  endFreq: number,
  q: number,
  startTime: number,
  duration: number,
  peakGain: number,
  attack = 0.01,
): void {
  const source = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  const endTime = startTime + duration;
  const attackEnd = startTime + Math.min(attack, duration * 0.4);

  source.buffer = buffer;

  filter.type = filterType;
  filter.Q.setValueAtTime(q, startTime);
  filter.frequency.setValueAtTime(Math.max(20, startFreq), startTime);
  if (endFreq !== startFreq) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), endTime);
  }

  gain.gain.setValueAtTime(MIN_EXP_GAIN, startTime);
  gain.gain.linearRampToValueAtTime(peakGain, attackEnd);
  gain.gain.exponentialRampToValueAtTime(MIN_EXP_GAIN, endTime);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(dest);

  source.onended = () => {
    safeDisconnect(source, filter, gain);
  };

  source.start(startTime);
  source.stop(endTime);
}

function synthSound(
  ctx: AudioContextLike,
  dest: AudioNodeLike,
  getNoiseBuffer: () => AudioBufferLike,
  sound: SoundId,
  now: number,
  color?: ColorId,
): number {
  const base = colorFreq(color);

  switch (sound) {
    case 'tap':
      playTone(ctx, dest, 'sine', 580, 700, now, 0.045, 0.12, 0.003);
      return 0.045;

    case 'place':
      playTone(ctx, dest, 'triangle', base * 0.5, base * 0.75, now, 0.1, 0.2, 0.006);
      return 0.1;

    case 'activate':
      playTone(ctx, dest, 'sine', base, base, now, 0.07, 0.16, 0.005);
      playTone(ctx, dest, 'sine', base * 1.25, base * 1.25, now + 0.055, 0.095, 0.18, 0.005);
      return 0.15;

    case 'shot':
      // Very quiet and <= 60 ms; may fire up to 20x/s across active cannons.
      playTone(ctx, dest, 'sine', base * 1.05, base * 0.85, now, 0.045, 0.045, 0.003);
      return 0.045;

    case 'hit':
      playTone(ctx, dest, 'sine', base * 1.5, base, now, 0.085, 0.16, 0.004);
      return 0.085;

    case 'empty':
      playTone(ctx, dest, 'sine', base, base, now, 0.085, 0.15, 0.005);
      playTone(ctx, dest, 'sine', base * 0.75, base * 0.75, now + 0.07, 0.11, 0.13, 0.005);
      return 0.18;

    case 'discard':
      playTone(ctx, dest, 'triangle', 280, 140, now, 0.15, 0.18, 0.006);
      return 0.15;

    case 'blocked':
      playTone(ctx, dest, 'triangle', 175, 145, now, 0.05, 0.14, 0.004);
      playTone(ctx, dest, 'triangle', 150, 125, now + 0.055, 0.055, 0.12, 0.004);
      return 0.11;

    case 'win': {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      for (let i = 0; i < notes.length; i++) {
        const freq = notes[i]!;
        const isLast = i === notes.length - 1;
        playTone(ctx, dest, 'triangle', freq, freq, now + i * 0.08, isLast ? 0.24 : 0.14, isLast ? 0.22 : 0.17, 0.006);
      }
      return 0.48;
    }

    case 'rocketFound':
      // Short bright two-note chime when a rocket cube is destroyed.
      playTone(ctx, dest, 'sine', 1046.5, 1046.5, now, 0.09, 0.16, 0.004);
      playTone(ctx, dest, 'sine', 1567.98, 1567.98, now + 0.07, 0.15, 0.19, 0.004);
      return 0.22;

    case 'rocket':
      // Rising filtered noise hiss + subtle upward whoosh (~0.5 s).
      playNoise(ctx, dest, getNoiseBuffer(), 'bandpass', 500, 2600, 2.5, now, 0.5, 0.22, 0.06);
      playTone(ctx, dest, 'triangle', 180, 520, now, 0.45, 0.08, 0.05);
      return 0.5;

    case 'explosion':
      // Muffled boom: low-passed noise burst + deep downward sine sweep (~0.7 s),
      // louder than 'hit' while staying below clipping before master gain & compressor.
      playNoise(ctx, dest, getNoiseBuffer(), 'lowpass', 950, 120, 1.0, now, 0.7, 0.28, 0.006);
      playTone(ctx, dest, 'sine', 130, 32, now, 0.65, 0.36, 0.008);
      return 0.7;

    case 'purchase':
      // Crisp ascending register/coin chime: E5 -> B5 -> E6 (~0.26 s).
      playTone(ctx, dest, 'triangle', 659.25, 659.25, now, 0.08, 0.17, 0.004);
      playTone(ctx, dest, 'triangle', 987.77, 987.77, now + 0.055, 0.09, 0.18, 0.004);
      playTone(ctx, dest, 'sine', 1318.51, 1318.51, now + 0.11, 0.15, 0.2, 0.004);
      return 0.26;

    case 'sandstorm':
      // Desert wind gust: bandpass-filtered noise sweep rising then settling (~0.62 s).
      playNoise(ctx, dest, getNoiseBuffer(), 'bandpass', 260, 1100, 1.8, now, 0.35, 0.2, 0.08);
      playNoise(ctx, dest, getNoiseBuffer(), 'bandpass', 900, 320, 1.4, now + 0.2, 0.42, 0.16, 0.08);
      return 0.62;
  }
}

/**
 * Procedural Web Audio implementation of GameAudio.
 * Pass an optional AudioContext factory for testing.
 */
export function createAudio(createContext: AudioContextFactory = defaultContextFactory): GameAudio {
  let ctx: AudioContextLike | null = null;
  let masterGain: GainNodeLike | null = null;
  let noiseBuffer: AudioBufferLike | null = null;
  let unlocked = false;
  let creationFailed = false;
  let isMuted = false;
  const voices: ActiveVoice[] = [];

  function getNoiseBuffer(): AudioBufferLike {
    if (!noiseBuffer) {
      noiseBuffer = createNoiseBuffer(ctx!, 1);
    }
    return noiseBuffer;
  }

  function ensureContext(): AudioContextLike | null {
    if (ctx) return ctx;
    if (creationFailed) return null;

    try {
      const created = createContext();
      if (!created) {
        creationFailed = true;
        return null;
      }

      const gain = created.createGain();
      gain.gain.value = isMuted ? 0 : MASTER_GAIN;

      const compressor = created.createDynamicsCompressor();
      compressor.threshold.value = -18;
      compressor.knee.value = 12;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.15;

      gain.connect(compressor);
      compressor.connect(created.destination);

      ctx = created;
      masterGain = gain;
      return ctx;
    } catch (err) {
      // Transient (e.g. too many contexts): stay silent now, retry on the next unlock().
      console.warn('AudioContext creation failed', err);
      ctx = null;
      masterGain = null;
      return null;
    }
  }

  function pruneVoices(now: number): void {
    let write = 0;
    for (let i = 0; i < voices.length; i++) {
      const v = voices[i]!;
      if (v.endTime > now) {
        voices[write++] = v;
      }
    }
    voices.length = write;
  }

  return {
    get muted(): boolean {
      return isMuted;
    },
    set muted(value: boolean) {
      isMuted = Boolean(value);
      if (masterGain) {
        try {
          masterGain.gain.value = isMuted ? 0 : MASTER_GAIN;
        } catch {
          // ignore
        }
      }
    },

    unlock(): void {
      const audioCtx = ensureContext();
      if (!audioCtx) return;
      unlocked = true;
      safeCall(() => audioCtx.resume());
    },

    suspend(): void {
      const audioCtx = ctx;
      if (!audioCtx) return;
      safeCall(() => audioCtx.suspend());
    },

    resume(): void {
      const audioCtx = ctx;
      if (!unlocked || !audioCtx) return;
      safeCall(() => audioCtx.resume());
    },

    play(sound: SoundId, color?: ColorId): void {
      if (!unlocked || isMuted || !ctx || !masterGain) return;
      try {
        const now = ctx.currentTime;
        pruneVoices(now);

        if (sound === 'shot') {
          let shotCount = 0;
          for (let i = 0; i < voices.length; i++) {
            if (voices[i]!.sound === 'shot') shotCount++;
          }
          if (shotCount >= MAX_SHOT_VOICES || voices.length >= MAX_TOTAL_VOICES) return;
        } else if (sound !== 'win' && voices.length >= MAX_TOTAL_VOICES) {
          return;
        }

        const duration = synthSound(ctx, masterGain, getNoiseBuffer, sound, now, color);
        voices.push({ sound, endTime: now + duration });
      } catch {
        // play() must never throw.
      }
    },
  };
}
