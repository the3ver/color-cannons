import { createBroadcastTransport, type BroadcastTransportOptions } from './broadcast-transport';
import { createTrysteroTransport, type TrysteroTransportOptions } from './trystero-transport';
import type { PvpTransport } from './transport';

/** Supported PvP transport backends. */
export type PvpTransportKind = 'trystero' | 'broadcast';

/** URL query parameter name for overriding the PvP transport (`?pvpTransport=broadcast`). */
export const PVP_TRANSPORT_QUERY_PARAM = 'pvpTransport';

export interface CreatePvpTransportOptions {
  /** Explicit transport backend; overrides `search` when set. */
  kind?: PvpTransportKind;
  /** URL search string or URLSearchParams to read `?pvpTransport=broadcast` from. */
  search?: string | URLSearchParams;
  /** Options forwarded to `createTrysteroTransport`. */
  trystero?: TrysteroTransportOptions;
  /** Options forwarded to `createBroadcastTransport`. */
  broadcast?: BroadcastTransportOptions;
}

/**
 * Selects the PvP transport kind from URL query parameters.
 * Returns `'broadcast'` only for `?pvpTransport=broadcast`, `'trystero'` otherwise.
 */
export function parsePvpTransportKind(search: string | URLSearchParams): PvpTransportKind {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  return params.get(PVP_TRANSPORT_QUERY_PARAM) === 'broadcast' ? 'broadcast' : 'trystero';
}

/**
 * Creates a `PvpTransport` for the given room code using either Trystero (default)
 * or BroadcastChannel (when `kind: 'broadcast'` or `?pvpTransport=broadcast`).
 */
export async function createPvpTransport(
  roomCode: string,
  options: CreatePvpTransportOptions = {},
): Promise<PvpTransport> {
  const kind = options.kind ?? (options.search !== undefined ? parsePvpTransportKind(options.search) : 'trystero');
  if (kind === 'broadcast') {
    return createBroadcastTransport(roomCode, options.broadcast);
  }
  return createTrysteroTransport(roomCode, options.trystero);
}
