import type { PvpMessage } from './protocol';

/** WebRTC ICE server entry (RTCIceServer-compatible without requiring DOM types). */
export interface IceServerConfig {
  urls: string | string[];
  username?: string;
  credential?: string;
}

/**
 * Single source of truth for WebRTC ICE servers.
 * v1 uses direct STUN-only connections; TURN servers can be added here later.
 */
export const DEFAULT_ICE_SERVERS: readonly IceServerConfig[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

/** Returns a fresh copy of the configured ICE servers for WebRTC transports. */
export function getIceServers(): IceServerConfig[] {
  return DEFAULT_ICE_SERVERS.map((server) => ({
    ...server,
    urls: Array.isArray(server.urls) ? [...server.urls] : server.urls,
  }));
}

/**
 * Transport abstraction for a joined PvP room.
 * Implemented by Trystero (WebRTC P2P) and BroadcastChannel (local multi-tab tests) in PR 2,
 * and by in-memory pairs in unit tests.
 */
export interface PvpTransport {
  /** Sends a validated PvP message to all peers or to a specific peerId. */
  send(msg: PvpMessage, peerId?: string): void;
  /** Subscribes to incoming raw payloads from peers; returns an unsubscribe function. */
  onMessage(handler: (raw: unknown, peerId: string) => void): () => void;
  /** Subscribes to peer join events; returns an unsubscribe function. */
  onPeerJoin(handler: (peerId: string) => void): () => void;
  /** Subscribes to peer leave/disconnect events; returns an unsubscribe function. */
  onPeerLeave(handler: (peerId: string) => void): () => void;
  /** Optional subscription to fatal transport errors; returns an unsubscribe function. */
  onError?(handler: (error: Error) => void): () => void;
  /** Leaves the room and releases transport resources. Idempotent. */
  close(): void;
}
