import { LEVEL_COUNT } from '../core/types';

/** Wire protocol version for Online PvP. Bump on breaking message or level-catalog changes. */
export const PVP_PROTOCOL_VERSION = 3;

/** 32-char unambiguous room-code alphabet (omits 0, O, 1, I). */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;

/** Default 3-2-1 countdown duration in milliseconds. */
export const PVP_COUNTDOWN_MS = 3000;
/** Minimum interval between progress broadcasts in milliseconds. */
export const PVP_PROGRESS_THROTTLE_MS = 200;
/** Timeout while waiting for a peer connection before showing the direct-connection hint. */
export const PVP_CONNECT_TIMEOUT_MS = 15000;
/** Wait duration before automatically showing connection tips while waiting in a room. */
export const PVP_WAIT_HINT_MS = 45000;
/** User-facing hint when a direct STUN-only P2P connection cannot be established. */
export const PVP_CONNECTION_FAILED_HINT = 'Direktverbindung nicht möglich, z. B. im Mobilfunknetz';
/** Collapsible summary title for the direct-connection tips. */
export const PVP_CONNECTION_TIPS_TITLE = 'Tipps für die Verbindung';
/** Intro text for the direct-connection tips. */
export const PVP_CONNECTION_TIPS_INTRO = 'Die Verbindung läuft direkt zwischen euren Geräten. So klappt sie am besten:';
/** Bullet list of best-condition tips for direct STUN-only P2P connections. */
export const PVP_CONNECTION_TIPS: readonly string[] = [
  'Beide im selben WLAN.',
  'VPN, Proxy und Werbeblocker-Apps aus.',
  'Kein Gäste-WLAN oder Firmen-/Schul-WLAN, diese sperren Direktverbindungen oft.',
  'Im Mobilfunknetz klappt es oft nicht.',
  'App im Vordergrund lassen, bis das Spiel startet.',
];

const MAX_COUNTDOWN_MS = 10000;
const MAX_APP_VERSION_LEN = 32;

export type LeaveReason = 'user' | 'version_mismatch' | 'room_full';

export type PvpMessage =
  | { type: 'hello'; proto: number; appVersion: string; unlockedMax: number }
  | { type: 'levelPick'; levelId: number }
  | { type: 'ready'; levelId: number; ready: boolean }
  | { type: 'start'; levelId: number; seed: number; countdownMs: number }
  | { type: 'progress'; cleared: number; total: number }
  | { type: 'win'; elapsedMs: number; cleared?: number; total?: number }
  | { type: 'final'; cleared: number; total: number }
  | { type: 'rematch' }
  | { type: 'leave'; reason?: LeaveReason };

function defaultRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

/**
 * Generates a 6-character room code from ROOM_CODE_ALPHABET (32 chars => exact bitmask, no modulo bias).
 */
export function generateRoomCode(randomBytes: (length: number) => Uint8Array = defaultRandomBytes): string {
  const bytes = randomBytes(ROOM_CODE_LENGTH);
  if (bytes.length < ROOM_CODE_LENGTH) {
    throw new RangeError(`Expected at least ${ROOM_CODE_LENGTH} random bytes, got ${bytes.length}`);
  }
  let code = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ROOM_CODE_ALPHABET[bytes[i]! & 31]!;
  }
  return code;
}

/** Trims, uppercases, and strips spaces and hyphens from user input. */
export function normalizeRoomCode(input: string): string {
  return input
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '');
}

/** True iff `code` has exact length ROOM_CODE_LENGTH and only contains ROOM_CODE_ALPHABET chars. */
export function isValidRoomCode(code: string): boolean {
  if (code.length !== ROOM_CODE_LENGTH) return false;
  for (let i = 0; i < code.length; i++) {
    if (!ROOM_CODE_ALPHABET.includes(code[i]!)) return false;
  }
  return true;
}

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isValidLevelId(value: unknown): value is number {
  return isIntInRange(value, 1, LEVEL_COUNT);
}

function isLeaveReason(value: unknown): value is LeaveReason {
  return value === 'user' || value === 'version_mismatch' || value === 'room_full';
}

/**
 * Validates and normalizes an untrusted peer payload into a typed PvpMessage.
 * Returns null for any malformed or out-of-bounds message.
 */
export function parsePvpMessage(raw: unknown): PvpMessage | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  switch (obj.type) {
    case 'hello': {
      if (!isIntInRange(obj.proto, 1, 1000)) return null;
      if (typeof obj.appVersion !== 'string') return null;
      const appVersion = obj.appVersion.trim();
      if (appVersion.length === 0 || appVersion.length > MAX_APP_VERSION_LEN) return null;
      if (!isValidLevelId(obj.unlockedMax)) return null;
      return { type: 'hello', proto: obj.proto, appVersion, unlockedMax: obj.unlockedMax };
    }
    case 'levelPick': {
      if (!isValidLevelId(obj.levelId)) return null;
      return { type: 'levelPick', levelId: obj.levelId };
    }
    case 'ready': {
      if (!isValidLevelId(obj.levelId)) return null;
      if (typeof obj.ready !== 'boolean') return null;
      return { type: 'ready', levelId: obj.levelId, ready: obj.ready };
    }
    case 'start': {
      if (!isValidLevelId(obj.levelId)) return null;
      if (!isIntInRange(obj.seed, 0, 0xffffffff)) return null;
      if (!isIntInRange(obj.countdownMs, 0, MAX_COUNTDOWN_MS)) return null;
      return { type: 'start', levelId: obj.levelId, seed: obj.seed, countdownMs: obj.countdownMs };
    }
    case 'progress': {
      if (!isIntInRange(obj.total, 1, 100000)) return null;
      if (!isIntInRange(obj.cleared, 0, obj.total)) return null;
      return { type: 'progress', cleared: obj.cleared, total: obj.total };
    }
    case 'win': {
      if (typeof obj.elapsedMs !== 'number' || !Number.isFinite(obj.elapsedMs) || obj.elapsedMs < 0) return null;
      if (obj.cleared === undefined && obj.total === undefined) {
        return { type: 'win', elapsedMs: obj.elapsedMs };
      }
      if (!isIntInRange(obj.total, 1, 100000)) return null;
      if (!isIntInRange(obj.cleared, 0, obj.total)) return null;
      return { type: 'win', elapsedMs: obj.elapsedMs, cleared: obj.cleared, total: obj.total };
    }
    case 'final': {
      if (!isIntInRange(obj.total, 1, 100000)) return null;
      if (!isIntInRange(obj.cleared, 0, obj.total)) return null;
      return { type: 'final', cleared: obj.cleared, total: obj.total };
    }
    case 'rematch':
      return { type: 'rematch' };
    case 'leave': {
      if (obj.reason === undefined) return { type: 'leave' };
      if (!isLeaveReason(obj.reason)) return null;
      return { type: 'leave', reason: obj.reason };
    }
    default:
      return null;
  }
}
