import type { JoinRoomConfig, Room, RoomError } from '@trystero-p2p/torrent';
import { isValidRoomCode, normalizeRoomCode, type PvpMessage } from './protocol';
import { getIceServers, type IceServerConfig, type PvpTransport } from './transport';

/** Trystero application namespace for Color Cannons Online PvP. */
export const TRYSTERO_APP_ID = 'color-cannons-pvp';
/** Room ID prefix inside the Trystero namespace. */
export const TRYSTERO_ROOM_PREFIX = 'cc_';
const TRYSTERO_ACTION_NAME = 'pvp';

/** Minimal subset of `@trystero-p2p/torrent` needed by the transport (enables deterministic unit tests). */
export interface TrysteroModuleLike {
  joinRoom: (config: JoinRoomConfig, roomId: string) => Pick<Room, 'makeAction' | 'onPeerJoin' | 'onPeerLeave' | 'onError' | 'leave'>;
}

export interface TrysteroTransportOptions {
  /** Override the Trystero appId (defaults to TRYSTERO_APP_ID). */
  appId?: string;
  /** Override ICE servers (defaults to getIceServers()). */
  iceServers?: IceServerConfig[];
  /** Custom loader for testing; defaults to lazy dynamic import of `@trystero-p2p/torrent`. */
  loadModule?: () => Promise<TrysteroModuleLike>;
}

async function defaultLoadTrystero(): Promise<TrysteroModuleLike> {
  return import('@trystero-p2p/torrent');
}

function toTransportError(err: RoomError): Error {
  return new Error(`Trystero ${err.code}: ${err.message}`, { cause: err });
}

function isExpectedDisconnectSendError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const kind = (err as { kind?: unknown }).kind;
  return kind === 'disconnected' || kind === 'aborted';
}

/**
 * Creates a WebRTC P2P transport backed by `@trystero-p2p/torrent` (lazy-loaded).
 * Uses `getIceServers()` (STUN-only in v1) and `identity: 'none'` (no local persistence).
 */
export async function createTrysteroTransport(
  roomCode: string,
  options: TrysteroTransportOptions = {},
): Promise<PvpTransport> {
  const code = normalizeRoomCode(roomCode);
  if (!isValidRoomCode(code)) {
    throw new RangeError(`Invalid PvP room code: "${roomCode}"`);
  }

  const loadModule = options.loadModule ?? defaultLoadTrystero;
  const mod = await loadModule();
  const iceServers = options.iceServers ?? getIceServers();
  const appId = options.appId ?? TRYSTERO_APP_ID;

  const room = mod.joinRoom(
    {
      appId,
      identity: 'none',
      rtcConfig: { iceServers },
    },
    `${TRYSTERO_ROOM_PREFIX}${code}`,
  );

  const action = room.makeAction<PvpMessage>(TRYSTERO_ACTION_NAME);

  let closed = false;
  const unsubs = new Set<() => void>();
  const errorHandlers = new Set<(error: Error) => void>();

  const track = (unsub: () => void): (() => void) => {
    unsubs.add(unsub);
    return () => {
      if (unsubs.delete(unsub)) unsub();
    };
  };

  const emitError = (error: Error): void => {
    if (closed) return;
    for (const handler of [...errorHandlers]) {
      handler(error);
    }
  };

  track(
    room.onError((roomErr) => {
      emitError(toTransportError(roomErr));
    }),
  );

  return {
    send(msg, peerId) {
      if (closed) return;
      const sendPromise = action.send(msg, peerId !== undefined ? { target: peerId } : undefined);
      void Promise.resolve(sendPromise).catch((err: unknown) => {
        if (closed || isExpectedDisconnectSendError(err)) return;
        emitError(err instanceof Error ? err : new Error(String(err), { cause: err }));
      });
    },

    onMessage(handler) {
      if (closed) return () => {};
      return track(
        action.onMessage((data, ctx) => {
          if (!closed) handler(data, ctx.peerId);
        }),
      );
    },

    onPeerJoin(handler) {
      if (closed) return () => {};
      return track(
        room.onPeerJoin(
          (ctx) => {
            if (!closed) handler(ctx.peerId);
          },
          { replay: true },
        ),
      );
    },

    onPeerLeave(handler) {
      if (closed) return () => {};
      return track(
        room.onPeerLeave((ctx) => {
          if (!closed) handler(ctx.peerId);
        }),
      );
    },

    onError(handler) {
      if (closed) return () => {};
      errorHandlers.add(handler);
      return () => {
        errorHandlers.delete(handler);
      };
    },

    close() {
      if (closed) return;
      closed = true;
      for (const unsub of [...unsubs]) unsub();
      unsubs.clear();
      errorHandlers.clear();
      void Promise.resolve(room.leave()).catch(() => {});
    },
  };
}
