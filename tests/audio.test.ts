import { describe, expect, it } from 'vitest';
import {
  createAudio,
  type AudioBufferLike,
  type AudioBufferSourceNodeLike,
  type AudioContextLike,
  type AudioNodeLike,
  type AudioParamLike,
  type BiquadFilterNodeLike,
  type DynamicsCompressorNodeLike,
  type GainNodeLike,
  type OscillatorNodeLike,
  type SoundId,
} from '../src/audio';
import type { ColorId } from '../src/core/types';

interface RecordedParamOp {
  op: 'set' | 'linear' | 'exp';
  value: number;
  time: number;
}

class FakeAudioParam implements AudioParamLike {
  value = 0;
  readonly ops: RecordedParamOp[] = [];

  setValueAtTime(value: number, startTime: number): void {
    this.value = value;
    this.ops.push({ op: 'set', value, time: startTime });
  }

  linearRampToValueAtTime(value: number, endTime: number): void {
    this.ops.push({ op: 'linear', value, time: endTime });
  }

  exponentialRampToValueAtTime(value: number, endTime: number): void {
    if (value <= 0) throw new RangeError('exponentialRampToValueAtTime requires > 0');
    this.ops.push({ op: 'exp', value, time: endTime });
  }
}

class FakeNode implements AudioNodeLike {
  readonly connections: AudioNodeLike[] = [];
  disconnected = false;
  connect(destination: AudioNodeLike): AudioNodeLike {
    this.connections.push(destination);
    return destination;
  }
  disconnect(): void {
    this.disconnected = true;
  }
}

class FakeAudioBuffer implements AudioBufferLike {
  readonly channels: Float32Array[];
  constructor(
    numberOfChannels: number,
    length: number,
    readonly sampleRate: number,
  ) {
    this.channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }
  getChannelData(channel: number): Float32Array {
    return this.channels[channel]!;
  }
}

class FakeGainNode extends FakeNode implements GainNodeLike {
  readonly gain = new FakeAudioParam();
}

class FakeBiquadFilterNode extends FakeNode implements BiquadFilterNodeLike {
  type: BiquadFilterType = 'lowpass';
  readonly frequency = new FakeAudioParam();
  readonly Q = new FakeAudioParam();
}

class FakeBufferSourceNode extends FakeNode implements AudioBufferSourceNodeLike {
  buffer: AudioBufferLike | null = null;
  onended: ((ev: never) => unknown) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when = 0): void {
    this.stoppedAt = when;
  }
}

class FakeOscillatorNode extends FakeNode implements OscillatorNodeLike {
  type: OscillatorType = 'sine';
  readonly frequency = new FakeAudioParam();
  onended: ((ev: never) => unknown) | null = null;
  startedAt: number | null = null;
  stoppedAt: number | null = null;

  start(when = 0): void {
    this.startedAt = when;
  }

  stop(when = 0): void {
    this.stoppedAt = when;
  }
}

class FakeCompressorNode extends FakeNode implements DynamicsCompressorNodeLike {
  readonly threshold = new FakeAudioParam();
  readonly knee = new FakeAudioParam();
  readonly ratio = new FakeAudioParam();
  readonly attack = new FakeAudioParam();
  readonly release = new FakeAudioParam();
}

class FakeAudioContext implements AudioContextLike {
  currentTime = 1.0;
  sampleRate = 44100;
  state: AudioContextState = 'suspended';
  readonly destination = new FakeNode();
  readonly gains: FakeGainNode[] = [];
  readonly oscillators: FakeOscillatorNode[] = [];
  readonly buffers: FakeAudioBuffer[] = [];
  readonly bufferSources: FakeBufferSourceNode[] = [];
  readonly filters: FakeBiquadFilterNode[] = [];
  readonly compressors: FakeCompressorNode[] = [];
  resumeCalls = 0;
  suspendCalls = 0;

  resume(): Promise<void> {
    this.resumeCalls++;
    this.state = 'running';
    return Promise.resolve();
  }

  suspend(): Promise<void> {
    this.suspendCalls++;
    this.state = 'suspended';
    return Promise.resolve();
  }

  createGain(): GainNodeLike {
    const node = new FakeGainNode();
    this.gains.push(node);
    return node;
  }

