import { LEVEL_COUNT } from '../core/types';
import {
  PVP_CONNECT_TIMEOUT_MS,
  PVP_CONNECTION_FAILED_HINT,
  PVP_COUNTDOWN_MS,
  PVP_PROGRESS_THROTTLE_MS,
  PVP_PROTOCOL_VERSION,
  isValidRoomCode,
  parsePvpMessage,
  type PvpMessage,
} from './protocol';
import type { PvpTransport } from './transport';

export type PvpRole = 'host' | 'guest';

export type PvpPhase = 'waiting' | 'lobby' | 'countdown' | 'playing' | 'finished';

export type PvpOutcome =
  | {
      kind: 'win';
      localElapsedMs: number;
      localCleared: number;
      localTotal: number;
      opponentCleared: number;
      opponentTotal: number;
    }
  | {
      kind: 'loss';
      opponentElapsedMs: number;
      opponentCleared: number;
      opponentTotal: number;
      localCleared: number;
      localTotal: number;
    }
  | { kind: 'opponent_left' }
  | { kind: 'disconnected'; hint: string }
  | { kind: 'version_mismatch'; localProto: number; remoteProto: number | null; remoteAppVersion: string | null }
  | { kind: 'room_full' }
  | { kind: 'connect_failed'; hint: string };

export interface PvpSnapshot {
  readonly role: PvpRole;
  readonly roomCode: string;
  readonly phase: PvpPhase;
  readonly peerConnected: boolean;
  readonly remoteAppVersion: string | null;
  readonly sharedUnlockedMax: number;
  readonly selectedLevelId: number | null;
  readonly localReady: boolean;
  readonly remoteReady: boolean;
  readonly matchSeed: number | null;
  readonly countdownMs: number;
  readonly countdownRemainingMs: number;
  readonly localCleared: number;
  readonly localTotal: number;
  readonly opponentCleared: number;
  readonly opponentTotal: number;
  readonly rematchRequestedByOpponent: boolean;
  readonly outcome: PvpOutcome | null;
}

export interface PvpSessionOptions {
  role: PvpRole;
  roomCode: string;
  appVersion: string;
  unlockedMax: number;
  transport: PvpTransport;
  /** Clock function in ms (injectable for deterministic tests). */
  now?: () => number;
  /** uint32 seed generator for the host (injectable for deterministic tests). */
  randomSeed?: () => number;
  /** Timeout in ms while waiting to connect; defaults to PVP_CONNECT_TIMEOUT_MS for guests and null (unlimited) for hosts. */
  connectTimeoutMs?: number | null;
  /** Countdown duration in ms (host authoritative); defaults to PVP_COUNTDOWN_MS. */
  countdownMs?: number;
  /** Minimum interval between progress broadcasts in ms; defaults to PVP_PROGRESS_THROTTLE_MS. */
  progressThrottleMs?: number;
}

function defaultRandomSeed(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0]!;
}

/**
 * Pure state machine for an Online PvP room and match.
 * Independent of DOM, Three.js, and any concrete WebRTC/signaling library.
 */
export class PvpSession {
  readonly role: PvpRole;
  readonly roomCode: string;

  private readonly appVersion: string;
  private readonly localUnlockedMax: number;
  private readonly transport: PvpTransport;
  private readonly now: () => number;
  private readonly randomSeed: () => number;
  private readonly connectTimeoutMs: number | null;
  private readonly defaultCountdownMs: number;
  private readonly progressThrottleMs: number;
  private readonly createdAt: number;

  private phase: PvpPhase = 'waiting';
  private remotePeerId: string | null = null;
  private helloSent = false;
  private remoteAppVersion: string | null = null;
  private sharedUnlockedMax: number;
  private selectedLevelId: number | null = null;
  private localReady = false;
  private remoteReady = false;
  private matchSeed: number | null = null;
  private countdownMs = 0;
  private countdownStartedAt: number | null = null;
  private matchStartedAt: number | null = null;

