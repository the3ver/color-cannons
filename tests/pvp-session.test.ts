import { describe, expect, it } from 'vitest';
import {
  PVP_CONNECT_TIMEOUT_MS,
  PVP_CONNECTION_FAILED_HINT,
  PVP_COUNTDOWN_MS,
  PVP_PROGRESS_THROTTLE_MS,
  PVP_PROTOCOL_VERSION,
  PvpSession,
  type PvpMessage,
  type PvpTransport,
} from '../src/pvp';

/** Minimal in-memory multi-peer room bus for deterministic PvpSession tests. */
class MemoryRoom {
  private readonly peers = new Map<string, MemoryPeerTransport>();

  join(peerId: string): MemoryPeerTransport {
    const t = new MemoryPeerTransport(this, peerId);
    this.peers.set(peerId, t);
    return t;
  }

  connect(aId: string, bId: string): void {
    const a = this.peers.get(aId);
    const b = this.peers.get(bId);
    if (!a || !b) throw new Error('peer not found');
    a.emitPeerJoin(bId);
    b.emitPeerJoin(aId);
  }

  disconnect(aId: string, bId: string): void {
    this.peers.get(aId)?.emitPeerLeave(bId);
    this.peers.get(bId)?.emitPeerLeave(aId);
  }

  deliver(fromId: string, raw: unknown, targetPeerId?: string): void {
    if (targetPeerId !== undefined) {
      this.peers.get(targetPeerId)?.emitMessage(raw, fromId);
      return;
    }
    for (const [id, peer] of this.peers) {
      if (id !== fromId) peer.emitMessage(raw, fromId);
    }
  }

  remove(peerId: string): void {
    this.peers.delete(peerId);
  }
}

class MemoryPeerTransport implements PvpTransport {
  closed = false;
  readonly sent: { msg: PvpMessage; peerId?: string }[] = [];
  private readonly msgHandlers = new Set<(raw: unknown, peerId: string) => void>();
  private readonly joinHandlers = new Set<(peerId: string) => void>();
  private readonly leaveHandlers = new Set<(peerId: string) => void>();
  private readonly errorHandlers = new Set<(err: Error) => void>();

  constructor(
    private readonly room: MemoryRoom,
    private readonly selfId: string,
  ) {}

  send(msg: PvpMessage, peerId?: string): void {
    if (this.closed) return;
    this.sent.push({ msg, peerId });
    this.room.deliver(this.selfId, structuredClone(msg), peerId);
  }

  onMessage(handler: (raw: unknown, peerId: string) => void): () => void {
    this.msgHandlers.add(handler);
    return () => this.msgHandlers.delete(handler);
  }

  onPeerJoin(handler: (peerId: string) => void): () => void {
    this.joinHandlers.add(handler);
    return () => this.joinHandlers.delete(handler);
  }

  onPeerLeave(handler: (peerId: string) => void): () => void {
    this.leaveHandlers.add(handler);
    return () => this.leaveHandlers.delete(handler);
  }

  onError(handler: (error: Error) => void): () => void {
    this.errorHandlers.add(handler);
    return () => this.errorHandlers.delete(handler);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.room.remove(this.selfId);
  }

  emitMessage(raw: unknown, peerId: string): void {
    if (this.closed) return;
    for (const h of [...this.msgHandlers]) h(raw, peerId);
  }

  emitPeerJoin(peerId: string): void {
    if (this.closed) return;
    for (const h of [...this.joinHandlers]) h(peerId);
  }

  emitPeerLeave(peerId: string): void {
    if (this.closed) return;
    for (const h of [...this.leaveHandlers]) h(peerId);
  }

  emitError(err: Error): void {
    if (this.closed) return;
    for (const h of [...this.errorHandlers]) h(err);
  }
}

function makePair(opts?: { hostUnlocked?: number; guestUnlocked?: number; seed?: number }) {
  let time = 1000;
  const now = () => time;
  const advance = (ms: number) => {
    time += ms;
  };
  const room = new MemoryRoom();
  const hostTransport = room.join('host-1');
  const guestTransport = room.join('guest-1');

  const host = new PvpSession({
    role: 'host',
    roomCode: 'AB2CD3',
    appVersion: '0.2.18',
    unlockedMax: opts?.hostUnlocked ?? 12,
    transport: hostTransport,
    now,
    randomSeed: () => opts?.seed ?? 0x12345678,
  });
  const guest = new PvpSession({
    role: 'guest',
    roomCode: 'AB2CD3',
    appVersion: '0.2.18',
    unlockedMax: opts?.guestUnlocked ?? 8,
    transport: guestTransport,
    now,
  });
  return { room, host, guest, hostTransport, guestTransport, now, advance };
}