  createOscillator(): OscillatorNodeLike {
    const node = new FakeOscillatorNode();
    this.oscillators.push(node);
    return node;
  }

  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBufferLike {
    const buffer = new FakeAudioBuffer(numberOfChannels, length, sampleRate);
    this.buffers.push(buffer);
    return buffer;
  }

  createBufferSource(): AudioBufferSourceNodeLike {
    const node = new FakeBufferSourceNode();
    this.bufferSources.push(node);
    return node;
  }

  createBiquadFilter(): BiquadFilterNodeLike {
    const node = new FakeBiquadFilterNode();
    this.filters.push(node);
    return node;
  }

  createDynamicsCompressor(): DynamicsCompressorNodeLike {
    const node = new FakeCompressorNode();
    this.compressors.push(node);
    return node;
  }
}

describe('createAudio', () => {
  it('retries context creation on the next unlock() after a failure', () => {
    const ctx = new FakeAudioContext();
    let calls = 0;
    const audio = createAudio(() => {
      calls++;
      if (calls === 1) throw new Error('too many AudioContexts');
      return ctx;
    });
    audio.unlock();
    audio.unlock();
    audio.play('tap');
    expect(calls).toBe(2);
    expect(ctx.oscillators.length).toBeGreaterThan(0);
  });

  it('is a no-op before unlock()', () => {
    let factoryCalls = 0;
    const ctx = new FakeAudioContext();
    const audio = createAudio(() => {
      factoryCalls++;
      return ctx;
    });

    audio.play('tap');
    audio.play('shot', 0);
    audio.play('rocket');
    audio.play('explosion');
    audio.play('rocketFound');
    audio.resume();
    audio.suspend();

    expect(factoryCalls).toBe(0);
    expect(ctx.oscillators).toHaveLength(0);
    expect(ctx.bufferSources).toHaveLength(0);
    expect(ctx.filters).toHaveLength(0);
    expect(ctx.resumeCalls).toBe(0);
    expect(ctx.suspendCalls).toBe(0);
  });

  it('creates master gain + compressor on unlock(), is idempotent, and creates sound nodes on play()', () => {
    let factoryCalls = 0;
    const ctx = new FakeAudioContext();
    const audio = createAudio(() => {
      factoryCalls++;
      return ctx;
    });

    audio.unlock();
    audio.unlock();

    expect(factoryCalls).toBe(1);
    expect(ctx.resumeCalls).toBe(2);
    expect(ctx.gains).toHaveLength(1);
    expect(ctx.compressors).toHaveLength(1);
    expect(ctx.gains[0]!.connections).toContain(ctx.compressors[0]);
    expect(ctx.compressors[0]!.connections).toContain(ctx.destination);

    const allSounds: SoundId[] = [
      'tap',
      'place',
      'activate',
      'shot',
      'hit',
      'empty',
      'discard',
      'blocked',
      'win',
      'rocketFound',
      'rocket',
      'explosion',
      'purchase',
      'sandstorm',
    ];
    for (const sound of allSounds) {
      const beforeOsc = ctx.oscillators.length;
      const beforeNoise = ctx.bufferSources.length;
      ctx.currentTime += 1.0;
      audio.play(sound, 2);
      const createdOsc = ctx.oscillators.length > beforeOsc;
      const createdNoise = ctx.bufferSources.length > beforeNoise;
      expect(createdOsc || createdNoise, sound).toBe(true);
      if (createdOsc) {
        const lastOsc = ctx.oscillators[ctx.oscillators.length - 1]!;
        expect(lastOsc.startedAt).not.toBeNull();
        expect(lastOsc.stoppedAt).not.toBeNull();
        expect(lastOsc.stoppedAt!).toBeGreaterThan(lastOsc.startedAt!);
      }
      if (createdNoise) {
        const lastNoise = ctx.bufferSources[ctx.bufferSources.length - 1]!;
        expect(lastNoise.startedAt).not.toBeNull();
        expect(lastNoise.stoppedAt).not.toBeNull();
        expect(lastNoise.stoppedAt!).toBeGreaterThan(lastNoise.startedAt!);
      }
    }
  });

  it('uses distinct pentatonic pitches per ColorId', () => {
    const ctx = new FakeAudioContext();
    const audio = createAudio(() => ctx);
    audio.unlock();

    const freqs: number[] = [];
    for (const color of [0, 1, 2, 3, 4, 5] as ColorId[]) {
      ctx.currentTime += 0.5;
      audio.play('hit', color);
      const osc = ctx.oscillators[ctx.oscillators.length - 1]!;
      freqs.push(osc.frequency.ops[0]!.value);
    }

    expect(new Set(freqs).size).toBe(6);
    for (let i = 1; i < freqs.length; i++) {
      expect(freqs[i]!).toBeGreaterThan(freqs[i - 1]!);
    }
  });

  it('respects muted flag and silences master gain', () => {
    const ctx = new FakeAudioContext();
    const audio = createAudio(() => ctx);
    audio.unlock();

    audio.muted = true;
    expect(audio.muted).toBe(true);
    expect(ctx.gains[0]!.gain.value).toBe(0);

    audio.play('hit', 1);
    expect(ctx.oscillators).toHaveLength(0);

    audio.muted = false;
    expect(audio.muted).toBe(false);
    expect(ctx.gains[0]!.gain.value).toBeGreaterThan(0);

    audio.play('hit', 1);
    expect(ctx.oscillators).toHaveLength(1);
  });

  it('keeps master gain silent when muted before unlock()', () => {
    const ctx = new FakeAudioContext();
    const audio = createAudio(() => ctx);
    audio.muted = true;
    audio.unlock();

    expect(ctx.gains[0]!.gain.value).toBe(0);
    audio.play('tap');
    expect(ctx.oscillators).toHaveLength(0);

    audio.muted = false;
    expect(ctx.gains[0]!.gain.value).toBeGreaterThan(0);
    audio.play('tap');
    expect(ctx.oscillators).toHaveLength(1);
  });

  it('forwards suspend() and resume() after unlock()', () => {
    const ctx = new FakeAudioContext();
    const audio = createAudio(() => ctx);

    audio.resume();
    expect(ctx.resumeCalls).toBe(0);

    audio.unlock();
    expect(ctx.resumeCalls).toBe(1);

    audio.suspend();
    expect(ctx.suspendCalls).toBe(1);
    expect(ctx.state).toBe('suspended');

    audio.resume();
    expect(ctx.resumeCalls).toBe(2);
    expect(ctx.state).toBe('running');
  });

  it('never throws when factory throws, returns null, or AudioContext is absent (Node)', () => {
    const broken = createAudio(() => {
      throw new Error('Web Audio blocked');
    });
    expect(() => {
      broken.unlock();
      broken.play('tap');
      broken.play('win');
      broken.suspend();
      broken.resume();
    }).not.toThrow();

    const nodeDefault = createAudio();
    expect(() => {
      nodeDefault.unlock();
      nodeDefault.play('shot', 0);
      nodeDefault.suspend();
      nodeDefault.resume();
    }).not.toThrow();

    const throwingCtx = new FakeAudioContext();
    throwingCtx.createOscillator = () => {
      throw new Error('osc failed');
    };
    throwingCtx.createBufferSource = () => {
      throw new Error('noise failed');
    };
    const failingPlay = createAudio(() => throwingCtx);
    failingPlay.unlock();
    expect(() => {
      failingPlay.play('hit', 1);
      failingPlay.play('rocket');
      failingPlay.play('explosion');
      failingPlay.play('rocketFound');
    }).not.toThrow();
  });

  it('synthesizes rocket launch, explosion, and rocketFound with node cleanup and cached noise buffer', () => {
    const ctx = new FakeAudioContext();
    const audio = createAudio(() => ctx);
    audio.unlock();

    // Baseline 'hit' peak gain for comparison with 'explosion'
    audio.play('hit', 0);
    const hitGain = ctx.gains[ctx.gains.length - 1]!;
    const hitPeak = hitGain.gain.ops.find((op) => op.op === 'linear')!.value;

    // 'rocket': rising filtered noise (~0.5 s) + oscillator, disconnects on ended
    ctx.currentTime += 1.0;
    audio.play('rocket');
    expect(ctx.buffers).toHaveLength(1);
    expect(ctx.bufferSources).toHaveLength(1);
    expect(ctx.filters).toHaveLength(1);

    const rocketNoise = ctx.bufferSources[0]!;
    const rocketFilter = ctx.filters[0]!;
    const rocketDuration = rocketNoise.stoppedAt! - rocketNoise.startedAt!;
    expect(rocketDuration).toBeGreaterThanOrEqual(0.45);
    expect(rocketDuration).toBeLessThanOrEqual(0.55);
    expect(rocketFilter.frequency.ops[1]!.value).toBeGreaterThan(rocketFilter.frequency.ops[0]!.value);
    expect(rocketNoise.connections).toContain(rocketFilter);

    // Trigger onended cleanup for rocket noise chain
    const rocketNoiseGain = rocketFilter.connections[0] as FakeGainNode;
    rocketNoise.onended?.(undefined as never);
    expect(rocketNoise.disconnected).toBe(true);
    expect(rocketFilter.disconnected).toBe(true);
    expect(rocketNoiseGain.disconnected).toBe(true);

    // 'explosion': low-passed noise + deep downward sine sweep (~0.6-0.8 s), louder than hit, no clipping
    ctx.currentTime += 1.0;
    const oscBeforeExplosion = ctx.oscillators.length;
    const gainsBeforeExplosion = ctx.gains.length;
    audio.play('explosion');
    // Reuses the cached noise buffer
    expect(ctx.buffers).toHaveLength(1);
    expect(ctx.bufferSources).toHaveLength(2);
    expect(ctx.filters).toHaveLength(2);
    expect(ctx.oscillators.length).toBe(oscBeforeExplosion + 1);

    const explosionNoise = ctx.bufferSources[1]!;
    const explosionFilter = ctx.filters[1]!;
    const explosionOsc = ctx.oscillators[ctx.oscillators.length - 1]!;
    const explosionDuration = explosionNoise.stoppedAt! - explosionNoise.startedAt!;
    expect(explosionDuration).toBeGreaterThanOrEqual(0.6);
    expect(explosionDuration).toBeLessThanOrEqual(0.8);
    expect(explosionFilter.type).toBe('lowpass');
    expect(explosionOsc.type).toBe('sine');
    expect(explosionOsc.frequency.ops[1]!.value).toBeLessThan(explosionOsc.frequency.ops[0]!.value);

    const explosionGains = ctx.gains.slice(gainsBeforeExplosion);
    const explosionPeaks = explosionGains.map((g) => g.gain.ops.find((op) => op.op === 'linear')!.value);
    const maxExplosionPeak = Math.max(...explosionPeaks);
    const totalExplosionPeak = explosionPeaks.reduce((sum, v) => sum + v, 0);
    expect(maxExplosionPeak).toBeGreaterThan(hitPeak);
    expect(totalExplosionPeak).toBeLessThan(1.0);

    // 'rocketFound': short bright signal
    ctx.currentTime += 1.0;
    const oscBeforeFound = ctx.oscillators.length;
    audio.play('rocketFound');
    expect(ctx.oscillators.length).toBeGreaterThan(oscBeforeFound);
    const foundOscs = ctx.oscillators.slice(oscBeforeFound);
    expect(foundOscs[0]!.frequency.ops[0]!.value).toBeGreaterThanOrEqual(800);

    // 'purchase': ascending bright 3-note coin chime, distinct from descending 'blocked' buzz
    ctx.currentTime += 1.0;
    const oscBeforePurchase = ctx.oscillators.length;
    audio.play('purchase');
    const purchaseOscs = ctx.oscillators.slice(oscBeforePurchase);
    expect(purchaseOscs.length).toBe(3);
    expect(purchaseOscs[0]!.frequency.ops[0]!.value).toBeLessThan(purchaseOscs[1]!.frequency.ops[0]!.value);
    expect(purchaseOscs[1]!.frequency.ops[0]!.value).toBeLessThan(purchaseOscs[2]!.frequency.ops[0]!.value);
  });

  it('keeps shot <= 60ms and enforces voice limiting under rapid fire', () => {
    const ctx = new FakeAudioContext();
    const audio = createAudio(() => ctx);
    audio.unlock();

    // Fire 20 shots at the exact same timestamp
    for (let i = 0; i < 20; i++) {
      audio.play('shot', (i % 6) as ColorId);
    }

    const burstCount = ctx.oscillators.length;
    expect(burstCount).toBeGreaterThan(0);
    expect(burstCount).toBeLessThanOrEqual(4);

    for (const osc of ctx.oscillators) {
      const duration = osc.stoppedAt! - osc.startedAt!;
      expect(duration).toBeLessThanOrEqual(0.06);
      expect(duration).toBeGreaterThan(0);
    }

    // Once time advances past the shot duration, new shots play again
    ctx.currentTime += 0.1;
    audio.play('shot', 3);
    expect(ctx.oscillators.length).toBe(burstCount + 1);
  });
});
