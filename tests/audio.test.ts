import { describe, expect, it } from 'vitest';
import {
  createAudio,
  type AudioContextLike,
  type AudioNodeLike,
  type AudioParamLike,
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
  connect(destination: AudioNodeLike): AudioNodeLike {
    this.connections.push(destination);
    return destination;
  }
}

class FakeGainNode extends FakeNode implements GainNodeLike {
  readonly gain = new FakeAudioParam();
}

class FakeOscillatorNode extends FakeNode implements OscillatorNodeLike {
  type: OscillatorType = 'sine';
  readonly frequency = new FakeAudioParam();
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
  state: AudioContextState = 'suspended';
  readonly destination = new FakeNode();
  readonly gains: FakeGainNode[] = [];
  readonly oscillators: FakeOscillatorNode[] = [];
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
    audio.resume();
    audio.suspend();

    expect(factoryCalls).toBe(0);
    expect(ctx.oscillators).toHaveLength(0);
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

    const allSounds: SoundId[] = ['tap', 'place', 'activate', 'shot', 'hit', 'empty', 'discard', 'blocked', 'win'];
    for (const sound of allSounds) {
      const before = ctx.oscillators.length;
      ctx.currentTime += 1.0;
      audio.play(sound, 2);
      expect(ctx.oscillators.length, sound).toBeGreaterThan(before);
      const lastOsc = ctx.oscillators[ctx.oscillators.length - 1]!;
      expect(lastOsc.startedAt).not.toBeNull();
      expect(lastOsc.stoppedAt).not.toBeNull();
      expect(lastOsc.stoppedAt!).toBeGreaterThan(lastOsc.startedAt!);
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
    const failingPlay = createAudio(() => throwingCtx);
    failingPlay.unlock();
    expect(() => failingPlay.play('hit', 1)).not.toThrow();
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