  private localCleared = 0;
  private localTotal = 0;
  private opponentCleared = 0;
  private opponentTotal = 0;
  private lastSentCleared = -1;
  private lastSentTotal = -1;
  private lastProgressSentAt: number | null = null;
  private progressDirty = false;

  private rematchRequestedByOpponent = false;
  private outcome: PvpOutcome | null = null;
  private closed = false;

  private readonly unsubs: (() => void)[] = [];
  private readonly listeners = new Set<(snapshot: PvpSnapshot) => void>();

  constructor(opts: PvpSessionOptions) {
    if (!isValidRoomCode(opts.roomCode)) {
      throw new RangeError(`Invalid room code: ${opts.roomCode}`);
    }
    if (opts.appVersion.trim().length === 0) {
      throw new RangeError('appVersion must not be empty');
    }
    if (!Number.isInteger(opts.unlockedMax) || opts.unlockedMax < 1 || opts.unlockedMax > LEVEL_COUNT) {
      throw new RangeError(`unlockedMax must be an integer in 1..${LEVEL_COUNT}, got ${opts.unlockedMax}`);
    }

    this.role = opts.role;
    this.roomCode = opts.roomCode;
    this.appVersion = opts.appVersion.trim();
    this.localUnlockedMax = opts.unlockedMax;
    this.sharedUnlockedMax = opts.unlockedMax;
    this.transport = opts.transport;
    this.now = opts.now ?? (() => Date.now());
    this.randomSeed = opts.randomSeed ?? defaultRandomSeed;
    this.connectTimeoutMs = opts.connectTimeoutMs !== undefined
      ? opts.connectTimeoutMs
      : opts.role === 'guest' ? PVP_CONNECT_TIMEOUT_MS : null;
    this.defaultCountdownMs = opts.countdownMs ?? PVP_COUNTDOWN_MS;
    this.progressThrottleMs = opts.progressThrottleMs ?? PVP_PROGRESS_THROTTLE_MS;
    this.createdAt = this.now();

    this.unsubs.push(this.transport.onPeerJoin((peerId) => this.handlePeerJoin(peerId)));
    this.unsubs.push(this.transport.onPeerLeave((peerId) => this.handlePeerLeave(peerId)));
    this.unsubs.push(this.transport.onMessage((raw, peerId) => this.handleRawMessage(raw, peerId)));
    if (this.transport.onError) {
      this.unsubs.push(this.transport.onError(() => this.handleTransportError()));
    }
  }

