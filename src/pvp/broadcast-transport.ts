import { isValidRoomCode, normalizeRoomCode, type PvpMessage } from './protocol';
import type { PvpTransport } from './transport';

/** BroadcastChannel name prefix for local multi-tab PvP transport (`?pvpTransport=broadcast`). */
export const BROADCAST_CHANNEL_PREFIX = 'color-cannons-pvp:';

/** Minimal BroadcastChannel contract (compatible with browser and Node BroadcastChannel). */
export interface BroadcastChannelLike {
  postMessage(message: unknown): void;
  close(): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  removeEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
}

export interface BroadcastTransportOptions {
  /** Override local peer ID (defaults to a random 16-hex-char ID). */
  peerId?: string;
  /** Override BroadcastChannel construction (for tests). */
  createChannel?: (name: string) => BroadcastChannelLike;
}

type BroadcastEnvelope =
  | { kind: 'join'; from: string }
  | { kind: 'here'; from: string; to: string }
  | { kind: 'leave'; from: string }
  | { kind: 'msg'; from: string; to?: string; payload: unknown };

function generatePeerId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let hex = 'bc_';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

function defaultCreateChannel(name: string): BroadcastChannelLike {
  if (typeof BroadcastChannel === 'undefined') {
    throw new Error('BroadcastChannel is not available in this environment');
  }
  return new BroadcastChannel(name);
}

function parseEnvelope(raw: unknown): BroadcastEnvelope | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.from !== 'string' || obj.from.length === 0) return null;
  switch (obj.kind) {
    case 'join':
      return { kind: 'join', from: obj.from };
    case 'here':
      if (typeof obj.to !== 'string' || obj.to.length === 0) return null;
      return { kind: 'here', from: obj.from, to: obj.to };
    case 'leave':
      return { kind: 'leave', from: obj.from };
    case 'msg':
      if (obj.to !== undefined && (typeof obj.to !== 'string' || obj.to.length === 0)) return null;
      return { kind: 'msg', from: obj.from, ...(obj.to !== undefined ? { to: obj.to } : {}), payload: obj.payload };
    default:
      return null;
  }
}

/**
 * Creates a same-origin BroadcastChannel PvP transport for local two-tab/two-page tests and proofs.
 * Activated via `?pvpTransport=broadcast`.
 */
export function createBroadcastTransport(
  roomCode: string,
  options: BroadcastTransportOptions = {},
): PvpTransport {
  const code = normalizeRoomCode(roomCode);
  if (!isValidRoomCode(code)) {
    throw new RangeError(`Invalid PvP room code: "${roomCode}"`);
  }

  const selfPeerId = options.peerId ?? generatePeerId();
  const createChannel = options.createChannel ?? defaultCreateChannel;
  const channel = createChannel(`${BROADCAST_CHANNEL_PREFIX}${code}`);

  let closed = false;
  const peers = new Set<string>();
  const messageHandlers = new Set<(raw: unknown, peerId: string) => void>();
  const joinHandlers = new Set<(peerId: string) => void>();
  const leaveHandlers = new Set<(peerId: string) => void>();
  const errorHandlers = new Set<(error: Error) => void>();

  const post = (envelope: BroadcastEnvelope): void => {
    if (closed) return;
    channel.postMessage(envelope);
  };

  const notifyPeerJoin = (peerId: string): void => {
    if (peers.has(peerId)) return;
    peers.add(peerId);
    for (const handler of [...joinHandlers]) {
      if (closed) return;
      handler(peerId);
    }
  };

  const onChannelMessage = (event: { data: unknown }): void => {
    if (closed) return;
    const env = parseEnvelope(event.data);
    if (!env || env.from === selfPeerId) return;

    switch (env.kind) {
      case 'join':
        post({ kind: 'here', from: selfPeerId, to: env.from });
        notifyPeerJoin(env.from);
        break;
      case 'here':
        if (env.to !== selfPeerId) return;
        notifyPeerJoin(env.from);
        break;
      case 'leave':
        if (!peers.delete(env.from)) return;
        for (const handler of [...leaveHandlers]) {
          if (closed) return;
          handler(env.from);
        }
        break;
      case 'msg':
        if (env.to !== undefined && env.to !== selfPeerId) return;
        notifyPeerJoin(env.from);
        for (const handler of [...messageHandlers]) {
          if (closed) return;
          handler(env.payload, env.from);
        }
        break;
    }
  };

  channel.addEventListener('message', onChannelMessage);
  post({ kind: 'join', from: selfPeerId });

  return {
    send(msg: PvpMessage, peerId?: string) {
      post({
        kind: 'msg',
        from: selfPeerId,
        ...(peerId !== undefined ? { to: peerId } : {}),
        payload: msg,
      });
    },

    onMessage(handler) {
      if (closed) return () => {};
      messageHandlers.add(handler);
      return () => {
        messageHandlers.delete(handler);
      };
    },

    onPeerJoin(handler) {
      if (closed) return () => {};
      joinHandlers.add(handler);
      for (const peerId of [...peers]) {
        if (closed) break;
        handler(peerId);
      }
      return () => {
        joinHandlers.delete(handler);
      };
    },

    onPeerLeave(handler) {
      if (closed) return () => {};
      leaveHandlers.add(handler);
      return () => {
        leaveHandlers.delete(handler);
      };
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
      try {
        channel.postMessage({ kind: 'leave', from: selfPeerId } satisfies BroadcastEnvelope);
      } catch {
        // Channel may already be closed by the environment.
      }
      closed = true;
      channel.removeEventListener('message', onChannelMessage);
      channel.close();
      peers.clear();
      messageHandlers.clear();
      joinHandlers.clear();
      leaveHandlers.clear();
      errorHandlers.clear();
    },
  };
}
