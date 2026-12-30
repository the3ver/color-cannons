/**
 * Online PvP only works when both devices build the same levels and decks, so a change to any shipped
 * level needs a new PVP_PROTOCOL_VERSION (#170 changed seven shapes without one).
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createGame } from '../src/core/game';
import { LEVELS } from '../src/levels';
import { PVP_PROTOCOL_VERSION } from '../src/pvp/protocol';

/** Change both together: raise PVP_PROTOCOL_VERSION, then take the new hash from the failure message. */
const PINNED = { protocol: 9, catalog: '7885996b8b8cf836' };

function catalogHash(): string {
  const hash = createHash('sha256');
  for (const level of LEVELS) {
    hash.update(JSON.stringify(level));
    // The deck with the level seed and with a match seed, as PvP builds it.
    for (const seed of [level.seed, 12345]) {
      const { rows, deck } = createGame(level, { seed });
      hash.update(JSON.stringify([rows, deck]));
    }
  }
  return hash.digest('hex').slice(0, 16);
}

describe('PvP level catalog', () => {
  it('changes only together with the protocol version', () => {
    expect({ protocol: PVP_PROTOCOL_VERSION, catalog: catalogHash() }).toEqual(PINNED);
  }, 60000);
});