describe('PvpSession lifecycle', () => {
  it('completes handshake, shared level unlock, mutual level pick + ready, countdown, throttled progress, and win/loss', () => {
    const { room, host, guest, hostTransport, advance } = makePair({
      hostUnlocked: 12,
      guestUnlocked: 8,
      seed: 0xabcdef01,
    });

    expect(host.snapshot().phase).toBe('waiting');
    expect(guest.snapshot().phase).toBe('waiting');

    room.connect('host-1', 'guest-1');

    // Both completed hello handshake and computed sharedUnlockedMax = min(12, 8) = 8
    expect(host.snapshot()).toMatchObject({
      phase: 'lobby',
      peerConnected: true,
      sharedUnlockedMax: 8,
      selectedLevelId: 1,
      localReady: false,
      remoteReady: false,
    });
    expect(guest.snapshot()).toMatchObject({
      phase: 'lobby',
      peerConnected: true,
      sharedUnlockedMax: 8,
      selectedLevelId: 1,
    });

    // Level above sharedUnlockedMax is rejected
    expect(host.pickLevel(9)).toBe(false);
    expect(guest.pickLevel(0)).toBe(false);

    // Host proposes Level 5 -> Host is automatically ready; Guest proposes Level 6 -> Guest is ready, Host reset!
    expect(host.pickLevel(5)).toBe(true);
    expect(host.snapshot()).toMatchObject({ selectedLevelId: 5, localReady: true, remoteReady: false });
    expect(guest.snapshot()).toMatchObject({ selectedLevelId: 5, localReady: false, remoteReady: true });

    expect(guest.pickLevel(6)).toBe(true);
    expect(host.snapshot()).toMatchObject({ selectedLevelId: 6, localReady: false, remoteReady: true });
    expect(guest.snapshot()).toMatchObject({ selectedLevelId: 6, localReady: true, remoteReady: false });

    // Only the other player (Host) needs to tap Ready -> host starts countdown with shared seed
    expect(host.snapshot().phase).toBe('lobby');
    expect(host.setReady(true)).toBe(true);

    expect(host.snapshot()).toMatchObject({
      phase: 'countdown',
      selectedLevelId: 6,
      matchSeed: 0xabcdef01,
      countdownMs: PVP_COUNTDOWN_MS,
      countdownRemainingMs: PVP_COUNTDOWN_MS,
    });
    expect(guest.snapshot()).toMatchObject({
      phase: 'countdown',
      selectedLevelId: 6,
      matchSeed: 0xabcdef01,
      countdownMs: PVP_COUNTDOWN_MS,
    });

    // Advance partway through countdown
    advance(1500);
    host.tick();
    guest.tick();
    expect(host.snapshot().phase).toBe('countdown');
    expect(host.snapshot().countdownRemainingMs).toBe(1500);

    // Finish countdown -> playing
    advance(1500);
    host.tick();
    guest.tick();
    expect(host.snapshot().phase).toBe('playing');
    expect(guest.snapshot().phase).toBe('playing');

    // Progress reporting with throttling
    const progressBefore = hostTransport.sent.filter((e) => e.msg.type === 'progress').length;
    host.reportProgress(10, 100); // first report sends immediately
    expect(guest.snapshot()).toMatchObject({ opponentCleared: 10, opponentTotal: 100 });

    advance(50);
    host.reportProgress(15, 100); // throttled (< 200ms)
    expect(guest.snapshot().opponentCleared).toBe(10);

    advance(PVP_PROGRESS_THROTTLE_MS);
    host.tick(); // flushes pending progress
    expect(guest.snapshot().opponentCleared).toBe(15);

    // 100% progress sends immediately even within throttle window
    advance(10);
    host.reportProgress(100, 100);
    expect(guest.snapshot().opponentCleared).toBe(100);
    const progressSent = hostTransport.sent.filter((e) => e.msg.type === 'progress').length - progressBefore;
    expect(progressSent).toBe(3);

    // Guest reports some progress, then host wins
    guest.reportProgress(42, 100);
    advance(500);
    expect(host.reportWin()).toBe(true);

    expect(host.snapshot().phase).toBe('finished');
    expect(host.snapshot().outcome).toEqual({
      kind: 'win',
      localElapsedMs: 50 + PVP_PROGRESS_THROTTLE_MS + 10 + 500,
      localCleared: 100,
      localTotal: 100,
      opponentCleared: 42,
      opponentTotal: 100,
    });
    expect(guest.snapshot().phase).toBe('finished');
    expect(guest.snapshot().outcome).toEqual({
      kind: 'loss',
      opponentElapsedMs: 50 + PVP_PROGRESS_THROTTLE_MS + 10 + 500,
      opponentCleared: 100,
      opponentTotal: 100,
      localCleared: 42,
      localTotal: 100,
    });
  });

  it('converges winner and loser on identical cube counts and winner time even with throttled progress', () => {
    const { room, host, guest, advance } = makePair();
    room.connect('host-1', 'guest-1');
    host.pickLevel(1);
    guest.setReady(true);
    advance(PVP_COUNTDOWN_MS);
    host.tick();
    guest.tick();

    // Guest reports 40/100 (sent immediately), then 48/100 within throttle window (not yet sent)
    guest.reportProgress(40, 100);
    advance(50);
    guest.reportProgress(48, 100);
    expect(host.snapshot().opponentCleared).toBe(40);

    // Host reports 80/100, then wins without another progress broadcast arriving first
    host.reportProgress(80, 100);
    advance(100);
    host.reportProgress(100, 100);
    expect(host.reportWin()).toBe(true);

    const hostSnap = host.snapshot();
    const guestSnap = guest.snapshot();
    expect(hostSnap.phase).toBe('finished');
    expect(guestSnap.phase).toBe('finished');
    expect(hostSnap.outcome?.kind).toBe('win');
    expect(guestSnap.outcome?.kind).toBe('loss');

    if (hostSnap.outcome?.kind === 'win' && guestSnap.outcome?.kind === 'loss') {
      // Both sides must agree on the winner's time and both players' final cube counts
      expect(hostSnap.outcome.localElapsedMs).toBe(guestSnap.outcome.opponentElapsedMs);
      expect(hostSnap.outcome.opponentCleared).toBe(guestSnap.outcome.localCleared);
      expect(hostSnap.outcome.opponentCleared).toBe(48);
      expect(hostSnap.outcome.opponentTotal).toBe(100);
      expect(guestSnap.outcome.localTotal).toBe(100);
      expect(guestSnap.opponentCleared).toBe(100);
      expect(guestSnap.opponentTotal).toBe(100);
    }

    // Loser progress after finish must be frozen/ignored
    guest.reportProgress(75, 100);
    expect(guest.snapshot().localCleared).toBe(48);
    expect(host.snapshot().opponentCleared).toBe(48);
  });

  it('updates loser opponent count from win payload even without prior 100% progress and uses explicit elapsedMs', () => {
    const { room, host, guest, advance } = makePair();
    room.connect('host-1', 'guest-1');
    host.pickLevel(1);
    guest.setReady(true);
    advance(PVP_COUNTDOWN_MS);
    host.tick();
    guest.tick();

    host.reportProgress(20, 100);
    guest.reportProgress(12, 100);
    advance(50);
    // Host wins directly with explicit simulation time (e.g. elapsedMs(state) = 12345)
    expect(host.reportWin(12345)).toBe(true);

    expect(host.snapshot().outcome).toEqual({
      kind: 'win',
      localElapsedMs: 12345,
      localCleared: 100,
      localTotal: 100,
      opponentCleared: 12,
      opponentTotal: 100,
    });
    expect(guest.snapshot().outcome).toEqual({
      kind: 'loss',
      opponentElapsedMs: 12345,
      opponentCleared: 100,
      opponentTotal: 100,
      localCleared: 12,
      localTotal: 100,
    });
    expect(guest.snapshot().opponentCleared).toBe(100);
  });

  it('resolves simultaneous win race deterministically by lower elapsedMs', () => {
    const { room, host, guest, hostTransport, guestTransport, advance } = makePair();
    room.connect('host-1', 'guest-1');
    host.pickLevel(1);
    guest.setReady(true);
    advance(PVP_COUNTDOWN_MS);
    host.tick();
    guest.tick();

    host.reportProgress(100, 100);
    guest.reportProgress(100, 100);

    // Defer delivery so both call reportWin() before receiving the other's win message
    const queued: { from: string; msg: PvpMessage; to?: string }[] = [];
    const origDeliver = room.deliver.bind(room);
    room.deliver = (fromId, raw, targetPeerId) => {
      queued.push({ from: fromId, msg: raw as PvpMessage, to: targetPeerId });
    };

    host.reportWin(12500);
    guest.reportWin(12300);

    // Now deliver queued messages in order
    room.deliver = origDeliver;
    while (queued.length > 0) {
      const next = queued.shift()!;
      origDeliver(next.from, next.msg, next.to);
    }

    // Guest had lower elapsedMs (12300 < 12500), so BOTH converge on Guest winning with 12300ms
    expect(guest.snapshot().outcome).toMatchObject({ kind: 'win', localElapsedMs: 12300 });
    expect(host.snapshot().outcome).toMatchObject({ kind: 'loss', opponentElapsedMs: 12300 });
    expect(hostTransport.closed).toBe(false);
    expect(guestTransport.closed).toBe(false);
  });

  it('keeps connection on rematch, resets round state, notifies peer, and starts a second round without reconnecting', () => {
    const { room, host, guest, hostTransport, guestTransport, advance } = makePair();
    room.connect('host-1', 'guest-1');
    host.pickLevel(2);
    guest.setReady(true);
    advance(PVP_COUNTDOWN_MS);
    host.tick();
    guest.tick();

    host.reportProgress(100, 100);
    guest.reportProgress(35, 100);
    expect(host.reportWin(9800)).toBe(true);
    expect(host.snapshot().phase).toBe('finished');
    expect(guest.snapshot().phase).toBe('finished');

    // Host requests rematch -> BOTH return directly to lobby over the same transport
    expect(host.requestRematch()).toBe(true);
    expect(hostTransport.closed).toBe(false);
    expect(guestTransport.closed).toBe(false);

    expect(host.snapshot()).toMatchObject({
      phase: 'lobby',
      peerConnected: true,
      roomCode: 'AB2CD3',
      selectedLevelId: 2,
      localReady: false,
      remoteReady: false,
      localCleared: 0,
      localTotal: 0,
      opponentCleared: 0,
      opponentTotal: 0,
      matchSeed: null,
      outcome: null,
      rematchRequestedByOpponent: false,
    });
    expect(guest.snapshot()).toMatchObject({
      phase: 'lobby',
      peerConnected: true,
      roomCode: 'AB2CD3',
      selectedLevelId: 2,
      localReady: false,
      remoteReady: false,
      localCleared: 0,
      localTotal: 0,
      opponentCleared: 0,
      opponentTotal: 0,
      matchSeed: null,
      outcome: null,
      rematchRequestedByOpponent: true,
    });

    // Second round starts cleanly without reconnecting
    expect(guest.pickLevel(3)).toBe(true);
    expect(host.setReady(true)).toBe(true);
    expect(host.snapshot().phase).toBe('countdown');
    expect(guest.snapshot().phase).toBe('countdown');
    expect(guest.snapshot().rematchRequestedByOpponent).toBe(false);

    advance(PVP_COUNTDOWN_MS);
    host.tick();
    guest.tick();
    expect(host.snapshot().phase).toBe('playing');
    expect(guest.snapshot().phase).toBe('playing');
  });

  it('rejects rematch after peer leaves or disconnects on the result screen', () => {
    const { room, host, guest, advance } = makePair();
    room.connect('host-1', 'guest-1');
    host.pickLevel(1);
    guest.setReady(true);
    advance(PVP_COUNTDOWN_MS);
    host.tick();
    guest.tick();

    host.reportProgress(100, 100);
    host.reportWin(5000);
    expect(host.snapshot().peerConnected).toBe(true);

    // Guest leaves while on result screen -> Host keeps win outcome, peerConnected becomes false, rematch rejected
    guest.leave();
    expect(host.snapshot().outcome?.kind).toBe('win');
    expect(host.snapshot().peerConnected).toBe(false);
    expect(host.requestRematch()).toBe(false);
  });

  it('ignores stale ready messages for a previous levelId', () => {
    const { room, host, guest, guestTransport } = makePair();
    room.connect('host-1', 'guest-1');
    host.pickLevel(3);
    // Simulate a stale ready for level 1 arriving after level 3 was picked
    guestTransport.send({ type: 'ready', levelId: 1, ready: true }, 'host-1');
    expect(host.snapshot().remoteReady).toBe(false);
    expect(guest.snapshot().selectedLevelId).toBe(3);
  });

  it('aborts with version_mismatch when protocol versions differ', () => {
    const room = new MemoryRoom();
    const hostTransport = room.join('host-1');
    const guestTransport = room.join('guest-1');

    const host = new PvpSession({
      role: 'host',
      roomCode: 'AB2CD3',
      appVersion: '0.2.18',
      unlockedMax: 10,
      transport: hostTransport,
    });

    hostTransport.emitPeerJoin('guest-1');
    guestTransport.send(
      {
        type: 'hello',
        proto: PVP_PROTOCOL_VERSION + 1,
        appVersion: '0.9.0',
        unlockedMax: 10,
      },
      'host-1',
    );

    expect(host.snapshot().phase).toBe('finished');
    expect(host.snapshot().outcome).toEqual({
      kind: 'version_mismatch',
      localProto: PVP_PROTOCOL_VERSION,
      remoteProto: PVP_PROTOCOL_VERSION + 1,
      remoteAppVersion: '0.9.0',
    });
    expect(hostTransport.closed).toBe(true);
  });

  it('rejects a third peer with room_full without disturbing the active match', () => {
    const { room, host, guest } = makePair();
    room.connect('host-1', 'guest-1');
    expect(host.snapshot().phase).toBe('lobby');
    expect(guest.snapshot().phase).toBe('lobby');

    const intruderTransport = room.join('guest-2');
    const intruder = new PvpSession({
      role: 'guest',
      roomCode: 'AB2CD3',
      appVersion: '0.2.18',
      unlockedMax: 5,
      transport: intruderTransport,
    });

    room.connect('host-1', 'guest-2');

    expect(intruder.snapshot().phase).toBe('finished');
    expect(intruder.snapshot().outcome).toEqual({ kind: 'room_full' });
    expect(host.snapshot().phase).toBe('lobby');
    expect(guest.snapshot().phase).toBe('lobby');
  });

  it('times out guest waiting for connection with direct-connection hint, while host waits indefinitely', () => {
    const { host, guest, advance } = makePair();
    advance(PVP_CONNECT_TIMEOUT_MS);
    host.tick();
    guest.tick();

    expect(host.snapshot().phase).toBe('waiting');
    expect(guest.snapshot().phase).toBe('finished');
    expect(guest.snapshot().outcome).toEqual({
      kind: 'connect_failed',
      hint: PVP_CONNECTION_FAILED_HINT,
    });
  });

  it('reports opponent_left on clean leave and disconnected on abrupt peer drop', () => {
    const pair1 = makePair();
    pair1.room.connect('host-1', 'guest-1');
    pair1.guest.leave();
    expect(pair1.host.snapshot().phase).toBe('finished');
    expect(pair1.host.snapshot().outcome).toEqual({ kind: 'opponent_left' });

    const pair2 = makePair();
    pair2.room.connect('host-1', 'guest-1');
    pair2.room.disconnect('host-1', 'guest-1');
    expect(pair2.host.snapshot().phase).toBe('finished');
    expect(pair2.host.snapshot().outcome).toEqual({
      kind: 'disconnected',
      hint: PVP_CONNECTION_FAILED_HINT,
    });
  });

  it('handles transport errors with connect_failed hint', () => {
    const { guest, guestTransport } = makePair();
    guestTransport.emitError(new Error('ICE failed'));
    expect(guest.snapshot().phase).toBe('finished');
    expect(guest.snapshot().outcome).toEqual({
      kind: 'connect_failed',
      hint: PVP_CONNECTION_FAILED_HINT,
    });
  });

  it('ignores malformed payloads from peers without throwing', () => {
    const { room, host, guestTransport } = makePair();
    room.connect('host-1', 'guest-1');
    expect(() => {
      guestTransport.send({ type: 'levelPick', levelId: 999 } as unknown as PvpMessage, 'host-1');
      room.deliver('guest-1', { garbage: true }, 'host-1');
    }).not.toThrow();
    expect(host.snapshot().phase).toBe('lobby');
    expect(host.snapshot().selectedLevelId).toBe(1);
  });

  it('validates constructor arguments', () => {
    const room = new MemoryRoom();
    const transport = room.join('p1');
    expect(
      () =>
        new PvpSession({
          role: 'host',
          roomCode: 'BAD',
          appVersion: '0.2.18',
          unlockedMax: 1,
          transport,
        }),
    ).toThrow(RangeError);
    expect(
      () =>
        new PvpSession({
          role: 'host',
          roomCode: 'AB2CD3',
          appVersion: '',
          unlockedMax: 1,
          transport,
        }),
    ).toThrow(RangeError);
    expect(
      () =>
        new PvpSession({
          role: 'host',
          roomCode: 'AB2CD3',
          appVersion: '0.2.18',
          unlockedMax: 0,
          transport,
        }),
    ).toThrow(RangeError);
  });
});
