import { describe, expect, it, vi } from 'vitest';
import type { RoomError } from '@trystero-p2p/torrent';
import {
  BROADCAST_CHANNEL_PREFIX,
  PvpSession,
  TRYSTERO_APP_ID,
  TRYSTERO_ROOM_PREFIX,
  createBroadcastTransport,
  createPvpTransport,
  createTrysteroTransport,
  getIceServers,
  parsePvpTransportKind,
  type PvpMessage,
  type TrysteroModuleLike,
} from '../src/pvp';

function createMockTrystero() {
  const joinCalls: Array<{ config: unknown; roomId: string }> = [];
  const sendCalls: Array<{ data: unknown; options: unknown }> = [];
  let leaveCount = 0;
  let sendRejection: unknown = null;

  const messageHandlers = new Set<(data: unknown, ctx: { peerId: string }) => void>();
  const joinHandlers = new Set<(ctx: { peerId: string }) => void>();
  const leaveHandlers = new Set<(ctx: { peerId: string }) => void>();
  const errorHandlers = new Set<(err: RoomError) => void>();
  const existingPeers = new Set<string>();

  const mod: TrysteroModuleLike = {
    joinRoom(config, roomId) {
      joinCalls.push({ config, roomId });
      return {
        makeAction: ((_namespace: string) => ({
          send(data: unknown, options?: unknown) {
            sendCalls.push({ data, options });
            if (sendRejection !== null) {
              const err = sendRejection;
              sendRejection = null;
              return Promise.reject(err);
            }
            return Promise.resolve();
          },
          onMessage(handler: (data: unknown, ctx: { peerId: string }) => void) {
            messageHandlers.add(handler);
            return () => {
              messageHandlers.delete(handler);
            };
          },
          onReceiveProgress: () => () => {},
          onReceive: () => () => {},
        })) as never,
        onPeerJoin(handler, options) {
          const wrapped = handler as (ctx: { peerId: string }) => void;
          joinHandlers.add(wrapped);
          if (options?.replay) {
            for (const peerId of existingPeers) {
              wrapped({ peerId });
            }
          }
          return () => {
            joinHandlers.delete(wrapped);
          };
        },
        onPeerLeave(handler) {
          const wrapped = handler as (ctx: { peerId: string }) => void;
          leaveHandlers.add(wrapped);
          return () => {
            leaveHandlers.delete(wrapped);
          };
        },
        onError(handler) {
          errorHandlers.add(handler);
          return () => {
            errorHandlers.delete(handler);
          };
        },
        leave() {
          leaveCount += 1;
          return Promise.resolve();
        },
      };
    },
  };

  return {
    mod,
    joinCalls,
    sendCalls,
    get leaveCount() {
      return leaveCount;
    },
    get listenerCounts() {
      return {
        message: messageHandlers.size,
        join: joinHandlers.size,
        leave: leaveHandlers.size,
        error: errorHandlers.size,
      };
    },
    setNextSendRejection(err: unknown) {
      sendRejection = err;
    },
    emitPeerJoin(peerId: string) {
      existingPeers.add(peerId);
      for (const h of [...joinHandlers]) h({ peerId });
    },
    emitPeerLeave(peerId: string) {
      existingPeers.delete(peerId);
      for (const h of [...leaveHandlers]) h({ peerId });
    },
    emitMessage(data: unknown, peerId: string) {
      for (const h of [...messageHandlers]) h(data, { peerId });
    },
    emitError(err: RoomError) {
      for (const h of [...errorHandlers]) h(err);
    },
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('parsePvpTransportKind', () => {
  it('defaults to trystero and enables broadcast only for ?pvpTransport=broadcast', () => {
    expect(parsePvpTransportKind('')).toBe('trystero');
    expect(parsePvpTransportKind('?level=3')).toBe('trystero');
    expect(parsePvpTransportKind('?pvpTransport=trystero')).toBe('trystero');
    expect(parsePvpTransportKind('?pvpTransport=other')).toBe('trystero');
    expect(parsePvpTransportKind('?pvpTransport=broadcast')).toBe('broadcast');
    expect(parsePvpTransportKind('?level=3&pvpTransport=broadcast')).toBe('broadcast');
    expect(parsePvpTransportKind(new URLSearchParams('pvpTransport=broadcast'))).toBe('broadcast');
  });
});

describe('createTrysteroTransport', () => {
  it('normalizes room code and passes getIceServers() + identity:none to Trystero', async () => {
    const mock = createMockTrystero();
    const transport = await createTrysteroTransport(' ab-cd 23 ', {
      loadModule: async () => mock.mod,
    });

    expect(mock.joinCalls).toEqual([
      {
        config: {
          appId: TRYSTERO_APP_ID,
          identity: 'none',
          rtcConfig: { iceServers: getIceServers() },
        },
        roomId: `${TRYSTERO_ROOM_PREFIX}ABCD23`,
      },
    ]);

    transport.close();
  });

  it('rejects invalid room codes before loading the Trystero module', async () => {
    const loadModule = vi.fn(async () => createMockTrystero().mod);
    await expect(createTrysteroTransport('ABC', { loadModule })).rejects.toThrow(RangeError);
    await expect(createTrysteroTransport('000000', { loadModule })).rejects.toThrow(RangeError);
    expect(loadModule).not.toHaveBeenCalled();
  });

  it('relays peer events, targeted/broadcast messages, errors, and cleans up idempotently on close', async () => {
    const mock = createMockTrystero();
    const transport = await createTrysteroTransport('ABCDEF', {
      loadModule: async () => mock.mod,
    });

    const joins: string[] = [];
    const leaves: string[] = [];
    const messages: Array<{ raw: unknown; peerId: string }> = [];
    const errors: Error[] = [];

    // Peer joins before onPeerJoin subscription -> replayed via { replay: true }
    mock.emitPeerJoin('peer-1');
    transport.onPeerJoin((peerId) => joins.push(peerId));
    transport.onPeerLeave((peerId) => leaves.push(peerId));
    transport.onMessage((raw, peerId) => messages.push({ raw, peerId }));
    transport.onError?.((err) => errors.push(err));

    expect(joins).toEqual(['peer-1']);

    const ping: PvpMessage = { type: 'levelPick', levelId: 5 };
    transport.send(ping);
    transport.send(ping, 'peer-1');
    expect(mock.sendCalls).toEqual([
      { data: ping, options: undefined },
      { data: ping, options: { target: 'peer-1' } },
    ]);

    mock.emitMessage({ type: 'ready', levelId: 5, ready: true }, 'peer-1');
    expect(messages).toEqual([{ raw: { type: 'ready', levelId: 5, ready: true }, peerId: 'peer-1' }]);

    // Expected disconnect rejection on send should NOT emit transport error
    mock.setNextSendRejection(Object.assign(new Error('peer gone'), { kind: 'disconnected' }));
    transport.send(ping, 'peer-1');
    await Promise.resolve();
    expect(errors).toHaveLength(0);

    // Room-level WebRTC failure DOES emit transport error
    mock.emitError({
      code: 'peer-connect-failed',
      message: 'ICE failed',
      appId: TRYSTERO_APP_ID,
      roomId: `${TRYSTERO_ROOM_PREFIX}ABCDEF`,
      peerId: 'peer-1',
      turnConfigured: false,
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]!.message).toContain('peer-connect-failed');

    mock.emitPeerLeave('peer-1');
    expect(leaves).toEqual(['peer-1']);

    transport.close();
    transport.close();
    expect(mock.leaveCount).toBe(1);
    expect(mock.listenerCounts).toEqual({ message: 0, join: 0, leave: 0, error: 0 });

    // Post-close sends and events are ignored
    transport.send(ping);
    mock.emitMessage(ping, 'peer-1');
    expect(mock.sendCalls).toHaveLength(3);
    expect(messages).toHaveLength(1);
  });

  it('can dynamically import the bundled @trystero-p2p/torrent package', async () => {
    const mod = await import('@trystero-p2p/torrent');
    expect(typeof mod.joinRoom).toBe('function');
  });
});

describe('createBroadcastTransport', () => {
  it('rejects invalid room codes', () => {
    expect(() => createBroadcastTransport('BAD')).toThrow(RangeError);
    expect(() => createBroadcastTransport('O01I23')).toThrow(RangeError);
  });

  it('connects two BroadcastChannel peers, isolates rooms, supports targeted sends and leave', async () => {
    const host = createBroadcastTransport('ABCDEF', { peerId: 'host-peer' });
    const guest = createBroadcastTransport('ABCDEF', { peerId: 'guest-peer' });
    const otherRoom = createBroadcastTransport('GHJKLM', { peerId: 'other-peer' });

    const hostJoins: string[] = [];
    const guestJoins: string[] = [];
    const hostLeaves: string[] = [];
    const hostMsgs: Array<{ raw: unknown; peerId: string }> = [];
    const guestMsgs: Array<{ raw: unknown; peerId: string }> = [];
    const otherMsgs: unknown[] = [];

    host.onPeerJoin((p) => hostJoins.push(p));
    guest.onPeerJoin((p) => guestJoins.push(p));
    host.onPeerLeave((p) => hostLeaves.push(p));
    host.onMessage((raw, peerId) => hostMsgs.push({ raw, peerId }));
    guest.onMessage((raw, peerId) => guestMsgs.push({ raw, peerId }));
    otherRoom.onMessage((raw) => otherMsgs.push(raw));

    await waitFor(() => hostJoins.includes('guest-peer') && guestJoins.includes('host-peer'));

    // Malformed external message on the same channel must be ignored safely
    const rawChannel = new BroadcastChannel(`${BROADCAST_CHANNEL_PREFIX}ABCDEF`);
    rawChannel.postMessage('not-an-envelope');
    rawChannel.postMessage({ kind: 'unknown', from: 'stranger' });
    rawChannel.close();

    host.send({ type: 'levelPick', levelId: 4 });
    guest.send({ type: 'ready', levelId: 4, ready: true }, 'host-peer');
    guest.send({ type: 'ready', levelId: 4, ready: false }, 'nonexistent-peer');

    await waitFor(() => guestMsgs.length === 1 && hostMsgs.length === 1);
    expect(guestMsgs).toEqual([{ raw: { type: 'levelPick', levelId: 4 }, peerId: 'host-peer' }]);
    expect(hostMsgs).toEqual([{ raw: { type: 'ready', levelId: 4, ready: true }, peerId: 'guest-peer' }]);
    expect(otherMsgs).toEqual([]);

    guest.close();
    guest.close();
    await waitFor(() => hostLeaves.includes('guest-peer'));

    host.close();
    otherRoom.close();
  });

  it('drives a full PvpSession match end-to-end over real BroadcastChannel', async () => {
    const hostTransport = createBroadcastTransport('KLMN23', { peerId: 'host-e2e' });
    const guestTransport = createBroadcastTransport('KLMN23', { peerId: 'guest-e2e' });

    let now = 1000;
    const host = new PvpSession({
      transport: hostTransport,
      role: 'host',
      roomCode: 'KLMN23',
      appVersion: '0.2.20',
      unlockedMax: 12,
      now: () => now,
      randomSeed: () => 424242,
    });
    const guest = new PvpSession({
      transport: guestTransport,
      role: 'guest',
      roomCode: 'KLMN23',
      appVersion: '0.2.20',
      unlockedMax: 8,
      now: () => now,
    });

    await waitFor(() => host.snapshot().phase === 'lobby' && guest.snapshot().phase === 'lobby');
    expect(host.snapshot().sharedUnlockedMax).toBe(8);
    expect(guest.snapshot().sharedUnlockedMax).toBe(8);

    guest.pickLevel(6);
    await waitFor(() => host.snapshot().selectedLevelId === 6 && host.snapshot().remoteReady);

    // Guest is automatically ready after picking; only Host confirms Ready.
    host.setReady(true);
    await waitFor(() => host.snapshot().phase === 'countdown' && guest.snapshot().phase === 'countdown');
    expect(host.snapshot().matchSeed).toBe(424242);
    expect(guest.snapshot().matchSeed).toBe(424242);

    now += 3000;
    host.tick();
    guest.tick();
    expect(host.snapshot().phase).toBe('playing');
    expect(guest.snapshot().phase).toBe('playing');

    host.reportProgress(50, 100);
    await waitFor(() => guest.snapshot().opponentCleared === 50);

    now += 12345;
    guest.reportWin();
    await waitFor(() => host.snapshot().phase === 'finished' && guest.snapshot().phase === 'finished');
    expect(guest.snapshot().outcome?.kind).toBe('win');
    expect(host.snapshot().outcome?.kind).toBe('loss');

    host.leave();
    guest.leave();
  });
});

describe('createPvpTransport', () => {
  it('selects broadcast when ?pvpTransport=broadcast is set and trystero otherwise', async () => {
    const mock = createMockTrystero();
    const t1 = await createPvpTransport('ABCDEF', {
      search: '?level=1',
      trystero: { loadModule: async () => mock.mod },
    });
    expect(mock.joinCalls).toHaveLength(1);
    t1.close();

    const t2 = await createPvpTransport('ABCDEF', {
      search: '?pvpTransport=broadcast',
      broadcast: { peerId: 'factory-peer' },
      trystero: { loadModule: async () => mock.mod },
    });
    expect(mock.joinCalls).toHaveLength(1);
    t2.close();
  });
});