  /** Subscribes to state changes. Returns an unsubscribe function. */
  onChange(listener: (snapshot: PvpSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Returns a plain immutable snapshot of the current session state. */
  snapshot(): PvpSnapshot {
    return {
      role: this.role,
      roomCode: this.roomCode,
      phase: this.phase,
      peerConnected: this.remotePeerId !== null && !this.closed,
      remoteAppVersion: this.remoteAppVersion,
      sharedUnlockedMax: this.sharedUnlockedMax,
      selectedLevelId: this.selectedLevelId,
      localReady: this.localReady,
      remoteReady: this.remoteReady,
      matchSeed: this.matchSeed,
      countdownMs: this.countdownMs,
      countdownRemainingMs: this.countdownRemainingMs(),
      localCleared: this.localCleared,
      localTotal: this.localTotal,
      opponentCleared: this.opponentCleared,
      opponentTotal: this.opponentTotal,
      rematchRequestedByOpponent: this.rematchRequestedByOpponent,
      outcome: this.outcome,
    };
  }

  /** Remaining countdown time in ms (0 outside countdown). */
  countdownRemainingMs(): number {
    if (this.phase !== 'countdown' || this.countdownStartedAt === null) return 0;
    return Math.max(0, this.countdownMs - (this.now() - this.countdownStartedAt));
  }

  /** Advances time-based transitions (connect timeout, countdown completion, throttled progress). */
  tick(): void {
    if (this.closed || this.phase === 'finished') return;
    const current = this.now();

    if (this.phase === 'waiting') {
      if (this.connectTimeoutMs !== null && current - this.createdAt >= this.connectTimeoutMs) {
        this.finish({ kind: 'connect_failed', hint: PVP_CONNECTION_FAILED_HINT });
      }
      return;
    }

    if (this.phase === 'countdown' && this.countdownStartedAt !== null) {
      if (current - this.countdownStartedAt >= this.countdownMs) {
        this.phase = 'playing';
        this.matchStartedAt = current;
        this.emit();
      }
      return;
    }

    if (this.phase === 'playing' && this.progressDirty) {
      if (this.lastProgressSentAt === null || current - this.lastProgressSentAt >= this.progressThrottleMs) {
        this.flushProgress(current);
      }
    }
  }

  /** Proposes a level in the lobby (both host and guest may propose). Marks proposer ready and resets the peer's ready flag. */
  pickLevel(levelId: number): boolean {
    if (this.phase !== 'lobby') return false;
    if (!Number.isInteger(levelId) || levelId < 1 || levelId > this.sharedUnlockedMax) return false;
    this.selectedLevelId = levelId;
    this.localReady = true;
    this.remoteReady = false;
    this.sendToRemote({ type: 'levelPick', levelId });
    this.emit();
    return true;
  }

  /** Toggles local ready state for the currently selected level. Host starts countdown when both are ready. */
  setReady(ready: boolean): boolean {
    if (this.phase !== 'lobby' || this.selectedLevelId === null) return false;
    if (this.localReady === ready) return true;
    this.localReady = ready;
    this.sendToRemote({ type: 'ready', levelId: this.selectedLevelId, ready });
    if (!this.maybeStartCountdown()) {
      this.emit();
    }
    return true;
  }

  /** Reports local cube-clearing progress during a match (throttled on the wire). */
  reportProgress(cleared: number, total: number): void {
    if (this.phase !== 'playing') return;
    if (!Number.isInteger(total) || total < 1) return;
    const clampedCleared = Math.max(0, Math.min(total, Math.floor(cleared)));
    this.localCleared = clampedCleared;
    this.localTotal = total;

    if (clampedCleared === this.lastSentCleared && total === this.lastSentTotal) return;
    const current = this.now();
    const immediate =
      clampedCleared === 0 ||
      clampedCleared === total ||
      this.lastProgressSentAt === null ||
      current - this.lastProgressSentAt >= this.progressThrottleMs;
    if (immediate) {
      this.flushProgress(current);
    } else {
      this.progressDirty = true;
    }
  }

  /** Reports that the local player cleared all cubes and won the match. */
  reportWin(elapsedMs?: number): boolean {
    if (this.phase !== 'playing') return false;
    const finalElapsedMs =
      elapsedMs !== undefined && Number.isFinite(elapsedMs) && elapsedMs >= 0
        ? Math.round(elapsedMs)
        : this.matchStartedAt !== null
          ? Math.max(0, this.now() - this.matchStartedAt)
          : 0;
    const total = this.localTotal > 0 ? this.localTotal : this.opponentTotal;
    if (total > 0) {
      this.localTotal = total;
      this.localCleared = total;
    }
    this.finishMatch({
      kind: 'win',
      localElapsedMs: finalElapsedMs,
      localCleared: this.localCleared,
      localTotal: this.localTotal,
      opponentCleared: this.opponentCleared,
      opponentTotal: this.opponentTotal,
    });
    this.sendToRemote(
      total > 0
        ? { type: 'win', elapsedMs: finalElapsedMs, cleared: this.localCleared, total }
        : { type: 'win', elapsedMs: finalElapsedMs },
    );
    return true;
  }

  /**
   * Keeps the existing connection and returns both players directly to the shared lobby
   * for a rematch. Resets all round state (progress, seed, timers, outcome).
   */
  requestRematch(): boolean {
    if (this.closed || this.remotePeerId === null) return false;
    if (this.phase !== 'finished') return false;
    if (this.outcome?.kind !== 'win' && this.outcome?.kind !== 'loss') return false;
    this.resetRoundState();
    this.rematchRequestedByOpponent = false;
    this.phase = 'lobby';
    this.sendToRemote({ type: 'rematch' });
    this.emit();
    return true;
  }

  /** Leaves the room cleanly and closes the transport. Idempotent. */
  leave(): void {
    if (this.closed) return;
    try {
      if (this.remotePeerId !== null) {
        this.sendToRemote({ type: 'leave', reason: 'user' });
      }
    } finally {
      this.closeTransport();
    }
  }

  private handlePeerJoin(peerId: string): void {
    if (this.closed || this.phase === 'finished') return;
    if (this.remotePeerId !== null && this.remotePeerId !== peerId) {
      // Room already has two players: notify the third peer so it can show a clear message.
      this.transport.send({ type: 'leave', reason: 'room_full' }, peerId);
      return;
    }
    this.remotePeerId = peerId;
    this.sendHello();
  }

  private handlePeerLeave(peerId: string): void {
    if (this.closed) return;
    if (this.remotePeerId !== peerId) return;
    if (this.phase === 'finished') {
      this.remotePeerId = null;
      this.closeTransport();
      this.emit();
      return;
    }
    this.finish({ kind: 'disconnected', hint: PVP_CONNECTION_FAILED_HINT });
  }

  private handleTransportError(): void {
    if (this.closed || this.phase === 'finished') return;
    this.finish({ kind: 'connect_failed', hint: PVP_CONNECTION_FAILED_HINT });
  }

  private handleRawMessage(raw: unknown, peerId: string): void {
    if (this.closed) return;
    const msg = parsePvpMessage(raw);
    if (!msg) return;

    if (this.phase === 'finished') {
      if (this.remotePeerId !== peerId) return;
      if (msg.type === 'win' || msg.type === 'final' || msg.type === 'rematch' || msg.type === 'leave') {
        this.handleMessage(msg);
      }
      return;
    }

    // A joining third player may receive room_full before onPeerJoin settles.
    if (this.phase === 'waiting' && msg.type === 'leave' && msg.reason === 'room_full') {
      this.finish({ kind: 'room_full' });
      return;
    }

    if (this.remotePeerId === null) {
      if (this.phase !== 'waiting' || msg.type !== 'hello') return;
      this.remotePeerId = peerId;
      this.sendHello();
    } else if (this.remotePeerId !== peerId) {
      return;
    }

    this.handleMessage(msg);
  }

  private handleMessage(msg: PvpMessage): void {
    switch (msg.type) {
      case 'hello':
        this.handleHello(msg);
        break;
      case 'levelPick':
        if (this.phase !== 'lobby') return;
        if (msg.levelId < 1 || msg.levelId > this.sharedUnlockedMax) return;
        this.selectedLevelId = msg.levelId;
        this.localReady = false;
        this.remoteReady = true;
        this.emit();
        break;
      case 'ready':
        if (this.phase !== 'lobby') return;
        if (msg.levelId !== this.selectedLevelId) return;
        this.remoteReady = msg.ready;
        if (!this.maybeStartCountdown()) {
          this.emit();
        }
        break;
      case 'start':
        if (this.role !== 'guest' || this.phase !== 'lobby') return;
        if (msg.levelId < 1 || msg.levelId > this.sharedUnlockedMax) return;
        this.enterCountdown(msg.levelId, msg.seed, msg.countdownMs);
        break;
      case 'progress':
        if (this.phase !== 'playing' && this.phase !== 'countdown') return;
        this.opponentCleared = msg.cleared;
        this.opponentTotal = msg.total;
        this.emit();
        break;
      case 'win':
        this.handleWin(msg);
        break;
      case 'final':
        if (this.phase !== 'finished' || this.outcome?.kind !== 'win') return;
        this.opponentCleared = msg.cleared;
        this.opponentTotal = msg.total;
        this.outcome = {
          ...this.outcome,
          opponentCleared: msg.cleared,
          opponentTotal: msg.total,
        };
        this.emit();
        break;
      case 'rematch':
        if (this.phase !== 'finished') return;
        if (this.outcome?.kind !== 'win' && this.outcome?.kind !== 'loss') return;
        this.resetRoundState();
        this.rematchRequestedByOpponent = true;
        this.phase = 'lobby';
        this.emit();
        break;
      case 'leave':
        if (this.phase === 'finished') {
          this.remotePeerId = null;
          this.closeTransport();
          this.emit();
          return;
        }
        if (msg.reason === 'room_full') {
          this.finish({ kind: 'room_full' });
        } else if (msg.reason === 'version_mismatch') {
          this.finish({
            kind: 'version_mismatch',
            localProto: PVP_PROTOCOL_VERSION,
            remoteProto: null,
            remoteAppVersion: this.remoteAppVersion,
          });
        } else {
          this.finish({ kind: 'opponent_left' });
        }
        break;
    }
  }

  private handleHello(msg: Extract<PvpMessage, { type: 'hello' }>): void {
    if (this.phase !== 'waiting') return;
    if (msg.proto !== PVP_PROTOCOL_VERSION) {
      this.sendToRemote({ type: 'leave', reason: 'version_mismatch' });
      this.finish({
        kind: 'version_mismatch',
        localProto: PVP_PROTOCOL_VERSION,
        remoteProto: msg.proto,
        remoteAppVersion: msg.appVersion,
      });
      return;
    }
    this.remoteAppVersion = msg.appVersion;
    this.sharedUnlockedMax = Math.min(this.localUnlockedMax, msg.unlockedMax);
    this.selectedLevelId = 1;
    this.localReady = false;
    this.remoteReady = false;
    this.phase = 'lobby';
    this.emit();
  }

  private maybeStartCountdown(): boolean {
    if (this.role !== 'host' || this.phase !== 'lobby') return false;
    if (!this.localReady || !this.remoteReady || this.selectedLevelId === null) return false;
    const seed = this.randomSeed() >>> 0;
    const countdownMs = this.defaultCountdownMs;
    const levelId = this.selectedLevelId;
    this.sendToRemote({ type: 'start', levelId, seed, countdownMs });
    this.enterCountdown(levelId, seed, countdownMs);
    return true;
  }

  private resetRoundState(): void {
    this.outcome = null;
    this.localReady = false;
    this.remoteReady = false;
    this.matchSeed = null;
    this.countdownMs = 0;
    this.countdownStartedAt = null;
    this.matchStartedAt = null;
    this.localCleared = 0;
    this.localTotal = 0;
    this.opponentCleared = 0;
    this.opponentTotal = 0;
    this.lastSentCleared = -1;
    this.lastSentTotal = -1;
    this.lastProgressSentAt = null;
    this.progressDirty = false;
    if (this.selectedLevelId === null || this.selectedLevelId > this.sharedUnlockedMax) {
      this.selectedLevelId = 1;
    }
  }

  private enterCountdown(levelId: number, seed: number, countdownMs: number): void {
    this.rematchRequestedByOpponent = false;
    this.selectedLevelId = levelId;
    this.matchSeed = seed >>> 0;
    this.countdownMs = countdownMs;
    this.countdownStartedAt = this.now();
    this.localCleared = 0;
    this.localTotal = 0;
    this.opponentCleared = 0;
    this.opponentTotal = 0;
    this.lastSentCleared = -1;
    this.lastSentTotal = -1;
    this.lastProgressSentAt = null;
    this.progressDirty = false;
    this.phase = 'countdown';
    if (countdownMs === 0) {
      this.phase = 'playing';
      this.matchStartedAt = this.now();
    }
    this.emit();
  }

  private sendHello(): void {
    if (this.helloSent || this.remotePeerId === null) return;
    this.helloSent = true;
    this.sendToRemote({
      type: 'hello',
      proto: PVP_PROTOCOL_VERSION,
      appVersion: this.appVersion,
      unlockedMax: this.localUnlockedMax,
    });
  }

  private flushProgress(currentNow: number): void {
    this.lastSentCleared = this.localCleared;
    this.lastSentTotal = this.localTotal;
    this.lastProgressSentAt = currentNow;
    this.progressDirty = false;
    this.sendToRemote({ type: 'progress', cleared: this.localCleared, total: this.localTotal });
  }

  private sendToRemote(msg: PvpMessage): void {
    if (this.closed || this.remotePeerId === null) return;
    this.transport.send(msg, this.remotePeerId);
  }

  private handleWin(msg: Extract<PvpMessage, { type: 'win' }>): void {
    const oppTotal = msg.total ?? (this.opponentTotal > 0 ? this.opponentTotal : this.localTotal);
    const oppCleared = msg.cleared ?? oppTotal;

    if (this.phase === 'playing' || this.phase === 'countdown') {
      if (oppTotal > 0) {
        this.opponentTotal = oppTotal;
        this.opponentCleared = oppCleared;
        if (this.localTotal === 0) {
          this.localTotal = oppTotal;
        }
      }
      this.finishMatch({
        kind: 'loss',
        opponentElapsedMs: msg.elapsedMs,
        opponentCleared: this.opponentCleared,
        opponentTotal: this.opponentTotal,
        localCleared: this.localCleared,
        localTotal: this.localTotal,
      });
      if (this.localTotal > 0) {
        this.sendToRemote({ type: 'final', cleared: this.localCleared, total: this.localTotal });
      }
      return;
    }

    // Simultaneous finish tie-break: lower elapsedMs wins; exact ties go to host.
    if (this.phase === 'finished' && this.outcome?.kind === 'win') {
      if (oppTotal > 0) {
        this.opponentTotal = oppTotal;
        this.opponentCleared = oppCleared;
      }
      const remoteWins =
        msg.elapsedMs < this.outcome.localElapsedMs ||
        (msg.elapsedMs === this.outcome.localElapsedMs && this.role === 'guest');
      if (remoteWins) {
        this.outcome = {
          kind: 'loss',
          opponentElapsedMs: msg.elapsedMs,
          opponentCleared: this.opponentCleared,
          opponentTotal: this.opponentTotal,
          localCleared: this.localCleared,
          localTotal: this.localTotal,
        };
        if (this.localTotal > 0) {
          this.sendToRemote({ type: 'final', cleared: this.localCleared, total: this.localTotal });
        }
      } else {
        this.outcome = {
          ...this.outcome,
          opponentCleared: this.opponentCleared,
          opponentTotal: this.opponentTotal,
        };
      }
      this.emit();
    }
  }

  private finishMatch(outcome: Extract<PvpOutcome, { kind: 'win' | 'loss' }>): void {
    if (this.phase === 'finished') return;
    this.phase = 'finished';
    this.outcome = outcome;
    this.emit();
  }

  private finish(outcome: PvpOutcome): void {
    if (this.phase === 'finished') return;
    this.phase = 'finished';
    this.outcome = outcome;
    this.closeTransport();
    this.emit();
  }

  private closeTransport(): void {
    if (this.closed) return;
    this.closed = true;
    for (const unsub of this.unsubs) unsub();
    this.unsubs.length = 0;
    this.transport.close();
  }

  private emit(): void {
    const snap = this.snapshot();
    for (const listener of [...this.listeners]) listener(snap);
  }
}
