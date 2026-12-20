import { describe, expect, it } from 'vitest';
import { LEVEL_COUNT } from '../src/core/types';
import {
  DEFAULT_ICE_SERVERS,
  PVP_CONNECTION_FAILED_HINT,
  PVP_PROTOCOL_VERSION,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  generateRoomCode,
  getIceServers,
  isValidRoomCode,
  normalizeRoomCode,
  parsePvpMessage,
} from '../src/pvp';

describe('room codes', () => {
  it('generates 6-char codes from the unambiguous 32-char alphabet', () => {
    expect(ROOM_CODE_ALPHABET).toHaveLength(32);
    expect(ROOM_CODE_ALPHABET).not.toMatch(/[0O1I]/);
    for (let i = 0; i < 20; i++) {
      const code = generateRoomCode();
      expect(code).toHaveLength(ROOM_CODE_LENGTH);
      expect(isValidRoomCode(code)).toBe(true);
    }
  });

  it('uses injected randomBytes deterministically without modulo bias', () => {
    // 0 -> A, 31 -> 9, 32 & 31 -> A, 255 & 31 = 31 -> 9
    const code = generateRoomCode(() => new Uint8Array([0, 31, 32, 255, 1, 2]));
    expect(code).toBe('A9A9BC');
    expect(() => generateRoomCode(() => new Uint8Array(3))).toThrow(RangeError);
  });

  it('normalizes whitespace, hyphens, and lowercase input', () => {
    expect(normalizeRoomCode(' ab2-cd3 ')).toBe('AB2CD3');
    expect(normalizeRoomCode('a b c d e f')).toBe('ABCDEF');
    expect(isValidRoomCode(normalizeRoomCode(' ab2-cd3 '))).toBe(true);
  });

  it('rejects invalid room codes (wrong length or ambiguous characters)', () => {
    expect(isValidRoomCode('ABCDE')).toBe(false);
    expect(isValidRoomCode('ABCDEFG')).toBe(false);
    expect(isValidRoomCode('ABC0EF')).toBe(false);
    expect(isValidRoomCode('ABCOEF')).toBe(false);
    expect(isValidRoomCode('ABC1EF')).toBe(false);
    expect(isValidRoomCode('ABCIEF')).toBe(false);
    expect(isValidRoomCode('abcdef')).toBe(false);
  });
});

describe('parsePvpMessage', () => {
  it('accepts all valid protocol messages', () => {
    expect(PVP_PROTOCOL_VERSION).toBe(3);
    expect(parsePvpMessage({ type: 'hello', proto: PVP_PROTOCOL_VERSION, appVersion: '0.3.1', unlockedMax: 12 })).toEqual({
      type: 'hello',
      proto: PVP_PROTOCOL_VERSION,
      appVersion: '0.3.1',
      unlockedMax: 12,
    });
    expect(parsePvpMessage({ type: 'levelPick', levelId: 5 })).toEqual({ type: 'levelPick', levelId: 5 });
    expect(parsePvpMessage({ type: 'ready', levelId: 5, ready: true })).toEqual({ type: 'ready', levelId: 5, ready: true });
    expect(parsePvpMessage({ type: 'start', levelId: 5, seed: 0xdeadbeef, countdownMs: 3000 })).toEqual({
      type: 'start',
      levelId: 5,
      seed: 0xdeadbeef,
      countdownMs: 3000,
    });
    expect(parsePvpMessage({ type: 'progress', cleared: 345, total: 1200 })).toEqual({ type: 'progress', cleared: 345, total: 1200 });
    expect(parsePvpMessage({ type: 'win', elapsedMs: 42150 })).toEqual({ type: 'win', elapsedMs: 42150 });
    expect(parsePvpMessage({ type: 'win', elapsedMs: 42150, cleared: 120, total: 120 })).toEqual({
      type: 'win',
      elapsedMs: 42150,
      cleared: 120,
      total: 120,
    });
    expect(parsePvpMessage({ type: 'final', cleared: 85, total: 120 })).toEqual({ type: 'final', cleared: 85, total: 120 });
    expect(parsePvpMessage({ type: 'rematch' })).toEqual({ type: 'rematch' });
    expect(parsePvpMessage({ type: 'leave' })).toEqual({ type: 'leave' });
    expect(parsePvpMessage({ type: 'leave', reason: 'room_full' })).toEqual({ type: 'leave', reason: 'room_full' });
  });

  it('rejects malformed, out-of-range, and unknown messages', () => {
    const invalid: unknown[] = [
      null,
      undefined,
      'hello',
      42,
      [],
      {},
      { type: 'unknown' },
      { type: 'hello', proto: 0, appVersion: '0.2.18', unlockedMax: 1 },
      { type: 'hello', proto: 1, appVersion: '   ', unlockedMax: 1 },
      { type: 'hello', proto: 1, appVersion: 'x'.repeat(33), unlockedMax: 1 },
      { type: 'hello', proto: 1, appVersion: '0.2.18', unlockedMax: 0 },
      { type: 'hello', proto: 1, appVersion: '0.2.18', unlockedMax: LEVEL_COUNT + 1 },
      { type: 'levelPick', levelId: 0 },
      { type: 'levelPick', levelId: LEVEL_COUNT + 1 },
      { type: 'levelPick', levelId: 1.5 },
      { type: 'ready', levelId: 1, ready: 'yes' },
      { type: 'start', levelId: 1, seed: -1, countdownMs: 3000 },
      { type: 'start', levelId: 1, seed: 0x1_0000_0000, countdownMs: 3000 },
      { type: 'start', levelId: 1, seed: 42, countdownMs: -1 },
      { type: 'start', levelId: 1, seed: 42, countdownMs: 20000 },
      { type: 'progress', cleared: -1, total: 10 },
      { type: 'progress', cleared: 11, total: 10 },
      { type: 'progress', cleared: 0, total: 0 },
      { type: 'win', elapsedMs: -5 },
      { type: 'win', elapsedMs: Number.NaN },
      { type: 'win', elapsedMs: Number.POSITIVE_INFINITY },
      { type: 'win', elapsedMs: 1000, cleared: 10 },
      { type: 'win', elapsedMs: 1000, cleared: 11, total: 10 },
      { type: 'final', cleared: -1, total: 10 },
      { type: 'final', cleared: 11, total: 10 },
      { type: 'final', cleared: 0, total: 0 },
      { type: 'leave', reason: 'hacked' },
    ];
    for (const raw of invalid) {
      expect(parsePvpMessage(raw), JSON.stringify(raw)).toBeNull();
    }
  });
});

describe('ICE server configuration (STUN-only v1)', () => {
  it('provides public STUN servers only and returns fresh copies', () => {
    const servers = getIceServers();
    expect(servers.length).toBeGreaterThanOrEqual(2);
    expect(servers).toEqual(DEFAULT_ICE_SERVERS);
    for (const s of servers) {
      const urls = Array.isArray(s.urls) ? s.urls : [s.urls];
      for (const u of urls) {
        expect(u.startsWith('stun:')).toBe(true);
      }
      expect(s.username).toBeUndefined();
      expect(s.credential).toBeUndefined();
    }
    servers[0]!.urls = 'stun:mutated.example:3478';
    expect(getIceServers()[0]!.urls).not.toBe('stun:mutated.example:3478');
  });

  it('defines the direct-connection failure hint', () => {
    expect(PVP_CONNECTION_FAILED_HINT).toContain('Direktverbindung');
    expect(PVP_CONNECTION_FAILED_HINT).toContain('Mobilfunknetz');
  });
});
